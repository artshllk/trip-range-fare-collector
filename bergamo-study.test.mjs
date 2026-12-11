import assert from "node:assert/strict";
import test from "node:test";
import { addDays } from "./format.mjs";
import {
  bergamoDeparture,
  bergamoPairs,
  bergamoRoute,
} from "./bergamo-study.mjs";
import { runSlot } from "./worker.mjs";

const slot = "2026-12-12T16:17:00.000Z",
  departure = "2026-12-19";
const now = () => Date.parse(slot);
const stamped = {
  origin: "MIL",
  destination: "ZRH",
  origin_airport: "BGY",
  destination_airport: "ZRH",
  depart_date: departure,
  return_date: addDays(departure, 2),
  found_at: "2026-12-12T16:00:00Z",
  value: 110,
  actual: true,
  trip_class: 0,
};
const city = {
  ...stamped,
  origin_airport: undefined,
  destination_airport: undefined,
};
async function measure(
  answer,
  {
    admit = () => true,
    origin = "BGY",
    destination = "ZRH",
    claim = true,
    repeatPages = false,
  } = {},
) {
  const urls = [];
  let record, error;
  const rpc = async (name, ...args) => {
    if (name === "study_route") return claim;
    if (name === "study_admit") return admit(urls.length);
    if (name === "study_record") {
      assert.deepEqual(args.slice(0, 3), [origin, destination, departure]);
      record = args[3];
      return;
    }
    assert.fail(name);
  };
  await bergamoRoute(origin, destination, departure, {
    rpc,
    now,
    provider: {
      read: async (url) => {
        urls.push(new URL(url));
        const data =
          url.searchParams.get("page") === "2" && !repeatPages
            ? []
            : await answer(url);
        return {
          body: Array.isArray(data)
            ? { success: true, currency: "EUR", data }
            : data,
        };
      },
    },
  }).catch((e) => {
    if (e.message !== "airport-study-read-failed") throw e;
    error = e.message;
  });
  return { urls, record, error };
}
test("Bergamo runs in its own seven PM slots, bounded by the publication horizon", () => {
  assert.equal(bergamoPairs.length, 6);
  assert.equal(new Set(bergamoPairs.map((pair) => pair.join("/"))).size, 6);
  for (let day = 0; day < 7; day++) {
    const date = addDays("2026-12-12", day);
    assert.equal(
      bergamoDeparture(date + "T16:17:00.000Z", "2026-12-12", "2026-12-05"),
      addDays(date, [7, 10, 14, 17, 21, 24, 28][day]),
    );
  }
  for (const [when, start, turkey] of [
    [slot, undefined, "2026-12-05"],
    [slot, "2026-12-12", undefined],
    [slot, "2026-12-11", "2026-12-05"],
    [slot, "2026-12-12", "2026-02-30"],
    [slot.replace("T16", "T04"), "2026-12-12", "2026-12-05"],
    ["2026-12-19T16:17:00Z", "2026-12-12", "2026-12-05"],
  ])
    assert.equal(bergamoDeparture(when, start, turkey), undefined);
});
test("screen distinguishes city-only, wrong airports and no matching rows without claiming any tested duration", async () => {
  for (const [data, screen] of [
    [[city], "city-only"],
    [[{ ...stamped, origin_airport: "MXP" }], "other-airports"],
    [[{ ...stamped, origin: "LON" }], "no-matching-rows"],
    [[], "no-matching-rows"],
  ]) {
    const { urls, record } = await measure(() => data);
    assert.equal(urls.length, 1);
    assert.equal(record.screen, screen);
    assert.equal(record.cells.length, 14);
    assert.ok(record.cells.every((c) => !c.observed && !c.complete));
  }
  const duplicate = await measure(() => assert.fail(), { claim: false });
  assert.equal(duplicate.urls.length, 0);
  assert.equal(duplicate.record, undefined);
});
test("every measured duration checks physical airports, exact dates, current one-adult EUR and age on the same observation", async () => {
  const { urls, record } = await measure((url) => {
    if (url.searchParams.get("period_type") === "month") return [stamped];
    const n = Number(url.searchParams.get("trip_duration"));
    const row = { ...stamped, return_date: addDays(departure, n) };
    return [
      { ...row, origin_airport: "MXP" },
      { ...row, depart_date: addDays(departure, 1) },
      { ...row, trip_class: 1 },
      { ...row, actual: false },
      { ...row, found_at: new Date(now() + 1).toISOString() },
      { ...row, found_at: new Date(now() - 96 * 3600000).toISOString() },
      { ...row, value: 0 },
      { ...row, origin_airport: undefined },
      ...(n === 14
        ? [
            {
              ...row,
              found_at: new Date(now() - 96 * 3600000 + 1).toISOString(),
            },
          ]
        : []),
    ];
  });
  assert.equal(urls.length, 28);
  assert.equal(record.screen, "exact-pair");
  assert.ok(record.cells.every((c) => c.complete));
  assert.deepEqual(
    record.cells.filter((c) => c.observed).map((c) => c.nights),
    [14],
  );
  for (const url of urls) {
    assert.equal(url.searchParams.get("market"), "us");
    assert.equal(url.searchParams.get("origin"), "BGY");
    assert.equal(url.searchParams.get("destination"), "ZRH");
    assert.equal(url.searchParams.get("one_way"), "false");
  }
  assert.ok(
    urls
      .slice(1)
      .every((u) => u.searchParams.get("beginning_of_period") === departure),
  );
  assert.ok(
    record.cells.every(
      (c) => Object.keys(c).sort().join(",") === "complete,nights,observed",
    ),
  );
});
test("reverse Basel direction accepts EAP city metadata and refuses the French airport code and the reverse fare", async () => {
  const reverse = {
    ...stamped,
    origin: "EAP",
    destination: "MIL",
    origin_airport: "BSL",
    destination_airport: "BGY",
  };
  const { record, urls } = await measure(
    (url) =>
      url.searchParams.get("period_type") === "month"
        ? [reverse]
        : [
            stamped,
            { ...reverse, origin_airport: "MLH" },
            ...(url.searchParams.get("trip_duration") === "2" ? [reverse] : []),
          ],
    { origin: "BSL", destination: "BGY" },
  );
  assert.equal(urls[0].searchParams.get("origin"), "BSL");
  assert.deepEqual(
    record.cells.filter((c) => c.observed).map((c) => c.nights),
    [2],
  );
});
test("stopped, invalid, truncated and unattempted requests remain unknown and every attempted page is counted", async () => {
  const capped = await measure(() => Array(1000).fill(city), {
    repeatPages: true,
  });
  assert.equal(capped.urls.length, 2);
  assert.equal(capped.record.screen, "incomplete");
  const stopped = await measure(() => [stamped], {
    admit: (count) => count < 3,
  });
  assert.equal(stopped.urls.length, 3);
  assert.equal(stopped.record.cells.filter((c) => c.complete).length, 1);
  const failed = await measure((url) => {
    if (url.searchParams.get("trip_duration") === "2")
      throw Error("provider-quota");
    return [stamped];
  });
  assert.equal(failed.error, "airport-study-read-failed");
  assert.equal(failed.urls.length, 4);
  assert.equal(failed.record.cells.filter((c) => c.complete).length, 1);
  const overload = await measure(
    (url) =>
      Array(1000).fill(url.searchParams.has("trip_duration") ? city : stamped),
    { repeatPages: true },
  );
  assert.equal(overload.urls.length, 29);
  assert.equal(overload.record.cells.filter((c) => c.complete).length, 0);
  const bad = await measure(() => ({
    success: true,
    currency: "USD",
    data: [stamped],
  }));
  assert.equal(bad.error, "airport-study-read-failed");
  assert.equal(bad.record.screen, "incomplete");
});
test("normal PM worker measures six directions after collection, disabled and incomplete production slots leave the pilot idle", async () => {
  async function run(start, allowed = true, turkey = "2026-12-05") {
    const pairs = [],
      records = [];
    let reads = 0;
    const result = await runSlot({
      slot,
      token: "fixture",
      studyStart: turkey,
      bergamoStart: start,
      now,
      rpc: async (name, ...args) => {
        if (name === "claim") return "claimed";
        if (name === "context") return { groups: [], pages: [], prn: [], last: {}, failed: {} };
        if (name === "storage")
          return { used_bytes: allowed ? "10" : "100", limit_bytes: "100" };
        if (name === "study_route") {
          pairs.push(args);
          return true;
        }
        if (name === "study_admit") return true;
        if (name === "study_record") records.push(args);
        return true;
      },
      work: async () => {},
      makeProvider: () => ({
        read: async () => {
          reads++;
          return { body: { success: true, data: [], currency: "EUR" } };
        },
        stop: () => {},
        metrics: {},
      }),
    });
    return { pairs, records, reads, result };
  }
  const active = await run("2026-12-12");
  assert.equal(active.result.outcome, "complete");
  assert.deepEqual(active.pairs.sort(), [...bergamoPairs].sort());
  assert.equal(active.records.length, 6);
  assert.equal(active.reads, 6);
  assert.equal((await run(undefined)).reads, 0);
  assert.equal((await run("2026-12-12", false)).reads, 0);
  // An overlapping proposed start cannot displace the normal Turkey panel.
  const turkey = await run("2026-12-12", true, "2026-12-12");
  assert.equal(turkey.pairs.length, 78);
  assert.ok(turkey.pairs.every((p) => !p.includes("BGY")));
});
