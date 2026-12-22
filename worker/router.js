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
      cacheSchemaVersion: 6,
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
  url.pathname = "/__worker_cache/v6/stream/channel/" +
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
      eventId: typeof meta?.id === "string" ? meta.id : null,
      name: entry.name,
      providerName: typeof entry.providerName === "string" ? entry.providerName : null,
      ids: Array.isArray(entry.ids) ? entry.ids.filter((id) => typeof id === "string" && id.trim()) : [],
      providerMappings: entry.providerMappings && typeof entry.providerMappings === "object" && !Array.isArray(entry.providerMappings) ? entry.providerMappings : null
    })) : [];
  } catch (error) {
    diagnostic("channel_entries_invalid", { matchId: meta?.id ?? null, error: error?.name ?? "NormalizeError" });
    return [];
  }
}


function createSubrequestBudget({ maxTotal = 46, maxPerProvider = 46, providerIds = [] } = {}) {
  let used = 0, exhausted = false, drainScheduled = false, cursor = 0, streamReserve = 0;
  const perProvider = new Map(), inFlight = new Map(), skippedProviders = new Set();
  const ids = [...new Set(providerIds.filter((id) => typeof id === "string" && id))];
  const queues = new Map(), laneOrder = [];
  const isCatalogLane = (laneKey) => typeof laneKey === "string" && laneKey.endsWith("|catalog");
  const canSpend = (providerId, laneKey = null) => {
    const ceiling = isCatalogLane(laneKey) ? maxTotal - streamReserve : maxTotal;
    return used < ceiling &&
      (providerId === "worker" || (perProvider.get(providerId) ?? 0) < maxPerProvider);
  };
  const cloneResponse = (response) => response && typeof response.clone === "function" ? response.clone() : response;
  const dispatch = (item) => {
    used += 1;
    if (item.providerId !== "worker") perProvider.set(item.providerId, (perProvider.get(item.providerId) ?? 0) + 1);
    Promise.resolve().then(item.operation).then(item.resolve, item.reject).finally(() => {
      if (inFlight.get(item.key) === item.promise) inFlight.delete(item.key);
    });
  };
  const resolveQueuedAsSkipped = () => {
    for (const [laneKey, queue] of queues) {
      while (queue.length) {
        const item = queue.shift();
        if (item.providerId !== "worker") skippedProviders.add(item.providerId);
        item.resolve({ budgetSkipped: true, reason: "global_budget" });
      }
      queues.set(laneKey, queue);
    }
  };
  const drain = () => {
    let dispatched = true;
    while (used < maxTotal && dispatched) {
      dispatched = false;
      const laneCount = laneOrder.length;
      for (let attempt = 0; attempt < laneCount; attempt += 1) {
        if (!laneCount) break;
        const index = cursor % laneCount;
        cursor = (cursor + 1) % laneCount;
        const queue = queues.get(laneOrder[index]);
        const item = queue?.[0];
        if (!item) continue;
        if (isCatalogLane(item.laneKey) && used >= maxTotal - streamReserve) {
          queue.shift();
          if (item.providerId !== "worker") skippedProviders.add(item.providerId);
          item.resolve({ budgetSkipped: true, reason: "catalog_reserve" });
          dispatched = true;
          break;
        }
        if ((perProvider.get(item.providerId) ?? 0) >= maxPerProvider) continue;
        queue.shift();
        dispatch(item);
        dispatched = true;
        break;
      }
    }
    if (used >= maxTotal && [...queues.values()].some((queue) => queue.length)) {
      exhausted = true;
      resolveQueuedAsSkipped();
    }
  };
  const scheduleDrain = () => {
    if (drainScheduled) return;
    drainScheduled = true;
    Promise.resolve().then(() => { drainScheduled = false; drain(); });
  };
  return {
    run(key, providerId, operation, laneKey = providerId) {
      if (inFlight.has(key)) return inFlight.get(key).then(cloneResponse);
      if (!canSpend(providerId, laneKey)) {
        if (isCatalogLane(laneKey) && used >= maxTotal - streamReserve) {
          return Promise.resolve({ budgetSkipped: true, reason: "catalog_reserve" });
        }
        if (used >= maxTotal) {
          exhausted = true;
          if (providerId !== "worker") skippedProviders.add(providerId);
          return Promise.resolve({ budgetSkipped: true, reason: "global_budget" });
        }
        return Promise.resolve({ budgetSkipped: true, reason: "provider_limit" });
      }
      let resolveItem, rejectItem;
      const pending = new Promise((resolve, reject) => { resolveItem = resolve; rejectItem = reject; });
      const item = { key, providerId, operation, laneKey, promise: pending, resolve: resolveItem, reject: rejectItem };
      inFlight.set(key, pending);
      if (providerId === "worker") dispatch(item);
      else {
        const lane = String(laneKey || providerId);
        if (!queues.has(lane)) { queues.set(lane, []); laneOrder.push(lane); }
        queues.get(lane).push(item);
        scheduleDrain();
      }
      return pending.then(cloneResponse);
    },
    canRequest: canSpend,
    reserveStreams(count) {
      const requested = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
      streamReserve = Math.min(Math.max(0, maxTotal - used), requested);
      scheduleDrain();
      return streamReserve;
    },
    markSkipped(providerId) { if (providerId && providerId !== "worker" && used >= maxTotal) skippedProviders.add(providerId); },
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
        metric.unqueriedChannels = [...new Set(metric.unqueriedChannels ?? [])];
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
    // Protect one stream lookup per scheduled (channel, provider) pair before
    // catalog discovery/pagination can consume the shared 46-subrequest budget.
    const streamRequestReserve = budget.reserveStreams(channelEntries.length * providers.length);
    diagnostic("match_resolved", {
      streamRequestReserve,
      matchId,
      channelCount: channelEntries.length,
      channels: channelEntries.map(({ name, providerName, ids }) => ({
        name, providerName, idCount: ids.length
      })),
      enabledProviders: providers.map((provider) => provider.id ?? "unknown")
    });

    // Each provider is isolated: malformed config, missing secrets, bad URLs or
    // addon-specific failures cannot reject the complete match request.
    const providerTasks = providers.map(async (provider) => {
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
    const incompleteProviders = providers.filter((provider) => {
      const metric = metricsByProvider.get(provider.id);
      if (!metric) return false;
      const matchedWithoutStreams = Array.isArray(metric.matchedChannelIds) &&
        metric.matchedChannelIds.length > 0 && metric.streamCount === 0;
      const rejectedAllRawStreams = (metric.streamResponseDiagnostics?.rawStreamCount ?? 0) > 0 &&
        (metric.streamResponseDiagnostics?.acceptedStreamCount ?? 0) === 0;
      const expectedNoMatch = ["no_channel_mapping", "no_catalog_channel_matches", "no_supported_catalogs"]
        .includes(metric.error);
      return Boolean((metric.error && !expectedNoMatch) || matchedWithoutStreams || rejectedAllRawStreams);
    }).map((provider) => provider.id);
    if (key && incompleteProviders.length === 0) await safeCachePut(cache, key, response, ttl, matchId);
    else if (incompleteProviders.length) diagnostic("cache_write_skipped", {
      matchId, reason: "incomplete_provider_results", providers: incompleteProviders
    });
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
