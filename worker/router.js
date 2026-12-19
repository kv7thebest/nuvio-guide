import providersConfig from "../config/addon-providers.json" with { type: "json" };
import channelMappings from "../config/channel-mappings.json" with { type: "json" };
import { getChannelEntriesFromMeta } from "./utils/normalize-channel.js";
import { fetchProviderStreams } from "./providers/provider-adapter.js";
import { validateAndDedupeStreams } from "./utils/validate-stream.js";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=0, s-maxage=15"
};

function diagnostic(event, details = {}) {
  try { console.log("[nuvio-guide][router]", JSON.stringify({ event, ...details })); } catch {}
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...headers }
  });
}

function matchIdFromPath(pathname) {
  if (typeof pathname !== "string") return null;
  const match = pathname.match(/^\/(?:addon\/)?stream\/channel\/([^/]+)\.json$/);
  if (!match) return null;
  let id;
  try { id = decodeURIComponent(match[1]); } catch { return null; }
  return /^nuvio-guide-[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

async function fetchStaticMeta(request, env, matchId, budget = null) {
  try {
    const assets = env?.ASSETS;
    if (!assets || typeof assets.fetch !== "function") {
      diagnostic("meta_unavailable", { matchId, reason: "assets_binding_missing" });
      return null;
    }
    const metaUrl = new URL("/meta/channel/" + encodeURIComponent(matchId) + ".json", request.url);
    const performFetch = () => assets.fetch(new Request(metaUrl, { method: "GET" }));
    const response = budget
      ? await budget.run("worker:meta:" + matchId, "worker", performFetch)
      : await performFetch();
    if (response?.budgetSkipped) return null;
    if (!response?.ok) {
      diagnostic("meta_unavailable", { matchId, status: response?.status ?? null });
      return null;
    }
    const payload = await response.json();
    return payload?.meta && typeof payload.meta === "object" && !Array.isArray(payload.meta)
      ? payload.meta : null;
  } catch (error) {
    diagnostic("meta_fetch_failed", { matchId, error: error?.name ?? "MetaFetchError" });
    return null;
  }
}

function cacheFingerprint(config, providers, env, meta) {
  let material;
  try {
    material = JSON.stringify({
      configVersion: config?.version ?? null,
      // Cloudflare version metadata changes on every deployment. It must take
      // precedence over the static BUILD_VERSION var or old cache entries survive redeploys.
      cacheSchemaVersion: 4,
      buildVersion: env?.CF_VERSION_METADATA?.id ?? env?.CF_VERSION_METADATA?.tag ?? env?.BUILD_VERSION ?? config?.buildVersion ?? "unversioned",
      providers: providers.map((provider) => ({
        config: provider,
        baseUrl: env?.[provider?.baseUrlEnv] ?? null
      })),
      meta
    });
  } catch {
    material = String(Date.now()) + "|" + String(meta?.id ?? "meta");
  }
  // Portable 32-bit FNV-1a: no BigInt dependency in the Worker runtime.
  let hash = 0x811c9dc5;
  for (let index = 0; index < material.length; index += 1) {
    hash ^= material.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function cacheKey(request, matchId, fingerprint) {
  const url = new URL(request.url);
  url.pathname = "/__worker_cache/v4/stream/channel/" +
    encodeURIComponent(matchId) + "/" + fingerprint + ".json";
  url.search = "";
  return new Request(url.toString(), { method: "GET" });
}

async function safeCacheMatch(cache, key, matchId) {
  try {
    if (!cache || typeof cache.match !== "function") return null;
    return await cache.match(key);
  } catch (error) {
    diagnostic("cache_match_failed", { matchId, error: error?.name ?? "CacheError" });
    return null;
  }
}

async function safeCachePut(cache, key, response, ttl, matchId) {
  try {
    if (!cache || typeof cache.put !== "function" || !(ttl > 0)) return;
    const cachedResponse = new Response(response.clone().body, {
      status: response.status,
      headers: { ...Object.fromEntries(response.headers), "cache-control": "public, max-age=0, s-maxage=" + ttl }
    });
    await cache.put(key, cachedResponse);
  } catch (error) {
    diagnostic("cache_put_failed", { matchId, error: error?.name ?? "CacheError" });
  }
}

function safeChannelEntries(meta, mappings) {
  try {
    const entries = getChannelEntriesFromMeta(meta, mappings);
    return Array.isArray(entries) ? entries.filter((entry) =>
      entry && typeof entry === "object" && typeof entry.name === "string"
    ).map((entry) => ({
      name: entry.name,
      providerName: typeof entry.providerName === "string" ? entry.providerName : null,
      ids: Array.isArray(entry.ids) ? entry.ids.filter((id) => typeof id === "string" && id.trim()) : []
    })) : [];
  } catch (error) {
    diagnostic("channel_entries_invalid", { matchId: meta?.id ?? null, error: error?.name ?? "NormalizeError" });
    return [];
  }
}


function createSubrequestBudget({ maxTotal = 46, maxPerProvider = 18, providerIds = [] } = {}) {
  let used = 0;
  let exhausted = false;
  const perProvider = new Map();
  const inFlight = new Map();
  const skippedProviders = new Set();
  const ids = [...new Set(providerIds.filter((id) => typeof id === "string" && id))];
  // Reserve a fair baseline for every enabled provider before allowing another
  // provider to consume the shared pool. The remaining requests are reusable.
  // Fenix is the primary mapped provider and needs room for its manifest plus
  // the scheduled channel variants. Give it a larger protected share while
  // preserving a minimum share for every other enabled provider.
  const fenixReserve = ids.includes("fenix-tv")
    ? Math.min(maxPerProvider, Math.floor((maxTotal - 1) / 2))
    : 0;
  const otherReserve = ids.length > (ids.includes("fenix-tv") ? 1 : 0)
    ? Math.floor((maxTotal - 1 - fenixReserve) / (ids.length - (ids.includes("fenix-tv") ? 1 : 0)))
    : Math.min(maxPerProvider, maxTotal - 1);
  const reserveFor = (id) => Math.min(maxPerProvider, id === "fenix-tv" ? fenixReserve : otherReserve);
  const reservedForOthers = (providerId) => ids.reduce((total, id) =>
    total + (id === providerId ? 0 : Math.max(0, reserveFor(id) - (perProvider.get(id) ?? 0))), 0);
  const canSpend = (providerId) => {
    if (used >= maxTotal) return false;
    if (providerId === "worker") return true;
    if ((perProvider.get(providerId) ?? 0) >= maxPerProvider) return false;
    return maxTotal - used > reservedForOthers(providerId);
  };
  return {
    run(key, providerId, operation) {
      if (inFlight.has(key)) return inFlight.get(key).then((response) =>
        response && typeof response.clone === "function" ? response.clone() : response
      );
      if (!canSpend(providerId)) {
        if (used >= maxTotal) {
          exhausted = true;
          if (providerId !== "worker") skippedProviders.add(providerId);
          return Promise.resolve({ budgetSkipped: true, reason: "global_budget" });
        }
        if (providerId !== "worker") skippedProviders.add(providerId);
        return Promise.resolve({ budgetSkipped: true, reason: "provider_fair_share" });
      }
      used += 1;
      if (providerId !== "worker") perProvider.set(providerId, (perProvider.get(providerId) ?? 0) + 1);
      const pending = Promise.resolve().then(operation);
      inFlight.set(key, pending);
      return pending.then((response) =>
        response && typeof response.clone === "function" ? response.clone() : response
      );
    },
    canRequest: canSpend,
    markSkipped(providerId) { if (providerId && providerId !== "worker") skippedProviders.add(providerId); },
    get used() { return used; },
    getProviderUsed(providerId) { return perProvider.get(providerId) ?? 0; },
    get providerUsage() { return Object.fromEntries(ids.map((id) => [id, perProvider.get(id) ?? 0])); },
    get exhausted() { return exhausted; },
    get skippedProviders() { return [...skippedProviders]; }
  };
}

export async function handleStreamRequest(request, env, {
  fetchImpl = fetch,
  cache = globalThis.caches?.default,
  config = providersConfig,
  mappings = channelMappings,
  providerFetcher = fetchProviderStreams
} = {}) {
  let matchId = null;
  try {
    matchId = matchIdFromPath(new URL(request.url).pathname);
    if (!matchId) return json({ error: "Not found" }, 404);

    const configuredProviders = Array.isArray(config?.providers) ? config.providers.filter(Boolean) : [];
    const providers = configuredProviders.filter((provider) => provider.enabled === true);
    const metricsByProvider = new Map(configuredProviders.map((provider) => [provider.id, {
      enabled: provider.enabled === true, baseUrlHost: null, matchedChannelIds: [],
      catalogCount: 0, streamCount: 0, error: provider.enabled === true ? null : "disabled",
      durationMs: 0, subrequests: { used: 0 }
    }]));
    const emitObservability = () => {
      const providerMetrics = {};
      for (const provider of configuredProviders) providerMetrics[provider.id ?? "unknown"] = metricsByProvider.get(provider.id);
      for (const provider of configuredProviders) {
        const metric = providerMetrics[provider.id ?? "unknown"];
        if (!metric) continue;
        metric.subrequests = { used: budget.getProviderUsed(provider.id) };
        const reasons = [];
        if (metric.error) reasons.push(metric.error);
        if (metric.streamCount === 0 && Array.isArray(metric.matchedChannelIds) && metric.matchedChannelIds.length > 0) reasons.push("matched_channels_without_streams");
        metric.unstable = reasons.length > 0;
        metric.instabilityReasons = [...new Set(reasons)];
      }
      try { console.log(JSON.stringify({
        event: "channel_provider_observability", matchId, providers: providerMetrics,
        subrequests: { used: budget.used, max: 46, byProvider: budget.providerUsage,
          budgetExhausted: budget.exhausted, skippedProviders: budget.skippedProviders }
      })); } catch {}
    };
    const budget = createSubrequestBudget({ providerIds: providers.map((provider) => provider.id) });
    const meta = await fetchStaticMeta(request, env, matchId, budget);
    if (!meta) {
      for (const provider of providers) {
        const metric = metricsByProvider.get(provider.id);
        if (metric) metric.error = "event_meta_unavailable";
      }
      emitObservability();
      return json({ streams: [] });
    }

    const fingerprint = cacheFingerprint(config, providers, env, meta);
    let key = null;
    try {
      key = cacheKey(request, matchId, fingerprint);
      const cached = await safeCacheMatch(cache, key, matchId);
      if (cached) {
        let saved = null;
        try { saved = JSON.parse(cached.headers.get("x-nuvio-guide-observability") ?? "null"); } catch {}
        if (saved?.providers && typeof saved.providers === "object") {
          for (const provider of configuredProviders) {
            const metric = metricsByProvider.get(provider.id);
            const previous = saved.providers[provider.id];
            if (metric && previous) Object.assign(metric, previous);
          }
          try {
            console.log(JSON.stringify({
              event: "channel_provider_observability", matchId,
              providers: saved.providers,
              subrequests: saved.subrequests ?? { used: budget.used, max: 46, byProvider: {} },
              cacheHit: true
            }));
          } catch {}
        } else {
          for (const provider of providers) {
            const metric = metricsByProvider.get(provider.id);
            if (metric) metric.error = "cache_hit_without_saved_provider_metrics";
          }
          emitObservability();
        }
        diagnostic("cache_hit", { matchId, fingerprint });
        const headers = new Headers(cached.headers);
        headers.delete("x-nuvio-guide-observability");
        return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
      }
    } catch (error) {
      diagnostic("cache_key_failed", { matchId, error: error?.name ?? "CacheKeyError" });
    }

    const channelEntries = safeChannelEntries(meta, mappings);
    diagnostic("match_resolved", {
      matchId,
      channelCount: channelEntries.length,
      channels: channelEntries.map(({ name, providerName, ids }) => ({
        name, providerName, idCount: ids.length
      })),
      enabledProviders: providers.map((provider) => provider.id ?? "unknown")
    });

    // Each provider is isolated: malformed config, missing secrets, bad URLs or
    // addon-specific failures cannot reject the complete match request.
    let providerChain = Promise.resolve();
    const providerTasks = providers.map((provider) => {
      const task = providerChain.then(async () => {
        const metric = metricsByProvider.get(provider.id);
        const startedAt = Date.now();
        if (budget.exhausted || !budget.canRequest(provider.id)) {
          metric.error = budget.exhausted ? "global_budget_exhausted" : "provider_budget_reached";
          metric.streamCount = 0;
          budget.markSkipped(provider.id);
          metric.durationMs = 0;
          return { provider: provider.id, streams: [], status: "skipped" };
        }
        try {
          const baseValue = env?.[provider.baseUrlEnv];
          try { metric.baseUrlHost = baseValue ? new URL(baseValue).hostname : null; } catch {}
          const result = await providerFetcher(provider, channelEntries, env ?? {}, { fetchImpl, metrics: metric, budget });
          if (!Array.isArray(result)) { metric.error = metric.error ?? "invalid_provider_result"; metric.streamCount = 0; return { provider: provider.id, streams: [], status: "invalid_result" }; }
          metric.streamCount = result.length;
          return { provider: provider.id, streams: result, status: "fulfilled" };
        } catch (error) {
          metric.error = error?.name ?? "ProviderError"; metric.streamCount = 0;
          diagnostic("provider_failed", { provider: provider.id, error: metric.error });
          return { provider: provider.id, streams: [], status: "rejected" };
        } finally { metric.durationMs = Date.now() - startedAt; }
      });
      providerChain = task.then(() => undefined, () => undefined);
      return task;
    });
    const settledProviders = await Promise.allSettled(providerTasks);
    const providerResults = settledProviders.map((result, index) => {
      if (result.status === "fulfilled") return result.value;
      const provider = providers[index]; const metric = metricsByProvider.get(provider?.id);
      if (metric) { metric.error = result.reason?.name ?? "ProviderRejected"; metric.streamCount = 0; }
      return { provider: provider?.id ?? "unknown", streams: [], status: "rejected" };
    });
    if (budget.exhausted) {
      for (const provider of providers) {
        const metric = metricsByProvider.get(provider.id);
        if (metric && (metric.streamCount === 0 || metric.streamCount == null) && !metric.error) metric.error = "global_budget_exhausted";
      }
    }
    emitObservability();

    const providerStreams = providerResults.flatMap((result) => result.streams);
    diagnostic("provider_streams_aggregated", {
      matchId,
      providers: providerResults.map((result) => ({
        provider: result.provider,
        status: result.status,
        streamCount: result.streams.length
      }))
    });

    let streams = [];
    try {
      streams = validateAndDedupeStreams(providerStreams, "Nuvio Guide");
      if (!Array.isArray(streams)) streams = [];
    } catch (error) {
      diagnostic("stream_validation_failed", { matchId, error: error?.name ?? "ValidationError" });
      streams = [];
    }
    diagnostic("match_streams_aggregated", {
      matchId,
      providerStreamCount: providerStreams.length,
      finalStreamCount: streams.length,
      removedDuplicates: providerStreams.length - streams.length
    });

    const response = json({ streams });
    const observabilitySnapshot = {
      providers: Object.fromEntries(configuredProviders.map((provider) => [
        provider.id, metricsByProvider.get(provider.id)
      ])),
      subrequests: { used: budget.used, max: 46, byProvider: budget.providerUsage,
        budgetExhausted: budget.exhausted, skippedProviders: budget.skippedProviders }
    };
    response.headers.set("x-nuvio-guide-observability", JSON.stringify(observabilitySnapshot));
    const ttl = providers.length
      ? Math.min(...providers.map((provider) => {
          const value = Number(provider.cacheTtlSeconds);
          return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 300) : 15;
        }))
      : 15;
    if (key) await safeCachePut(cache, key, response, ttl, matchId);
    return response;
  } catch (error) {
    diagnostic("stream_handler_failed", { matchId, error: error?.name ?? "WorkerError" });
    return json({ streams: [] });
  }
}

export async function routeRequest(request, env, options) {
  try {
    const url = new URL(request.url);
    if (url.pathname === "/manifest.json" && request.method === "GET") {
      const assets = env?.ASSETS;
      return assets?.fetch ? await assets.fetch(request) : json({ error: "Not found" }, 404);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, OPTIONS",
          "access-control-allow-headers": "content-type"
        }
      });
    }
    if (url.pathname.startsWith("/stream/channel/") || url.pathname.startsWith("/addon/stream/channel/")) {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { allow: "GET, OPTIONS" });
      return await handleStreamRequest(request, env, options);
    }
    const assets = env?.ASSETS;
    if (assets?.fetch) return await assets.fetch(request);
    return json({ error: "Not found" }, 404);
  } catch (error) {
    diagnostic("route_failed", { error: error?.name ?? "WorkerError" });
    return json({ streams: [] });
  }
}
