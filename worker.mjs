import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";
import { buildGroups, collectGroup, storageCheck } from "./collection.mjs";
import { createProvider } from "./provider.mjs";
import { originAirports, originNights, originWave } from "./format.mjs";
import {
  bergamoDeparture,
  bergamoPairs,
  bergamoRoute,
} from "./bergamo-study.mjs";
import {
  studyDay,
  studyDestinations,
  studyOrigins,
  studyRoute,
} from "./study.mjs";

const signatures = {
  claim: [],
  context: [],
  heartbeat: [],
  storage: [],
  restore: ["text"],
  cooldown: ["integer"],
  store: ["text", "jsonb", "jsonb", "jsonb"],
  group: ["text", "text", "boolean"],
  slim: ["text", "text", "jsonb", "jsonb"],
  cleanup: [],
  finish: ["text", "timestamptz"],
  study_route: ["text", "text"],
  study_admit: [],
  study_record: ["text", "text", "date", "jsonb"],
};

/**
 * Client-side limit per database call. The lease renewal waits longer than any other
 * call: on 11 December 2026 at 16:41 UTC one renewal reached the database but did
 * not answer within 25 s, and the run gave up a lease it still held.
 */
export const RPC_TIMEOUT_MS = 25_000;
export const RENEW_TIMEOUT_MS = 45_000;
const timeouts = { heartbeat: RENEW_TIMEOUT_MS, cleanup: 110_000 };

/** A database call that failed; `kind` is "timeout" or "error". Fixed text only. */
export class RpcError extends Error {
  constructor(name, kind) {
    super("db-" + kind + ":" + name);
    this.rpc = name;
    this.kind = kind;
  }
}

export function makeRpc(dsn, slot, actor, sql = neon(dsn)) {
  return async (name, ...args) => {
    if (
      !Object.hasOwn(signatures, name) ||
      args.length !== signatures[name].length
    )
      throw Error("invalid-rpc");
    const types = ["timestamptz", "uuid", ...signatures[name]];
    const values = [slot, actor, ...args].map((v, i) =>
      types[i] === "jsonb" ? JSON.stringify(v) : v,
    );
    const query =
      "select public.fare_slot_" +
      name +
      "(" +
      types.map((t, i) => "$" + (i + 1) + "::" + t).join(",") +
      ") as result";
    const limit = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      limit.abort();
    }, timeouts[name] ?? RPC_TIMEOUT_MS);
    try {
      const [row] = await sql.query(query, values, {
        fetchOptions: { signal: limit.signal },
      });
      return row.result;
    } catch {
      throw new RpcError(name, timedOut ? "timeout" : "error");
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Why an origin-month or a run failed, as a fixed code for the public log and the
 * run summary: never a message from the provider or the database.
 */
export const FAILURE_CODES = [
  "lease-lost",
  "collector-stopped",
  "provider-quota",
  "provider-http",
  "provider-timeout",
  "provider-network",
  "invalid-page",
  "wrong-dates",
  "pagination-incomplete",
  "wrong-origins",
  "queue-history-missing",
  ...Object.keys(signatures).flatMap((name) => [
    "db-timeout:" + name,
    "db-error:" + name,
  ]),
];
export function failureCode(error) {
  const code = error?.message;
  return FAILURE_CODES.includes(code) ? code : "other";
}

/**
 * Collection ends this long after the slot: no origin-month starts unless it should
 * finish by then, so the run, its clean-up and the publication stay inside the job's
 * time limit and the four-hour slot window (04:17-08:17 and 16:17-20:17 UTC). Every
 * window queues every origin-month and normally reaches this limit; what is left is
 * stalest in the next window.
 */
export const START_BUDGET_MS = 3.5 * 3_600_000;

/** The worker stops this long after the start of its last confirmed renewal. */
export const LEASE_MS = 80_000;
export const RENEW_EVERY_MS = 20_000;
/** Renewals that may wait at once; with 45 s each, a renewal starts every 20 s. */
export const MAX_RENEWALS_IN_FLIGHT = 3;
/**
 * Origin-months collected at once (was 6 until 11 December 2026). The provider's
 * latest-price limit, about 4.15 calls a second, sets the pace: at 4 lanes each
 * lane may spend 0.96 s per page and still use it all. The four runs of 9-11
 * December averaged 0.35-1.11 s per page (provider call plus page store): three were
 * under 0.96 s; the slowest would use 87% of the limit at 4 lanes. Six lanes add
 * pages only then, and put half as many database calls again in flight when the
 * database is slow.
 * Measured locally (docs/collector/slot-cutover.md), the lane count did not change
 * how fast the lease renewal answers.
 */
export const LANES = 4;

/** Collection windows are twelve hours apart (04:17 and 16:17 UTC). */
const WINDOW_MS = 12 * 3_600_000;
/**
 * Freshness first (owner, 11 December 2026): a city-month already collected
 * whose newest fare would be 60 hours old or more at the next window goes before
 * everything else, including cities never collected. The worker knows when a month
 * was collected, not its newest fare: on 11 December the newest fare of each live
 * city-month was 0.1 to 4.7 hours older than its collection, so the collection is
 * counted 6 hours older than it is.
 */
export const FRESH_LIMIT_MS = 60 * 3_600_000;
export const FARE_LAG_MS = 6 * 3_600_000;
export function urgent(g, last, slot) {
  const at = Date.parse(last[g.origin + "/" + g.month] ?? "");
  return (
    g.origin !== "PRN" &&
    Number.isFinite(at) &&
    Date.parse(slot) + WINDOW_MS - (at - FARE_LAG_MS) >= FRESH_LIMIT_MS
  );
}

/**
 * Stalest first: origin-months by their last successful collection. One job covers
 * all of its origin's stay lengths, because one latest-price lookup answers them all.
 * A month not yet collected, of a city that has been, counts as waiting since the 1st
 * of the current month: at a month change the months already on sale go first and the
 * new one straight after. A city never collected goes before everything.
 *
 * One that failed in two windows in a row goes behind everything collected in the
 * window where it last failed, and moves forward from there like any other, so it is
 * still retried; one success restores its normal place. Ties go to wave 1, then to the
 * configured order.
 *
 * Before all of that, freshness first (`urgent`): a live city-month about to go stale
 * leads, stalest first, so a city already on the site never waits behind cities
 * being added. One of those that failed in two windows in a row follows the other
 * urgent ones, still ahead of everything else.
 */
export function queueOrder(groups, { last, failed }, slot) {
  const monthStart = Date.parse(slot.slice(0, 7) + "-01T00:00:00Z");
  const known = new Set(Object.keys(last).map((key) => key.split("/")[0]));
  const place = (g) => {
    const key = g.origin + "/" + g.month;
    const failing = failed[key]?.windows >= 2 ? 1 : 0;
    if (urgent(g, last, slot))
      return { first: 0, failing, at: Date.parse(last[key]), back: 0 };
    if (failing)
      return { first: 1, failing: 0, at: Date.parse(failed[key].at), back: 1 };
    const at =
      Date.parse(last[key] ?? "") || (known.has(g.origin) ? monthStart : 0);
    return { first: 1, failing: 0, at, back: 0 };
  };
  return [...groups].sort((a, b) => {
    const x = place(a),
      y = place(b);
    return (
      x.first - y.first ||
      x.failing - y.failing ||
      x.at - y.at ||
      x.back - y.back ||
      originWave(a.origin) - originWave(b.origin)
    );
  });
}

async function pool(items, work, active, concurrency) {
  const queue = items.values();
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      for (let item = queue.next(); !item.done && active(); item = queue.next())
        await work(item.value);
    }),
  );
}

export async function runSlot({
  rpc,
  slot,
  token,
  studyStart,
  bergamoStart,
  now = Date.now,
  leaseNow = now,
  makeProvider = createProvider,
  work = collectGroup,
  lanes = LANES,
  renewEveryMs = RENEW_EVERY_MS,
}) {
  const status = await rpc("claim");
  if (status !== "claimed") return { outcome: status };
  const metrics = {
    completed: 0,
    failed: 0,
    storageStops: 0,
    storageWarnings: 0,
    timeStops: 0,
    restored: 0,
    storeMs: 0,
    studyErrors: 0,
    urgent: 0,
    renewalsSlow: 0,
    retried: 0,
    // Fixed failure codes and their counts (FAILURE_CODES).
    failures: {},
  };
  // The lease: the database holds it for 2 minutes from each renewal; the worker
  // stops LEASE_MS after the start of its last confirmed renewal, so it always stops
  // first. A renewal that is slow or fails is not a lost lease: the next one starts
  // on time, while an earlier one may still be waiting. Only the database answering
  // that this worker no longer holds the lease, or LEASE_MS without a confirmed
  // renewal, ends the run.
  let lastLease = leaseNow(),
    live = true,
    renewing = 0;
  const lose = () => {
    live = false;
    provider.stop();
  };
  const healthy = () => live && leaseNow() - lastLease < LEASE_MS;
  const provider = makeProvider({
    token,
    healthy,
    persistCooldown: (seconds) =>
      rpc("cooldown", Math.min(seconds, 2147483647)),
  });
  const timer = setInterval(async () => {
    if (!healthy()) return lose();
    if (renewing >= MAX_RENEWALS_IN_FLIGHT) return;
    renewing++;
    const start = leaseNow();
    try {
      if (await rpc("heartbeat")) lastLease = Math.max(lastLease, start);
      // The database answered: this worker no longer holds the lease.
      else lose();
    } catch {
      metrics.renewalsSlow++;
    } finally {
      renewing--;
    }
  }, renewEveryMs);
  const count = (error) => {
    const code = failureCode(error);
    metrics.failures[code] = (metrics.failures[code] ?? 0) + 1;
  };
  let outcome = "failed";
  try {
    const context = await rpc("context");
    const checkpoints = new Set(context.pages);
    const active = () => healthy() && !provider.stopped;
    // Without the history the queue would restart from the top every window and
    // never reach its end, so refuse (migration 0016 supplies it).
    if (!context.last || !context.failed) throw Error("queue-history-missing");
    const turkey = studyDay(slot, studyStart);
    const departure =
      turkey ?? bergamoDeparture(slot, bergamoStart, studyStart);
    // A study evening ends collection early enough for the study to follow.
    const windowMs = departure ? (turkey ? 8 : 2) * 60_000 : 0;
    const endBy = Date.parse(slot) + START_BUDGET_MS - windowMs;
    // How long months have taken in this run, per stay length collected.
    let spentMs = 0,
      spentNights = 0,
      closed = false;
    const queue = queueOrder(buildGroups(slot, context), context, slot);
    metrics.urgent = queue.filter((g) => urgent(g, context.last, slot)).length;
    // Whether each origin-month worked on here succeeded, once its receipt is in.
    const results = new Map();
    await pool(
      queue,
      async (g) => {
        const nights = originNights(g.origin).length;
        const expected = spentNights ? (spentMs / spentNights) * nights : 0;
        // The first month that would not finish in time closes the window, so no
        // shorter one further down the queue overtakes it.
        closed ||= now() + expected > endBy;
        if (closed) {
          metrics.timeStops++;
          return;
        }
        let allowed = false;
        try {
          const storage = storageCheck(await rpc("storage"));
          allowed = storage.allowed;
          if (storage.warn) metrics.storageWarnings++;
        } catch {
          /* fail closed */
        }
        if (!allowed) {
          metrics.storageStops++;
          return;
        }
        const began = now();
        try {
          await work(g, {
            rpc,
            provider,
            checkpoints,
            healthy,
            metrics,
            now,
          });
          // Delete this origin-month's rows that can never be published
          // (migration 0015). A failure keeps the rows and fails the month.
          if (g.origin !== "PRN")
            await rpc(
              "slim",
              g.origin,
              g.month,
              originAirports(g.origin),
              originNights(g.origin),
            );
          await rpc("group", g.origin, g.month, true);
          results.set(g.origin + "/" + g.month, true);
          metrics.completed++;
          // The PRN panel is a few dates, not a month: no guide to the others.
          if (g.origin !== "PRN") {
            spentMs += now() - began;
            spentNights += nights;
          }
        } catch (error) {
          metrics.failed++;
          count(error);
          if (healthy()) {
            try {
              await rpc("group", g.origin, g.month, false);
              results.set(g.origin + "/" + g.month, false);
            } catch {
              lose();
            }
          }
        }
      },
      active,
      lanes,
    );
    // Failed in two windows in a row or more, counting this one: for the summary.
    metrics.failing = queue
      .map((g) => g.origin + "/" + g.month)
      .filter((key) => {
        const before = context.failed[key]?.windows ?? 0;
        const ok = results.get(key);
        return ok === undefined ? before >= 2 : !ok && before >= 1;
      })
      .sort();
    if (healthy()) await rpc("cleanup");
    outcome =
      metrics.failed || !active()
        ? "failed"
        : // Reaching the start budget is the normal end of a window. "stopped"
          // means storage, and opens the storage alert.
          metrics.storageStops
          ? "stopped"
          : "complete";
    if (outcome === "complete" && departure) {
      const end = now() + windowMs;
      const deadline = AbortSignal.timeout(windowMs);
      const sampler = { read: (url) => provider.read(url, deadline) };
      const inTime = () => active() && now() < end;
      const guarded = (name, ...args) =>
        name === "study_admit" && !inTime() ? false : rpc(name, ...args);
      const pairs = turkey
        ? studyOrigins.flatMap((o) => studyDestinations.map((d) => [o, d]))
        : bergamoPairs;
      const measure = turkey ? studyRoute : bergamoRoute;
      await pool(
        pairs,
        async ([o, d]) => {
          try {
            await measure(o, d, departure, {
              provider: sampler,
              rpc: guarded,
              now,
            });
          } catch {
            metrics.studyErrors++;
          }
        },
        inTime,
        // The study evening keeps its six (no fare store calls).
        6,
      );
    }
  } catch (error) {
    count(error);
    throw error;
  } finally {
    try {
      if (healthy())
        await rpc(
          "finish",
          outcome,
          provider.cooldown ? new Date(provider.cooldown).toISOString() : null,
        );
      else {
        // Unsettled: see "An unfinished slot" in docs/collector/slot-cutover.md.
        const lost = Error("lease-lost");
        lost.result = { outcome: "failed", ...metrics, ...provider.metrics };
        lost.result.failures["lease-lost"] = 1;
        throw lost;
      }
    } finally {
      clearInterval(timer);
      provider.stop();
    }
  }
  return { outcome, ...metrics, ...provider.metrics };
}

async function main() {
  const env = process.env;
  if (
    env.GITHUB_REPOSITORY !== "artshllk/trip-range-fare-collector" ||
    env.GITHUB_REF !== "refs/heads/main" ||
    !["workflow_dispatch", "schedule"].includes(env.GITHUB_EVENT_NAME)
  )
    throw Error("invalid-workflow");
  const slot = env.COLLECTION_SLOT,
    actor = env.COLLECTION_ACTOR;
  if (!slot || !actor) throw Error("missing-slot");
  if (!env.COLLECTOR_DATABASE_URL || !env.TRAVELPAYOUTS_API_TOKEN)
    throw Error("missing-configuration");
  let result;
  try {
    result = await runSlot({
      rpc: makeRpc(env.COLLECTOR_DATABASE_URL, slot, actor),
      slot,
      token: env.TRAVELPAYOUTS_API_TOKEN,
      studyStart: env.TURKEY_STUDY_START,
      bergamoStart: env.BERGAMO_STUDY_START,
    });
  } catch (error) {
    // A lost lease still reports what the run did before it stopped.
    if (!error?.result) throw error;
    report(error.result, env);
    throw error;
  }
  report(result, env);
  if (result.outcome === "failed" || result.studyErrors) process.exitCode = 1;
}
function report(result, env) {
  // The fields are fixed counters, fixed failure codes or a database-controlled
  // status enum.
  if (
    !["complete", "failed", "stopped", "done", "busy", "late"].includes(
      result.outcome,
    )
  )
    throw Error("invalid-outcome");
  console.log(logLine(result));
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      "Collector outcome: " + result.outcome + "\n" + summaryWarnings(result),
    );
}
/**
 * The public log line: counters only (scripts/verify-public-collector.mjs). The
 * failing list and the failure reasons are for the summary.
 */
export function logLine(result) {
  return JSON.stringify(result, (key, value) =>
    key === "failing" || key === "failures" ? undefined : value,
  );
}
/**
 * Lines for the run summary; fixed text, route codes and failure codes
 * (FAILURE_CODES), no measurements.
 */
export function summaryWarnings(result) {
  let lines = "";
  if (result.storageWarnings)
    lines +=
      "WARNING: the fare database is above 7 GiB (collection stops at 12 GiB). Review storage.\n";
  if (result.storageStops)
    lines +=
      "Storage stop: " +
      result.storageStops +
      " origin-months not started (above the storage stop).\n";
  if (result.timeStops)
    lines +=
      "Time limit reached: " +
      result.timeStops +
      " origin-months left; they are first in the next window.\n";
  const codes = Object.entries(result.failures ?? {})
    .filter(([code]) => FAILURE_CODES.includes(code) || code === "other")
    .map(([code, n]) => code + " ×" + n)
    .sort();
  if (codes.length) lines += "Failure reasons: " + codes.join(", ") + ".\n";
  if (result.urgent)
    lines +=
      "Freshness first: " +
      result.urgent +
      " live origin-months near 60 hours went before the rest.\n";
  if (result.failing?.length)
    lines +=
      "Failed in 2 or more windows in a row, now at the back of the queue: " +
      result.failing.join(", ") +
      ".\n";
  return lines;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(
      "Collection failed (" +
        failureCode(error) +
        "). Inspect the private slot receipts.",
    );
    process.exitCode = 1;
  });
