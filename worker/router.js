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
  if (!env.ASSETS?.fetch) return null;
  const metaUrl = new URL("/meta/channel/" + encodeURIComponent(matchId) + ".json", request.url);
  const response = await env.ASSETS.fetch(new Request(metaUrl, { method: "GET" }));
  if (!response.ok) return null;
  try {
    const payload = await response.json();
    return payload?.meta ?? null;
  } catch {
    return null;
  }
}

function cacheKey(request, matchId) {
  const url = new URL(request.url);
  url.pathname = "/__worker_cache/stream/channel/" + encodeURIComponent(matchId) + ".json";
  url.search = "";
  return new Request(url.toString(), { method: "GET" });
}

export async function handleStreamRequest(request, env, {
  fetchImpl = fetch,
  cache = globalThis.caches?.default,
  config = providersConfig,
  mappings = channelMappings
} = {}) {
  const matchId = matchIdFromPath(new URL(request.url).pathname);
  if (!matchId) return json({ error: "Not found" }, 404);

  const key = cacheKey(request, matchId);
  if (cache?.match) {
    const cached = await cache.match(key);
    if (cached) return cached;
  }

  const meta = await fetchStaticMeta(request, env, matchId);
  if (!meta) return json({ streams: [] });

  const channelEntries = getChannelEntriesFromMeta(meta, mappings);
  const providers = Array.isArray(config?.providers)
    ? config.providers.filter((provider) => provider?.enabled === true)
    : [];

  const settled = await Promise.allSettled(providers.map((provider) =>
    fetchProviderStreams(provider, channelEntries, env, { fetchImpl })
  ));
  const allStreams = settled.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  const streams = validateAndDedupeStreams(allStreams, "Nuvio Guide");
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
