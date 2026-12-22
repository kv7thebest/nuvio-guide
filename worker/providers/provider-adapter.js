import { normalizeChannelName } from "../utils/normalize-channel.js";
import { inspectStreams } from "../utils/validate-stream.js";

const DEFAULT_TIMEOUT_MS = 2500;
const MAX_TIMEOUT_MS = 10000;
const DEFAULT_STREAM_TYPE = "tv";
const MAX_CATALOG_EXTRA_PAGES = 3;
const CATALOG_PAGE_BATCH_SIZE = 1;
const MAX_CATALOG_SEARCH_TERMS = 2;


const CATALOG_MEMORY_TTL_MS = 20_000;
const FAILED_STREAM_TTL_MS = 8_000;
const catalogMemoryCache = new Map();
const failedStreamCache = new Map();
const failedCatalogPageCache = new Map();
const FAILED_CATALOG_PAGE_TTL_MS = 15_000;

function pruneTimedCache(cache, maxEntries = 300) {
  const now = Date.now();
  for (const [key, item] of cache) if (item.expiresAt <= now) cache.delete(key);
  while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
}
function catalogCacheKey(provider, baseUrl, catalogType, catalogId, eventId = null) {
  return [eventId ?? "unscoped", provider.id, baseUrl.host, baseUrl.pathname, catalogType, catalogId].join("|");
}
function getCatalogCache(key) {
  pruneTimedCache(catalogMemoryCache);
  const item = catalogMemoryCache.get(key);
  return item ? item.payload : null;
}
function setCatalogCache(key, payload) {
  pruneTimedCache(catalogMemoryCache);
  catalogMemoryCache.set(key, { payload, expiresAt: Date.now() + CATALOG_MEMORY_TTL_MS });
}
function streamFailureKey(provider, baseUrl, streamType, channelId) {
  return [provider.id, baseUrl.host, baseUrl.pathname, streamType, channelId].join("|");
}
function streamFailedRecently(key) {
  pruneTimedCache(failedStreamCache);
  return failedStreamCache.has(key);
}
function markStreamFailed(key) {
  pruneTimedCache(failedStreamCache);
  failedStreamCache.set(key, { expiresAt: Date.now() + FAILED_STREAM_TTL_MS });
}
function isBudgetSkipped(value) { return Boolean(value && value.budgetSkipped); }

function diagnostic(event, details = {}) {
  // Never log the base URL, request URL, query string, or secret value.
  console.log("[nuvio-guide][provider]", JSON.stringify({ event, ...details }));
}

function extractCatalogMetas(payload) {
  if (Array.isArray(payload)) return payload;
  for (const value of [payload?.metas, payload?.data?.metas, payload?.catalog?.metas, payload?.channels, payload?.data?.channels, payload?.items, payload?.results]) if (Array.isArray(value)) return value;
  return [];
}
function extractStreams(payload) {
  if (Array.isArray(payload)) return payload;
  for (const value of [payload?.streams, payload?.data?.streams, payload?.result?.streams, payload?.results, payload?.items]) if (Array.isArray(value)) return value;
  return [];
}
function setMetricError(metrics, value) { if (metrics && !metrics.error) metrics.error = value; }
function safeCatalogLabel(value) {
  if (typeof value !== "string") return null;
  return value.trim()
    .replace(/https?:\/\/[^\s]+/gi, "[url]")
    .replace(/\?[^\s]*/g, (query) => query.startsWith("?") ? "?[redacted]" : query)
    .replace(/\b(token|access[_-]?token|api[_-]?key|authorization|secret|password)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .slice(0, 100);
}

const SPORT_SPECIFIC_NAME_PATTERN = /(?:sport|espn|premiere|caz[eé]|x[\s-]?sport|nsport|band|disney|hbo|prime|paramount|\bge\b)/i;
const BROADCAST_AFFILIATE_NAME_PATTERN = /(?:globo|sbt)/i;
const NTC_TV_FALLBACK_TERMS = ["sportv", "caze", "xsport", "espn", "premiere", "f1"];
const NTC_TV_OPEN_BROADCAST_TERMS = ["globo", "sbt"];

function getSportNameMatches(groups) {
  const matches = groups.flatMap((group) => group.metas.flatMap((meta) => {
    if (!meta || typeof meta !== "object") return [];
    const name = typeof meta.name === "string" ? meta.name : "";
    const title = typeof meta.title === "string" ? meta.title : "";
    const nameMatchesSport = SPORT_SPECIFIC_NAME_PATTERN.test(name);
    const titleMatchesSport = SPORT_SPECIFIC_NAME_PATTERN.test(title);
    const nameMatchesAffiliate = BROADCAST_AFFILIATE_NAME_PATTERN.test(name);
    const titleMatchesAffiliate = BROADCAST_AFFILIATE_NAME_PATTERN.test(title);
    if (!nameMatchesSport && !titleMatchesSport && !nameMatchesAffiliate && !titleMatchesAffiliate) return [];
    return {
      catalogType: safeCatalogLabel(group.catalogType),
      name: nameMatchesSport || nameMatchesAffiliate ? safeCatalogLabel(name) : null,
      title: titleMatchesSport || titleMatchesAffiliate ? safeCatalogLabel(title) : null,
      priority: nameMatchesSport || titleMatchesSport ? 0 : 1
    };
  }));
  return matches
    .sort((a, b) => a.priority - b.priority)
    .slice(0, 200)
    .map(({ priority, ...match }) => match);
}

function normalizeCatalogChannelName(value) {
  return normalizeChannelName(value)
    // Keep + and ! as meaningful parts of channel names.
    .replace(/\b0+(\d+)\b/g, "$1")
    .replace(/(?:FULLHD|FHD|HD|SD|UHD|4K|H265|HEVC)$/i, "")
    .trim();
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
    ids: Array.isArray(value.ids) ? value.ids : [],
    providerMappings: value.providerMappings && typeof value.providerMappings === "object" && !Array.isArray(value.providerMappings) ? value.providerMappings : null,
    eventId: typeof value.eventId === "string" ? value.eventId : null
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

function getNtcTvFallbackTargetTerms(requestedNames, requestedChannelLabels) {
  const requestedLabels = [...requestedNames, ...requestedChannelLabels]
    .map((value) => normalizeChannelName(value).replace(/\s+/g, ""))
    .filter(Boolean);
  const requestedTerms = NTC_TV_FALLBACK_TERMS.filter((term) => {
    const normalizedTerm = normalizeChannelName(term).replace(/\s+/g, "");
    return requestedLabels.some((label) => label.includes(normalizedTerm));
  });
  const asksForOpenBroadcast = requestedLabels.some((label) =>
    label === "GLOBO" || label === "SBT" || label.includes("TVABERTA")
  );
  const requestedOpenBroadcastTerms = asksForOpenBroadcast ? NTC_TV_OPEN_BROADCAST_TERMS : [];
  return [...requestedTerms, ...requestedOpenBroadcastTerms];
}

function hasNtcTvFallbackTargets(requestedNames, requestedChannelLabels) {
  return getNtcTvFallbackTargetTerms(requestedNames, requestedChannelLabels).length > 0;
}

function findNtcTvFallbackChannels(groups, requestedNames, requestedChannelLabels) {
  const targetTerms = getNtcTvFallbackTargetTerms(requestedNames, requestedChannelLabels);
  if (!targetTerms.length) return [];

  const fallback = [];
  const seen = new Set();
  for (const group of groups) {
    if (group.catalogType !== "tv") continue;
    for (const meta of group.metas) {
      if (!meta || typeof meta !== "object" || typeof meta.id !== "string" || !meta.id.trim()) continue;
      const name = typeof meta.name === "string" ? meta.name.trim() : "";
      const title = typeof meta.title === "string" ? meta.title.trim() : "";
      const matchingName = [name, title].find((value) => {
        const normalized = normalizeChannelName(value).replace(/\s+/g, "");
        return normalized && targetTerms.some((term) => {
          const normalizedTerm = normalizeChannelName(term).replace(/\s+/g, "");
          const index = normalized.indexOf(normalizedTerm);
          if (index < 0) return false;
          // A punctuation suffix changes the channel identity: SPORTV+ must
          // not be treated as SPORTV by the broad NTC fallback.
          const nextCharacter = normalized[index + normalizedTerm.length] ?? "";
          return nextCharacter !== "+" && nextCharacter !== "!";
        });
      });
      if (!matchingName) continue;
      const id = meta.id.trim();
      const key = group.catalogType + "|" + id;
      if (seen.has(key)) continue;
      seen.add(key);
      fallback.push({ id, name: matchingName, streamType: "tv" });
      if (fallback.length >= 200) return fallback;
    }
  }
  return fallback;
}

async function resolveChannelIdsFromCatalog(provider, baseUrl, requestedNames, fetchImpl, timeout, requestedChannelLabels = [], channelMap = {}, metrics = null, budget = null, eventId = null) {
  const requestJson = async (stage, url, details = {}, timeoutOverride = timeout) => {
    const failureKey = (eventId ?? "unscoped") + "|" + provider.id + "|" + url.host + url.pathname;
    pruneTimedCache(failedCatalogPageCache);
    if (provider.id === "bsweb-tv" && stage === "catalog_page" && failedCatalogPageCache.has(failureKey)) {
      setMetricError(metrics, "catalog_page_circuit_open");
      return null;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("provider timeout"), timeoutOverride);
    try {
      const performFetch = () => fetchImpl(url, { method: "GET", headers: { accept: "application/json", "user-agent": "Nuvio-Guide-Cloudflare-Worker/1.0" }, signal: controller.signal });
      const response = budget
        ? await budget.run(provider.id + ":" + stage + ":" + url.pathname, provider.id, performFetch, provider.id + "|catalog")
        : await performFetch();
      if (isBudgetSkipped(response)) {
        setMetricError(metrics, response.reason === "global_budget" ? "global_budget_exhausted"
          : "provider_budget_reached");
        if (metrics && requestedChannelLabels.length) {
          metrics.unqueriedChannels ??= [];
          for (const label of requestedChannelLabels) {
            if (label && !metrics.unqueriedChannels.includes(label)) metrics.unqueriedChannels.push(label);
          }
        }
        return null;
      }
      if (!response.ok) {
        if (provider.id === "bsweb-tv" && stage === "catalog_page" && response.status === 404) {
          failedCatalogPageCache.set(failureKey, { expiresAt: Date.now() + FAILED_CATALOG_PAGE_TTL_MS });
          pruneTimedCache(failedCatalogPageCache);
        }
        setMetricError(metrics, stage + "_http_" + response.status);
        diagnostic("http_error", { provider: provider.id, stage, ...details, status: response.status, statusText: response.statusText, contentType: response.headers?.get?.("content-type") ?? null });
        return null;
      }
      try {
        let payload;
        if (typeof response.text === "function") {
          const raw = (await response.text()).replace(/^\uFEFF/, "").trim();
          try {
            payload = JSON.parse(raw);
          } catch (primaryError) {
            const firstObject = raw.indexOf("{");
            const lastObject = raw.lastIndexOf("}");
            if (firstObject < 0 || lastObject <= firstObject) throw primaryError;
            payload = JSON.parse(raw.slice(firstObject, lastObject + 1));
          }
        } else {
          payload = await response.json();
        }
        diagnostic("provider_request_succeeded", { provider: provider.id, stage, ...details, status: response.status, contentType: response.headers?.get?.("content-type") ?? null });
        return payload;
      } catch (error) {
        setMetricError(metrics, stage + "_invalid_json");
        diagnostic("invalid_json", { provider: provider.id, stage, ...details, error: error?.name ?? "ParseError", contentType: response.headers?.get?.("content-type") ?? null });
        return null;
      }
    } catch (error) {
      setMetricError(metrics, stage + "_" + (error?.name === "AbortError" ? "Timeout" : (error?.name ?? "FetchError")));
      diagnostic("request_failed", { provider: provider.id, stage, ...details, error: error?.name === "AbortError" ? "Timeout" : (error?.name ?? "FetchError") });
      return null;
    } finally { clearTimeout(timer); }
  };
  let basePath = baseUrl.pathname;
  while (basePath.endsWith("/")) basePath = basePath.slice(0, -1);
  const at = (path) => new URL(baseUrl.origin + basePath + path);
  const manifestTimeout = provider.id === "ntc-tv" ? Math.min(timeout, 1600) : timeout;
  const manifestResponse = await requestJson("manifest", at("/manifest.json"), {}, manifestTimeout);
  const manifest = manifestResponse?.manifest && typeof manifestResponse.manifest === "object"
    ? manifestResponse.manifest
    : (manifestResponse?.data?.manifest && typeof manifestResponse.data.manifest === "object"
      ? manifestResponse.data.manifest : manifestResponse);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    setMetricError(metrics, "manifest_unavailable_or_invalid");
    diagnostic("provider_manifest_unusable", { provider: provider.id, reason: "invalid_or_unavailable_manifest" });
    return [];
  }
  const rawCatalogs = manifest.catalogs ?? manifest.catalog ?? manifest.data?.catalogs ?? manifest.data?.catalog;
  const catalogs = Array.isArray(rawCatalogs) ? rawCatalogs
    : (rawCatalogs && typeof rawCatalogs === "object" ? Object.values(rawCatalogs) : []);
  if (metrics) metrics.catalogCount = catalogs.length;
  const declaredTypes = Array.isArray(manifest.types) ? manifest.types.filter((x) => typeof x === "string") : [];
  const configuredTypes = Array.isArray(provider.catalogTypes) && provider.catalogTypes.length
    ? provider.catalogTypes
    : [provider.catalogType || "channel", "tv"].filter((type, index, all) => all.indexOf(type) === index);
  const channelCatalogs = catalogs.filter((item) =>
    item && configuredTypes.includes(item.type) && typeof item.id === "string" && item.id.trim()
  );
  diagnostic("provider_manifest_processed", {
    provider: provider.id,
    resources: Array.isArray(manifest.resources) ? manifest.resources.filter((x) => typeof x === "string") : [],
    types: declaredTypes,
    catalogCount: catalogs.length,
    catalogTypes: [...new Set(catalogs.map((item) => item?.type).filter((x) => typeof x === "string"))],
    candidateCatalogCount: channelCatalogs.length,
    candidateCatalogTypes: configuredTypes
  });
  if (!channelCatalogs.length) {
    setMetricError(metrics, "no_supported_catalogs");
    diagnostic("provider_catalogs_unavailable", { provider: provider.id, reason: "no_catalogs_for_supported_live_types", candidateCatalogTypes: configuredTypes, declaredTypes });
    return [];
  }

  const isNtcTv = provider.id === "ntc-tv";
  const supportsBoundedCatalogEnrichment = provider.resolveChannelIdsFromCatalog === true;
  const enrichableCatalogs = supportsBoundedCatalogEnrichment ? channelCatalogs : [];
  const supportsSearch = (catalog) => Array.isArray(catalog?.extra) && catalog.extra.some((extra) =>
    extra && typeof extra.name === "string" && extra.name.toLowerCase() === "search"
  );
  const catalogSupportsSearch = enrichableCatalogs.some(supportsSearch);
  const wanted = new Set(requestedNames.map(normalizeCatalogChannelName));
  const groups = [];
  let totalCatalogItemsLoaded = 0;
  let pagesFetched = 0;
  let catalogSupportsSkip = false;

  const initialGroups = await Promise.all(channelCatalogs.map(async (catalog) => {
    const url = at("/catalog/" + encodeURIComponent(catalog.type) + "/" + encodeURIComponent(catalog.id) + ".json");
    const cacheKey = catalogCacheKey(provider, baseUrl, catalog.type, catalog.id, eventId);
    const cachedPayload = budget ? getCatalogCache(cacheKey) : null;
    const payload = cachedPayload ?? await requestJson("catalog", url, { catalogType: catalog.type });
    if (budget && !cachedPayload && payload !== null) setCatalogCache(cacheKey, payload);
    const metas = extractCatalogMetas(payload);
    diagnostic("provider_catalog_processed", {
      provider: provider.id,
      catalogType: catalog.type,
      metaCount: metas.length,
      payloadKeys: payload && typeof payload === "object" ? Object.keys(payload).slice(0, 12) : [],
      payloadShape: Array.isArray(payload) ? "array" : (metas.length ? "catalog_items_array" : "catalog_items_empty_or_missing")
    });
    if (supportsBoundedCatalogEnrichment && payload !== null) {
      totalCatalogItemsLoaded += metas.length;
      if (metas.length > 0) pagesFetched += 1;
    }
    return { catalogType: catalog.type, catalogId: catalog.id, catalog, metas };
  }));
  groups.push(...initialGroups);

  const addMetas = (group, payload, stage) => {
    const metas = extractCatalogMetas(payload);
    if (payload === null || !metas.length) return false;
    const knownIds = new Set(group.metas.map((meta) => meta?.id).filter((id) => typeof id === "string" && id));
    let added = 0;
    for (const meta of metas) {
      if (meta && typeof meta.id === "string" && meta.id.trim()) {
        if (knownIds.has(meta.id)) continue;
        knownIds.add(meta.id);
      }
      group.metas.push(meta);
      added += 1;
    }
    totalCatalogItemsLoaded += added;
    if (stage === "catalog_page" && added > 0) pagesFetched += 1;
    return added > 0;
  };

  const collectResolved = () => {
    const found = [];
    const seen = new Set();
    for (const group of groups) for (const meta of group.metas) {
      if (!meta || typeof meta !== "object" || typeof meta.id !== "string" || !meta.id.trim()) continue;
      const nameValue = typeof meta.name === "string" ? meta.name.trim() : "";
      const titleValue = typeof meta.title === "string" ? meta.title.trim() : "";
      const matchingName = nameValue && wanted.has(normalizeCatalogChannelName(nameValue))
        ? nameValue
        : (titleValue && wanted.has(normalizeCatalogChannelName(titleValue)) ? titleValue : "");
      const id = meta.id.trim();
      const key = group.catalogType + "|" + id;
      if (!matchingName || seen.has(key)) continue;
      seen.add(key);
      found.push({ id, name: matchingName, streamType: group.catalogType });
    }
    return found;
  };

  let resolved = collectResolved();
  let paginationLimitReached = false;
  if (supportsBoundedCatalogEnrichment && enrichableCatalogs.length) {
    const states = groups
      .filter((group) => enrichableCatalogs.includes(group.catalog) && group.metas.length > 0)
      .map((group) => ({ group, pageSize: group.metas.length, nextPage: 1, done: false }));

    // Discover whether skip is supported with one page; stop immediately when
    // the endpoint repeats IDs or returns a short/empty final page.
    for (const state of states) {
      const skip = state.pageSize;
      const path = "/catalog/" + encodeURIComponent(state.group.catalogType) + "/" +
        encodeURIComponent(state.group.catalogId) + "/skip=" + skip + ".json";
      if (budget && !budget.canRequest(provider.id, provider.id + "|catalog")) { state.done = true; break; }
      const payload = await requestJson("catalog_page", at(path), {
        catalogType: state.group.catalogType, skip
      });
      if (provider.id === "bsweb-tv" && metrics?.error === "catalog_page_http_404") {
        for (const remaining of states) remaining.done = true;
        break;
      }
      const metas = extractCatalogMetas(payload);
      const added = metas.length > 0 && addMetas(state.group, payload, "catalog_page");
      if (!added) {
        state.done = true;
      } else {
        catalogSupportsSkip = true;
        if (metas.length < state.pageSize) state.done = true;
        else state.nextPage = 2;
      }
    }

    resolved = collectResolved();
    // Continue in small parallel batches, only while requested channel aliases
    // remain unresolved and this provider still has subrequest capacity.
    while (states.some((state) => !state.done && state.nextPage <= MAX_CATALOG_EXTRA_PAGES) &&
      requestedNames.some((name) => !resolved.some((item) => normalizeCatalogChannelName(item.name) === normalizeCatalogChannelName(name))) &&
      (!budget || budget.canRequest(provider.id, provider.id + "|catalog"))) {
      const requests = states.flatMap((state) => {
        if (state.done || state.nextPage > MAX_CATALOG_EXTRA_PAGES) return [];
        const firstPage = state.nextPage;
        const lastPage = Math.min(MAX_CATALOG_EXTRA_PAGES, firstPage + CATALOG_PAGE_BATCH_SIZE - 1);
        state.nextPage = lastPage + 1;
        return Array.from({ length: lastPage - firstPage + 1 }, (_, offset) => {
          const page = firstPage + offset;
          const skip = page * state.pageSize;
          const path = "/catalog/" + encodeURIComponent(state.group.catalogType) + "/" +
            encodeURIComponent(state.group.catalogId) + "/skip=" + skip + ".json";
          return { state, page, skip, path };
        });
      });
      if (!requests.length) break;
      const results = [];
      for (const item of requests) {
        const payload = await requestJson("catalog_page", at(item.path), {
          catalogType: item.state.group.catalogType, skip: item.skip
        });
        results.push({ ...item, payload });
        if (provider.id === "bsweb-tv" && metrics?.error === "catalog_page_http_404") break;
      }
      results.sort((a, b) => a.page - b.page);
      for (const result of results) {
        const state = result.state;
        if (state.done) continue;
        const metas = extractCatalogMetas(result.payload);
        if (!metas.length) {
          state.done = true;
          continue;
        }
        const added = addMetas(state.group, result.payload, "catalog_page");
        if (!added) {
          state.done = true;
          continue;
        }
        catalogSupportsSkip = true;
        if (metas.length < state.pageSize) {
          state.done = true;
        } else if (result.page === MAX_CATALOG_EXTRA_PAGES) {
          paginationLimitReached = true;
          state.done = true;
        }
      }
      resolved = collectResolved();
      if (provider.id === "bsweb-tv" && metrics?.error === "catalog_page_http_404") {
        for (const state of states) state.done = true;
        break;
      }
      if (budget && !budget.canRequest(provider.id, provider.id + "|catalog")) break;
    }
    resolved = collectResolved();

    const stillUnresolved = requestedNames.filter((name) =>
      !resolved.some((item) => normalizeCatalogChannelName(item.name) === normalizeCatalogChannelName(name))
    );
    if (catalogSupportsSearch && stillUnresolved.length) {
      const searchTerms = [...new Map(stillUnresolved.map((name) => [normalizeCatalogChannelName(name), name])).values()]
        .slice(0, MAX_CATALOG_SEARCH_TERMS);
      const searchTargets = groups.filter((group) => enrichableCatalogs.includes(group.catalog) && supportsSearch(group.catalog));
      const searchResults = await Promise.all(searchTargets.flatMap((group) => searchTerms.map(async (term) => {
        const path = "/catalog/" + encodeURIComponent(group.catalogType) + "/" + encodeURIComponent(group.catalogId) + "/search=" + encodeURIComponent(term) + ".json";
        if (budget && !budget.canRequest(provider.id, provider.id + "|catalog")) return { group, payload: null };
        const payload = await requestJson("catalog_search", at(path), { catalogType: group.catalogType, query: safeCatalogLabel(term) });
        return { group, payload };
      })));
      for (const result of searchResults) addMetas(result.group, result.payload, "catalog_search");
      resolved = collectResolved();
    }
  }

  const exactResolvedChannelCount = resolved.length;
  const unresolvedRequestedNamesForFallback = requestedNames.filter((name) =>
    !resolved.some((item) => normalizeCatalogChannelName(item.name) === normalizeCatalogChannelName(name))
  );
  const unresolvedLabelsForFallback = requestedChannelLabels.filter((label) => {
    const aliases = channelMap[normalizeChannelName(label)] ?? [];
    if (!Array.isArray(aliases) || !aliases.length) return true;
    return aliases.some((alias) => unresolvedRequestedNamesForFallback.some((name) =>
      normalizeCatalogChannelName(name) === normalizeCatalogChannelName(alias)
    ));
  });
  // NTC's broad sports-name fallback is applied only to unresolved aliases,
  // not only when the entire provider returned zero matches.
  const fallbackResolved = isNtcTv
    ? findNtcTvFallbackChannels(groups, unresolvedRequestedNamesForFallback, unresolvedLabelsForFallback)
    : [];
  const seen = new Set(resolved.map((item) => item.streamType + "|" + item.id));
  for (const item of fallbackResolved) {
    const key = item.streamType + "|" + item.id;
    if (!seen.has(key)) {
      seen.add(key);
      resolved.push(item);
    }
  }
  if (isNtcTv) {
    const fallbackPriority = (item) => {
      const normalized = normalizeChannelName(item.name);
      const index = NTC_TV_FALLBACK_TERMS.findIndex((term) =>
        normalized.includes(normalizeChannelName(term))
      );
      return index < 0 ? NTC_TV_FALLBACK_TERMS.length : index;
    };
    // Keep the configured sports fallback order even when a title happens to
    // resolve exactly after punctuation-insensitive normalization.
    resolved.sort((a, b) => fallbackPriority(a) - fallbackPriority(b));
  }
  const unresolvedChannels = requestedNames.filter((name) =>
    !resolved.some((item) => normalizeCatalogChannelName(item.name) === normalizeCatalogChannelName(name))
  );
  const noCatalogMatches = resolved.length === 0;
  const requestedNameExamples = requestedNames.slice(0, 8).map(safeCatalogLabel);
  const catalogNameExamples = noCatalogMatches
    ? groups.flatMap((group) => group.metas.slice(0, 12).map((meta) => ({
        catalogType: safeCatalogLabel(group.catalogType),
        name: safeCatalogLabel(meta?.name),
        title: safeCatalogLabel(meta?.title)
      }))).slice(0, 12)
    : undefined;
  if (metrics) metrics.matchedChannelIds = resolved.map((item) => item.id);
  diagnostic("provider_catalog_channels_resolved", {
    provider: provider.id,
    requestedChannelCount: requestedNames.length,
    resolvedChannelCount: resolved.length,
    resolvedByType: Object.fromEntries([...new Set(resolved.map((item) => item.streamType))].map((type) => [type, resolved.filter((item) => item.streamType === type).length])),
    unresolvedChannels,
    requestedNameExamples,
    catalogNameExamples: noCatalogMatches ? catalogNameExamples : undefined,
    sportNameMatches: isNtcTv && noCatalogMatches ? getSportNameMatches(groups) : undefined,
    fallbackUsed: fallbackResolved.length > 0,
    fallbackResolvedChannelCount: fallbackResolved.length,
    ...(supportsBoundedCatalogEnrichment ? { totalCatalogItemsLoaded, pagesFetched, catalogSupportsSkip, catalogSupportsSearch, paginationLimitReached } : {})
  });
  return resolved;
}
async function fetchProviderStreamsUnsafe(provider, channelEntries, env, {
  fetchImpl = fetch,
  timeoutMs = provider.timeoutMs,
  metrics = null,
  budget = null
} = {}) {
  if (!provider?.enabled || !provider.baseUrlEnv) {
    diagnostic("provider_skipped", { provider: provider?.id ?? "unknown", reason: "disabled_or_missing_baseUrlEnv" });
    return [];
  }

  const baseUrlValue = env?.[provider.baseUrlEnv];
  const baseUrl = safeBaseUrl(baseUrlValue);
  if (metrics) metrics.baseUrlHost = baseUrl?.hostname ?? null;
  if (!baseUrl) {
    setMetricError(metrics, baseUrlValue ? "invalid_base_url" : "missing_base_url_secret");
    diagnostic("provider_skipped", { provider: provider.id, reason: baseUrlValue ? "invalid_base_url" : "missing_secret" });
    return [];
  }

  const channelMap = provider.channelMap && typeof provider.channelMap === "object" ? provider.channelMap : {};
  const ids = [];
  const seenIds = new Set();
  const requestedNames = [];
  const requestedChannelLabels = [];
  const providerKey = normalizeChannelName(provider.name);

  const channelLabelByCandidate = new Map();
  const rememberCandidateLabel = (candidate, label) => {
    const key = normalizeChannelName(candidate);
    if (!key || !label) return;
    const labels = channelLabelByCandidate.get(key) ?? new Set();
    labels.add(label);
    channelLabelByCandidate.set(key, labels);
  };
  const addId = (id, streamType, channelName) => {
    const cleanId = typeof id === "string" ? id.trim() : "";
    if (!cleanId) return;
    const type = streamType ?? provider.streamType ?? DEFAULT_STREAM_TYPE;
    // Channel identity is part of the key: the same addon ID may legitimately
    // be listed under two scheduled labels and must remain represented twice.
    const key = type + "|" + cleanId + "|" + normalizeChannelName(channelName);
    if (seenIds.has(key)) return;
    seenIds.add(key);
    ids.push({ id: cleanId, streamType: type, channelName: channelName || cleanId });
  };

  for (const rawEntry of channelEntries ?? []) {
    const entry = channelEntry(rawEntry);
    if (entry.name) requestedChannelLabels.push(entry.name);
    const snapshotEntries = entry.providerMappings && Object.prototype.hasOwnProperty.call(entry.providerMappings, provider.id) ? entry.providerMappings[provider.id] : null;
    if (Array.isArray(snapshotEntries) && snapshotEntries.length > 0) {
      if (metrics) metrics.channelSnapshotHits = (metrics.channelSnapshotHits ?? 0) + 1;
      for (const item of snapshotEntries) {
        if (!item || typeof item.id !== "string" || !item.id.trim()) continue;
        addId(item.id, item.streamType, entry.name);
      }
      continue;
    }
    const exactIds = entry.ids.filter((id) => typeof id === "string" && id.trim());
    const isExactProviderEntry = exactIds.length > 0 && normalizeChannelName(entry.providerName) === providerKey;
    if (isExactProviderEntry) {
      for (const id of exactIds) addId(id, provider.streamType, entry.name);
      continue;
    }
    const candidates = channelMap[normalizeChannelName(entry.name)] ?? [];
    if (provider.resolveChannelIdsFromCatalog && entry.name &&
        (!Array.isArray(candidates) || candidates.length === 0) &&
        !requestedNames.some((name) => normalizeChannelName(name) === normalizeChannelName(entry.name))) {
      // Use the canonical scheduled label only when no aliases are configured.
      // Otherwise searching both the label and every alias wastes catalog calls.
      requestedNames.push(entry.name.trim());
      rememberCandidateLabel(entry.name, entry.name);
    }
    for (const candidate of Array.isArray(candidates) ? candidates : []) {
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      rememberCandidateLabel(candidate, entry.name);
      if (provider.resolveChannelIdsFromCatalog) {
        if (!requestedNames.some((name) => normalizeChannelName(name) === normalizeChannelName(candidate))) requestedNames.push(candidate.trim());
      } else {
        addId(candidate, provider.streamType, entry.name);
      }
    }
  }

  const eventId = (channelEntries ?? []).map((entry) => channelEntry(entry).eventId).find(Boolean) ?? null;
  const timeout = boundedTimeout(timeoutMs);
  const hasProviderSnapshot = (channelEntries ?? []).some((rawEntry) => {
    const entry = channelEntry(rawEntry);
    return entry.providerMappings && Object.prototype.hasOwnProperty.call(entry.providerMappings, provider.id);
  });
  const resolutionMode = hasProviderSnapshot
    ? (requestedNames.length ? "mixed_snapshot_catalog" : "precomputed_snapshot")
    : (provider.resolveChannelIdsFromCatalog ? "manifest_catalog" : "static_map");
  diagnostic("provider_channel_candidates", { provider: provider.id, channelCount: (channelEntries ?? []).length, candidateIdCount: ids.length, candidateNameCount: requestedNames.length, resolutionMode });
  const shouldResolveCatalog = provider.resolveChannelIdsFromCatalog && (
    requestedNames.length > 0 ||
    (provider.id === "ntc-tv" && hasNtcTvFallbackTargets(requestedNames, requestedChannelLabels))
  );
  if (!ids.length && !shouldResolveCatalog) {
    setMetricError(metrics, "no_channel_mapping");
    if (metrics && !Array.isArray(metrics.matchedChannelIds)) metrics.matchedChannelIds = [];
    return [];
  }
  if (shouldResolveCatalog) {
    const resolvedIds = await resolveChannelIdsFromCatalog(provider, baseUrl, requestedNames, fetchImpl, timeout, requestedChannelLabels, channelMap, metrics, budget, eventId);
    for (const item of resolvedIds) {
      const mappedLabels = channelLabelByCandidate.get(normalizeChannelName(item.name));
      // Exact scheduled-label matches take precedence. An ambiguous alias is
      // never fanned out to multiple channels: that would mix unrelated feeds.
      const exactScheduledLabel = requestedChannelLabels.find((label) =>
        normalizeChannelName(label) === normalizeChannelName(item.name));
      const matchingLabels = exactScheduledLabel
        ? [exactScheduledLabel]
        : mappedLabels?.size === 1
          ? [...mappedLabels]
          : mappedLabels?.size > 1
            ? []
            : [item.name];
      // One addon catalog alias may be scheduled under multiple labels. Preserve
      // a distinct request/stream identity for every (channel, provider) pair.
      for (const channelName of matchingLabels) addId(item.id, item.streamType, channelName);
    }
  }
  if (metrics && (!Array.isArray(metrics.matchedChannelIds) || metrics.matchedChannelIds.length === 0)) metrics.matchedChannelIds = ids.map((entry) => typeof entry === "string" ? entry : entry.id);
  diagnostic("provider_channels_resolved", { provider: provider.id, streamType: provider.streamType ?? DEFAULT_STREAM_TYPE, channelCount: (channelEntries ?? []).length, requestCount: ids.length, resolutionMode: hasProviderSnapshot ? "precomputed_snapshot" : (provider.resolveChannelIdsFromCatalog ? "manifest_catalog" : "static_map") });
  if (!ids.length) {
    const reason = provider.resolveChannelIdsFromCatalog ? "no_catalog_channel_matches" : "no_channel_mapping";
    setMetricError(metrics, reason);
    if (metrics && !Array.isArray(metrics.matchedChannelIds)) metrics.matchedChannelIds = [];
    diagnostic("provider_no_stream_requests", { provider: provider.id, reason });
    return [];
  }

  if (provider.id === "fenix-tv") {
    ids.sort((left, right) => {
      const idOf = (value) => typeof value === "string" ? value : value.id;
      return Number(!/disneyplus/i.test(idOf(left))) - Number(!/disneyplus/i.test(idOf(right)));
    });
  }
  const requests = ids.map(async (entry) => {
    const id = typeof entry === "string" ? entry : entry.id;
    const streamType = typeof entry === "string" ? provider.streamType : entry.streamType;
    const channelName = typeof entry === "object" && typeof entry.channelName === "string"
      ? entry.channelName : id;
    const failureKey = [eventId ?? "unscoped", streamFailureKey(provider, baseUrl, streamType ?? DEFAULT_STREAM_TYPE, id)].join("|");
    if (budget && streamFailedRecently(failureKey)) {
      diagnostic("request_skipped", { provider: provider.id, channelId: provider.id === "froststream" ? undefined : id, reason: "recent_stream_failure", streamType });
      return [];
    }
    const endpoint = buildProviderStreamUrl(baseUrlValue, id, streamType);
    if (!endpoint) {
      diagnostic("request_skipped", { provider: provider.id, channelId: provider.id === "froststream" ? undefined : id, reason: "invalid_endpoint" });
      return [];
    }

    let timer = null;
    try {
      // Start the timeout only when the shared budget dispatches this request.
      // Queued requests must not lose their timeout before they reach the network.
      const performFetch = () => {
        const controller = new AbortController();
        timer = setTimeout(() => controller.abort("provider timeout"), timeout);
        return fetchImpl(endpoint, {
          method: "GET",
          headers: { accept: "application/json", "user-agent": "Nuvio-Guide-Cloudflare-Worker/1.0" },
          signal: controller.signal
        });
      };
      const response = budget
        ? await budget.run(
            "stream:" + (eventId ?? "unscoped") + ":" + provider.id + ":" + (streamType ?? DEFAULT_STREAM_TYPE) + ":" + id + ":" + normalizeChannelName(channelName),
            provider.id,
            performFetch,
            provider.id + "|" + (eventId ?? "unscoped") + "|" + normalizeChannelName(channelName)
          )
        : await performFetch();
      if (isBudgetSkipped(response)) {
        setMetricError(metrics, response.reason === "global_budget" ? "global_budget_exhausted"
          : "provider_budget_reached");
        if (metrics) {
          metrics.unqueriedChannels ??= [];
          if (channelName && !metrics.unqueriedChannels.includes(channelName)) metrics.unqueriedChannels.push(channelName);
        }
        diagnostic("request_skipped", {
          provider: provider.id,
          channelId: provider.id === "froststream" ? undefined : id,
          reason: response.reason === "global_budget" ? "global_budget_exhausted" : "provider_budget_reached",
          streamType
        });
        return [];
      }

      if (!response.ok) {
        if (budget) markStreamFailed(failureKey);
        setMetricError(metrics, "stream_http_" + response.status);
        diagnostic("http_error", {
          provider: provider.id,
          channelId: provider.id === "froststream" ? undefined : id,
          status: response.status,
          statusText: response.statusText,
          contentType: response.headers?.get?.("content-type") ?? null,
          streamType
        });
        return [];
      }

      let payload;
      try {
        payload = await response.json();
      } catch (error) {
        if (budget) markStreamFailed(failureKey);
        setMetricError(metrics, "stream_invalid_json");
        diagnostic("invalid_json", {
          provider: provider.id,
          channelId: provider.id === "froststream" ? undefined : id,
          error: error?.name ?? "ParseError",
          contentType: response.headers?.get?.("content-type") ?? null
        });
        return [];
      }

      const rawStreams = extractStreams(payload);
      if (!rawStreams.length && payload && typeof payload === "object" &&
          !Array.isArray(payload?.streams) && !Array.isArray(payload?.data?.streams) &&
          !Array.isArray(payload?.result?.streams) && !Array.isArray(payload?.results) &&
          !Array.isArray(payload?.items)) setMetricError(metrics, "stream_payload_shape_unrecognized");
      const inspected = inspectStreams(rawStreams, provider.name);
      // Reuse the channelName resolved before entering this try block. A
      // second const declaration here shadows it for the entire try scope.
      const channelIdentity = [eventId ?? "unscoped", provider.id, normalizeChannelName(channelName)].join("|");
      // Attach identity directly to each validated stream; never recover it by URL.
      const channelTaggedStreams = inspected.streams.map((stream) => ({
        ...stream,
        _nuvioGuideIdentity: channelIdentity
      }));
      if (metrics) {
        metrics.streamResponseDiagnostics ??= { requests: 0, rawStreamCount: 0, acceptedStreamCount: 0, rejected: { invalidObject: 0, missingUrl: 0, invalidUrl: 0, unsupportedProtocol: 0, credentials: 0, duplicate: 0 }, payloadRootKeys: [] };
        const diagnosticMetrics = metrics.streamResponseDiagnostics;
        diagnosticMetrics.requests += 1;
        diagnosticMetrics.rawStreamCount += rawStreams.length;
        diagnosticMetrics.acceptedStreamCount += inspected.streams.length;
        for (const [reason, count] of Object.entries(inspected.rejected)) diagnosticMetrics.rejected[reason] = (diagnosticMetrics.rejected[reason] ?? 0) + count;
        if (diagnosticMetrics.payloadRootKeys.length === 0 && payload && typeof payload === "object") diagnosticMetrics.payloadRootKeys = Object.keys(payload).slice(0, 20);
      }
      if (rawStreams.length > 0 && inspected.streams.length === 0) {
        setMetricError(metrics, "all_streams_rejected");
      }
      diagnostic("response_processed", {
        provider: provider.id,
        channelId: provider.id === "froststream" ? undefined : id,
        httpStatus: response.status,
        contentType: response.headers?.get?.("content-type") ?? null,
        rootKeys: payload && typeof payload === "object" ? Object.keys(payload).slice(0, 20) : [],
        rawStreamCount: rawStreams.length,
        acceptedStreamCount: inspected.streams.length,
        rejected: inspected.rejected,
        payloadShape: Array.isArray(payload) ? "array" : (!Array.isArray(payload?.streams) ? "streams_field_missing" : (rawStreams.length ? "streams_nonempty" : "streams_empty")),
        rejectedReasons: inspected.rejected,
        streamType
      });
      // NTC TV labels each stream with its quality badge (for example, "📺 HD").
      // In Nuvio, expose the addon name consistently while retaining the source title.
      const normalizedStreams = provider.id === "ntc-tv"
        ? inspected.streams.map((stream) => ({ ...stream, name: "NTC TV" }))
        : provider.id === "bsweb-tv"
          ? inspected.streams.map((stream) => ({ ...stream, name: "Bsweb TV" }))
          : inspected.streams;
      return normalizedStreams.map((stream) => ({
        ...stream,
        _nuvioGuideIdentity: channelIdentity
      }));
    } catch (error) {
      if (budget) markStreamFailed(failureKey);
      setMetricError(metrics, "stream_" + (error?.name === "AbortError" ? "Timeout" : (error?.name ?? "FetchError")));
      diagnostic("request_failed", {
        provider: provider.id,
        channelId: provider.id === "froststream" ? undefined : id,
        error: error?.name === "AbortError" ? "Timeout" : (error?.name ?? "FetchError"),
        streamType
      });
      return [];
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  });

  const settled = await Promise.allSettled(requests);
  const output = settled.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  if (metrics) metrics.streamCount = output.length;
  diagnostic("provider_requests_completed", {
    provider: provider.id,
    requestCount: ids.length,
    requestedStreamTypes: [...new Set(ids.map((entry) => typeof entry === "string" ? (provider.streamType ?? DEFAULT_STREAM_TYPE) : entry.streamType))],
    fulfilledRequestCount: settled.filter((result) => result.status === "fulfilled").length,
    streamCount: output.length
  });
  return output;
}


/**
 * Provider boundary: never let malformed event data, addon responses, config,
 * or a runtime URL/fetch failure escape into the Worker request handler.
 */
export async function fetchProviderStreams(provider, channelEntries, env, options = {}) {
  const providerId = typeof provider?.id === "string" ? provider.id : "unknown";
  try {
    if (!provider || typeof provider !== "object" || Array.isArray(provider)) return [];
    const safeEntries = Array.isArray(channelEntries) ? channelEntries : [];
    return await fetchProviderStreamsUnsafe(provider, safeEntries, env ?? {}, options ?? {});
  } catch (error) {
    try {
      setMetricError(options?.metrics, error?.name ?? "ProviderError");
      diagnostic("provider_boundary_failed", {
        provider: providerId,
        error: error?.name ?? "ProviderError"
      });
    } catch {}
    return [];
  }
}
