// Drives the real worker through successive collection windows on a virtual clock.
// Synthetic only: no provider, no database. Used by the queue tests.
import { collectorOrigins, originNights } from "./format.mjs";
import { endpointLimits } from "./provider.mjs";
import { LANES, runSlot } from "./worker.mjs";

const HALF_DAY = 12 * 3_600_000;

/**
 * `perStayLength`: latest-price lookups one origin costs per stay length, both
 * months together. The lanes (LANES) share the lookup limit equally; the exact-date
 * reads run on their own, faster limit and are not counted.
 */
export async function simulate({
  windows,
  perStayLength,
  lateMs = 0,
  firstSlot = "2027-01-04T04:17:00.000Z",
  fails = () => false,
  // Collections before the first window ({ "TIA/2027-01": ISO time }).
  collectedBefore = {},
}) {
  // `fails(group, window)`: whether this collection fails.
  const limit = endpointLimits.get("/aviasales/v3/get_latest_prices");
  const msPerLookup = (limit.windowMs / limit.calls) * LANES;
  const last = { ...collectedBefore };
  // Per origin-month, the outcome and run of its latest receipts, newest first.
  const receipts = {};
  const ended = [];
  const failed = () =>
    Object.fromEntries(
      Object.entries(receipts)
        .filter(([, [latest]]) => !latest.ok)
        .map(([key, [latest, before]]) => [
          key,
          {
            windows: before && !before.ok ? 2 : 1,
            at: new Date(ended[latest.run]).toISOString(),
          },
        ]),
    );
  const runs = [];
  for (let i = 0; i < windows; i++) {
    const at = Date.parse(firstSlot) + i * HALF_DAY;
    const slot = new Date(at).toISOString();
    let clock = at + lateMs;
    const sleeping = [];
    const started = [];
    const done = [];
    let settled = false;
    const run = runSlot({
      slot,
      token: "fixture",
      now: () => clock,
      leaseNow: () => 0,
      rpc: async (name, origin, month, ok) => {
        if (name === "group") {
          const key = origin + "/" + month;
          receipts[key] = [{ ok, run: i }, ...(receipts[key] ?? [])];
          ended[i] = clock;
          if (ok) {
            last[key] = new Date(clock).toISOString();
            done.push({ origin, month, at: clock });
          }
        }
        return {
          claim: "claimed",
          context: {
            pages: [],
            groups: [],
            // The weekly PRN panel is left out: a few calls.
            prn: [0, 28, 56, 84].map((days) =>
              new Date(at + days * 86_400_000).toISOString().slice(0, 7),
            ),
            last: { ...last },
            failed: failed(),
          },
          storage: { used_bytes: "1", limit_bytes: "1024" },
          heartbeat: true,
        }[name];
      },
      work: (g) =>
        new Promise((resolve, reject) => {
          started.push(g.origin + "/" + g.month);
          const lookups =
            (perStayLength * originNights(g.origin).length) / 2;
          sleeping.push({
            at: clock + lookups * msPerLookup,
            wake: () => (fails(g, i) ? reject(Error("fixture")) : resolve()),
          });
        }),
    }).finally(() => {
      settled = true;
    });
    while (!settled) {
      await new Promise(setImmediate);
      if (settled || !sleeping.length) continue;
      sleeping.sort((a, b) => a.at - b.at);
      const next = sleeping.shift();
      clock = next.at;
      next.wake();
    }
    runs.push({ result: await run, started, done, endedAfterMs: clock - at });
  }
  return runs;
}

/** Origins whose two months were both collected in a run. */
export function finishedOrigins(run) {
  return collectorOrigins.filter(
    (o) => run.done.filter((d) => d.origin === o).length === 2,
  );
}

/** Per origin-month, the windows and times at which it was collected. */
export function collections(runs) {
  const seen = new Map();
  runs.forEach((run, window) => {
    for (const d of run.done) {
      const key = d.origin + "/" + d.month;
      seen.set(key, [...(seen.get(key) ?? []), { window, at: d.at }]);
    }
  });
  return seen;
}
