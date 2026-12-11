import { setTimeout as sleep } from "node:timers/promises";

const host = "https://api.travelpayouts.com";
const base = "/aviasales/v3/";
/**
 * Calls allowed per window, per endpoint. The provider admits 300 latest-price calls
 * per 65 s; 270 leaves 10% for header drift and the planner's own reads. Exact-date
 * reads stay at 400 a minute. Lower advertised rates and an exhausted window still
 * slow the lane, and a 429 still stops every lane (below).
 */
export const endpointLimits = new Map([
  [base + "prices_for_dates", { calls: 400, windowMs: 60_000 }],
  [base + "get_latest_prices", { calls: 270, windowMs: 65_000 }],
]);

export function exactUrl(origin, departure, returning, destination) {
  const url = new URL(base + "prices_for_dates", host);
  url.search = new URLSearchParams({
    origin,
    departure_at: departure,
    return_at: returning,
    ...(destination ? { destination } : {}),
    currency: "eur",
    one_way: "false",
    sorting: "price",
    unique: "false",
    limit: "1000",
    page: "1",
    market: "us",
  });
  return url;
}

export function latestUrl(origin, destination, period) {
  const url = new URL(base + "get_latest_prices", host);
  const monthly = period.length === 7;
  url.search = new URLSearchParams({
    origin,
    destination,
    beginning_of_period: monthly ? period + "-01" : period,
    period_type: monthly ? "month" : "day",
    currency: "eur",
    one_way: "false",
    sorting: "price",
    limit: "1000",
    page: "1",
    show_to_affiliates: "true",
    market: "us",
  });
  return url;
}

const seconds = (s) => (s !== null && /^\d+$/.test(s) ? Number(s) : undefined);

export function cooldownSeconds(headers, now) {
  const retry = headers.get("retry-after");
  const retrySeconds =
    seconds(retry) ?? Math.ceil((Date.parse(retry ?? "") - now) / 1000);
  return Math.max(
    65,
    seconds(headers.get("x-rate-limit-reset")) ?? 0,
    Number.isFinite(retrySeconds) ? retrySeconds : 0,
  );
}

// All lanes share this adapter. Admission and fetch invocation are synchronous
// with respect to one another. Queued lanes recheck quota and lease after waking.
export function createProvider({
  token,
  healthy,
  persistCooldown,
  fetcher = fetch,
  now = Date.now,
  wait = (ms, signal) => sleep(ms, undefined, { signal }),
}) {
  const abort = new AbortController();
  const states = new Map();
  let inFlight = 0;
  const metrics = { exact: 0, latest: 0, waitMs: 0, providerMs: 0 };
  const stop = () => abort.abort();
  let cooldown = 0;
  async function read(url, deadline) {
    const signal = deadline
      ? AbortSignal.any([abort.signal, deadline])
      : abort.signal;
    const limit = endpointLimits.get(url.pathname);
    if (
      !limit ||
      url.origin !== host ||
      url.username ||
      url.password ||
      url.hash ||
      url.searchParams.has("token")
    )
      throw Error("invalid-target");
    const state = states.get(url.pathname) ?? {
      last: -Infinity,
      spacing: limit.windowMs / limit.calls,
      seq: 0,
      pending: 0,
      remaining: Infinity,
      until: 0,
    };
    states.set(url.pathname, state);
    for (;;) {
      if (signal.aborted || !healthy()) throw Error("collector-stopped");
      const time = now();
      if (time >= state.until) state.remaining = Infinity;
      const delay = Math.ceil(
        Math.max(
          state.last + state.spacing,
          state.remaining <= 0 ? state.until : 0,
        ) - time,
      );
      if (delay <= 0 && inFlight < 6) break;
      const start = now();
      await wait(Math.min(60_000, Math.max(delay, 10)), signal);
      metrics.waitMs += Math.max(0, now() - start);
    }
    state.last = now();
    const start = state.last;
    const seq = ++state.seq;
    state.remaining--;
    state.pending++;
    inFlight++;
    metrics[url.pathname.endsWith("/prices_for_dates") ? "exact" : "latest"]++;
    // Failures carry a fixed code (worker.mjs FAILURE_CODES), never provider text.
    const failed = (error) =>
      signal.aborted
        ? Error("collector-stopped")
        : Error(
            error?.name === "TimeoutError"
              ? "provider-timeout"
              : "provider-network",
          );
    try {
      let response;
      try {
        response = await fetcher(url, {
          headers: { "X-Access-Token": token },
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          redirect: "error",
        });
      } catch (error) {
        throw failed(error);
      }
      if (response.status === 429) {
        stop();
        const duration = cooldownSeconds(response.headers, now());
        cooldown = Math.max(cooldown, now() + duration * 1000);
        await persistCooldown(duration);
        throw Error("provider-quota");
      }
      if (!response.ok) throw Error("provider-http");
      const advertised = seconds(response.headers.get("x-rate-limit"));
      if (advertised !== undefined)
        state.spacing = Math.max(
          state.spacing,
          60000 / Math.max(1, advertised),
        );
      const remaining = seconds(response.headers.get("x-rate-limit-remaining"));
      if (remaining !== undefined) {
        // Responses can arrive out of order. Reserve headroom for other requests
        // that were pending at this response or have started since this request.
        const headroom = Math.max(
          0,
          remaining - state.pending + 1 - (state.seq - seq),
        );
        if (now() >= state.until) state.remaining = Infinity;
        state.remaining = Math.min(state.remaining, headroom);
        const reset = seconds(response.headers.get("x-rate-limit-reset")) ?? 60;
        state.until = Math.max(state.until, now() + (reset + 1) * 1000);
        if (!state.remaining && reset > 60) await persistCooldown(reset + 1);
      }
      let body;
      try {
        body = await response.json();
      } catch (error) {
        throw error?.name === "SyntaxError"
          ? Error("invalid-page")
          : failed(error);
      }
      return { body, httpDate: response.headers.get("date") };
    } finally {
      state.pending--;
      inFlight--;
      metrics.providerMs += Math.max(0, now() - start);
    }
  }
  return {
    read,
    stop,
    metrics,
    get cooldown() {
      return cooldown;
    },
    get stopped() {
      return abort.signal.aborted;
    },
  };
}
