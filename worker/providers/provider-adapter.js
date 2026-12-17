import { normalizeChannelName } from "../utils/normalize-channel.js";
import { inspectStreams } from "../utils/validate-stream.js";

const DEFAULT_TIMEOUT_MS = 2500;
const MAX_TIMEOUT_MS = 10000;
const DEFAULT_STREAM_TYPE = "tv";

function diagnostic(event, details = {}) {
  // Never log the base URL, request URL, query string, or secret value.
  console.log("[nuvio-guide][provider]", JSON.stringify({ event, ...details }));
}

function safeBaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.search || url.hash) return null;
    if (/\/manifest\.json\/?$/i.test(url.pathname)) {
      url.pathname = url.pathname.replace(/\/manifest\.json\/?$/i, "");
    }
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url;
  } catch {
    return null;
  }
}

function boundedTimeout(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.min(Math.floor(parsed), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
}

function channelEntry(value) {
  if (typeof value === "string") return { name: value, providerName: null, ids: [] };
  if (!value || typeof value !== "object") return { name: "", providerName: null, ids: [] };
  return {
    name: typeof value.name === "string" ? value.name : "",
    providerName: typeof value.providerName === "string" ? value.providerName : null,
    ids: Array.isArray(value.ids) ? value.ids : []
  };
}

export function buildProviderStreamUrl(baseUrlValue, channelId, streamType = DEFAULT_STREAM_TYPE) {
  const baseUrl = safeBaseUrl(baseUrlValue);
  if (!baseUrl || typeof channelId !== "string" || !channelId.trim()) return null;
  const type = typeof streamType === "string" && /^[a-z0-9_-]+$/i.test(streamType)
    ? streamType
    : DEFAULT_STREAM_TYPE;
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  const encodedId = encodeURIComponent(channelId.trim()).replace(/%3A/gi, ":");
  return new URL(`${baseUrl.origin}${basePath}/stream/${type}/${encodedId}.json`);
}

export async function fetchProviderStreams(provider, channelEntries, env, {
  fetchImpl = fetch,
  timeoutMs = provider.timeoutMs
} = {}) {
  if (!provider?.enabled || !provider.baseUrlEnv) {
    diagnostic("provider_skipped", { provider: provider?.id ?? "unknown", reason: "disabled_or_missing_baseUrlEnv" });
    return [];
  }

  const baseUrlValue = env?.[provider.baseUrlEnv];
  const baseUrl = safeBaseUrl(baseUrlValue);
  if (!baseUrl) {
    diagnostic("provider_skipped", { provider: provider.id, reason: baseUrlValue ? "invalid_base_url" : "missing_secret" });
    return [];
  }

  const channelMap = provider.channelMap && typeof provider.channelMap === "object" ? provider.channelMap : {};
  const ids = [];
  const seenIds = new Set();
  const providerKey = normalizeChannelName(provider.name);

  for (const rawEntry of channelEntries ?? []) {
    const entry = channelEntry(rawEntry);
    const exactIds = entry.ids.filter((id) => typeof id === "string" && id.trim());
    const isExactProviderEntry = exactIds.length > 0 && normalizeChannelName(entry.providerName) === providerKey;
    const candidates = isExactProviderEntry
      ? exactIds
      : (channelMap[normalizeChannelName(entry.name)] ?? []);

    for (const id of Array.isArray(candidates) ? candidates : []) {
      if (typeof id === "string" && id.trim() && !seenIds.has(id.trim())) {
        seenIds.add(id.trim());
        ids.push(id.trim());
      }
    }
  }

  diagnostic("provider_channels_resolved", {
    provider: provider.id,
    streamType: provider.streamType ?? DEFAULT_STREAM_TYPE,
    channelCount: (channelEntries ?? []).length,
    requestCount: ids.length,
    channelIds: ids
  });

  if (!ids.length) return [];
  const timeout = boundedTimeout(timeoutMs);
  const requests = ids.map(async (id) => {
    const endpoint = buildProviderStreamUrl(baseUrlValue, id, provider.streamType);
    if (!endpoint) {
      diagnostic("request_skipped", { provider: provider.id, channelId: id, reason: "invalid_endpoint" });
      return [];
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("provider timeout"), timeout);
    try {
      const response = await fetchImpl(endpoint, {
        method: "GET",
        headers: {
          accept: "application/json",
          "user-agent": "Nuvio-Guide-Cloudflare-Worker/1.0"
        },
        signal: controller.signal
      });

      if (!response.ok) {
        diagnostic("http_error", {
          provider: provider.id,
          channelId: id,
          status: response.status,
          statusText: response.statusText,
          contentType: response.headers?.get?.("content-type") ?? null
        });
        return [];
      }

      let payload;
      try {
        payload = await response.json();
      } catch (error) {
        diagnostic("invalid_json", {
          provider: provider.id,
          channelId: id,
          error: error?.name ?? "ParseError",
          contentType: response.headers?.get?.("content-type") ?? null
        });
        return [];
      }

      const rawStreams = Array.isArray(payload?.streams) ? payload.streams : [];
      const inspected = inspectStreams(rawStreams, provider.name);
      diagnostic("response_processed", {
        provider: provider.id,
        channelId: id,
        rootKeys: payload && typeof payload === "object" ? Object.keys(payload).slice(0, 20) : [],
        rawStreamCount: rawStreams.length,
        acceptedStreamCount: inspected.streams.length,
        rejected: inspected.rejected
      });
      return inspected.streams;
    } catch (error) {
      diagnostic("request_failed", {
        provider: provider.id,
        channelId: id,
        error: error?.name === "AbortError" ? "Timeout" : (error?.name ?? "FetchError")
      });
      return [];
    } finally {
      clearTimeout(timer);
    }
  });

  const settled = await Promise.allSettled(requests);
  return settled.flatMap((result) => result.status === "fulfilled" ? result.value : []);
}
