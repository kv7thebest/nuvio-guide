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
  console.log("[nuvio-guide][router]", JSON.stringify({ event, ...details }));
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...headers }
  });
}

function matchIdFromPath(pathname) {
  const match = pathname.match(/^\/(?:addon\/)?stream\/channel\/([^/]+)\.json$/);
  if (!match) return null;
  let id;
  try { id = decodeURIComponent(match[1]); } catch { return null; }
  return /^nuvio-guide-[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

async function fetchStaticMeta(request, env, matchId) {
  if (!env.ASSETS?.fetch) {
    diagnostic("meta_unavailable", { matchId, reason: "assets_binding_missing" });
    return null;
  }
  const metaUrl = new URL("/meta/channel/" + encodeURIComponent(matchId) + ".json", request.url);
  const response = await env.ASSETS.fetch(new Request(metaUrl, { method: "GET" }));
  if (!response.ok) {
    diagnostic("meta_unavailable", { matchId, status: response.status });
    return null;
  }
  try {
    const payload = await response.json();
    return payload?.meta ?? null;
  } catch (error) {
    diagnostic("meta_invalid_json", { matchId, error: error?.name ?? "ParseError" });
    return null;
  }
}

function cacheKey(request, matchId, providers = []) {
  const url = new URL(request.url);
  // The response is an aggregate of all enabled providers. Include their ordered
  // identities in the key so a provider topology change cannot reuse an older
  // cached aggregate that was built before the new fallback was enabled.
  const providerSet = providers.map((provider) => provider?.id ?? "unknown").join(",");
  url.pathname = "/__worker_cache/v2/stream/channel/" +
    encodeURIComponent(providerSet) + "/" + encodeURIComponent(matchId) + ".json";
  url.search = "";
  return new Request(url.toString(), { method: "GET" });
}

export async function handleStreamRequest(request, env, {
  fetchImpl = fetch,
  cache = globalThis.caches?.default,
  config = providersConfig,
  mappings = channelMappings,
  providerFetcher = fetchProviderStreams
} = {}) {
  const matchId = matchIdFromPath(new URL(request.url).pathname);
  if (!matchId) return json({ error: "Not found" }, 404);

  const providersForCache = Array.isArray(config?.providers)
    ? config.providers.filter((provider) => provider?.enabled === true)
    : [];
  const key = cacheKey(request, matchId, providersForCache);
  if (cache?.match) {
    const cached = await cache.match(key);
    if (cached) {
      diagnostic("cache_hit", { matchId });
      return cached;
    }
  }

  const meta = await fetchStaticMeta(request, env, matchId);
  if (!meta) return json({ streams: [] });

  const channelEntries = getChannelEntriesFromMeta(meta, mappings);
  const providers = Array.isArray(config?.providers)
    ? config.providers.filter((provider) => provider?.enabled === true)
    : [];
  diagnostic("match_resolved", {
    matchId,
    channelCount: channelEntries.length,
    channels: channelEntries.map(({ name, providerName, ids }) => ({
      name, providerName, idCount: ids.length
    })),
    enabledProviders: providers.map((provider) => provider.id)
  });

  // Each provider is an independent fallback. Normalize failures and malformed
  // adapter results at this boundary so one provider can never poison aggregation.
  const providerResults = await Promise.all(providers.map(async (provider) => {
    try {
      const result = await providerFetcher(provider, channelEntries, env, { fetchImpl });
      if (!Array.isArray(result)) {
        diagnostic("provider_invalid_result", { provider: provider?.id ?? "unknown" });
        return { provider: provider?.id ?? "unknown", streams: [], status: "invalid_result" };
      }
      return { provider: provider?.id ?? "unknown", streams: result, status: "fulfilled" };
    } catch (error) {
      diagnostic("provider_failed", {
        provider: provider?.id ?? "unknown",
        error: error?.name ?? "ProviderError"
      });
      return { provider: provider?.id ?? "unknown", streams: [], status: "rejected" };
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
  const streams = validateAndDedupeStreams(providerStreams, "Nuvio Guide");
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
  if (cache?.put && ttl > 0) {
    const cachedResponse = new Response(response.clone().body, {
      status: response.status,
      headers: { ...Object.fromEntries(response.headers), "cache-control": "public, max-age=0, s-maxage=" + ttl }
    });
    await cache.put(key, cachedResponse);
  }
  return response;
}

export async function routeRequest(request, env, options) {
  const url = new URL(request.url);
  if (url.pathname === "/manifest.json" && request.method === "GET") {
    return env.ASSETS?.fetch ? env.ASSETS.fetch(request) : json({ error: "Not found" }, 404);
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
    return handleStreamRequest(request, env, options);
  }
  if (env.ASSETS?.fetch) return env.ASSETS.fetch(request);
  return json({ error: "Not found" }, 404);
}
