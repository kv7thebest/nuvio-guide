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

async function resolveChannelIdsFromCatalog(provider, baseUrl, requestedNames, fetchImpl, timeout) {
  const requestJson = async (stage, url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("provider timeout"), timeout);
    try {
      const response = await fetchImpl(url, { method: "GET", headers: { accept: "application/json", "user-agent": "Nuvio-Guide-Cloudflare-Worker/1.0" }, signal: controller.signal });
      if (!response.ok) { diagnostic("http_error", { provider: provider.id, stage, status: response.status, statusText: response.statusText, contentType: response.headers?.get?.("content-type") ?? null }); return null; }
      try { return await response.json(); } catch (error) { diagnostic("invalid_json", { provider: provider.id, stage, error: error?.name ?? "ParseError", contentType: response.headers?.get?.("content-type") ?? null }); return null; }
    } catch (error) { diagnostic("request_failed", { provider: provider.id, stage, error: error?.name === "AbortError" ? "Timeout" : (error?.name ?? "FetchError") }); return null; }
    finally { clearTimeout(timer); }
  };
  let basePath = baseUrl.pathname;
  while (basePath.endsWith("/")) basePath = basePath.slice(0, -1);
  const at = (path) => new URL(baseUrl.origin + basePath + path);
  const manifest = await requestJson("manifest", at("/manifest.json"));
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) { diagnostic("provider_manifest_unusable", { provider: provider.id, reason: "invalid_or_unavailable_manifest" }); return []; }
  const catalogs = Array.isArray(manifest.catalogs) ? manifest.catalogs : [];
  const catalogType = provider.catalogType || "channel";
  const channelCatalogs = catalogs.filter((item) => item && item.type === catalogType && typeof item.id === "string" && item.id.trim());
  diagnostic("provider_manifest_processed", { provider: provider.id, resources: Array.isArray(manifest.resources) ? manifest.resources.filter((x) => typeof x === "string") : [], types: Array.isArray(manifest.types) ? manifest.types.filter((x) => typeof x === "string") : [], catalogCount: catalogs.length, channelCatalogCount: channelCatalogs.length, catalogType });
  if (!channelCatalogs.length) { diagnostic("provider_catalogs_unavailable", { provider: provider.id, reason: "no_channel_catalogs", catalogType }); return []; }
  const wanted = new Set(requestedNames.map(normalizeChannelName));
  const groups = await Promise.all(channelCatalogs.map(async (catalog) => {
    const url = at("/catalog/" + encodeURIComponent(catalog.type) + "/" + encodeURIComponent(catalog.id) + ".json");
    const payload = await requestJson("catalog", url);
    const metas = Array.isArray(payload?.metas) ? payload.metas : [];
    diagnostic("provider_catalog_processed", { provider: provider.id, catalogType, metaCount: metas.length, payloadKeys: payload && typeof payload === "object" ? Object.keys(payload).slice(0, 12) : [] });
    return metas;
  }));
  const resolved = []; const seen = new Set();
  for (const metas of groups) for (const meta of metas) {
    if (!meta || typeof meta !== "object" || typeof meta.id !== "string" || !meta.id.trim()) continue;
    const name = typeof meta.name === "string" ? meta.name : (typeof meta.title === "string" ? meta.title : "");
    if (!name || !wanted.has(normalizeChannelName(name)) || seen.has(meta.id.trim())) continue;
    seen.add(meta.id.trim()); resolved.push({ id: meta.id.trim(), name });
  }
  diagnostic("provider_catalog_channels_resolved", { provider: provider.id, requestedChannelCount: requestedNames.length, resolvedChannelCount: resolved.length, unresolvedChannels: requestedNames.filter((name) => !resolved.some((item) => normalizeChannelName(item.name) === normalizeChannelName(name))) });
  return resolved.map((item) => item.id);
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
  const requestedNames = [];
  const providerKey = normalizeChannelName(provider.name);

  for (const rawEntry of channelEntries ?? []) {
    const entry = channelEntry(rawEntry);
    const exactIds = entry.ids.filter((id) => typeof id === "string" && id.trim());
    const isExactProviderEntry = exactIds.length > 0 && normalizeChannelName(entry.providerName) === providerKey;
    if (isExactProviderEntry) {
      for (const id of exactIds) if (!seenIds.has(id.trim())) { seenIds.add(id.trim()); ids.push(id.trim()); }
      continue;
    }
    const candidates = channelMap[normalizeChannelName(entry.name)] ?? [];
    for (const candidate of Array.isArray(candidates) ? candidates : []) {
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      if (provider.resolveChannelIdsFromCatalog) {
        if (!requestedNames.some((name) => normalizeChannelName(name) === normalizeChannelName(candidate))) requestedNames.push(candidate.trim());
      } else if (!seenIds.has(candidate.trim())) {
        seenIds.add(candidate.trim()); ids.push(candidate.trim());
      }
    }
  }

  const timeout = boundedTimeout(timeoutMs);
  diagnostic("provider_channel_candidates", { provider: provider.id, channelCount: (channelEntries ?? []).length, candidateIdCount: ids.length, candidateNameCount: requestedNames.length, resolutionMode: provider.resolveChannelIdsFromCatalog ? "manifest_catalog" : "static_map" });
  if (!ids.length && !requestedNames.length) return [];
  if (provider.resolveChannelIdsFromCatalog && requestedNames.length) {
    const resolvedIds = await resolveChannelIdsFromCatalog(provider, baseUrl, requestedNames, fetchImpl, timeout);
    for (const id of resolvedIds) if (!seenIds.has(id)) { seenIds.add(id); ids.push(id); }
  }
  diagnostic("provider_channels_resolved", { provider: provider.id, streamType: provider.streamType ?? DEFAULT_STREAM_TYPE, channelCount: (channelEntries ?? []).length, requestCount: ids.length });
  if (!ids.length) { diagnostic("provider_no_stream_requests", { provider: provider.id, reason: provider.resolveChannelIdsFromCatalog ? "no_catalog_id_matches" : "no_channel_mapping" }); return []; }

  const requests = ids.map(async (id) => {
    const endpoint = buildProviderStreamUrl(baseUrlValue, id, provider.streamType);
    if (!endpoint) {
      diagnostic("request_skipped", { provider: provider.id, channelId: provider.id === "froststream" ? undefined : id, reason: "invalid_endpoint" });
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
          channelId: provider.id === "froststream" ? undefined : id,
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
          channelId: provider.id === "froststream" ? undefined : id,
          error: error?.name ?? "ParseError",
          contentType: response.headers?.get?.("content-type") ?? null
        });
        return [];
      }

      const rawStreams = Array.isArray(payload?.streams) ? payload.streams : [];
      const inspected = inspectStreams(rawStreams, provider.name);
      diagnostic("response_processed", {
        provider: provider.id,
        channelId: provider.id === "froststream" ? undefined : id,
        httpStatus: response.status,
        contentType: response.headers?.get?.("content-type") ?? null,
        rootKeys: payload && typeof payload === "object" ? Object.keys(payload).slice(0, 20) : [],
        rawStreamCount: rawStreams.length,
        acceptedStreamCount: inspected.streams.length,
        rejected: inspected.rejected,
        payloadShape: Array.isArray(payload) ? "array" : (!Array.isArray(payload?.streams) ? "streams_field_missing" : (rawStreams.length ? "streams_nonempty" : "streams_empty"))
      });
      return inspected.streams;
    } catch (error) {
      diagnostic("request_failed", {
        provider: provider.id,
        channelId: provider.id === "froststream" ? undefined : id,
        error: error?.name === "AbortError" ? "Timeout" : (error?.name ?? "FetchError")
      });
      return [];
    } finally {
      clearTimeout(timer);
    }
  });

  const settled = await Promise.allSettled(requests);
  const output = settled.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  diagnostic("provider_requests_completed", {
    provider: provider.id,
    requestCount: ids.length,
    fulfilledRequestCount: settled.filter((result) => result.status === "fulfilled").length,
    streamCount: output.length
  });
  return output;
}
