import { createHash } from "node:crypto";
import {
  addDays,
  collectorOrigins,
  monthDays,
  nextMonth,
  originAirports,
  originNights,
  parseFareFetch,
  reassessment,
  referenceCalendarDate,
  splitWrongOrigin,
  storableRow,
  wrongOriginLimit,
} from "./format.mjs";
import { exactUrl, latestUrl } from "./provider.mjs";

/** Attempts for one page store or checkpoint read (11 December 2026, 16:39 UTC:
 * one store call past 25 s failed a whole Budapest month). */
export const STORE_ATTEMPTS = 3;

export const pageKey = (url) =>
  createHash("sha256").update(url.href).digest("hex");

export function buildGroups(slot, context) {
  const today = referenceCalendarDate(new Date(slot));
  const month = today.slice(0, 7);
  const months = [month, nextMonth(month)];
  const groups = months.flatMap((m) =>
    collectorOrigins.map((origin) => ({
      origin,
      month: m,
      dates: monthDays(m, today),
    })),
  );
  const panel = reassessment(today).dates;
  for (const m of new Set(panel.map((date) => date.slice(0, 7)))) {
    if (!context.prn.includes(m))
      groups.push({
        origin: "PRN",
        month: m,
        dates: panel.filter((date) => date.startsWith(m)),
      });
  }
  return groups.filter(
    (g) => !context.groups.includes(g.origin + "/" + g.month),
  );
}

/**
 * Storage stop, owner decision 10 December 2026 for 50 departure cities (12 GiB;
 * was 4 GiB from 8 December, 900 MiB on Free): no new origin-month starts above
 * 12 GiB, or above 900/1024 of a lower enforced cluster limit
 * (neon.max_cluster_size), so a 1 GiB limit still stops at 900 MiB. When the plan
 * sets no cluster limit the 12 GiB stop alone applies. A malformed measurement fails closed. Retention is unchanged
 * (8 days, raw 2 days).
 */
export const STORAGE_STOP_BYTES = 12 * 1024 ** 3;
/** Above this (7 GiB) the run summary carries a warning; collection continues. */
export const STORAGE_WARN_BYTES = 7 * 1024 ** 3;

export function storageCheck(row) {
  const used = /^\d+$/.test(row?.used_bytes ?? "")
    ? Number(row.used_bytes)
    : NaN;
  const raw = row?.limit_bytes;
  const limit =
    raw === null || raw === undefined
      ? Infinity
      : typeof raw === "string" && /^\d+$/.test(raw)
        ? Number(raw)
        : NaN;
  if (
    !Number.isSafeInteger(used) ||
    !(limit === Infinity || (Number.isSafeInteger(limit) && limit > 0))
  )
    return { allowed: false, warn: false };
  const stop = Math.min(
    STORAGE_STOP_BYTES,
    limit === Infinity ? Infinity : Math.floor((limit * 900) / 1024),
  );
  return { allowed: used <= stop, warn: used > STORAGE_WARN_BYTES };
}

export function storageAllows(row) {
  return storageCheck(row).allowed;
}

export function parsePage(
  url,
  body,
  httpDate = null,
  at = new Date().toISOString(),
) {
  if (
    !Array.isArray(body?.data) ||
    body.success === false ||
    body.data.length > 1000 ||
    (body.data.length && String(body.currency ?? "EUR").toUpperCase() !== "EUR")
  )
    throw Error("invalid-page");
  const origin = url.searchParams.get("origin");
  const { kept, wrong } = splitWrongOrigin(body.data, origin);
  const parsed = parseFareFetch(
    url.href,
    { ...body, data: kept },
    at,
    Number.isFinite(Date.parse(httpDate)) ? httpDate : null,
  );
  if (
    !parsed ||
    parsed.fetch.currency !== "EUR" ||
    parsed.fetch.origin !== origin
  )
    throw Error("invalid-page");
  const departure = url.searchParams.get("departure_at"),
    returning = url.searchParams.get("return_at");
  if (
    departure &&
    parsed.observations.some(
      (row) => row.departureDate !== departure || row.returnDate !== returning,
    )
  )
    throw Error("wrong-dates");
  const header = { ...parsed.fetch };
  delete header.rawPayload;
  return {
    header,
    rows: parsed.observations,
    wrong: Object.values(wrong).reduce((a, b) => a + b, 0),
  };
}

export function databaseRows(rows) {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([k, v]) => [
        k.replace(/[A-Z]/g, (char) => "_" + char.toLowerCase()),
        v,
      ]),
    ),
  );
}

export async function collectGroup(
  { origin, month, dates },
  { rpc, provider, checkpoints, healthy, metrics, now = Date.now },
) {
  const lengths = originNights(origin),
    airports = originAirports(origin);
  const offers = new Map();
  let wrong = 0;
  // Storing a page and reading a checkpoint are safe to repeat: a page already
  // stored for this slot is skipped (fare_slot_store). A call that timed out may
  // still finish in the database, so a repeat can also meet that page half-stored
  // and fail on its key; the third attempt then finds it stored.
  async function patient(call) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await call();
      } catch (error) {
        if (attempt >= STORE_ATTEMPTS || !healthy() || provider.stopped)
          throw error;
        metrics.retried = (metrics.retried ?? 0) + 1;
      }
    }
  }
  async function pages(url, consume) {
    for (let page = 1; page <= 100; page++) {
      if (!healthy() || provider.stopped) throw Error("collector-stopped");
      url.searchParams.set("page", String(page));
      const key = pageKey(url);
      const restored = checkpoints.has(key);
      const { body, httpDate } = restored
        ? { body: await patient(() => rpc("restore", key)) }
        : await provider.read(url);
      const {
        header,
        rows,
        wrong: rejected,
      } = parsePage(url, body, httpDate, new Date(now()).toISOString());
      wrong += rejected;
      const stored = rows.filter((row) => storableRow(row, origin));
      if (!restored) {
        const start = now();
        await patient(() =>
          rpc("store", key, header, databaseRows(stored), body),
        );
        metrics.storeMs += now() - start;
        checkpoints.add(key);
      } else metrics.restored++;
      consume(stored);
      if (body.data.length < 1000) return;
    }
    throw Error("pagination-incomplete");
  }
  for (const date of dates) {
    for (const nights of lengths) {
      await pages(exactUrl(origin, date, addDays(date, nights)), (rows) => {
        for (const r of rows) {
          if (
            !r.destinationAirport ||
            (r.originAirport && !airports.includes(r.originAirport)) ||
            r.actual === false ||
            (r.cabin && r.cabin !== "economy")
          )
            continue;
          const keys = offers.get(r.destination) ?? new Set();
          keys.add([date, nights, r.priceMinor].join("|"));
          offers.set(r.destination, keys);
        }
      });
    }
  }
  for (const [destination, keys] of offers) {
    const stamped = new Set();
    const record = (rows) => {
      for (const r of rows) {
        const seen = Date.parse(r.fareObservedAt);
        const nights = lengths.find(
          (n) => addDays(r.departureDate, n) === r.returnDate,
        );
        if (
          r.destination === destination &&
          nights !== undefined &&
          Number.isFinite(seen) &&
          seen <= now() &&
          now() - seen <= 7 * 86400000 &&
          r.actual !== false &&
          (!r.cabin || r.cabin === "economy")
        ) {
          stamped.add([r.departureDate, nights, r.priceMinor].join("|"));
        }
      }
    };
    await pages(latestUrl(origin, destination, month), record);
    const unmatched = new Set(
      [...keys].filter((k) => !stamped.has(k)).map((k) => k.split("|")[0]),
    );
    for (const date of unmatched)
      await pages(latestUrl(origin, destination, date), record);
  }
  if (wrong > wrongOriginLimit) throw Error("wrong-origins");
}
