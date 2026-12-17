import { normalizeChannelName } from "../utils/normalize-channel.js";
import { validateAndDedupeStreams } from "../utils/validate-stream.js";

const DEFAULT_TIMEOUT_MS = 2500;
const MAX_TIMEOUT_MS = 10000;

function safeBaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.search || url.hash) return null;

    // Accept either the addon's base URL or a manifest URL copied from its setup page.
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

export function buildProviderStreamUrl(baseUrlValue, channelId) {
  const baseUrl = safeBaseUrl(baseUrlValue);
  if (!baseUrl || typeof channelId !== "string" || !channelId.trim()) return null;

  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  // Colons are valid path characters in Stremio IDs (for example tv:fenix:espn).
  const encodedId = encodeURIComponent(channelId.trim()).replace(/%3A/gi, ":");
  return new URL(`${baseUrl.origin}${basePath}/stream/channel/${encodedId}.json`);
}

export async function fetchProviderStreams(provider, channelEntries, env, {
  fetchImpl = fetch,
  timeoutMs = provider.timeoutMs
} = {}) {
  if (!provider?.enabled || !provider.baseUrlEnv || !provider.channelMap) return [];
  const baseUrlValue = env?.[provider.baseUrlEnv];
  if (!safeBaseUrl(baseUrlValue)) return [];

  const ids = [];
  const seenIds = new Set();
  const providerKey = normalizeChannelName(provider.name);

  for (const rawEntry of channelEntries ?? []) {
    const entry = channelEntry(rawEntry);
    const mapped = provider.channelMap[normalizeChannelName(entry.name)];
    if (Array.isArray(mapped)) {
      for (const id of mapped) {
        if (typeof id === "string" && id.trim() && !seenIds.has(id)) {
          seenIds.add(id);
          ids.push(id);
        }
      }
    }

    // Prefer the exact IDs embedded in addon-channel metadata when its provider
    // label matches this provider; keep channelMap as a backwards-compatible fallback.
    if (entry.ids.length && normalizeChannelName(entry.providerName) === providerKey) {
      for (const id of entry.ids) {
        if (typeof id === "string" && id.trim() && !seenIds.has(id)) {
          seenIds.add(id);
          ids.push(id);
        }
      }
    }
  }

  const timeout = boundedTimeout(timeoutMs);
  const requests = ids.map(async (id) => {
    const endpoint = buildProviderStreamUrl(baseUrlValue, id);
    if (!endpoint) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("provider timeout"), timeout);
    try {
      const response = await fetchImpl(endpoint, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: controller.signal
      });
      if (!response.ok) return [];
      const payload = await response.json();
      return validateAndDedupeStreams(payload?.streams, provider.name);
    } finally {
      clearTimeout(timer);
    }
  });

  const settled = await Promise.allSettled(requests);
  return settled.flatMap((result) => result.status === "fulfilled" ? result.value : []);
}
