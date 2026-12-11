import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { filterHealthyStreams } from "./verify-stream-health.js";
const USER_AGENT = "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)";
const TIMEOUT_MS = 6500;
const CONCURRENCY = 4;
function streamEndpoint(manifestUrl, channelId) { return new URL("stream/tv/" + encodeURIComponent(channelId) + ".json", new URL(".", manifestUrl)).href; }
function usableHttpUrl(value) { if (typeof value !== "string" || !value.trim()) return false; try { const url = new URL(value); return url.protocol === "http:" || url.protocol === "https:"; } catch { return false; } }
export function extractPlayableStreams(payload) {
  return (Array.isArray(payload?.streams) ? payload.streams : [])
    .filter((stream) => stream && (
      usableHttpUrl(stream.url) ||
      (typeof stream.ytId === "string" && /^[A-Za-z0-9_-]{6,}$/.test(stream.ytId.trim()))
    ))
    .map((stream) => ({
      name: stream.name ?? stream.title ?? null,
      title: stream.title ?? null,
      ...(usableHttpUrl(stream.url) ? { url: stream.url.trim() } : {}),
      ...(typeof stream.ytId === "string" && stream.ytId.trim() ? { ytId: stream.ytId.trim() } : {}),
      ...(typeof stream.externalUrl === "string" && usableHttpUrl(stream.externalUrl) ? { externalUrl: stream.externalUrl.trim() } : {}),
      description: stream.description ?? null,
      headers: stream.headers ?? null,
      behaviorHints: stream.behaviorHints ?? null
    }));
}
async function requestStreams(manifestUrl, channelId, fetchImpl) {
  const response = await fetchImpl(streamEndpoint(manifestUrl, channelId), {
    headers: { "user-agent": USER_AGENT, accept: "application/json", "cache-control": "no-cache, no-store, max-age=0", pragma: "no-cache" },
    cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return extractPlayableStreams(await response.json());
}
async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length); let next = 0;
  async function worker() { while (true) { const index = next++; if (index >= items.length) return; results[index] = await mapper(items[index]); } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker)); return results;
}
export function prioritizeResolvableEvents(events, now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const horizonMs = 24 * 60 * 60 * 1000;
  return (Array.isArray(events) ? events : [])
    .map((event, index) => {
      const start = Date.parse(event.startTime ?? "");
      const status = String(event.status ?? "scheduled").toLowerCase();
      const active = status === "live";
      const relevant = active || !Number.isFinite(start) ||
        (status === "scheduled" && start >= nowMs - 3 * 60 * 60 * 1000 && start <= nowMs + horizonMs);
      return { event, index, active, relevant, start: Number.isFinite(start) ? start : Number.MAX_SAFE_INTEGER };
    })
    .filter((item) => item.relevant)
    .sort((a, b) => Number(b.active) - Number(a.active) || a.start - b.start || a.index - b.index)
    .map((item) => item.event);
}

export async function resolveEventStreams({ eventSources, providerCatalogs, providerConfig, fetchImpl = fetch, verifyHealth = false, healthTimeoutMs = 3000, now = new Date() }) {
  const catalogById = new Map((providerCatalogs.providers ?? []).map((provider) => [provider.catalogId, provider]));
  const manifestByAddonId = new Map();
  for (const configured of providerConfig.providers ?? []) { const item = catalogById.get(configured.catalogId); if (item?.addonId) manifestByAddonId.set(item.addonId, configured.manifestUrl); }
  const unique = new Map();
  const prioritizedEvents = prioritizeResolvableEvents(eventSources.events ?? [], now);
  for (const event of prioritizedEvents) for (const channel of event.channels ?? []) for (const match of channel.matches ?? []) {
    const manifestUrl = manifestByAddonId.get(match.addonId); if (!manifestUrl) continue;
    const key = JSON.stringify([match.addonId, match.channelId]); if (!unique.has(key)) unique.set(key, { ...match, manifestUrl });
  }
  const candidates = [...unique.values()];
  const resolved = await mapWithConcurrency(candidates, CONCURRENCY, async (candidate) => {
    try {
      const streams = await requestStreams(candidate.manifestUrl, candidate.channelId, fetchImpl);
      const healthy = verifyHealth ? await filterHealthyStreams(streams, { fetchImpl, timeoutMs: healthTimeoutMs, concurrency: 4 }) : streams;
      return { addonId: candidate.addonId, addonName: candidate.addonName, channelId: candidate.channelId, channelName: candidate.channelName, status: healthy.length ? "stream-url-available" : "no-playable-url", streams: healthy };
    } catch (error) {
      return { addonId: candidate.addonId, addonName: candidate.addonName, channelId: candidate.channelId, channelName: candidate.channelName, status: "request-failed", error: error.message, streams: [] };
    }
  });
  const byKey = new Map(resolved.map((item) => [JSON.stringify([item.addonId, item.channelId]), item]));
  const events = (eventSources.events ?? []).map((event) => ({ ...event, channels: (event.channels ?? []).map((channel) => ({ ...channel, matches: (channel.matches ?? []).map((match) => byKey.get(JSON.stringify([match.addonId, match.channelId])) ?? { ...match, status: "provider-not-configured", streams: [] }) })) }));
  return {
    generatedAt: new Date().toISOString(), eventSourcesGeneratedAt: eventSources.generatedAt ?? null,
    prioritizedEventIds: prioritizedEvents.map((event) => event.eventId ?? event.id).filter(Boolean),
    candidateCount: candidates.length, candidatesWithUrls: resolved.filter((x) => x.status === "stream-url-available").length,
    candidatesWithoutUrls: resolved.filter((x) => x.status === "no-playable-url").length,
    failedCandidates: resolved.filter((x) => x.status === "request-failed").length, events
  };
}
export function formatResolverOutput(result) {
  return JSON.stringify(result, null, 2) + "\n";
}

async function main() {
  const [eventSources, providerCatalogs, providerConfig] = await Promise.all([
    fs.readFile(path.resolve("data/event-sources.json"), "utf8").then(JSON.parse),
    fs.readFile(path.resolve("data/provider-catalogs.json"), "utf8").then(JSON.parse),
    fs.readFile(path.resolve("config/providers.json"), "utf8").then(JSON.parse)
  ]);
  const result = await resolveEventStreams({ eventSources, providerCatalogs, providerConfig, verifyHealth: false });
  process.stdout.write(formatResolverOutput(result));
  console.error(JSON.stringify({ candidateCount: result.candidateCount, candidatesWithUrls: result.candidatesWithUrls, candidatesWithoutUrls: result.candidatesWithoutUrls, failedCandidates: result.failedCandidates }, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((error) => { console.error(error); process.exitCode = 1; });
