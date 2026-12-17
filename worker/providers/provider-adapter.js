import { normalizeChannelName } from "../utils/normalize-channel.js";
import { validateAndDedupeStreams } from "../utils/validate-stream.js";

const DEFAULT_TIMEOUT_MS = 2500;
const MAX_TIMEOUT_MS = 10000;

function safeBaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.search || url.hash) return null;
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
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

export async function fetchProviderStreams(provider, channelNames, env, {
  fetchImpl = fetch,
  timeoutMs = provider.timeoutMs
} = {}) {
  if (!provider?.enabled || !provider.baseUrlEnv || !provider.channelMap) return [];
  const baseUrl = safeBaseUrl(env?.[provider.baseUrlEnv]);
  if (!baseUrl) return [];

  const ids = [];
  const seenIds = new Set();
  for (const channelName of channelNames) {
    const mapped = provider.channelMap[normalizeChannelName(channelName)];
    if (!Array.isArray(mapped)) continue;
    for (const id of mapped) {
      if (typeof id !== "string" || !id.trim() || seenIds.has(id)) continue;
      seenIds.add(id);
      ids.push(id);
    }
  }

  const timeout = boundedTimeout(timeoutMs);
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  const requests = ids.map(async (id) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("provider timeout"), timeout);
    try {
      const endpoint = new URL(baseUrl.origin + basePath + "/stream/channel/" + encodeURIComponent(id) + ".json");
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
