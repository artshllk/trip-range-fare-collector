import assert from "node:assert/strict";
import test from "node:test";
import { chooseReceipt, exchangeRates } from "./publish.mjs";
const at = "2030-07-01T12:00:00.000Z";
const names = { XXX: "Example City" };
const row = [
  "XXX",
  "XYZ",
  "AAA",
  "2030-07-10",
  10000,
  "2030-07-01T11:00:00.000Z",
];
const source = {
  publisher: "Example City",
  title: "Synthetic rate record",
  url: "https://example.org/example",
  retrievedAt: "2030-06-28",
  quote: "Synthetic test record.",
  language: "en",
};
const validity = {
  effectiveFrom: "2030-01-01",
  reviewBy: "2030-08-01",
  source,
};
const context = {
  at,
  names,
  candidates: [{ origin: "AAA", rows: [row] }],
  taxes: [
    {
      city: "XXX",
      name: "Example City",
      status: "none",
      scope: "All accommodation",
      ...validity,
    },
  ],
  transfers: [
    {
      airport: "XYZ",
      city: "XXX",
      route: "Example bus",
      oneWayAdult: 100,
      currency: "EUR",
      ...validity,
    },
  ],
};
test("one eligible fare with complete costs can supply the receipt", () => {
  const picked = chooseReceipt(context, undefined);
  assert.equal(picked?.example.fareCents, 10000);
  assert.equal(picked?.example.returning, "2030-07-13");
  assert.equal(picked?.left.unknown.length, 0);
});
test("unknown costs cannot produce a home receipt", () =>
  assert.equal(chooseReceipt({ ...context, taxes: [] }, undefined), null));
test("a fare at its deadline (96 hours) cannot produce a home receipt", () => {
  const candidates = [
    { origin: "AAA", rows: [[...row.slice(0, 5), "2030-06-27T12:00:00.000Z"]] },
  ];
  assert.equal(chooseReceipt({ ...context, candidates }, undefined), null);
  // 48 hours old is still listed (owner decision, 10 December 2026).
  const older = [
    { origin: "AAA", rows: [[...row.slice(0, 5), "2030-06-29T12:00:00.000Z"]] },
  ];
  assert.equal(
    chooseReceipt({ ...context, candidates: older }, undefined)?.example
      .observedAt,
    "2030-06-29T12:00:00.000Z",
  );
});
const currencies = [
  "EUR",
  "GBP",
  "USD",
  "CHF",
  "JPY",
  "DKK",
  "TRY",
  "CZK",
  "HUF",
  "SEK",
  "PLN",
];
const fx = {
  id: "ecb-reference",
  source: "ecb",
  sourceUrl:
    "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html",
  sourceDate: "2030-06-28",
  checkedAt: "2030-06-28T18:00:00Z",
  reviewAfter: "2030-07-28T00:00:00Z",
  reviewStatus: "reviewed",
  baseCurrency: "EUR",
  rates: currencies.map((currency) => ({ currency, perEuro: "1" })),
};
const xml = (date, value) =>
  "<Cube time='" +
  date +
  "'>" +
  currencies
    .slice(1)
    .map((c) => "<Cube currency='" + c + "' rate='" + value + "'/>")
    .join("") +
  "</Cube>";
test("an unchanged ECB feed preserves the observation and review dates", () =>
  assert.deepEqual(
    exchangeRates(fx, xml(fx.sourceDate, "1"), Date.parse(at)),
    fx,
  ));
test("an updated ECB feed has its own source date and expiry", () => {
  const revised = exchangeRates(fx, xml("2030-07-01", "2"), Date.parse(at));
  assert.equal(revised.sourceDate, "2030-07-01");
  assert.equal(revised.reviewAfter, "2030-07-31T00:00:00Z");
  assert.equal(revised.rates[1].perEuro, "2");
});
test("a malformed, future or regressed exchange feed cannot replace validated data", () => {
  for (const body of [
    "",
    xml("2030-07-02", "2"),
    xml("2030-06-27", "2"),
    xml("2030-07-01", "-1"),
  ])
    assert.throws(() => exchangeRates(fx, body, Date.parse(at)));
});
