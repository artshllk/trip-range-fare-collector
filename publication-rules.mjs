// Generated from the site's receipt and currency rules.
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
function money(cents, currency = "EUR") {
  if (!isCurrency(currency) || !Number.isSafeInteger(cents) || cents < 0)
    throw new RangeError("Invalid money amount or currency");
  return { cents, currency };
}
function assertCurrency(amount, currency) {
  money(amount.cents, amount.currency);
  if (amount.currency !== currency) throw new RangeError("Currency mismatch");
}

// src/domain/money/planning-rates.ts
var planningCostPolicy = {
  EUR: {
    stayTwoNights: 18e3,
    roadVehicle: 6e3,
    baggage: 3e3,
    carDay: 3500,
    localPerson: 500,
    arrivalTransport: 3e3,
    foodPersonDay: 1200,
    activityPersonNight: 500,
    minimumReserve: 2e3,
    rankingBand: 5e3
  },
  GBP: {
    stayTwoNights: 16e3,
    roadVehicle: 5500,
    baggage: 2500,
    carDay: 4e3,
    localPerson: 600,
    arrivalTransport: 2500,
    foodPersonDay: 1800,
    activityPersonNight: 800,
    minimumReserve: 2500,
    rankingBand: 5e3
  },
  USD: {
    stayTwoNights: 24e3,
    roadVehicle: 8500,
    baggage: 4500,
    carDay: 5500,
    localPerson: 900,
    arrivalTransport: 4500,
    foodPersonDay: 2500,
    activityPersonNight: 1200,
    minimumReserve: 3500,
    rankingBand: 7500
  },
  CHF: {
    stayTwoNights: 26e3,
    roadVehicle: 9e3,
    baggage: 4e3,
    carDay: 6e3,
    localPerson: 800,
    arrivalTransport: 4e3,
    foodPersonDay: 2500,
    activityPersonNight: 1e3,
    minimumReserve: 3e3,
    rankingBand: 6e3
  }
};

// src/domain/budget.ts
var reserveDivisor = BigInt(10);
function safetyBufferFor(spend) {
  assertCurrency(spend, spend.currency);
  const percentage = (BigInt(spend.cents) + reserveDivisor - BigInt(1)) / reserveDivisor;
  return money(
    Math.max(
      planningCostPolicy[spend.currency].minimumReserve,
      Number(percentage)
    ),
    spend.currency
  );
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

// src/domain/dates.ts
function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = /* @__PURE__ */ new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

// src/domain/fare-refresh.ts
var collectorOrigins = fare_warm_default.origins.map(
  (o) => o.code
);

// src/domain/party.ts
var MIN_PARTY = 1;
var MAX_PARTY = 6;
var PEOPLE_PER_ROOM = 2;
var words = ["", "one", "two", "three", "four", "five", "six"];
function partyWord(people) {
  return words[people] ?? String(people);
}
function peopleLabel(people) {
  return `${partyWord(people)} ${people === 1 ? "person" : "people"}`;
}
function roomsLabel(rooms) {
  return `${partyWord(rooms)} ${rooms === 1 ? "room" : "rooms"}`;
}
function roomsFor(people) {
  return Math.ceil(people / PEOPLE_PER_ROOM);
}
function roomOccupancy(people) {
  return Array.from(
    { length: roomsFor(people) },
    (_, i) => Math.min(PEOPLE_PER_ROOM, people - i * PEOPLE_PER_ROOM)
  );
}

// src/domain/places/validation.ts
var keys = (v, allowed) => Object.keys(v).every((key) => allowed.includes(key));
var COUNTRY_CODES = new Set(
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW".split(
    " "
  )
);
var object = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// src/domain/money/fx.ts
var evidenceMinorUnits = {
  EUR: 2,
  GBP: 2,
  USD: 2,
  CHF: 2,
  JPY: 0,
  DKK: 2,
  TRY: 2,
  // City tax and airport transfer records (owner decision, 24 November 2026).
  CZK: 2,
  HUF: 2,
  SEK: 2,
  PLN: 2,
  NOK: 2
};
var day = 864e5;
var FX_VALID_DAYS = 30;
var FX_WINDOW_POLICY = "ecb-currency-windows-v1";
var fxValidityDays = {
  EUR: 30,
  GBP: 30,
  USD: 30,
  CHF: 30,
  JPY: 30,
  DKK: 30,
  TRY: 4,
  CZK: 30,
  HUF: 30,
  SEK: 30,
  PLN: 30,
  NOK: 30
};
function fxCurrencyReviewAfter(snapshot, currency) {
  return Math.min(
    Date.parse(snapshot.reviewAfter),
    Date.parse(`${snapshot.sourceDate}T00:00:00Z`) + fxValidityDays[currency] * day
  );
}
function evidenceInstant(v) {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().replace(".000Z", "Z") === v;
}
function evidenceUrl(v) {
  if (typeof v !== "string" || v.length > 1e3) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.search && !u.hash && /^[a-z][a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname) && !u.hostname.endsWith(".localhost");
  } catch {
    return false;
  }
}
function validObservation(v) {
  return object(v) && keys(v, [
    "currencyCode",
    "minorAmount",
    "minorUnits",
    "observedAt",
    "source"
  ]) && typeof v.currencyCode === "string" && Object.prototype.hasOwnProperty.call(evidenceMinorUnits, v.currencyCode) && v.minorUnits === evidenceMinorUnits[v.currencyCode] && Number.isSafeInteger(v.minorAmount) && Number(v.minorAmount) > 0 && evidenceInstant(v.observedAt) && object(v.source) && keys(v.source, ["id", "url", "authority"]) && typeof v.source.id === "string" && /^[a-z0-9-]{1,100}$/.test(v.source.id) && v.source.authority === "official-operator" && evidenceUrl(v.source.url);
}
function decimal(v) {
  if (typeof v !== "string" || !/^(?:0|[1-9]\d{0,6})(?:\.\d{1,8})?$/.test(v))
    return;
  const [whole, fraction = ""] = v.split(".");
  const n = BigInt(whole + fraction);
  return n > BigInt(0) ? { n, d: BigInt(10) ** BigInt(fraction.length) } : void 0;
}
function validateFxData(value) {
  const fail = () => {
    throw Error("invalid-fx-snapshot");
  };
  if (!object(value) || !keys(value, ["schemaVersion", "records"]) || value.schemaVersion !== 1 || !Array.isArray(value.records))
    return fail();
  const ids = /* @__PURE__ */ new Set();
  for (const s of value.records) {
    if (!object(s) || !keys(s, [
      "id",
      "source",
      "sourceUrl",
      "sourceDate",
      "checkedAt",
      "reviewAfter",
      "reviewStatus",
      "baseCurrency",
      "rates"
    ]) || typeof s.id !== "string" || !/^[a-z0-9-]{1,100}$/.test(s.id) || ids.has(s.id) || s.source !== "ecb" || !evidenceUrl(s.sourceUrl) || new URL(s.sourceUrl).hostname !== "www.ecb.europa.eu" || !new URL(s.sourceUrl).pathname.startsWith("/stats/") || s.baseCurrency !== "EUR" || !isCalendarDate(s.sourceDate) || !evidenceInstant(s.checkedAt) || !evidenceInstant(s.reviewAfter) || !["draft", "reviewed"].includes(String(s.reviewStatus)) || Date.parse(s.sourceDate) > Date.parse(s.checkedAt) || Date.parse(s.checkedAt) >= Date.parse(s.reviewAfter) || Date.parse(s.reviewAfter) > Date.parse(s.sourceDate) + FX_VALID_DAYS * day || !Array.isArray(s.rates))
      return fail();
    ids.add(s.id);
    const currencies = /* @__PURE__ */ new Set();
    for (const r of s.rates) {
      if (!object(r) || !keys(r, ["currency", "perEuro"]) || typeof r.currency !== "string" || !Object.prototype.hasOwnProperty.call(evidenceMinorUnits, r.currency) || currencies.has(r.currency) || !decimal(r.perEuro) || r.currency === "EUR" && r.perEuro !== "1")
        return fail();
      currencies.add(r.currency);
    }
    if (Object.keys(evidenceMinorUnits).some(
      (code) => code !== "NOK" && !currencies.has(code)
    ))
      return fail();
  }
  return value;
}
function convertObservedAmount(observation, target, snapshot, now, multiplier = 1) {
  if (!isCurrency(target) || !Object.prototype.hasOwnProperty.call(
    evidenceMinorUnits,
    observation.currencyCode
  ))
    return { status: "unpriced", reason: "unsupported-currency" };
  if (!validObservation(observation) || !Number.isFinite(now) || Date.parse(observation.observedAt) > now || !Number.isSafeInteger(multiplier) || multiplier < 1)
    return { status: "unpriced", reason: "source-invalid" };
  try {
    validateFxData({ schemaVersion: 1, records: [snapshot] });
  } catch {
    return { status: "unpriced", reason: "source-invalid" };
  }
  if (!snapshot || snapshot.reviewStatus !== "reviewed" || Date.parse(snapshot.checkedAt) > now || Date.parse(snapshot.reviewAfter) <= now)
    return { status: "unpriced", reason: "stale-fx" };
  const validUntil = Math.min(
    fxCurrencyReviewAfter(snapshot, observation.currencyCode),
    fxCurrencyReviewAfter(snapshot, target)
  );
  if (now >= validUntil) return { status: "unpriced", reason: "stale-fx" };
  const fromRate = snapshot.rates.find(
    (r) => r.currency === observation.currencyCode
  );
  const toRate = snapshot.rates.find((r) => r.currency === target);
  if (!fromRate || !toRate)
    return { status: "unpriced", reason: "unsupported-currency" };
  const from = decimal(fromRate.perEuro);
  const to = decimal(toRate.perEuro);
  const n = BigInt(observation.minorAmount) * BigInt(multiplier) * to.n * from.d * BigInt(10) ** BigInt(currencyMetadata[target].minorUnits);
  const d = to.d * from.n * BigInt(10) ** BigInt(observation.minorUnits);
  const cents = (n + d - BigInt(1)) / d;
  return cents > BigInt(Number.MAX_SAFE_INTEGER) ? { status: "unpriced", reason: "overflow" } : {
    status: "estimate",
    amount: money(Number(cents), target),
    fx: {
      id: snapshot.id,
      source: snapshot.source,
      sourceUrl: snapshot.sourceUrl,
      sourceDate: snapshot.sourceDate,
      checkedAt: snapshot.checkedAt,
      snapshotReviewAfter: snapshot.reviewAfter,
      convertedAt: new Date(now).toISOString(),
      conversionDate: new Date(now).toISOString().slice(0, 10),
      ageMilliseconds: now - Date.parse(`${snapshot.sourceDate}T00:00:00Z`),
      baseCurrency: "EUR",
      from: {
        ...fromRate,
        validityDays: fxValidityDays[fromRate.currency]
      },
      to: { ...toRate, validityDays: fxValidityDays[toRate.currency] },
      windowPolicy: FX_WINDOW_POLICY,
      appliedWindowDays: Math.min(
        fxValidityDays[fromRate.currency],
        fxValidityDays[toRate.currency]
      ),
      validUntil: new Date(validUntil).toISOString()
    }
  };
}

// src/domain/budget-left.ts
var TAX_NIGHTS_VERIFIED = 3;
function stayNights(checkIn, checkOut) {
  const a = Date.parse(checkIn + "T00:00:00Z"), b = Date.parse(checkOut + "T00:00:00Z");
  const n = (b - a) / 864e5;
  return Number.isInteger(n) && n >= 1 && n <= 30 ? n : void 0;
}
var numberWords = [
  "",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten"
];
function nightsLabel(n) {
  return `${numberWords[n] ?? String(n)} ${n === 1 ? "night" : "nights"}`;
}
var hotelClasses = ["1", "2", "3", "4", "5"];
var iso = /^\d{4}-\d{2}-\d{2}$/;
var iata = /^[A-Z]{3}$/;
var validDate = (s) => typeof s === "string" && iso.test(s) && Number.isFinite(Date.parse(s));
var validSource = (s) => !!s && typeof s.publisher === "string" && s.publisher.trim().length > 1 && typeof s.title === "string" && s.title.trim().length > 1 && typeof s.url === "string" && /^https:\/\/[^\s]+$/.test(s.url) && validDate(s.retrievedAt) && typeof s.quote === "string" && s.quote.trim().length >= 8 && typeof s.language === "string" && /^[a-z]{2}$/.test(s.language) && (s.manualCheck === void 0 || validDate(s.manualCheck.checkedOn) && typeof s.manualCheck.note === "string" && s.manualCheck.note.trim().length > 10);
var minor = (n) => Number.isSafeInteger(n) && n >= 0;
var percent = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 50;
function validCityTax(r) {
  if (!r || !iata.test(r.city) || !r.name?.trim() || !r.scope?.trim() || !validDate(r.effectiveFrom) || r.effectiveTo !== void 0 && !validDate(r.effectiveTo) || !validDate(r.reviewBy) || !validSource(r.source) || r.effectiveTo !== void 0 && r.effectiveTo < r.effectiveFrom)
    return false;
  if ((r.supportingSources !== void 0 || r.derivation !== void 0) && !(Array.isArray(r.supportingSources) && r.supportingSources.length > 0 && r.supportingSources.every(validSource) && typeof r.derivation === "string" && r.derivation.trim().length >= 20))
    return false;
  if (r.nightCap !== void 0 && !((r.nightCap.nights === null || Number.isInteger(r.nightCap.nights) && r.nightCap.nights >= 1) && validSource(r.nightCap.source)))
    return false;
  if (r.status === "none")
    return r.basis === void 0 && r.value === void 0 && !r.byClass && r.nightCap === void 0;
  if (r.status !== "levied" || !r.basis || !r.currency) return false;
  if (!Object.prototype.hasOwnProperty.call(evidenceMinorUnits, r.currency))
    return false;
  const values = [
    ...r.value !== void 0 ? [r.value] : [],
    ...Object.values(r.byClass ?? {})
  ];
  if (!values.length || r.value !== void 0 && r.byClass) return false;
  if (r.byClass && Object.keys(r.byClass).some((k) => !hotelClasses.includes(k)))
    return false;
  if (r.basis === "percent-of-room") {
    if (!values.every(percent)) return false;
    if (r.percentOf === "price-excluding-vat")
      return (r.vatPercent === void 0 || percent(r.vatPercent)) && (r.capPerPersonNight === void 0 || minor(r.capPerPersonNight));
    return r.percentOf === "price-including-vat" && r.vatPercent === void 0 && (r.capPerPersonNight === void 0 || minor(r.capPerPersonNight));
  }
  return values.every(minor) && r.percentOf === void 0 && r.vatPercent === void 0 && r.capPerPersonNight === void 0;
}
function validAirportTransfer(r) {
  return !!r && iata.test(r.airport) && iata.test(r.city) && typeof r.route === "string" && r.route.trim().length > 3 && Object.prototype.hasOwnProperty.call(evidenceMinorUnits, r.currency) && minor(r.oneWayAdult) && r.oneWayAdult > 0 && validDate(r.effectiveFrom) && (r.effectiveTo === void 0 || validDate(r.effectiveTo) && r.effectiveTo >= r.effectiveFrom) && validDate(r.reviewBy) && validSource(r.source) && (r.supportingSources === void 0 || Array.isArray(r.supportingSources) && r.supportingSources.every(validSource)) && (r.note === void 0 || typeof r.note === "string" && r.note.trim().length > 10);
}
function current(r, stayDate, now) {
  return r.effectiveFrom <= stayDate && (r.effectiveTo === void 0 || stayDate <= r.effectiveTo) && now < Date.parse(r.reviewBy + "T00:00:00Z");
}
function toEuroCents(amountMinor, currency, multiplier, source, fx, now) {
  if (currency === "EUR") return { cents: amountMinor * multiplier };
  const result = convertObservedAmount(
    {
      currencyCode: currency,
      minorAmount: amountMinor,
      minorUnits: evidenceMinorUnits[currency],
      observedAt: source.retrievedAt + "T00:00:00Z",
      source: {
        id: "city-cost-record",
        url: source.url,
        authority: "official-operator"
      }
    },
    "EUR",
    fx,
    now,
    multiplier
  );
  if (result.status !== "estimate") return void 0;
  return {
    cents: result.amount.cents,
    fx: { from: currency, sourceDate: result.fx.sourceDate }
  };
}
var ref = (r, fx) => ({
  publisher: r.source.publisher,
  url: r.source.url,
  effectiveFrom: r.effectiveFrom,
  checkedAt: r.source.retrievedAt,
  ...r.source.manualCheck ? { manualCheckedOn: r.source.manualCheck.checkedOn } : {},
  ...fx ? { fx } : {}
});
function budgetLeft(input) {
  const { people } = input;
  if (!Number.isInteger(people) || people < MIN_PARTY || people > MAX_PARTY)
    throw Error("Travellers must be a whole number from one to six");
  if (!Number.isSafeInteger(input.fareCents) || input.fareCents <= 0)
    throw Error("Fare must be a positive whole number of cents");
  const occupancy = roomOccupancy(people);
  const rooms = occupancy.length;
  const flightCents = input.fareCents * people;
  const known = [
    {
      id: "flights",
      cents: flightCents,
      detail: `Return flights for ${partyWord(people)}`,
      observedAt: input.flightObservedAt,
      perPerson: { cents: input.fareCents, people }
    },
    {
      id: "reserve",
      cents: safetyBufferFor(money(flightCents, "EUR")).cents,
      detail: "Reserve set aside: \u20AC20 or 10% of the airfare, whichever is higher"
    }
  ];
  const unknown = [];
  const result = {
    budgetCents: input.budgetCents,
    people,
    rooms,
    known,
    unknown
  };
  const nights = stayNights(input.checkIn, input.checkOut);
  const taxes = input.cityTaxes.filter(
    (r) => r.city === input.city && validCityTax(r) && current(r, input.checkIn, input.now)
  );
  if (taxes.length !== 1) {
    unknown.push({
      id: "city-tax",
      reason: taxes.length ? "conflicting records" : "no current official record"
    });
  } else {
    const tax = taxes[0];
    if (tax.status === "none") result.noCityTax = ref(tax);
    else if (nights === void 0)
      unknown.push({ id: "city-tax", reason: "the stay length is unclear" });
    else if (nights > TAX_NIGHTS_VERIFIED)
      unknown.push({
        id: "city-tax",
        reason: `not yet checked for ${nightsLabel(nights)}: some cities stop charging after a number of nights`
      });
    else {
      const value = tax.byClass ? tax.byClass[input.hotelClass] : tax.value;
      if (value === void 0)
        unknown.push({
          id: "city-tax",
          reason: `not published for ${input.hotelClass}-star hotels`
        });
      else if (tax.basis === "percent-of-room") {
        const onFullPrice = tax.percentOf === "price-excluding-vat" && tax.vatPercent === void 0;
        const effective = tax.percentOf === "price-excluding-vat" && !onFullPrice ? value / (1 + tax.vatPercent / 100) : value;
        const cap = tax.capPerPersonNight === void 0 ? void 0 : toEuroCents(
          tax.capPerPersonNight,
          tax.currency,
          1,
          tax.source,
          input.fx,
          input.now
        );
        if (tax.capPerPersonNight !== void 0 && !cap)
          unknown.push({
            id: "city-tax",
            reason: "no current exchange rate for its cap"
          });
        else
          result.percentTax = {
            percent: value,
            percentOf: tax.percentOf,
            effectivePercent: effective,
            ...onFullPrice ? { onFullPrice: true } : {},
            ...cap ? { capCentsPerPersonNight: cap.cents } : {},
            source: ref(tax, cap?.fx)
          };
      } else {
        const multiplier = tax.basis === "per-person-night" ? people * nights : rooms * nights;
        const euros = toEuroCents(
          value,
          tax.currency,
          multiplier,
          tax.source,
          input.fx,
          input.now
        );
        if (!euros)
          unknown.push({
            id: "city-tax",
            reason: `no current exchange rate for ${tax.currency}`
          });
        else
          known.push({
            id: "city-tax",
            cents: euros.cents,
            detail: tax.basis === "per-person-night" ? `City tax for ${peopleLabel(people)}, ${nightsLabel(nights)}${tax.byClass ? `, ${input.hotelClass}-star hotel` : ""}` : `City tax for ${roomsLabel(rooms)}, ${nightsLabel(nights)}${tax.byClass ? `, ${input.hotelClass}-star hotel` : ""}`,
            source: ref(tax, euros.fx)
          });
      }
    }
  }
  const transfersOn = (day2) => input.transfers.filter(
    (r) => r.airport === input.arrivalAirport && r.city === input.city && validAirportTransfer(r) && current(r, day2, input.now)
  );
  const arriving = transfersOn(input.checkIn);
  const leaving = transfersOn(
    nights === void 0 ? input.checkIn : input.checkOut
  );
  if (arriving.length === 0 || leaving.length === 0)
    result.transferNotCounted = true;
  else if (arriving.length > 1 || leaving.length > 1)
    unknown.push({ id: "airport-transfer", reason: "conflicting records" });
  else {
    const [out2] = arriving;
    const [back] = leaving;
    const fare = (t, journeys) => toEuroCents(
      t.oneWayAdult,
      t.currency,
      people * journeys,
      t.source,
      input.fx,
      input.now
    );
    const legs = out2 === back ? [fare(out2, 2)] : [fare(out2, 1), fare(back, 1)];
    const note = [
      out2.note,
      out2 !== back && out2.oneWayAdult !== back.oneWayAdult ? "The fare changes during this stay; each journey is counted at its own day's fare." : void 0
    ].filter(Boolean).join(" ");
    if (!legs.every((leg) => leg !== void 0))
      unknown.push({
        id: "airport-transfer",
        reason: `no current exchange rate for ${out2.currency}`
      });
    else
      known.push({
        id: "airport-transfer",
        cents: legs.reduce((sum, leg) => sum + leg.cents, 0),
        detail: `Airport transfer, both ways for ${partyWord(people)}: ${out2.route}`,
        ...note ? { note } : {},
        source: ref(out2, legs[0].fx)
      });
  }
  const leftCents = input.budgetCents - known.reduce((sum, k) => sum + k.cents, 0);
  const out = { ...result, leftCents };
  const food = input.foodPerDayCents;
  if (food !== void 0 && Number.isSafeInteger(food) && food >= 0 && nights !== void 0) {
    out.food = {
      perDayCents: food,
      people,
      days: nights,
      cents: food * people * nights
    };
    const forRoom = leftCents - out.food.cents;
    const room = forRoom > 0 ? roomPerNight(forRoom, nights, out.percentTax, occupancy) : 0;
    if (room > 0) out.roomPerNightCents = room;
  }
  return out;
}
function roomPerNight(forRoomCents, nights, tax, occupancy = [2]) {
  const perNight = forRoomCents / nights;
  const spend = (room) => occupancy.reduce((sum, occupants) => {
    if (!tax) return sum + room;
    const levied = room * tax.effectivePercent / 100;
    const cap = tax.capCentsPerPersonNight === void 0 ? levied : Math.min(levied, tax.capCentsPerPersonNight * occupants);
    return sum + room + cap;
  }, 0);
  let lo = 0;
  let hi = Math.max(0, Math.floor(perNight / occupancy.length / 100));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (spend(mid * 100) <= perNight + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo * 100;
}

// src/domain/home-receipt-rules.ts
var RECEIPT_SEARCH = {
  people: 2,
  nights: 3,
  budgetCents: 12e4,
  hotelClass: "3"
};
function fullyCounted(left) {
  const ids = new Set(left.known.map((k) => k.id));
  return left.unknown.length === 0 && !left.transferNotCounted && left.percentTax === void 0 && ids.has("flights") && ids.has("reserve") && ids.has("airport-transfer") && (ids.has("city-tax") || left.noCityTax !== void 0) && left.leftCents >= 0;
}
export {
  RECEIPT_SEARCH,
  budgetLeft,
  fullyCounted,
  validateFxData
};
