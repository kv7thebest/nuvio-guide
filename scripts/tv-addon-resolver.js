import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeChannelName } from "./pt-br-localizations.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MAPPINGS_PATH = path.resolve(__dirname, "../config/tv-addon-mappings.json");
export const DEFAULT_ADDON_PRIORITY_PATH = path.resolve(__dirname, "../config/tv-addon-priority.json");
const UNAVAILABLE = new Set(["", "null", "undefined", "nao disponivel", "não disponível", "canal não disponível", "canal nao disponivel"]);

export function sanitizeChannelDisplayText(value) {
  return typeof value === "string" ? value.replace(/[\\u25B2-\\u25C1]/g, "").replace(/[ \\t]{2,}/g, " ").trim() : "";
}
export function normalizeLookupKey(value) {
  return String(value ?? "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/[^\\p{L}\\p{N}+]+/gu, " ").trim().replace(/\\s+/g, " ");
}
export function normalizeTargetChannelList(value) {
  if (value == null || value === false) return [];
  const values = Array.isArray(value) ? value : [value], seen = new Set(), result = [];
  for (const item of values) {
    if (typeof item !== "string") continue;
    const name = sanitizeChannelDisplayText(item);
    if (UNAVAILABLE.has(normalizeLookupKey(name))) continue;
    const key = normalizeLookupKey(name);
    if (key && !seen.has(key)) { seen.add(key); result.push(name); }
  }
  return result;
}
export function loadTvAddonMappings(file = DEFAULT_MAPPINGS_PATH) {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  return (parsed.addons ?? []).filter(a => a.enabled !== false).map(addon => ({
    id: addon.id, name: addon.name,
    channelMap: new Map(Object.entries(addon.channels ?? {}).map(([source, targets]) => [normalizeLookupKey(source), normalizeTargetChannelList(targets)]))
  }));
}
export function loadTvAddonPriority(file = DEFAULT_ADDON_PRIORITY_PATH) {
  try { const parsed = JSON.parse(fs.readFileSync(file, "utf8")); return parsed.addons ?? []; }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
}
export function isPendingChannelName() { return false; }
function eventChannelNames(event) {
  return (Array.isArray(event) ? event : event?.channels ?? []).map(c => typeof c === "string" ? c : c?.name ?? c?.title ?? "").map(raw => ({ raw: sanitizeChannelDisplayText(raw), display: sanitizeChannelDisplayText(normalizeChannelName(raw)) })).filter(item => item.raw);
}
export function resolveEventStreams(event, options = {}) {
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);
  const addon = mappings.find(item => item.id === "fenixtv") ?? mappings[0];
  const availableChannelsByAddon = [], unmatchedChannels = [], seen = new Set();
  for (const source of eventChannelNames(event)) {
    const targets = addon?.channelMap.get(normalizeLookupKey(source.raw)) ?? [];
    if (!targets.length) { unmatchedChannels.push(source.display); continue; }
    for (const channelName of targets) {
      const key = normalizeLookupKey(channelName);
      if (seen.has(key)) continue;
      seen.add(key);
      availableChannelsByAddon.push({ addonId: "fenixtv", addonName: "Fenix TV", sourceChannel: source.display, channelName });
    }
  }
  return { hasStreams: false, streams: [], tabs: [], availableChannelsByAddon, unmatchedChannels };
}
export async function buildRemoteStreamsMapForEvents() { return new Map(); }
