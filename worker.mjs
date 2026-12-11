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

export function makeRpc(dsn, slot, actor) {
  const sql = neon(dsn);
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
    const [row] = await sql.query(query, values, {
      fetchOptions: {
        signal: AbortSignal.timeout(name === "cleanup" ? 110000 : 25000),
      },
    });
    return row.result;
  };
}

/**
 * Collection ends this long after the slot: no origin-month starts unless it should
 * finish by then, so the run, its clean-up and the publication stay inside the job's
 * time limit and the four-hour slot window (04:17-08:17 and 16:17-20:17 UTC). Every
 * window queues every origin-month and normally reaches this limit; what is left is
 * stalest in the next window.
 */
export const START_BUDGET_MS = 3.5 * 3_600_000;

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
 */
export function queueOrder(groups, { last, failed }, slot) {
  const monthStart = Date.parse(slot.slice(0, 7) + "-01T00:00:00Z");
  const known = new Set(Object.keys(last).map((key) => key.split("/")[0]));
  const place = (g) => {
    const key = g.origin + "/" + g.month;
    if (failed[key]?.windows >= 2)
      return { at: Date.parse(failed[key].at), back: 1 };
    const at =
      Date.parse(last[key] ?? "") || (known.has(g.origin) ? monthStart : 0);
    return { at, back: 0 };
  };
  return [...groups].sort((a, b) => {
    const x = place(a),
      y = place(b);
    return (
      x.at - y.at ||
      x.back - y.back ||
      originWave(a.origin) - originWave(b.origin)
    );
  });
}

async function pool(items, work, active, concurrency = 6) {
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
}) {
  const status = await rpc("claim");
  if (status !== "claimed") return { outcome: status };
  let lastLease = leaseNow(),
    live = true,
    refreshing = false;
  const healthy = () => live && leaseNow() - lastLease < 80_000;
  const provider = makeProvider({
    token,
    healthy,
    persistCooldown: (seconds) =>
      rpc("cooldown", Math.min(seconds, 2147483647)),
  });
  const timer = setInterval(async () => {
    if (refreshing) return;
    refreshing = true;
    const start = leaseNow();
    try {
      if (!(await rpc("heartbeat"))) throw Error("lease-lost");
      lastLease = start;
    } catch {
      live = false;
      provider.stop();
    } finally {
      refreshing = false;
    }
  }, 25_000);
  const metrics = {
    completed: 0,
    failed: 0,
    storageStops: 0,
    storageWarnings: 0,
    timeStops: 0,
    restored: 0,
    storeMs: 0,
    studyErrors: 0,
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
        } catch {
          metrics.failed++;
          if (healthy()) {
            try {
              await rpc("group", g.origin, g.month, false);
              results.set(g.origin + "/" + g.month, false);
            } catch {
              live = false;
              provider.stop();
            }
          }
        }
      },
      active,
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
      );
    }
  } finally {
    try {
      if (healthy())
        await rpc(
          "finish",
          outcome,
          provider.cooldown ? new Date(provider.cooldown).toISOString() : null,
        );
      else throw Error("lease-lost");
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
  const result = await runSlot({
    rpc: makeRpc(env.COLLECTOR_DATABASE_URL, slot, actor),
    slot,
    token: env.TRAVELPAYOUTS_API_TOKEN,
    studyStart: env.TURKEY_STUDY_START,
    bergamoStart: env.BERGAMO_STUDY_START,
  });
  // The fields above are fixed counters or a database-controlled status enum.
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
  if (result.outcome === "failed" || result.studyErrors) process.exitCode = 1;
}
/** The public log line: counters only. The failing list is for the summary. */
export function logLine(result) {
  return JSON.stringify(result, (key, value) =>
    key === "failing" ? undefined : value,
  );
}
/** Lines for the run summary; fixed text and route codes, no measurements. */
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
  if (result.failing?.length)
    lines +=
      "Failed in 2 or more windows in a row, now at the back of the queue: " +
      result.failing.join(", ") +
      ".\n";
  return lines;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error("Collection failed. Inspect the private slot receipts.");
    process.exitCode = 1;
  });
