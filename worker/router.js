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

async function fetchStaticMeta(request, env, matchId) {
  try {
    const assets = env?.ASSETS;
    if (!assets || typeof assets.fetch !== "function") {
      diagnostic("meta_unavailable", { matchId, reason: "assets_binding_missing" });
      return null;
    }
    const metaUrl = new URL("/meta/channel/" + encodeURIComponent(matchId) + ".json", request.url);
    const response = await assets.fetch(new Request(metaUrl, { method: "GET" }));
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

    const providers = Array.isArray(config?.providers)
      ? config.providers.filter((provider) => provider && provider.enabled === true)
      : [];
    const meta = await fetchStaticMeta(request, env, matchId);
    if (!meta) return json({ streams: [] });

    const fingerprint = cacheFingerprint(config, providers, env, meta);
    let key = null;
    try {
      key = cacheKey(request, matchId, fingerprint);
      const cached = await safeCacheMatch(cache, key, matchId);
      if (cached) {
        diagnostic("cache_hit", { matchId, fingerprint });
        return cached;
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
    const providerResults = await Promise.all(providers.map(async (provider) => {
      const providerId = typeof provider.id === "string" ? provider.id : "unknown";
      try {
        const result = await providerFetcher(provider, channelEntries, env ?? {}, { fetchImpl });
        if (!Array.isArray(result)) {
          diagnostic("provider_invalid_result", { provider: providerId });
          return { provider: providerId, streams: [], status: "invalid_result" };
        }
        return { provider: providerId, streams: result, status: "fulfilled" };
      } catch (error) {
        diagnostic("provider_failed", { provider: providerId, error: error?.name ?? "ProviderError" });
        return { provider: providerId, streams: [], status: "rejected" };
      }
    }));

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
