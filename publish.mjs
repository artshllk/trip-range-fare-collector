import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  addDays,
  displayableObservation,
  referenceCalendarDate,
} from "./format.mjs";
import {
  budgetLeft,
  fullyCounted,
  RECEIPT_SEARCH,
  validateFxData,
} from "./publication-rules.mjs";

const FEED = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const DAY = 86400000;
const validateFx = (fx) =>
  validateFxData({ schemaVersion: 1, records: [fx] }).records[0];
const stamp = (time) => new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");

// The feed is authoritative for exchange rates. An unavailable or regressed
// feed retains the previous dates and ordinary per-currency expiry rules.
export function exchangeRates(previous, xml, now) {
  validateFx(previous);
  const date = xml.match(/\btime=['"](\d{4}-\d{2}-\d{2})['"]/)?.[1];
  if (!date || date < previous.sourceDate || date > stamp(now).slice(0, 10))
    throw Error("invalid-reference-date");
  const rates = previous.rates.map(({ currency }) => {
    if (currency === "EUR") return { currency, perEuro: "1" };
    const number = xml.match(
      new RegExp(
        "currency=['\"]" + currency + "['\"]\\s+rate=['\"]([0-9.]+)['\"]",
      ),
    )?.[1];
    if (!number || !/^(?:0|[1-9]\d{0,6})(?:\.\d{1,8})?$/.test(number))
      throw Error("invalid-reference-rate");
    return { currency, perEuro: number };
  });
  if (
    date === previous.sourceDate &&
    rates.every((r, i) => r.perEuro === previous.rates[i].perEuro)
  )
    return previous;
  return validateFx({
    ...previous,
    sourceDate: date,
    checkedAt: stamp(now),
    reviewAfter: stamp(Date.parse(date + "T00:00:00Z") + 30 * DAY),
    rates,
  });
}

export function chooseReceipt(context, fx) {
  const now = Date.parse(context.at);
  const today = referenceCalendarDate(new Date(now));
  const { people, nights, budgetCents, hotelClass } = RECEIPT_SEARCH;
  for (const group of context.candidates) {
    let best;
    for (const [
      city,
      airport,
      from,
      departure,
      fareCents,
      observedAt,
    ] of group.rows) {
      // The homepage shows the receipt only while /plan would list its fare.
      if (
        !displayableObservation(observedAt, now) ||
        departure <= today ||
        !Number.isSafeInteger(fareCents) ||
        fareCents <= 0 ||
        !context.names[city]
      )
        continue;
      const returning = addDays(departure, nights);
      const example = {
        originAirport: from ?? group.origin,
        city,
        cityName: context.names[city],
        airport,
        departure,
        returning,
        fareCents,
        observedAt,
        people,
        nights,
        budgetCents,
        hotelClass,
      };
      const left = budgetLeft({
        budgetCents,
        fareCents,
        people,
        flightObservedAt: observedAt,
        city,
        arrivalAirport: airport,
        checkIn: departure,
        checkOut: returning,
        hotelClass,
        cityTaxes: context.taxes,
        transfers: context.transfers,
        fx,
        now,
      });
      if (
        fullyCounted(left) &&
        (!best ||
          fareCents < best.example.fareCents ||
          (fareCents === best.example.fareCents &&
            departure < best.example.departure))
      )
        best = { example, left };
    }
    if (best) return best;
  }
  return null;
}

function database(statement) {
  const db = new URL(process.env.PUBLISHER_DATABASE_URL);
  if (
    !["postgres:", "postgresql:"].includes(db.protocol) ||
    !db.hostname.endsWith(".neon.tech")
  )
    throw Error("invalid-storage");
  const p = spawnSync(
    "psql",
    ["-X", "-qAt", "--no-password", "-v", "ON_ERROR_STOP=1"],
    {
      env: {
        PATH: process.env.PATH,
        PGHOST: db.hostname,
        PGPORT: db.port || "5432",
        PGUSER: decodeURIComponent(db.username),
        PGDATABASE: decodeURIComponent(db.pathname.slice(1)),
        PGPASSWORD: decodeURIComponent(db.password),
        PGCONNECT_TIMEOUT: "15",
        PGSSLMODE: "verify-full",
        PGSSLROOTCERT: "/etc/ssl/certs/ca-certificates.crt",
      },
      input: "set statement_timeout=120000;\n" + statement,
      encoding: "utf8",
      timeout: 145000,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (p.status !== 0) throw Error("publication-storage-unavailable");
  return p.stdout.trim();
}

// Only base64 characters go into psql's private stdin. Process arguments, the
// runner environment and public logs never contain a candidate fare or receipt.
function parameter(value) {
  const data = Buffer.from(JSON.stringify(value), "utf8").toString("base64");
  return "convert_from(decode('" + data + "','base64'),'UTF8')::jsonb";
}
async function main() {
  const raw = database("select public.fare_publication_begin();");
  if (!raw) {
    console.log("Publication current");
    return;
  }
  const context = JSON.parse(raw);
  let fx = validateFx(context.fx);
  try {
    const response = await fetch(FEED, {
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    if (!response.ok) throw Error("ecb-unavailable");
    fx = exchangeRates(fx, await response.text(), Date.now());
  } catch {
    console.log("Exchange rate update deferred");
  }
  const receipt = chooseReceipt(context, fx);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(context.at))
    throw Error("invalid-generation");
  const count = database(
    "select public.fare_publication_finish('" +
      context.at +
      "'::timestamptz," +
      parameter(receipt) +
      "," +
      parameter(fx) +
      ");",
  );
  if (!/^[1-9]\d{0,2}$/.test(count)) throw Error("invalid-file-count");
  console.log("Publication complete; files=" + count);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error("Publication failed");
    process.exitCode = 1;
  });
