import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeChannelName } from "./pt-br-localizations.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MAPPINGS_PATH = path.resolve(__dirname, "../config/tv-addon-mappings.json");

const UNAVAILABLE_VALUES = new Set([
  "",
  "null",
  "undefined",
  "nao disponivel",
  "não disponível",
  "canal nao disponivel",
  "canal não disponível",
  "indisponivel",
  "indisponível"
]);

export function normalizeLookupKey(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function isUnavailableMappingValue(value) {
  if (value === null || value === undefined || value === false) return true;
  if (typeof value === "string") {
    return UNAVAILABLE_VALUES.has(normalizeLookupKey(value));
  }
  if (Array.isArray(value)) {
    const valid = value.filter((item) => !isUnavailableMappingValue(item));
    return valid.length === 0;
  }
  return false;
}

export function normalizeTargetChannelList(value) {
  if (isUnavailableMappingValue(value)) return [];
  const rawList = Array.isArray(value) ? value : [value];
  const seen = new Set();
  const result = [];

  for (const item of rawList) {
    if (isUnavailableMappingValue(item)) continue;
    const cleaned = String(item).trim().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const key = normalizeLookupKey(cleaned);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  return result;
}

function extractAddonsArray(parsed) {
  if (Array.isArray(parsed?.addons)) return parsed.addons;
  if (Array.isArray(parsed)) return parsed;
  if (parsed?.addons && typeof parsed.addons === "object") {
    return Object.entries(parsed.addons).map(([id, value]) => ({
      id,
      ...(value && typeof value === "object" ? value : { channels: value })
    }));
  }
  return [];
}

export function loadTvAddonMappings(mappingsPath = DEFAULT_MAPPINGS_PATH) {
  const rawText = fs.readFileSync(mappingsPath, "utf8");
  const parsed = JSON.parse(rawText);
  const addons = extractAddonsArray(parsed);

  return addons.map((addon) => {
    const channelMap = new Map();
    const rawChannels = addon?.channels && typeof addon.channels === "object" ? addon.channels : {};

    for (const [sourceChannel, targetValue] of Object.entries(rawChannels)) {
      const normalizedList = normalizeTargetChannelList(targetValue);
      const keys = [
        normalizeLookupKey(sourceChannel),
        normalizeLookupKey(normalizeChannelName(sourceChannel))
      ].filter(Boolean);

      for (const key of keys) {
        if (!channelMap.has(key) || channelMap.get(key).length === 0) {
          channelMap.set(key, normalizedList);
        }
      }
    }

    return {
      id: String(addon?.id ?? addon?.slug ?? "").trim(),
      name: String(addon?.name ?? addon?.title ?? "").trim(),
      manifestUrl: String(addon?.manifestUrl ?? addon?.url ?? "").trim(),
      enabled: addon?.enabled !== false,
      channelMap
    };
  });
}

function extractEventChannelNames(eventOrChannels) {
  const rawChannels = Array.isArray(eventOrChannels)
    ? eventOrChannels
    : Array.isArray(eventOrChannels?.channels)
      ? eventOrChannels.channels
      : [];

  const names = [];
  for (const ch of rawChannels) {
    const rawName = typeof ch === "string" ? ch : ch?.name ?? ch?.title ?? "";
    const trimmed = String(rawName).trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    names.push({
      raw: trimmed,
      displayName: normalizeChannelName(trimmed),
      lookupKey: normalizeLookupKey(trimmed)
    });
  }
  return names;
}

function lookupAddonTargets(addon, eventChannel) {
  const candidates = [
    eventChannel.lookupKey,
    normalizeLookupKey(eventChannel.displayName)
  ].filter(Boolean);

  for (const key of candidates) {
    if (addon.channelMap.has(key)) {
      return addon.channelMap.get(key);
    }
  }
  return [];
}

export function resolveEventStreams(event, options = {}) {
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);
  const activeAddons = mappings.filter((addon) => addon.enabled);
  const eventChannels = extractEventChannelNames(event);
  const eventId = String(event?.id ?? "").trim();
  const eventTitle = String(event?.title ?? "").trim();

  const streams = [];
  const unmatchedChannels = [];
  const addonBuckets = new Map();

  for (const addon of activeAddons) {
    addonBuckets.set(addon.id || addon.name, {
      addonId: addon.id,
      addonName: addon.name,
      manifestUrl: addon.manifestUrl,
      streams: []
    });
  }

  for (const ch of eventChannels) {
    let matchedAnyAddon = false;

    for (const addon of activeAddons) {
      const targets = lookupAddonTargets(addon, ch);
      if (targets.length === 0) continue;

      matchedAnyAddon = true;
      const bucket = addonBuckets.get(addon.id || addon.name);

      for (const targetChannel of targets) {
        const streamEntry = {
          id: `${eventId || "event"}:${addon.id}:${targetChannel}`,
          addonId: addon.id,
          addonName: addon.name,
          manifestUrl: addon.manifestUrl,
          externalUrl: addon.manifestUrl || undefined,
          sourceChannel: ch.displayName,
          rawSourceChannel: ch.raw,
          channelName: targetChannel,
          title: `${targetChannel} • ${addon.name}`,
          name: addon.name,
          eventTitle
        };
        streams.push(streamEntry);
        bucket.streams.push(streamEntry);
      }
    }

    if (!matchedAnyAddon) {
      unmatchedChannels.push(ch.displayName);
    }
  }

  const tabs = [
    {
      id: "all",
      label: "Todos",
      count: streams.length,
      streams
    },
    ...Array.from(addonBuckets.values())
      .filter((bucket) => bucket.streams.length > 0)
      .map((bucket) => ({
        id: bucket.addonId,
        label: bucket.addonName,
        manifestUrl: bucket.manifestUrl,
        count: bucket.streams.length,
        streams: bucket.streams
      }))
  ];

  return {
    hasStreams: streams.length > 0,
    playButtonLabel: streams.length > 0 ? "Reproduzir" : "Reprodução indisponível",
    streams,
    tabs,
    unmatchedChannels
  };
}

export function attachResolvedStreamsToEvents(events, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);

  return list.map((event) => {
    const resolved = resolveEventStreams(event, { ...options, mappings });
    return {
      ...event,
      hasStreams: resolved.hasStreams,
      playButtonLabel: resolved.playButtonLabel,
      streams: resolved.streams,
      tabs: resolved.tabs,
      unmatchedChannels: resolved.unmatchedChannels
    };
  });
}

export function writeResolvedStreamsFiles(events, outputDir, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const resolvedEvents = attachResolvedStreamsToEvents(list, options);
  const typeDir = String(options.type ?? "tv").trim() || "tv";
  const targetDir = path.resolve(outputDir, "stream", typeDir);

  fs.mkdirSync(targetDir, { recursive: true });

  let writtenCount = 0;
  for (const event of resolvedEvents) {
    const eventId = String(event?.id ?? "").trim();
    if (!eventId || !event.hasStreams) continue;

    const safeId = eventId.replace(/[^a-zA-Z0-9._:-]+/g, "_");
    const filePath = path.join(targetDir, `${safeId}.json`);
    const payload = {
      streams: event.streams.map((s) => ({
        name: s.name,
        title: s.title,
        ...(s.externalUrl ? { externalUrl: s.externalUrl } : {}),
        behaviorHints: {
          bingeGroup: `${s.addonId}:${s.channelName}`
        }
      }))
    };

    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    writtenCount += 1;
  }

  return {
    events: resolvedEvents,
    writtenCount,
    outputDir: targetDir
  };
}
