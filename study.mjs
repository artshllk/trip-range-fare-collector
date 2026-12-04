import { addDays } from "./format.mjs";
import { exactUrl, latestUrl } from "./provider.mjs";
import { parsePage } from "./collection.mjs";

export const studyOrigins = [
  "FRA",
  "MUC",
  "BER",
  "DUS",
  "HAM",
  "STR",
  "CGN",
  "ZRH",
  "GVA",
  "BSL",
  "TIA",
  "PRN",
  "SKP",
];
export const studyDestinations = ["IST", "SAW", "AYT", "ADB", "DLM", "BJV"];
const city = (code) => ({ BSL: "EAP", SAW: "IST", ADB: "IZM" })[code] ?? code;
const matchesCity = (actual, code) => actual === code || actual === city(code);

export function studyDay(slot, start) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start ?? "") || !slot.includes("T16:17:"))
    return;
  const first = Date.parse(start + "T00:00Z");
  if (
    !Number.isFinite(first) ||
    new Date(first).toISOString().slice(0, 10) !== start
  )
    return;
  const day = slot.slice(0, 10);
  const index = (Date.parse(day + "T00:00Z") - first) / 86400000;
  if (index >= 0 && index < 7) return addDays(day, (index + 1) * 7);
}

// Store only counts of usable one-adult observations and sampling completeness.
// The airport pair on the itinerary must be explicit. The stamp must repeat
// the city route, travel dates and price; the cached feed does not quote a group.
export async function studyRoute(
  origin,
  destination,
  departure,
  { provider, rpc, now = Date.now },
) {
  if (!(await rpc("study_route", origin, destination))) return;
  async function sample(url) {
    const rows = [];
    for (let page = 1; page <= 100; page++) {
      url.searchParams.set("page", String(page));
      if (!(await rpc("study_admit"))) return { rows, complete: false };
      const { body, httpDate } = await provider.read(url);
      if (!Array.isArray(body?.data)) throw Error("invalid-study");
      // City-market labels can legitimately differ from the requested airport.
      // Retain the provider's original rows in memory only.
      const matching = body.data.filter(
        (r) =>
          matchesCity(r?.origin, origin) &&
          matchesCity(r?.destination, destination),
      );
      const canonical = new URL(url);
      canonical.searchParams.set("origin", city(origin));
      const normalized = {
        ...body,
        data: matching.map((r) => ({ ...r, origin: city(origin) })),
      };
      if (
        body.data.length &&
        String(body.currency ?? "EUR").toUpperCase() !== "EUR"
      )
        throw Error("invalid-study");
      rows.push(...parsePage(canonical, normalized, httpDate).rows);
      if (body.data.length < 1000) return { rows, complete: true };
    }
    return { rows, complete: false };
  }
  const stamps = await sample(
    latestUrl(city(origin), city(destination), departure.slice(0, 7)),
  );
  const measuredAt = now();
  const keys = new Set(
    stamps.rows
      .filter((r) => {
        const age = measuredAt - Date.parse(r.fareObservedAt);
        return (
          r.actual !== false &&
          (!r.cabin || r.cabin === "economy") &&
          (!r.originAirport || r.originAirport === origin) &&
          (!r.destinationAirport || r.destinationAirport === destination) &&
          age >= 0 &&
          age < 48 * 60 * 60 * 1000
        );
      })
      .map((r) => [r.departureDate, r.returnDate, r.priceMinor].join("|")),
  );
  const cells = [];
  for (let nights = 1; nights <= 14; nights++) {
    const returning = addDays(departure, nights);
    const exact = await sample(
      exactUrl(origin, departure, returning, destination),
    );
    const matched = exact.rows.filter(
      (r) =>
        r.originAirport === origin &&
        r.destinationAirport === destination &&
        r.actual !== false &&
        (!r.cabin || r.cabin === "economy") &&
        keys.has([departure, returning, r.priceMinor].join("|")),
    );
    cells.push({
      nights,
      observed: matched.length > 0,
      complete: exact.complete && stamps.complete,
    });
  }
  await rpc("study_record", origin, destination, departure, cells);
}
