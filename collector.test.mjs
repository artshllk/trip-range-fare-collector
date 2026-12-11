import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGroups,
  collectGroup,
  pageKey,
  parsePage,
  storageAllows,
  storageCheck,
  STORAGE_STOP_BYTES,
  STORAGE_WARN_BYTES,
} from "./collection.mjs";
import {
  createProvider,
  endpointLimits,
  exactUrl,
  latestUrl,
  cooldownSeconds,
} from "./provider.mjs";
import {
  collectorOrigins,
  originAirports,
  originNights,
  originWave,
} from "./format.mjs";
import { slotFor } from "./slot.mjs";
import {
  studyDay,
  studyDestinations,
  studyOrigins,
  studyRoute,
} from "./study.mjs";
import { collections, finishedOrigins, simulate } from "./queue-sim.mjs";
import {
  queueOrder,
  runSlot,
  START_BUDGET_MS,
  summaryWarnings,
} from "./worker.mjs";

const slot = "2026-12-04T04:17:00.000Z";
const date = "2026-12-11",
  returning = "2026-12-13";
const fixture = {
  origin: "TIA",
  origin_airport: "TIA",
  destination: "IST",
  destination_airport: "SAW",
  departure_at: date,
  return_at: returning,
  price: 80,
};
const data = (rows) => ({ success: true, currency: "eur", data: rows });
const stamp = {
  origin: "TIA",
  destination: "IST",
  depart_date: date,
  return_date: returning,
  value: 80,
  actual: true,
  found_at: "2026-12-03T12:00:00Z",
};
const now = () => Date.parse(slot);
const empty = { pages: [], groups: [], prn: [], last: {}, failed: {} };

test("the two external and backup triggers identify the same UTC slots; late events keep their date", () => {
  assert.equal(slotFor("schedule", "17 5 * * *", {}, slot), slot);
  assert.equal(
    slotFor(
      "workflow_dispatch",
      null,
      { half: "am", date: "2026-12-04" },
      "2026-12-05",
    ),
    slot,
  );
  assert.match(slotFor("schedule", "17 17 * * *", {}, slot), /T16:17/);
  assert.throws(() =>
    slotFor(
      "workflow_dispatch",
      null,
      { half: "am", date: "2026-02-30" },
      slot,
    ),
  );
  assert.throws(() =>
    slotFor("workflow_dispatch", null, { half: "all" }, slot),
  );
  assert.ok(storageAllows({ used_bytes: "460", limit_bytes: "1024" }));
  assert.ok(!storageAllows({ used_bytes: "901", limit_bytes: "1024" }));
});

test("storage stop: 12 GiB, or 900/1024 of a lower cluster limit; warning above 7 GiB", () => {
  const MiB = 1024 ** 2,
    GiB = 1024 ** 3;
  const at = (used, limit) => ({
    used_bytes: String(used),
    limit_bytes: limit === null ? null : String(limit),
  });
  assert.equal(STORAGE_STOP_BYTES, 12 * GiB);
  assert.equal(STORAGE_WARN_BYTES, 7 * GiB);
  // Free plan (1 GiB enforced): the stop stays at 900 MiB.
  assert.deepEqual(storageCheck(at(900 * MiB, GiB)), {
    allowed: true,
    warn: false,
  });
  assert.deepEqual(storageCheck(at(900 * MiB + 1, GiB)), {
    allowed: false,
    warn: false,
  });
  // A large plan limit: 12 GiB is the stop, the warning starts above 7 GiB.
  const big = 16 * GiB;
  assert.deepEqual(storageCheck(at(7 * GiB, big)), {
    allowed: true,
    warn: false,
  });
  assert.deepEqual(storageCheck(at(7 * GiB + 1, big)), {
    allowed: true,
    warn: true,
  });
  assert.deepEqual(storageCheck(at(12 * GiB, big)), {
    allowed: true,
    warn: true,
  });
  assert.deepEqual(storageCheck(at(12 * GiB + 1, big)), {
    allowed: false,
    warn: true,
  });
  // The previous 8 GiB stop no longer stops collection...
  assert.ok(storageCheck(at(8 * GiB + 1, big)).allowed);
  // ...and the previous 4 GiB warning line is quiet now.
  assert.ok(!storageCheck(at(4 * GiB + 1, big)).warn);
  // A 12 GiB plan limit scales the stop down to 10,800 MiB (900/1024 of it).
  assert.ok(storageCheck(at(10800 * MiB, 12 * GiB)).allowed);
  assert.ok(!storageCheck(at(10800 * MiB + 1, 12 * GiB)).allowed);
  // No cluster limit set: the 12 GiB stop alone applies.
  assert.ok(storageCheck(at(12 * GiB, null)).allowed);
  assert.ok(!storageCheck(at(12 * GiB + 1, null)).allowed);
  // Malformed measurements fail closed.
  for (const row of [
    undefined,
    null,
    {},
    { used_bytes: null, limit_bytes: String(big) },
    { used_bytes: "-1", limit_bytes: String(big) },
    { used_bytes: "1", limit_bytes: "0" },
    { used_bytes: "1", limit_bytes: "-1" },
    { used_bytes: "1", limit_bytes: 1024 },
    { used_bytes: "1.5", limit_bytes: String(big) },
    { used_bytes: "9".repeat(20), limit_bytes: String(big) },
  ])
    assert.deepEqual(
      storageCheck(row),
      { allowed: false, warn: false },
      JSON.stringify(row),
    );
});

test("above 7 GiB the run continues and the summary carries one warning line", async () => {
  const rpc = async (name) =>
    ({
      claim: "claimed",
      context: empty,
      storage: {
        used_bytes: String(7.5 * 1024 ** 3),
        limit_bytes: String(16 * 1024 ** 3),
      },
    })[name];
  let worked = 0;
  const result = await runSlot({
    rpc,
    slot,
    token: "fixture",
    now: () => Date.parse(slot) + 60_000,
    work: async () => {
      worked++;
    },
  });
  assert.equal(result.outcome, "complete");
  assert.equal(result.storageStops, 0);
  assert.ok(worked > 0);
  assert.equal(result.storageWarnings, worked);
  const summary = summaryWarnings(result);
  assert.match(
    summary,
    /^WARNING: the fare database is above 7 GiB \(collection stops at 12 GiB\)/,
  );
  assert.equal(summary.split("\n").filter(Boolean).length, 1);
  assert.doesNotMatch(
    summary,
    /\d{4,}/,
    "no byte counts in the public summary",
  );
  assert.equal(
    summaryWarnings({ storageWarnings: 0, storageStops: 0, timeStops: 0 }),
    "",
  );
  assert.match(
    summaryWarnings({ storageStops: 3 }),
    /^Storage stop: 3 origin-months/,
  );
});

test("resumed production groups reproduce the same monthly and daily requests without another upstream read", async () => {
  const group = { origin: "TIA", month: "2026-12", dates: [date] };
  const pages = new Map(),
    requests = [],
    checkpoints = new Set(),
    metrics = { restored: 0, storeMs: 0 };
  const rpc = async (cmd, key, _header, _rows, body) => {
    if (cmd === "store") pages.set(key, body);
    else if (cmd === "restore") return pages.get(key);
    else throw Error("unexpected");
  };
  const provider = {
    read: async (url) => {
      requests.push(url.href);
      return {
        body: data(
          url.pathname.endsWith("prices_for_dates")
            ? url.searchParams.get("return_at") === returning
              ? [fixture]
              : []
            : url.searchParams.get("period_type") === "day"
              ? [stamp]
              : [{ ...stamp, value: 81 }],
        ),
      };
    },
  };
  const options = {
    rpc,
    provider,
    checkpoints,
    healthy: () => true,
    metrics,
    now,
  };
  await collectGroup(group, options);
  assert.equal(requests.length, 4);
  assert.equal(pages.size, 4);
  await collectGroup(group, options);
  assert.equal(requests.length, 4);
  assert.equal(metrics.restored, 4);
  const found = buildGroups(slot, { ...empty, groups: ["TIA/2026-12"] });
  assert.ok(!found.some((g) => g.origin === "TIA" && g.month === "2026-12"));
  assert.ok(found.some((g) => g.origin === "PRN"));
  assert.notEqual(
    pageKey(exactUrl("TIA", date, returning)),
    pageKey(latestUrl("TIA", "IST", "2026-12")),
  );
});

test("date, currency and airport checks reject contradictory provider evidence", () => {
  const url = exactUrl("TIA", date, returning);
  assert.throws(
    () => parsePage(url, data([{ ...fixture, return_at: date }])),
    /wrong-dates/,
  );
  assert.throws(() => parsePage(url, { ...data([fixture]), currency: "USD" }));
  assert.equal(parsePage(url, data([{ ...fixture, origin: "SKP" }])).wrong, 1);
  assert.equal(parsePage(url, data([fixture])).rows[0].fareObservedAt, null);
});

test("a provider 429 stops all endpoints before any new dispatch and persists the longest cooldown", async () => {
  const admitted = [],
    seen = [];
  const p = createProvider({
    token: "fixture",
    healthy: () => true,
    now,
    persistCooldown: async (seconds) => seen.push(seconds),
    fetcher: async (url) => {
      admitted.push(url);
      return new Response(null, {
        status: 429,
        headers: { "retry-after": "180", "x-rate-limit-reset": "90" },
      });
    },
  });
  await assert.rejects(p.read(exactUrl("TIA", date, returning)));
  await assert.rejects(p.read(latestUrl("TIA", "IST", date)));
  assert.equal(admitted.length, 1);
  assert.deepEqual(seen, [180]);
  assert.equal(
    cooldownSeconds(
      new Headers({ "retry-after": "Fri, 04 Dec 2026 04:20:00 GMT" }),
      now(),
    ),
    180,
  );
});

test("spacing respects local and advertised rates and an exhausted provider window", async () => {
  let clock = 1000;
  const starts = [];
  const p = createProvider({
    token: "fixture",
    healthy: () => true,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
    persistCooldown: async () => {},
    fetcher: async () => {
      starts.push(clock);
      return Response.json(data([]), {
        headers:
          starts.length === 1
            ? {
                "x-rate-limit": "100",
                "x-rate-limit-remaining": "0",
                "x-rate-limit-reset": "3",
              }
            : {},
      });
    },
  });
  for (let i = 0; i < 4; i++) await p.read(latestUrl("TIA", "IST", date));
  assert.ok(starts[1] - starts[0] >= 4000);
  assert.ok(starts[2] - starts[1] >= 600);
  await assert.rejects(p.read(new URL("https://example.invalid/")));
  assert.equal(starts.length, 4);
});

test("duplicate and stale slots perform only the claim; a storage stop still cleans up and publishes an outcome", async () => {
  for (const state of ["done", "late", "busy"]) {
    const calls = [];
    assert.deepEqual(
      await runSlot({
        slot,
        token: "fixture",
        rpc: async (name) => {
          calls.push(name);
          return state;
        },
      }),
      { outcome: state },
    );
    assert.deepEqual(calls, ["claim"]);
  }
  const calls = [];
  const rpc = async (name, ...args) => {
    calls.push([name, ...args]);
    return {
      claim: "claimed",
      context: empty,
      storage: { used_bytes: "901", limit_bytes: "1024" },
    }[name];
  };
  const result = await runSlot({
    rpc,
    slot,
    token: "fixture",
    now: () => Date.parse(slot) + 60_000,
    work: async () => assert.fail(),
  });
  assert.equal(result.outcome, "stopped");
  assert.ok(result.storageStops >= 8);
  assert.equal(result.storageWarnings, 0);
  assert.ok(calls.some(([name]) => name === "cleanup"));
  assert.deepEqual(calls.at(-1), ["finish", "stopped", null]);
});

test("Turkey sampling distinguishes exact airports, dates, truncation and a seven-day evening window", async () => {
  assert.equal(studyOrigins.length * studyDestinations.length, 78);
  assert.equal(studyDay(slot, "2026-12-04"), undefined);
  assert.equal(studyDay(slot.replace("T04", "T16"), "2026-12-04"), date);
  assert.equal(studyDay("2026-12-11T16:17:00Z", "2026-12-04"), undefined);
  async function sample(
    dst,
    budget,
    foundAt = stamp.found_at,
    city = "IST",
    airport = "SAW",
  ) {
    let cells,
      calls = 0;
    const rpc = async (cmd, ...args) => {
      if (cmd === "study_route") return true;
      if (cmd === "study_admit") return calls < budget;
      if (cmd === "study_record") cells = args[3];
    };
    const provider = {
      read: async (url) => {
        calls++;
        if (url.pathname.endsWith("get_latest_prices"))
          assert.equal(url.searchParams.get("destination"), city);
        return {
          body: data(
            url.pathname.endsWith("get_latest_prices")
              ? [{ ...stamp, destination: city, found_at: foundAt }]
              : url.searchParams.get("return_at") === returning
                ? [
                    {
                      ...fixture,
                      destination: city,
                      destination_airport: airport,
                    },
                  ]
                : [],
          ),
        };
      },
    };
    await studyRoute("TIA", dst, date, { rpc, provider, now });
    return { cells, calls };
  }
  assert.equal((await sample("SAW", 15)).cells[1].observed, true);
  assert.equal((await sample("IST", 15)).cells[1].observed, false);
  assert.equal(
    (await sample("ADB", 15, stamp.found_at, "IZM", "ADB")).cells[1].observed,
    true,
  );
  // The planner's display window: 96 hours since 10 December 2026.
  const cutoff = now() - 96 * 60 * 60 * 1000;
  for (const [at, eligible] of [
    [cutoff + 1, true],
    [cutoff, false],
    [cutoff - 1, false],
    [now() + 1, false],
  ]) {
    const { cells } = await sample("SAW", 15, new Date(at).toISOString());
    assert.equal(cells[1].observed, eligible);
    assert.equal(cells[1].complete, true);
  }
  const partial = await sample("SAW", 1);
  assert.equal(partial.calls, 1);
  assert.equal(partial.cells.filter((c) => c.complete).length, 0);
});

test("on 429 concurrent waiters cannot start any more provider calls", async () => {
  let calls = 0;
  const p = createProvider({
    token: "fixture",
    healthy: () => true,
    persistCooldown: async () => {},
    fetcher: async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response(null, { status: 429 });
    },
  });
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, () => p.read(latestUrl("TIA", "IST", date))),
  );
  assert.equal(calls, 1);
  assert.ok(results.every((r) => r.status === "rejected"));
});

test("at most six requests can be in flight across endpoints", async () => {
  let active = 0,
    maximum = 0,
    tick = Date.now();
  const releases = [];
  const p = createProvider({
    token: "fixture",
    healthy: () => true,
    now: () => (tick += 1000),
    wait: () => new Promise((resolve) => setTimeout(resolve, 1)),
    persistCooldown: async () => {},
    fetcher: () => {
      active++;
      maximum = Math.max(maximum, active);
      return new Promise((resolve) =>
        releases.push(() => {
          active--;
          resolve(Response.json(data([])));
        }),
      );
    },
  });
  const work = Array.from({ length: 12 }, (_, i) =>
    p.read(
      i % 2 ? latestUrl("TIA", "IST", date) : exactUrl("TIA", date, returning),
    ),
  );
  assert.equal(releases.length, 6);
  releases.splice(0).forEach((release) => release());
  await new Promise((resolve) => setTimeout(resolve, 20));
  releases.splice(0).forEach((release) => release());
  await Promise.all(work);
  assert.equal(maximum, 6);
});

test("both fare requests record the same explicit sales market", () => {
  assert.equal(
    new URL(exactUrl("TIA", date, returning)).searchParams.get("market"),
    "us",
  );
  assert.equal(
    new URL(latestUrl("TIA", "BGY", date)).searchParams.get("market"),
    "us",
  );
});

test("latest-price calls stay under 300 per 65 s: at most 270 start in any 65-second window", async () => {
  assert.deepEqual(endpointLimits.get("/aviasales/v3/get_latest_prices"), {
    calls: 270,
    windowMs: 65_000,
  });
  let clock = 0;
  const starts = [];
  const p = createProvider({
    token: "fixture",
    healthy: () => true,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
    persistCooldown: async () => {},
    fetcher: async () => {
      starts.push(clock);
      return Response.json(data([]));
    },
  });
  for (let i = 0; i < 600; i++) await p.read(latestUrl("TIA", "IST", date));
  for (let i = 0; i + 270 < starts.length; i++)
    assert.ok(
      starts[i + 270] - starts[i] >= 65_000,
      "271 calls inside 65 s at call " + i,
    );
  // Not slower than needed either: 600 calls take under 2.5 minutes, not 3 (200/min).
  assert.ok(starts.at(-1) < 150_000);
});

test("a month starts only if it should finish inside the budget; the slot still ends complete", async () => {
  assert.equal(START_BUDGET_MS, 3.5 * 3_600_000);
  const calls = [];
  const worked = [];
  // Three seconds before the budget; each month takes one (the lease stays fresh).
  let clock = Date.parse(slot) + START_BUDGET_MS - 3_000;
  const result = await runSlot({
    slot,
    token: "fixture",
    now: () => clock,
    rpc: async (name, ...args) => {
      calls.push([name, ...args]);
      return {
        claim: "claimed",
        context: empty,
        storage: { used_bytes: "1", limit_bytes: "1024" },
        heartbeat: true,
      }[name];
    },
    work: async (g) => {
      worked.push(g.origin + "/" + g.month);
      clock += 1_000;
    },
  });
  const groups = 2 * collectorOrigins.length;
  assert.ok(worked.length >= 3 && worked.length < groups, "some, not all");
  // Every month not worked was left by the budget (the PRN panel may add one).
  assert.ok(result.timeStops >= groups - worked.length);
  // "stopped" means storage, and opens the storage alert.
  assert.equal(result.outcome, "complete");
  assert.ok(calls.some(([name]) => name === "cleanup"));
  assert.deepEqual(calls.at(-1), ["finish", "complete", null]);
});

test("the queue is stalest first; a city never collected leads; a new month follows the old", () => {
  const group = (origin, month) => ({ origin, month });
  const keys = (groups) => groups.map((g) => g.origin + "/" + g.month);
  const old = "2026-12-03T05:00:00.000Z";
  const mid = "2026-12-03T17:00:00.000Z";
  const fresh = "2026-12-04T05:00:00.000Z";
  assert.deepEqual(
    keys(
      queueOrder(
        [
          group("LON", "2026-12"),
          group("WAW", "2026-12"),
          group("BCN", "2026-12"),
          group("AMS", "2026-12"),
        ],
        {
          last: {
            "LON/2026-12": fresh,
            "WAW/2026-12": old,
            "BCN/2026-12": mid,
          },
          failed: {},
        },
        slot,
      ),
    ),
    ["AMS/2026-12", "WAW/2026-12", "BCN/2026-12", "LON/2026-12"],
  );
  // January is new for everyone on 1 January: December's collections of January
  // go first, then the new February, then whatever was collected since the 1st.
  assert.deepEqual(
    keys(
      queueOrder(
        [
          group("LON", "2027-01"),
          group("WAW", "2027-01"),
          group("LON", "2027-02"),
          group("WAW", "2027-02"),
        ],
        {
          last: {
            "LON/2027-01": "2027-01-01T05:00:00.000Z",
            "WAW/2027-01": "2026-12-31T17:00:00.000Z",
          },
          failed: {},
        },
        "2027-01-01T16:17:00.000Z",
      ),
    ),
    ["WAW/2027-01", "LON/2027-02", "WAW/2027-02", "LON/2027-01"],
  );
  // Nothing collected yet: wave 1 before wave 2.
  const first = queueOrder(
    ["AMS", "LON", "MAD", "TIA"].map((o) => group(o, "2026-12")),
    { last: {}, failed: {} },
    slot,
  );
  assert.deepEqual(
    first.map((g) => originWave(g.origin)),
    [1, 1, 2, 2],
  );
});

test("a run without the collection history fails before any provider work", async () => {
  const calls = [];
  await assert.rejects(
    runSlot({
      slot,
      token: "fixture",
      now,
      rpc: async (name, ...args) => {
        calls.push([name, ...args]);
        return {
          claim: "claimed",
          context: { pages: [], groups: [], prn: [] },
        }[name];
      },
      work: async () => assert.fail(),
    }),
    /queue-history-missing/,
  );
  assert.deepEqual(calls.at(-1), ["finish", "failed", null]);
});

// 646 latest-price lookups per origin, stay length and sweep: one slot sweep of the
// four launch origins made 6,460 (docs/collector/slot-cutover.md). No figure exists
// for the other origins, so every simulation is an estimate. A month's first days
// hold the most departure dates: about 837.
const HOUR = 3_600_000;
const scenarios = {
  normal: { perStayLength: 646, lateMs: 0, missed: 1, ageHours: 24 },
  "month-start": { perStayLength: 837, lateMs: 0, missed: 1, ageHours: 24 },
  "one hour late": { perStayLength: 646, lateMs: HOUR, missed: 1, ageHours: 24 },
  "month-start, one hour late": {
    perStayLength: 837,
    lateMs: HOUR,
    missed: 2,
    ageHours: 36,
  },
  "far over capacity": { perStayLength: 2500, lateMs: HOUR },
};

/** Nobody is collected twice while another origin-month is still waiting. */
function assertNoOvertaking(seen) {
  for (const [key, list] of seen)
    for (let i = 1; i < list.length; i++)
      for (const [other, theirs] of seen) {
        const meanwhile = theirs.filter(
          (c) => c.window > list[i - 1].window && c.window < list[i].window,
        );
        assert.ok(
          meanwhile.length <= 1,
          other + " collected twice while " + key + " waited",
        );
      }
}

for (const [name, expected] of Object.entries(scenarios))
  test("queue, " + name + ": nobody is overtaken and every run ends in time", async () => {
    const runs = await simulate({ windows: 24, ...expected });
    for (const run of runs) {
      assert.equal(run.result.outcome, "complete");
      assert.ok(run.endedAfterMs <= START_BUDGET_MS, "ran past the budget");
    }
    const seen = collections(runs);
    assert.equal(seen.size, 2 * collectorOrigins.length, "someone never ran");
    assertNoOvertaking(seen);
    // What the first window left undone leads the second.
    const done = new Set(runs[0].done.map((d) => d.origin + "/" + d.month));
    const left = [...seen.keys()].filter((key) => !done.has(key));
    assert.ok(left.length > 0, "nothing left: the budget never applied");
    const lead = runs[1].started.slice(0, left.length);
    assert.ok(
      runs[1].started.length <= left.length
        ? lead.every((key) => left.includes(key))
        : left.every((key) => lead.includes(key)),
      "leftovers did not go first",
    );
    if (!expected.missed) return;
    for (const [key, list] of seen)
      for (let i = 1; i < list.length; i++) {
        const missed = list[i].window - list[i - 1].window - 1;
        assert.ok(missed <= expected.missed, key + " missed " + missed);
        const age = (list[i].at - list[i - 1].at) / HOUR;
        assert.ok(age <= expected.ageHours, key + " aged " + age);
      }
    // Each origin is whole (both months) in some run.
    const whole = new Set(runs.flatMap(finishedOrigins));
    assert.ok(whole.size > 0);
  });

test("a month change does not age the months already on sale", async () => {
  const runs = await simulate({
    windows: 16,
    perStayLength: 837,
    firstSlot: "2027-01-27T04:17:00.000Z",
  });
  for (const [key, list] of collections(runs))
    if (key.endsWith("2027-02"))
      for (let i = 1; i < list.length; i++) {
        const age = (list[i].at - list[i - 1].at) / HOUR;
        assert.ok(age <= 24, key + " aged " + age);
      }
});

test("two failed windows in a row move an origin-month to the back; one success restores it", () => {
  const keys = (history) =>
    queueOrder(
      ["BCN", "LON", "WAW"].map((origin) => ({ origin, month: "2026-12" })),
      history,
      slot,
    ).map((g) => g.origin);
  // LON is by far the stalest.
  const last = {
    "LON/2026-12": "2026-12-01T05:00:00.000Z",
    "BCN/2026-12": "2026-12-03T05:00:00.000Z",
    "WAW/2026-12": "2026-12-03T06:00:00.000Z",
  };
  const failed = (windows) => ({
    "LON/2026-12": { windows, at: "2026-12-03T19:00:00.000Z" },
  });
  assert.deepEqual(keys({ last, failed: {} }), ["LON", "BCN", "WAW"]);
  // One failure: still first, to be retried.
  assert.deepEqual(keys({ last, failed: failed(1) }), ["LON", "BCN", "WAW"]);
  assert.deepEqual(keys({ last, failed: failed(2) }), ["BCN", "WAW", "LON"]);
  // The back is not for ever: what is collected after that window queues behind it.
  assert.deepEqual(
    keys({
      last: { ...last, "BCN/2026-12": "2026-12-04T05:00:00.000Z" },
      failed: failed(2),
    }),
    ["WAW", "LON", "BCN"],
  );
});

test("a failing origin-month stops leading, is listed and retried, and recovers with one success", async () => {
  const bad = "LON/2026-12";
  // 3 December: both months stay on sale. LON/2027-01 is healthy throughout.
  const runs = await simulate({
    windows: 20,
    perStayLength: 646,
    firstSlot: "2026-12-03T04:17:00.000Z",
    fails: (g, window) => g.origin + "/" + g.month === bad && window < 12,
  });
  const tried = runs.flatMap((run, i) =>
    run.started.includes(bad) ? [i] : [],
  );
  const failures = tried.filter((i) => i < 12);
  // Twice at the front, then only when its turn comes round again.
  assert.deepEqual(failures.slice(0, 2), [0, 1]);
  assert.ok(failures.length > 2, "never retried: it could never recover");
  for (let i = 2; i < failures.length; i++) {
    assert.ok(failures[i] - failures[i - 1] >= 2, "retried the next window");
    assert.ok(!runs[failures[i]].started.slice(0, 12).includes(bad), "led");
  }
  // Listed from the second failure until the success, including windows in between.
  const success = tried.find((i) => i >= 12);
  assert.ok(success !== undefined, "never succeeded");
  runs.forEach((run, i) => {
    assert.deepEqual(
      run.result.failing,
      i >= 1 && i < success ? [bad] : [],
      "window " + i,
    );
  });
  assert.match(
    summaryWarnings(runs[1].result),
    /Failed in 2 or more windows in a row, now at the back of the queue: LON\/2026-12\./,
  );
  assert.doesNotMatch(summaryWarnings(runs[success].result), /Failed in/);
  // Back to normal: collected about daily again, and nobody else was held up.
  const seen = collections(runs);
  const after = seen.get(bad);
  assert.ok(after.length >= 3, "not collected again after recovering");
  for (const [key, list] of seen)
    for (let i = 1; i < list.length; i++)
      assert.ok(list[i].window - list[i - 1].window <= 2, key);
});

test("one failure alone is retried at once and not listed", async () => {
  const runs = await simulate({
    windows: 3,
    perStayLength: 646,
    fails: (g, window) => g.origin === "LON" && window === 0,
  });
  assert.deepEqual(
    runs.map((run) => run.result.failing),
    [[], [], []],
  );
  assert.ok(
    runs[1].started.slice(0, 40).some((key) => key.startsWith("LON/")),
    "not retried early",
  );
});

test("each finished origin-month is slimmed before its receipt; a slimming failure fails only that month", async () => {
  async function run(slimFails) {
    const calls = [];
    const result = await runSlot({
      slot,
      token: "fixture",
      now: () => Date.parse(slot) + 60_000,
      rpc: async (name, ...args) => {
        calls.push([name, ...args]);
        if (name === "slim" && slimFails && args[0] === "LON")
          throw Error("slim failed");
        return {
          claim: "claimed",
          context: empty,
          storage: { used_bytes: "1", limit_bytes: "1024" },
          slim: { rows: 0, kept: 0, deleted: 0 },
        }[name];
      },
      work: async () => {},
    });
    return { calls, result };
  }
  const { calls, result } = await run(false);
  assert.equal(result.outcome, "complete");
  const months = calls.filter(([name, o]) => name === "group" && o !== "PRN");
  assert.equal(months.length, 2 * collectorOrigins.length);
  // The weekly PRN panel is not a collected origin: never slimmed.
  assert.ok(!calls.some(([name, o]) => name === "slim" && o === "PRN"));
  for (const [, origin, month, ok] of months) {
    assert.equal(ok, true);
    const slim = calls.findIndex(
      ([name, o, m]) => name === "slim" && o === origin && m === month,
    );
    const receipt = calls.findIndex(
      ([name, o, m]) => name === "group" && o === origin && m === month,
    );
    assert.ok(
      slim >= 0 && slim < receipt,
      origin + "/" + month + " not slimmed first",
    );
    assert.deepEqual(calls[slim].slice(3), [
      originAirports(origin),
      originNights(origin),
    ]);
  }
  const failed = await run(true);
  assert.equal(failed.result.outcome, "failed");
  const london = failed.calls.filter(
    ([name, o]) => name === "group" && o === "LON",
  );
  assert.ok(london.length > 0 && london.every(([, , , ok]) => ok === false));
  const others = failed.calls.filter(
    ([name, o]) => name === "group" && o !== "LON",
  );
  assert.ok(others.length > 0 && others.every(([, , , ok]) => ok === true));
});

test("the job's time limit covers the start budget and stays inside the four-hour slot window", async () => {
  const { readFileSync } = await import("node:fs");
  const yml = readFileSync(
    new URL("./.github/workflows/collect.yml", import.meta.url),
    "utf8",
  );
  const minutes = Number(/timeout-minutes:\s*(\d+)/.exec(yml)?.[1]);
  assert.ok(minutes * 60_000 >= START_BUDGET_MS + 15 * 60_000, "too short");
  assert.ok(minutes < 240, "outlives the slot window");
});
