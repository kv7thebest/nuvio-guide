import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { filterHealthyStreams } from "./verify-stream-health.js";

const USER_AGENT = "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)";
const TIMEOUT_MS = 20000;
const CONCURRENCY = 6;

function streamEndpoint(manifestUrl, channelId) {
  const base = new URL(".", manifestUrl);
  return new URL(`stream/tv/${encodeURIComponent(channelId)}.json`, base).href;
}

function usableHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function extractPlayableStreams(payload) {
  return (Array.isArray(payload?.streams) ? payload.streams : [])
    .filter((stream) => stream && usableHttpUrl(stream.url))
    .map((stream) => ({
      name: stream.name ?? stream.title ?? null,
      title: stream.title ?? null,
      url: stream.url,
      description: stream.description ?? null,
      behaviorHints: stream.behaviorHints ?? null
    }));
}

async function requestStreams(manifestUrl, channelId, fetchImpl) {
  const url = streamEndpoint(manifestUrl, channelId);
  const response = await fetchImpl(url, {
    headers: {
      "user-agent": USER_AGENT,
      accept: "application/json",
      "cache-control": "no-cache, no-store, max-age=0",
      pragma: "no-cache"
    },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return extractPlayableStreams(await response.json());
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Resolve only catalog matches attached to current events. URLs are returned
 * to stdout for the caller and are not written to a persistent data file.
 */
export async function resolveEventStreams({
  eventSources,
  providerCatalogs,
  providerConfig,
  fetchImpl = fetch,
  verifyHealth = false,
  healthTimeoutMs = 5000
}) {
  const configuredProviders = providerConfig.providers ?? [];
  const catalogById = new Map(
    (providerCatalogs.providers ?? []).map((provider) => [provider.catalogId, provider])
  );
  const manifestByAddonId = new Map();

  for (const configured of configuredProviders) {
    const collected = catalogById.get(configured.catalogId);
    if (collected?.addonId) {
      manifestByAddonId.set(collected.addonId, configured.manifestUrl);
    }
  }

  const uniqueCandidates = new Map();
  for (const event of eventSources.events ?? []) {
    for (const channel of event.channels ?? []) {
      for (const match of channel.matches ?? []) {
        const manifestUrl = manifestByAddonId.get(match.addonId);
        if (!manifestUrl) continue;
        const key = JSON.stringify([match.addonId, match.channelId]);
        if (!uniqueCandidates.has(key)) {
          uniqueCandidates.set(key, { ...match, manifestUrl });
        }
      }
    }
  }

  const candidates = [...uniqueCandidates.values()];
  const resolved = await mapWithConcurrency(candidates, CONCURRENCY, async (candidate) => {
    try {
      const resolvedStreams = await requestStreams(candidate.manifestUrl, candidate.channelId, fetchImpl);
      const streams = verifyHealth
        ? await filterHealthyStreams(resolvedStreams, { fetchImpl, timeoutMs: healthTimeoutMs })
        : resolvedStreams;
      return {
        addonId: candidate.addonId,
        addonName: candidate.addonName,
        channelId: candidate.channelId,
        channelName: candidate.channelName,
        status: streams.length ? "stream-url-available" : "no-playable-url",
        streams
      };
    } catch (error) {
      return {
        addonId: candidate.addonId,
        addonName: candidate.addonName,
        channelId: candidate.channelId,
        channelName: candidate.channelName,
        status: "request-failed",
        error: error.message,
        streams: []
      };
    }
  });

  const resolvedByKey = new Map(
    resolved.map((item) => [JSON.stringify([item.addonId, item.channelId]), item])
  );

  const events = (eventSources.events ?? []).map((event) => ({
    ...event,
    channels: (event.channels ?? []).map((channel) => ({
      ...channel,
      matches: (channel.matches ?? []).map((match) =>
        resolvedByKey.get(JSON.stringify([match.addonId, match.channelId])) ?? {
          ...match,
          status: "provider-not-configured",
          streams: []
        }
      )
    }))
  }));

  return {
    generatedAt: new Date().toISOString(),
    eventSourcesGeneratedAt: eventSources.generatedAt ?? null,
    candidateCount: candidates.length,
    candidatesWithUrls: resolved.filter((item) => item.status === "stream-url-available").length,
    candidatesWithoutUrls: resolved.filter((item) => item.status === "no-playable-url").length,
    failedCandidates: resolved.filter((item) => item.status === "request-failed").length,
    events
  };
}

async function main() {
  const [eventSources, providerCatalogs, providerConfig] = await Promise.all([
    fs.readFile(path.resolve("data/event-sources.json"), "utf8").then(JSON.parse),
    fs.readFile(path.resolve("data/provider-catalogs.json"), "utf8").then(JSON.parse),
    fs.readFile(path.resolve("config/providers.json"), "utf8").then(JSON.parse)
  ]);
  const result = await resolveEventStreams({ eventSources, providerCatalogs, providerConfig, verifyHealth: true });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  console.error(JSON.stringify({
    candidateCount: result.candidateCount,
    candidatesWithUrls: result.candidatesWithUrls,
    candidatesWithoutUrls: result.candidatesWithoutUrls,
    failedCandidates: result.failedCandidates
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
