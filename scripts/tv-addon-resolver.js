import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeChannelName } from "./pt-br-localizations.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_MAPPINGS_PATH = path.resolve(__dirname, "../config/tv-addon-mappings.json");
export const DEFAULT_ADDON_PRIORITY_PATH = path.resolve(__dirname, "../config/tv-addon-priority.json");

const FORBIDDEN_CHANNEL_GLYPHS = /[\u25B2-\u25C1]/g;
const UNAVAILABLE_VALUES = new Set([
  "", "null", "undefined", "nao disponivel", "não disponível",
  "canal nao disponivel", "canal não disponível", "indisponivel", "indisponível"
]);

export function sanitizeChannelDisplayText(value) {
  if (typeof value !== "string") return "";
  return value.replace(FORBIDDEN_CHANNEL_GLYPHS, "").replace(/[ \t]{2,}/g, " ").trim();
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

function normalizeChannelIdentityKey(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\+/g, " plus symbol ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeManifestChannelName(value) {
  return normalizeLookupKey(value)
    .replace(/^br\s+/, "")
    .replace(/\b(?:4k|8k|uhd|fhd|hd|sd|h 265|h 264|hevc|avc|x265|x264)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isUnavailableMappingValue(value) {
  if (value === null || value === undefined || value === false) return true;
  if (typeof value === "string") return UNAVAILABLE_VALUES.has(normalizeLookupKey(value));
  if (Array.isArray(value)) return value.length === 0 || value.every(isUnavailableMappingValue);
  return false;
}

export function normalizeTargetChannelList(value) {
  if (isUnavailableMappingValue(value)) return [];
  const values = Array.isArray(value) ? value : [value];
  const seen = new Set();
  const result = [];

  for (const item of values) {
    if (isUnavailableMappingValue(item)) continue;
    const channelName = sanitizeChannelDisplayText(String(item).replace(/\s+/g, " "));
    const key = normalizeLookupKey(channelName);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(channelName);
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

function normalizedChannelKeys(value) {
  const display = sanitizeChannelDisplayText(normalizeChannelName(String(value ?? "")));
  return [...new Set([
    normalizeChannelIdentityKey(value),
    normalizeChannelIdentityKey(display),
    normalizeLookupKey(value),
    normalizeManifestChannelName(value)
  ].filter(Boolean))];
}

function buildUniqueFallbackMap(entries) {
  const candidates = new Map();
  const ambiguous = new Set();

  for (const [sourceName, targets] of entries) {
    const key = normalizeManifestChannelName(sourceName);
    if (!key) continue;
    if (!candidates.has(key)) {
      candidates.set(key, targets);
      continue;
    }
    if (JSON.stringify(candidates.get(key)) !== JSON.stringify(targets)) ambiguous.add(key);
  }

  for (const key of ambiguous) candidates.delete(key);
  return candidates;
}

export function loadTvAddonMappings(mappingsPath = DEFAULT_MAPPINGS_PATH) {
  const parsed = JSON.parse(fs.readFileSync(mappingsPath, "utf8"));
  const mappedAddons = extractAddonsArray(parsed).map((addon) => {
    const channelMap = new Map();
    const entries = Object.entries(addon?.channels && typeof addon.channels === "object" ? addon.channels : {});

    for (const [sourceChannel, targetValue] of entries) {
      const targets = normalizeTargetChannelList(targetValue);
      for (const key of [
        normalizeChannelIdentityKey(sourceChannel),
        normalizeChannelIdentityKey(normalizeChannelName(sourceChannel))
      ].filter(Boolean)) {
        const current = channelMap.get(key);
        if (!current || current.length === 0) channelMap.set(key, targets);
      }
    }

    return {
      id: String(addon?.id ?? addon?.slug ?? "").trim(),
      name: sanitizeChannelDisplayText(String(addon?.name ?? addon?.title ?? "").trim()),
      enabled: addon?.enabled !== false,
      channelMap,
      fallbackChannelMap: buildUniqueFallbackMap(entries.map(([name, value]) => [
        name,
        normalizeTargetChannelList(value)
      ]))
    };
  });

  mappedAddons.pendingChannelKeys = (Array.isArray(parsed?.pendingChannels) ? parsed.pendingChannels : [])
    .flatMap((value) => normalizedChannelKeys(value))
    .filter((key, index, all) => key && all.indexOf(key) === index);

  return mappedAddons;
}

export function loadTvAddonPriority(priorityPath = DEFAULT_ADDON_PRIORITY_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(priorityPath, "utf8"));
    const values = Array.isArray(parsed) ? parsed : parsed?.addons;
    return Array.isArray(values) ? values.map((value) => String(value).trim()).filter(Boolean) : [];
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

function normalizeAddonId(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "";
  const withoutNamespace = raw.replace(/^(community\.|m3u\.)/, "").replace(/\.addon$/, "");
  return withoutNamespace.split(".").filter(Boolean).at(-1) ?? raw;
}

function isExplicitlyMappedForAddon(channel, addon) {
  return normalizedChannelKeys(channel).some((key) => {
    const targets = addon.channelMap.get(key);
    return Array.isArray(targets) && targets.length > 0;
  });
}

export function isPendingChannelName(value, mappings = [], addon = null) {
  const pendingKeys = Array.isArray(mappings?.pendingChannelKeys) ? mappings.pendingChannelKeys : [];
  const keys = normalizedChannelKeys(value);
  if (!keys.some((key) => pendingKeys.includes(key))) return false;
  if (addon?.id === "guirepotv" && isExplicitlyMappedForAddon(value, addon)) return false;
  return true;
}

function extractEventChannelNames(eventOrChannels) {
  const channels = Array.isArray(eventOrChannels)
    ? eventOrChannels
    : Array.isArray(eventOrChannels?.channels) ? eventOrChannels.channels : [];
  const seen = new Set();
  const result = [];

  for (const channel of channels) {
    const rawName = typeof channel === "string" ? channel : channel?.name ?? channel?.title ?? "";
    const cleanName = sanitizeChannelDisplayText(String(rawName).replace(/\s+/g, " "));
    const lookupKey = normalizeLookupKey(cleanName);
    if (!cleanName || !lookupKey || seen.has(lookupKey)) continue;
    seen.add(lookupKey);
    result.push({
      raw: cleanName,
      displayName: sanitizeChannelDisplayText(normalizeChannelName(cleanName)),
      lookupKey
    });
  }

  return result;
}

function lookupAddonTargets(addon, eventChannel) {
  const identityKeys = [
    normalizeChannelIdentityKey(eventChannel.raw),
    normalizeChannelIdentityKey(eventChannel.displayName)
  ].filter(Boolean);
  for (const key of identityKeys) {
    if (addon.channelMap.has(key)) return addon.channelMap.get(key) ?? [];
  }

  // Accept hand-built mapping objects that use the legacy normalized keys.
  const normalizedKeys = [
    normalizeLookupKey(eventChannel.raw),
    normalizeLookupKey(eventChannel.displayName)
  ].filter(Boolean);
  for (const key of normalizedKeys) {
    if (addon.channelMap.has(key)) return addon.channelMap.get(key) ?? [];
  }

  const fallbackKey = normalizeManifestChannelName(eventChannel.raw);
  return addon.fallbackChannelMap?.get(fallbackKey) ?? [];
}

export function resolveEventStreams(event, options = {}) {
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);
  const priorities = options.priority ?? loadTvAddonPriority(options.priorityPath);
  const priorityIndex = new Map(priorities.map((id, index) => [normalizeAddonId(id), index]));
  const activeAddons = mappings
    .filter((addon) => addon.enabled)
    .map((addon, index) => ({ addon, index }))
    .sort((left, right) => {
      const a = priorityIndex.get(normalizeAddonId(left.addon.id)) ?? Number.MAX_SAFE_INTEGER;
      const b = priorityIndex.get(normalizeAddonId(right.addon.id)) ?? Number.MAX_SAFE_INTEGER;
      return a - b || left.index - right.index;
    })
    .map(({ addon }) => addon);

  const availableChannelsByAddon = [];
  const unmatchedChannels = [];
  const seenMatches = new Set();

  for (const channel of extractEventChannelNames(event)) {
    let matched = false;

    for (const addon of activeAddons) {
      if (isPendingChannelName(channel.raw, mappings, addon)) continue;
      const targets = lookupAddonTargets(addon, channel);
      if (targets.length === 0) continue;
      matched = true;

      for (const target of targets) {
        const channelName = sanitizeChannelDisplayText(target);
        if (!channelName) continue;
        const identity = [addon.id, channel.lookupKey, normalizeLookupKey(channelName)].join("::");
        if (seenMatches.has(identity)) continue;
        seenMatches.add(identity);
        availableChannelsByAddon.push({
          addonId: addon.id,
          addonName: addon.name,
          sourceChannel: channel.displayName,
          channelName
        });
      }
    }

    if (!matched && !isPendingChannelName(channel.raw, mappings)) {
      unmatchedChannels.push(channel.displayName);
    }
  }

  return {
    hasStreams: false,
    streams: [],
    tabs: [],
    availableChannelsByAddon,
    unmatchedChannels
  };
}

// Kept as an empty compatibility contract: no provider manifest, catalog, or
// playback endpoint is ever consulted by this metadata-only guide.
export async function buildRemoteStreamsMapForEvents() {
  return new Map();
}
