import fs from "node:fs";
import { getChannelIds } from "./channel-mappings.js";
const configUrl = new URL("../config/stream-sources.json", import.meta.url);
const config = JSON.parse(fs.readFileSync(configUrl, "utf8"));
if (config.version !== 1 || !config.sources || typeof config.sources !== "object" || Array.isArray(config.sources)) throw new Error("Invalid config/stream-sources.json");
function channelName(channel) { return typeof channel === "string" ? channel : channel?.name ?? channel?.title ?? ""; }
function normalizeSource(source, channel) {
  if (!source || typeof source.url !== "string") return null;
  let url; try { url = new URL(source.url); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  return {
    name: typeof source.name === "string" && source.name.trim() ? source.name.trim() : "Nuvio Guide",
    title: typeof source.title === "string" && source.title.trim() ? source.title.trim() : channel,
    url: url.href
  };
}
export function getStreamsForEvent(event, sources = config.sources) {
  const streams = [], seen = new Set();
  for (const channel of event?.channels ?? []) {
    const name = channelName(channel).trim();
    if (!name) continue;
    for (const id of getChannelIds(name)) {
      const entries = sources?.[id];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        const stream = normalizeSource(entry, name);
        if (!stream || seen.has(stream.url)) continue;
        seen.add(stream.url); streams.push(stream);
      }
    }
  }
  return streams;
}
