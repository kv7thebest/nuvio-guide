import fs from "node:fs";

const configUrl = new URL("../config/channel-mappings.json", import.meta.url);
const { mappings } = JSON.parse(fs.readFileSync(configUrl, "utf8"));

// Keep + and ! significant: unavailable variants such as SPORTV+ must not inherit SPORTV IDs.
export function normalizeChannelMappingKey(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleUpperCase("pt-BR")
    .replace(/[^A-Z0-9+!]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const normalizedMappings = new Map(
  Object.entries(mappings).map(([name, ids]) => [normalizeChannelMappingKey(name), ids])
);

export function getChannelIds(channelName) {
  const ids = normalizedMappings.get(normalizeChannelMappingKey(channelName));
  return Array.isArray(ids) ? [...ids] : [];
}

export function getChannelMappings() {
  return structuredClone(mappings);
}
