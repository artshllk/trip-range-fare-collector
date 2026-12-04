import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";
import { buildGroups, collectGroup, storageAllows } from "./collection.mjs";
import { createProvider } from "./provider.mjs";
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
  now = Date.now,
  makeProvider = createProvider,
  work = collectGroup,
}) {
  const status = await rpc("claim");
  if (status !== "claimed") return { outcome: status };
  let lastLease = now(),
    live = true,
    refreshing = false;
  const healthy = () => live && now() - lastLease < 80_000;
  const provider = makeProvider({
    token,
    healthy,
    persistCooldown: (seconds) =>
      rpc("cooldown", Math.min(seconds, 2147483647)),
  });
  const timer = setInterval(async () => {
    if (refreshing) return;
    refreshing = true;
    const start = now();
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
    restored: 0,
    storeMs: 0,
    studyErrors: 0,
  };
  let outcome = "failed";
  try {
    const context = await rpc("context");
    const checkpoints = new Set(context.pages);
    const active = () => healthy() && !provider.stopped;
    const groups = buildGroups(slot, context);
    // At most one origin-month per origin may be writing at the storage stop.
    const origins = [...new Set(groups.map((g) => g.origin))];
    await pool(
      origins,
      async (origin) => {
        for (const g of groups.filter((g) => g.origin === origin)) {
          if (!active()) return;
          let allowed = false;
          try {
            allowed = storageAllows(await rpc("storage"));
          } catch {
            /* fail closed */
          }
          if (!allowed) {
            metrics.storageStops++;
            continue;
          }
          try {
            await work(g, {
              rpc,
              provider,
              checkpoints,
              healthy,
              metrics,
              now,
            });
            await rpc("group", g.origin, g.month, true);
            metrics.completed++;
          } catch {
            metrics.failed++;
            if (healthy()) {
              try {
                await rpc("group", g.origin, g.month, false);
              } catch {
                live = false;
                provider.stop();
              }
            }
          }
        }
      },
      active,
    );
    if (healthy()) await rpc("cleanup");
    outcome =
      metrics.failed || !active()
        ? "failed"
        : metrics.storageStops
          ? "stopped"
          : "complete";
    const departure = studyDay(slot, studyStart);
    if (outcome === "complete" && departure) {
      const end = now() + 8 * 60_000;
      const deadline = AbortSignal.timeout(8 * 60_000);
      const sampler = { read: (url) => provider.read(url, deadline) };
      const inTime = () => active() && now() < end;
      const guarded = (name, ...args) =>
        name === "study_admit" && !inTime() ? false : rpc(name, ...args);
      const pairs = studyOrigins.flatMap((o) =>
        studyDestinations.map((d) => [o, d]),
      );
      await pool(
        pairs,
        async ([o, d]) => {
          try {
            await studyRoute(o, d, departure, {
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
  });
  // The fields above are fixed counters or a database-controlled status enum.
  if (
    !["complete", "failed", "stopped", "done", "busy", "late"].includes(
      result.outcome,
    )
  )
    throw Error("invalid-outcome");
  console.log(JSON.stringify(result));
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      "Collector outcome: " + result.outcome + "\n",
    );
  if (result.outcome === "failed" || result.studyErrors) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error("Collection failed. Inspect the private slot receipts.");
    process.exitCode = 1;
  });
