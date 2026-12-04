import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGroups,
  collectGroup,
  pageKey,
  parsePage,
  storageAllows,
} from "./collection.mjs";
import {
  createProvider,
  exactUrl,
  latestUrl,
  cooldownSeconds,
} from "./provider.mjs";
import { slotFor } from "./slot.mjs";
import {
  studyDay,
  studyDestinations,
  studyOrigins,
  studyRoute,
} from "./study.mjs";
import { runSlot } from "./worker.mjs";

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
const empty = { pages: [], groups: [], prn: [] };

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
  assert.ok(!storageAllows({ used_bytes: "0", limit_bytes: null }));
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
    work: async () => assert.fail(),
  });
  assert.equal(result.outcome, "stopped");
  assert.ok(result.storageStops >= 8);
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
  const cutoff = now() - 48 * 60 * 60 * 1000;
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
