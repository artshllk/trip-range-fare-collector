import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function slotFor(event, schedule, input, triggeredAt) {
  const at = new Date(triggeredAt);
  if (!Number.isFinite(+at)) throw Error("invalid-clock");
  const half =
    event === "schedule"
      ? { "17 5 * * *": "am", "17 17 * * *": "pm" }[schedule]
      : input?.half;
  if (!["am", "pm"].includes(half)) throw Error("invalid-slot");
  const day =
    event !== "schedule" && input?.date
      ? input.date
      : at.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("invalid-date");
  const slot = day + (half === "am" ? "T04:17:00.000Z" : "T16:17:00.000Z");
  if (
    !Number.isFinite(Date.parse(slot)) ||
    new Date(slot).toISOString() !== slot
  )
    throw Error("invalid-date");
  return slot;
}

async function main() {
  const env = process.env;
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const slot = slotFor(
    env.GITHUB_EVENT_NAME,
    event.schedule,
    event.inputs,
    env.TRIGGERED_AT,
  );
  const actor = randomUUID();
  const db = new URL(env.COLLECTOR_DATABASE_URL);
  if (
    !db.hostname.endsWith(".neon.tech") ||
    !["postgres:", "postgresql:"].includes(db.protocol)
  )
    throw Error("invalid-storage");
  const claim = spawnSync(
    "psql",
    [
      "-X",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      "slot=" + slot,
      "-v",
      "actor=" + actor,
    ],
    {
      env: {
        PATH: env.PATH,
        PGHOST: db.hostname,
        PGPORT: db.port || "5432",
        PGPASSWORD: decodeURIComponent(db.password),
        PGUSER: decodeURIComponent(db.username),
        PGDATABASE: decodeURIComponent(db.pathname.slice(1)),
        PGSSLMODE: "verify-full",
        PGSSLROOTCERT: "/etc/ssl/certs/ca-certificates.crt",
        PGCONNECT_TIMEOUT: "10",
      },
      input:
        "select public.fare_slot_claim(:'slot'::timestamptz, :'actor'::uuid);",
      encoding: "utf8",
      timeout: 20000,
    },
  );
  const state = claim.stdout?.trim();
  if (
    claim.status !== 0 ||
    !["claimed", "done", "late", "busy"].includes(state)
  )
    throw Error("slot-unavailable");
  appendFileSync(env.GITHUB_OUTPUT, "claimed=" + (state === "claimed") + "\n");
  if (state === "claimed") {
    // The Actions runner echoes GITHUB_ENV on subsequent steps.
    console.log("::add-mask::" + actor);
    appendFileSync(
      env.GITHUB_ENV,
      "COLLECTION_SLOT=" + slot + "\nCOLLECTION_ACTOR=" + actor + "\n",
    );
  }
  console.log("Slot " + state);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error("Could not check the collection slot.");
    process.exitCode = 1;
  });
