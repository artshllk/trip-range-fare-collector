import {
  addDays,
  isCalendarDate,
  parseFareFetch,
  MAX_TICKET_CENTS,
  displayableObservation,
} from "./format.mjs";
import { latestUrl } from "./provider.mjs";
import { studyDay } from "./study.mjs";

export const bergamoPairs = ["ZRH", "GVA", "BSL"].flatMap((airport) => [
  ["BGY", airport],
  [airport, "BGY"],
]);
export const panelLeads = [7, 10, 14, 17, 21, 24, 28];
const metro = { BGY: "MIL", BSL: "EAP" };
const routeLabel = (value, airport) =>
  value === airport || value === (metro[airport] ?? airport);

export function bergamoDeparture(slot, start, turkeyStart) {
  if (!studyDay(slot, start)) return;
  if (!isCalendarDate(turkeyStart) || start < addDays(turkeyStart, 7)) return;
  const day = slot.slice(0, 10);
  const index = (Date.parse(day) - Date.parse(start)) / 86400000;
  return addDays(day, panelLeads[index]);
}

// Normalize only rows with the requested city/airport labels. A city code may
// identify the market for this check, but never supplies a missing airport.
function parseRows(url, body, origin, destination, measuredAt) {
  if (
    !Array.isArray(body?.data) ||
    body.success !== true ||
    body.data.length > 1000 ||
    body.data.some((row) => !row || typeof row !== "object") ||
    (body.data.length && String(body.currency ?? "EUR").toUpperCase() !== "EUR")
  )
    throw Error("invalid-study-page");
  const data = body.data.filter(
    (row) =>
      routeLabel(row?.origin, origin) &&
      routeLabel(row?.destination, destination) &&
      row.show_to_affiliates !== false &&
      (row.trip_class == null || row.trip_class === 0) &&
      (row.actual == null || row.actual === true),
  );
  const parsed = parseFareFetch(
    url.href,
    { ...body, data },
    new Date(measuredAt).toISOString(),
    null,
  );
  if (parsed?.fetch.currency !== "EUR" || parsed.fetch.market !== "us")
    throw Error("invalid-study-market");
  return parsed.observations.filter(
    (row) =>
      row.currency === "EUR" &&
      Number.isSafeInteger(row.priceMinor) &&
      row.priceMinor > 0 &&
      row.priceMinor <= MAX_TICKET_CENTS &&
      isCalendarDate(row.departureDate) &&
      isCalendarDate(row.returnDate) &&
      row.returnDate > row.departureDate &&
      row.returnDate <= addDays(row.departureDate, 14) &&
      row.fareObservedAt &&
      Date.parse(row.fareObservedAt) <= measuredAt,
  );
}

export async function bergamoRoute(
  origin,
  destination,
  departure,
  { provider, rpc, now = Date.now },
) {
  if (!(await rpc("study_route", origin, destination))) return;
  const cells = Array.from({ length: 14 }, (_, i) => ({
    nights: i + 1,
    complete: false,
    observed: false,
  }));
  const exactAirports = (row) =>
    row.originAirport === origin && row.destinationAirport === destination;

  async function sample(period, nights) {
    const url = latestUrl(origin, destination, period);
    url.searchParams.set("trip_class", "0");
    if (nights) url.searchParams.set("trip_duration", String(nights));
    const rows = [];
    const returning = nights ? addDays(period, nights) : undefined;
    for (let page = 1; page <= 2; page++) {
      if (!(await rpc("study_admit")))
        return { rows, complete: false, stopped: true };
      url.searchParams.set("page", String(page));
      try {
        const { body } = await provider.read(url);
        const time = now();
        const candidates = parseRows(url, body, origin, destination, time);
        if (nights) {
          // A dated positive proves presence immediately. For a negative, require
          // an empty page: the provider may return fewer rows than the requested limit.
          if (
            candidates.some(
              (row) =>
                exactAirports(row) &&
                row.departureDate === period &&
                row.returnDate === returning &&
                displayableObservation(row.fareObservedAt, time),
            )
          )
            return { rows, complete: true, observed: true };
          if (!body.data.length) return { rows, complete: true };
        } else {
          rows.push(
            ...candidates.filter((row) => row.departureDate.startsWith(period)),
          );
          if (rows.some(exactAirports) || body.data.length < 1000)
            return { rows, complete: true };
        }
      } catch {
        return { rows, complete: false, stopped: true, readFailed: true };
      }
    }
    return { rows, complete: false };
  }

  // The timestamped feed documents city codes. A cheap monthly probe checks
  // this actual direction before spending requests on fourteen specific stays.
  const month = departure.slice(0, 7);
  const probe = await sample(month);
  let readFailed = Boolean(probe.readFailed);
  const inMonth = probe.rows;
  let screen;
  if (inMonth.some(exactAirports)) screen = "exact-pair";
  else if (!probe.complete) screen = "incomplete";
  else if (!inMonth.length) screen = "no-matching-rows";
  else if (
    inMonth.some(
      (row) =>
        (!row.originAirport || !row.destinationAirport) &&
        (!row.originAirport || row.originAirport === origin) &&
        (!row.destinationAirport || row.destinationAirport === destination),
    )
  )
    screen = "city-only";
  else screen = "other-airports";

  if (screen === "exact-pair" && !probe.stopped) {
    for (const cell of cells) {
      const result = await sample(departure, cell.nights);
      cell.complete = result.complete;
      cell.observed = result.observed === true;
      if (result.stopped) {
        readFailed = Boolean(result.readFailed);
        break;
      }
    }
  }
  await rpc("study_record", origin, destination, departure, { screen, cells });
  if (readFailed) throw Error("airport-study-read-failed");
}
