// Generated from the reviewed fare normalization and collection rules.
// src/domain/fare-display.ts
var FARE_DISPLAY_MS = 96 * 60 * 60 * 1e3;
var FARE_AGEING_MS = 48 * 60 * 60 * 1e3;
function displayableObservation(observedAt, now) {
  const seen = Date.parse(observedAt);
  return Number.isFinite(seen) && seen <= now && now < seen + FARE_DISPLAY_MS;
}

// src/domain/money/currency.ts
var currencyMetadata = {
  EUR: { symbol: "\u20AC", minorUnits: 2 },
  GBP: { symbol: "\xA3", minorUnits: 2 },
  USD: { symbol: "$", minorUnits: 2 },
  CHF: { symbol: "CHF", minorUnits: 2 }
};
var supportedCurrencies = Object.keys(
  currencyMetadata
);
function isCurrency(value) {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(currencyMetadata, value);
}

// src/domain/dates.ts
function nextMonth(month2) {
  const day = month2 + "-01";
  if (!isCalendarDate(day)) throw new RangeError("Invalid calendar date");
  const date = /* @__PURE__ */ new Date(day + "T12:00Z");
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}
function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = /* @__PURE__ */ new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
function addDays(value, days) {
  if (!isCalendarDate(value) || !Number.isInteger(days))
    throw new RangeError("Invalid calendar date");
  const date = /* @__PURE__ */ new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function nightsBetween(start, end) {
  if (!isCalendarDate(start) || !isCalendarDate(end))
    throw new RangeError("Invalid calendar date");
  return Math.round(
    (Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 864e5
  );
}
function referenceCalendarDate(now) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

// src/domain/fare-evidence.ts
var MAX_FARE_AGE_MS = 7 * 24 * 36e5;
function observationTimestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
    value
  ) || !isCalendarDate(value.slice(0, 10)))
    return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
function providerFoundAt(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(value))
    return observationTimestamp(`${value}Z`);
  return observationTimestamp(value);
}

// src/domain/fare-store.ts
var FARE_ENDPOINTS = {
  pricesForDates: "aviasales/v3/prices_for_dates",
  latestPrices: "aviasales/v3/get_latest_prices",
  nearestPlaces: "v2/prices/nearest-places-matrix"
};
var iata = (v) => typeof v === "string" && /^[A-Z]{3}$/.test(v);
var isoTime = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
var month = (v) => v && /^\d{4}-\d{2}/.test(v) ? v.slice(0, 7) : null;
var smallInt = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 100 ? v : null;
var text = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max ? v : null;
var cabin = (v) => v === 0 ? "economy" : v === 1 ? "business" : v === 2 ? "first" : null;
function linkSearchDate(link) {
  if (typeof link !== "string") return null;
  const m = /[?&]search_date=(\d{2})(\d{2})(\d{4})(?:&|$)/.exec(link);
  if (!m) return null;
  const date = `${m[3]}-${m[2]}-${m[1]}`;
  return Number.isFinite(Date.parse(`${date}T00:00:00Z`)) && (/* @__PURE__ */ new Date(`${date}T00:00:00Z`)).toISOString().startsWith(date) ? date : null;
}
function endpointOf(path) {
  return Object.values(FARE_ENDPOINTS).find((e) => path.endsWith(`/${e}`));
}
function parseFareFetch(url, body, fetchedAt, httpDate) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  const endpoint = endpointOf(parsed.pathname);
  const q = parsed.searchParams;
  const origin = q.get("origin");
  if (!endpoint || !iata(origin) || !body || typeof body !== "object") return;
  const b = body;
  const rows = endpoint === FARE_ENDPOINTS.nearestPlaces ? b.prices : b.data;
  const stated = b.currency === "" && Array.isArray(rows) && rows.length === 0 ? void 0 : b.currency;
  const currency = String(stated ?? q.get("currency") ?? "").toUpperCase();
  if (!Array.isArray(rows) || !isCurrency(currency)) return;
  const scale = 10 ** currencyMetadata[currency].minorUnits;
  const observations = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row;
    const departure = endpoint === FARE_ENDPOINTS.pricesForDates ? r.departure_at : r.depart_date;
    const ret = endpoint === FARE_ENDPOINTS.pricesForDates ? r.return_at : r.return_date;
    const price = endpoint === FARE_ENDPOINTS.latestPrices ? r.value : r.price;
    const rowOrigin = endpoint === FARE_ENDPOINTS.nearestPlaces ? r.origin : origin;
    if (!iata(rowOrigin) || !iata(r.destination) || !isoTime(departure) || typeof price !== "number" || !Number.isFinite(price) || price <= 0)
      continue;
    observations.push({
      endpoint,
      fetchedAt,
      fareObservedAt: endpoint === FARE_ENDPOINTS.pricesForDates ? null : providerFoundAt(r.found_at),
      actual: typeof r.actual === "boolean" ? r.actual : null,
      providerLinkSearchDate: linkSearchDate(r.link),
      origin: rowOrigin,
      originAirport: iata(r.origin_airport) ? r.origin_airport : null,
      destination: r.destination,
      destinationAirport: iata(r.destination_airport) ? r.destination_airport : null,
      departureAt: new Date(departure).toISOString(),
      returnAt: isoTime(ret) ? new Date(ret).toISOString() : null,
      departureDate: departure.slice(0, 10),
      returnDate: isoTime(ret) ? ret.slice(0, 10) : null,
      cabin: cabin(r.trip_class),
      travellers: 1,
      priceMinor: Math.round(price * scale),
      currency,
      transfers: smallInt(r.transfers ?? r.number_of_changes),
      returnTransfers: smallInt(r.return_transfers),
      airline: text(r.airline ?? r.main_airline, 3),
      gate: text(r.gate, 80)
    });
  }
  const destination = q.get("destination");
  return {
    fetch: {
      fetchedAt,
      httpDate,
      endpoint,
      origin,
      destination: iata(destination) ? destination : null,
      departureMonth: month(
        q.get("departure_at") ?? q.get("beginning_of_period") ?? q.get("depart_date")
      ),
      returnMonth: month(q.get("return_at") ?? q.get("return_date")),
      currency,
      market: text(q.get("market"), 8),
      rawPayload: body
    },
    observations
  };
}

// src/config/fare-warm.json
var fare_warm_default = {
  origins: [
    {
      code: "TIA",
      currency: "EUR",
      nights: [2, 3]
    },
    {
      code: "LON",
      currency: "EUR",
      airports: [
        "LHR",
        "LGW",
        "STN",
        "LTN",
        "LCY",
        "SEN"
      ],
      nights: [2, 3, 7]
    },
    {
      code: "BCN",
      currency: "EUR",
      nights: [2, 3]
    },
    {
      code: "WAW",
      currency: "EUR",
      airports: [
        "WAW",
        "WMI"
      ],
      nights: [2, 3, 7]
    },
    {
      code: "IST",
      currency: "EUR",
      airports: [
        "IST",
        "SAW"
      ],
      nights: [2, 3, 7]
    },
    {
      code: "MIL",
      currency: "EUR",
      airports: [
        "MXP",
        "LIN",
        "BGY"
      ],
      nights: [2, 3, 7]
    },
    {
      code: "PAR",
      currency: "EUR",
      airports: [
        "CDG",
        "ORY",
        "BVA"
      ],
      nights: [2, 3, 7]
    },
    {
      code: "VIE",
      currency: "EUR",
      airports: [
        "VIE"
      ],
      nights: [2, 3, 7]
    },
    {
      code: "BUD",
      currency: "EUR",
      airports: [
        "BUD"
      ],
      nights: [2, 3, 7]
    },
    {
      code: "ROM",
      currency: "EUR",
      airports: [
        "FCO",
        "CIA"
      ],
      nights: [2, 3, 7]
    },
    {
      code: "AUH",
      currency: "EUR",
      airports: [
        "AUH"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "AMS",
      currency: "EUR",
      airports: [
        "AMS"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "ANK",
      currency: "EUR",
      airports: [
        "ESB"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "ATH",
      currency: "EUR",
      airports: [
        "ATH"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "BEG",
      currency: "EUR",
      airports: [
        "BEG"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "BER",
      currency: "EUR",
      airports: [
        "BER"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "BHX",
      currency: "EUR",
      airports: [
        "BHX"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "BRU",
      currency: "EUR",
      airports: [
        "BRU",
        "CRL"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "BUH",
      currency: "EUR",
      airports: [
        "OTP",
        "BBU"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "CAI",
      currency: "EUR",
      airports: [
        "CAI",
        "SPX",
        "CCE"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "CMN",
      currency: "EUR",
      airports: [
        "CMN"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "CPH",
      currency: "EUR",
      airports: [
        "CPH"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "DOH",
      currency: "EUR",
      airports: [
        "DOH"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "DXB",
      currency: "EUR",
      airports: [
        "DXB",
        "DWC"
      ],
      nights: [2, 3],
      wave: 2,
      neighbours: [
        "SHJ"
      ]
    },
    {
      code: "DUB",
      currency: "EUR",
      airports: [
        "DUB"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "DUS",
      currency: "EUR",
      airports: [
        "DUS",
        "NRN"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "EDI",
      currency: "EUR",
      airports: [
        "EDI"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "FRA",
      currency: "EUR",
      airports: [
        "FRA",
        "HHN"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "GVA",
      currency: "EUR",
      airports: [
        "GVA"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "HAM",
      currency: "EUR",
      airports: [
        "HAM",
        "LBC"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "HEL",
      currency: "EUR",
      airports: [
        "HEL"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "IZM",
      currency: "EUR",
      airports: [
        "ADB"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "JED",
      currency: "EUR",
      airports: [
        "JED"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "KRK",
      currency: "EUR",
      airports: [
        "KRK"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "LIS",
      currency: "EUR",
      airports: [
        "LIS"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "MAD",
      currency: "EUR",
      airports: [
        "MAD"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "MAN",
      currency: "EUR",
      airports: [
        "MAN"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "MUC",
      currency: "EUR",
      airports: [
        "MUC"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "NAP",
      currency: "EUR",
      airports: [
        "NAP"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "NCE",
      currency: "EUR",
      airports: [
        "NCE"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "OSL",
      currency: "EUR",
      airports: [
        "OSL",
        "TRF"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "OPO",
      currency: "EUR",
      airports: [
        "OPO"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "PRG",
      currency: "EUR",
      airports: [
        "PRG"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "RUH",
      currency: "EUR",
      airports: [
        "RUH"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "SOF",
      currency: "EUR",
      airports: [
        "SOF"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "STO",
      currency: "EUR",
      airports: [
        "ARN",
        "BMA",
        "NYO",
        "VST"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "TLV",
      currency: "EUR",
      airports: [
        "TLV"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "VLC",
      currency: "EUR",
      airports: [
        "VLC"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "VCE",
      currency: "EUR",
      airports: [
        "VCE",
        "TSF"
      ],
      nights: [2, 3],
      wave: 2
    },
    {
      code: "ZRH",
      currency: "EUR",
      airports: [
        "ZRH"
      ],
      nights: [2, 3],
      wave: 2
    }
  ],
  refreshHours: 24,
  graceHours: 4,
  prishtinaAnchor: "2026-11-16"
};

// src/domain/fare-refresh.ts
var collectorOrigins = fare_warm_default.origins.map(
  (o) => o.code
);
function originAirports(origin) {
  const entry = fare_warm_default.origins.find((o) => o.code === origin);
  return entry?.airports?.length ? entry.airports : [origin];
}
function originWave(origin) {
  const entry = fare_warm_default.origins.find((o) => o.code === origin);
  return entry?.wave ?? 1;
}
function originNights(origin) {
  const entry = fare_warm_default.origins.find((o) => o.code === origin);
  return entry?.nights?.length ? entry.nights : [2];
}
var MAX_TICKET_CENTS = 12e4;
function storableRow(row, origin) {
  if (!row.returnDate || row.currency !== "EUR") return false;
  let nights;
  try {
    nights = nightsBetween(row.departureDate, row.returnDate);
  } catch {
    return false;
  }
  if (!originNights(origin).includes(nights)) return false;
  return Number.isSafeInteger(row.priceMinor) && row.priceMinor > 0 && row.priceMinor <= MAX_TICKET_CENTS;
}
var wrongOriginLimit = 10;
function splitWrongOrigin(rows, origin) {
  const kept = [];
  const wrong = {};
  const neighbours = fare_warm_default.origins.find(
    (o) => o.code === origin
  )?.neighbours;
  for (const row of rows) {
    const r = row;
    if (r && typeof r === "object" && r.origin && r.origin !== origin) {
      if (neighbours?.includes(String(r.origin))) continue;
      const key = String(r.origin) + (r.origin_airport ? "/" + String(r.origin_airport) : "");
      wrong[key] = (wrong[key] ?? 0) + 1;
    } else kept.push(row);
  }
  return { kept, wrong };
}
function monthDays(month2, today) {
  const dates = [];
  for (let day = month2 + "-01"; day < nextMonth(month2) + "-01"; day = addDays(day, 1)) {
    if (day >= today) dates.push(day);
  }
  return dates;
}
function reassessment(today) {
  const days = nightsBetween(fare_warm_default.prishtinaAnchor, today);
  const cohort = addDays(fare_warm_default.prishtinaAnchor, Math.floor(days / 14) * 14);
  const week = addDays(cohort, days % 14 < 7 ? 0 : 7);
  const dates = [];
  for (let i = 28; i <= 56 && dates.length < 4; i++) {
    const date = addDays(cohort, i);
    if ((/* @__PURE__ */ new Date(date + "T12:00Z")).getUTCDay() !== 5) continue;
    const md = date.slice(5);
    if (md >= "12-20" || md <= "01-04") continue;
    dates.push(date);
  }
  return { week, cohort, dates };
}
export {
  MAX_TICKET_CENTS,
  addDays,
  collectorOrigins,
  displayableObservation,
  isCalendarDate,
  monthDays,
  nextMonth,
  originAirports,
  originNights,
  originWave,
  parseFareFetch,
  reassessment,
  referenceCalendarDate,
  splitWrongOrigin,
  storableRow,
  wrongOriginLimit
};
