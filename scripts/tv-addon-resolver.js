import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeChannelName } from "./pt-br-localizations.js";
import { normalizeTvAddonPriorityId } from "./retained-channel-endpoints.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MAPPINGS_PATH = path.resolve(__dirname, "../config/tv-addon-mappings.json");
export const DEFAULT_PROVIDER_SOURCE_LIMITS_PATH = path.resolve(__dirname, "../config/tv-addon-provider-source-limits.json");
export const DEFAULT_ADDON_PRIORITY_PATH = path.resolve(__dirname, "../config/tv-addon-priority.json");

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

const CHANNEL_QUALITY_RANK = Object.freeze({ "4k": 6, uhd: 5, fhd: 4, hd: 3, sd: 2 });

const CHANNEL_REGION_TOKENS = new Set([
  "sp", "rj", "mg", "pr", "sc", "rs", "ba", "pe", "ce", "go", "df", "es",
  "am", "pa", "pb", "rn", "al", "pi", "ma", "se", "to", "mt", "ms", "ro",
  "ac", "ap", "rr", "sao", "paulo", "rio", "rpc", "rbs", "tv"
]);

export function loadProviderSourceLimits(limitsPath = DEFAULT_PROVIDER_SOURCE_LIMITS_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(limitsPath, "utf8"));
    return Array.isArray(parsed?.rules) ? parsed.rules : [];
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

export function loadTvAddonPriority(priorityPath = DEFAULT_ADDON_PRIORITY_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(priorityPath, "utf8"));
    return Array.isArray(parsed) ? parsed.map(String) : Array.isArray(parsed?.addons) ? parsed.addons.map(String) : [];
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

export function normalizeLookupKey(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\+/g, " plus ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeManifestChannelName(value) {
  let text = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bh[.\s]?265\b/g, " h265 ")
    .replace(/\bh[.\s]?264\b/g, " h264 ")
    .replace(/\bbr\s*:/g, " ")
    .replace(/\bmax([2-7])\b/g, "max $1")
    .replace(/\bdisney\s*\+\s*([2-8])\b/g, "disney $1")
    .replace(/\bdisney([2-8])\b/g, "disney $1")
    .replace(/\bdazn\s*1\b/g, "dazn")
    .replace(/\bdazn([2-9]|10)\b/g, "dazn $1")
    .replace(/\bpremiere([1-8])\b/g, "premiere $1")
    .replace(/\bappletv([2-6])\b/g, "apple tv $1")
    .replace(/\bsportv([2-3])\b/g, "sportv $1")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  if (!text) return "";

  const tokens = text.split(" ").filter(Boolean);
  while (tokens.length && ["br", "brazil", "brasil"].includes(tokens[0])) tokens.shift();
  if (tokens[0] === "tv" && tokens[1] === "globo") tokens.shift();

  const metadata = /^(?:4k|8k|uhd|fhd|hd|sd|h\.?265|h\.?264|hevc|avc|x265|x264)$/i;
  const withoutMetadata = tokens.filter((token) => !metadata.test(token));
  const filtered = withoutMetadata.filter((token, index) => {
    if (index === 0) return true;
    return !CHANNEL_REGION_TOKENS.has(token);
  });
  if (filtered[0] === "premiere" && filtered[1] === "clubes") filtered.splice(1, 1);
  return filtered.join(" ").trim();
}

export function getChannelQualityRank(value) {
  const text = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const tags = [...text.matchAll(/(?:^|[^a-z0-9])(4k|uhd|fhd|hd|sd)(?=$|[^a-z0-9])/g)];
  let rank = 1;
  for (const match of tags) {
    rank = Math.max(rank, CHANNEL_QUALITY_RANK[match[1]] ?? 1);
  }
  return rank;
}

export function sanitizeStreamDisplayText(value) {
  return String(value ?? "")
    .replace(/[\u25B2\u25B3\u25B4\u25B5\u25B6\u25B7\u25BC\u25BD\u25BE\u25BF\u25C0\u25C1]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function formatStreamDisplayTitle(channelName, addonName) {
  const channel = sanitizeStreamDisplayText(normalizeChannelName(channelName));
  const addon = sanitizeStreamDisplayText(addonName);
  return addon ? [channel, addon].filter(Boolean).join(" - ") : channel;
}

export function isPendingChannelName(value, mappings = [], addon = null) {
  const pending = Array.isArray(mappings?.pendingChannelKeys) ? mappings.pendingChannelKeys : [];
  if (pending.length === 0) return false;
  const keys = [
    normalizeLookupKey(value),
    normalizeLookupKey(normalizeChannelName(value)),
    normalizeLookupKey(normalizeManifestChannelName(value))
  ].filter(Boolean);
  if (String(addon?.id ?? "").trim().toLowerCase() === "guirepotv" && keys.some((key) => {
    const targets = addon.channelMap?.get(key);
    return Array.isArray(targets) && targets.length > 0;
  })) return false;
  return keys.some((key) => pending.includes(key));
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

export function normalizeTargetChannelList(value, { preserveDistinctVariants = false } = {}) {
  if (isUnavailableMappingValue(value)) return [];
  const rawList = Array.isArray(value) ? value : [value];
  const seen = new Set();
  const result = [];

  for (const item of rawList) {
    if (isUnavailableMappingValue(item)) continue;
    const cleaned = sanitizeStreamDisplayText(String(item).trim().replace(/\s+/g, " "));
    if (!cleaned) continue;
    const key = normalizeLookupKey(cleaned);
    if (!preserveDistinctVariants && seen.has(key)) continue;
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

  const mappedAddons = addons.map((addon) => {
    const channelMap = new Map();
    const rawChannels = addon?.channels && typeof addon.channels === "object" ? addon.channels : {};

    for (const [sourceChannel, targetValue] of Object.entries(rawChannels)) {
      const normalizedList = normalizeTargetChannelList(targetValue, { preserveDistinctVariants: addon?.id === "tvplay" });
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
      name: sanitizeStreamDisplayText(String(addon?.name ?? addon?.title ?? "").trim()),
      manifestUrl: String(addon?.manifestUrl ?? addon?.url ?? "").trim(),
      enabled: addon?.enabled !== false,
      channelMap
    };
  });

  mappedAddons.pendingChannelKeys = (Array.isArray(parsed?.pendingChannels) ? parsed.pendingChannels : [])
    .flatMap((value) => [
      normalizeLookupKey(value),
      normalizeLookupKey(normalizeManifestChannelName(value))
    ])
    .filter((key, index, all) => key && all.indexOf(key) === index);

  return mappedAddons;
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
    const trimmed = sanitizeStreamDisplayText(String(rawName).trim().replace(/\s+/g, " "));
    if (!trimmed) continue;
    names.push({
      raw: trimmed,
      displayName: sanitizeStreamDisplayText(normalizeChannelName(trimmed)),
      lookupKey: normalizeLookupKey(trimmed)
    });
  }
  return names;
}

function lookupAddonTargets(addon, eventChannel) {
  const candidates = [
    eventChannel.lookupKey,
    normalizeLookupKey(eventChannel.displayName),
    normalizeLookupKey(normalizeManifestChannelName(eventChannel.raw)),
    normalizeLookupKey(normalizeManifestChannelName(eventChannel.displayName))
  ].filter(Boolean);

  for (const key of candidates) {
    if (addon.channelMap.has(key)) {
      return addon.channelMap.get(key);
    }
  }
  return [];
}

export async function fetchAddonRemoteChannels() {
  return [];
}

export async function resolveRemoteChannelStreams() {
  return [];
}

export function sortResolvedStreams(streams) {
  return Array.isArray(streams) ? [...streams] : [];
}

export function resolveEventStreams(event, options = {}) {
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);
  const activeAddons = mappings.filter((addon) => addon.enabled);
  const eventChannels = extractEventChannelNames(event);
  const availableChannelsByAddon = [];
  const unmatchedChannels = [];
  const seen = new Set();

  for (const ch of eventChannels) {
    let matchedAny = false;
    for (const addon of activeAddons) {
      if (isPendingChannelName(ch.raw, mappings, addon)) continue;
      const targets = lookupAddonTargets(addon, ch);
      if (targets.length === 0) continue;
      matchedAny = true;
      for (const target of targets) {
        const cleanChannel = sanitizeStreamDisplayText(target);
        if (!cleanChannel) continue;
        const key = `${addon.id}::${ch.lookupKey}::${normalizeLookupKey(cleanChannel)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        availableChannelsByAddon.push({
          addonId: addon.id,
          addonName: addon.name,
          sourceChannel: ch.displayName,
          channelName: cleanChannel
        });
      }
    }
    if (!matchedAny) {
      unmatchedChannels.push(ch.displayName);
    }
  }

  return {
    hasStreams: false,
    playButtonLabel: "Guia de canais",
    streams: [],
    tabs: [],
    availableChannelsByAddon,
    unmatchedChannels
  };
}

export async function buildRemoteStreamsMapForEvents() {
  return new Map();
}

export function attachResolvedStreamsToEvents(events, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);

  return list.map((event) => {
    const resolved = resolveEventStreams(event, { ...options, mappings });
    return {
      ...event,
      hasStreams: false,
      playButtonLabel: resolved.playButtonLabel,
      streams: [],
      tabs: [],
      availableChannelsByAddon: resolved.availableChannelsByAddon,
      unmatchedChannels: resolved.unmatchedChannels
    };
  });
}

export function writeResolvedStreamsFiles(events, outputDir, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const resolvedEvents = attachResolvedStreamsToEvents(list, options);
  const typeDir = String(options.type ?? "tv").trim() || "tv";
  const targetDir = path.resolve(outputDir, "stream", typeDir);
  fs.rmSync(targetDir, { recursive: true, force: true });
  return {
    events: resolvedEvents,
    writtenCount: 0,
    outputDir: targetDir
  };
}
