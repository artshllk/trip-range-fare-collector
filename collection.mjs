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

export function storageAllows(row) {
  if (
    typeof row?.used_bytes !== "string" ||
    !/^\d+$/.test(row.used_bytes) ||
    typeof row.limit_bytes !== "string" ||
    !/^\d+$/.test(row.limit_bytes)
  )
    return false;
  const used = Number(row.used_bytes),
    limit = Number(row.limit_bytes);
  return (
    Number.isSafeInteger(used) &&
    Number.isSafeInteger(limit) &&
    limit > 0 &&
    used <= Math.min(900 * 1024 ** 2, Math.floor((limit * 900) / 1024))
  );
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
  async function pages(url, consume) {
    for (let page = 1; page <= 100; page++) {
      if (!healthy() || provider.stopped) throw Error("collector-stopped");
      url.searchParams.set("page", String(page));
      const key = pageKey(url);
      const restored = checkpoints.has(key);
      const { body, httpDate } = restored
        ? { body: await rpc("restore", key) }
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
        await rpc("store", key, header, databaseRows(stored), body);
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
