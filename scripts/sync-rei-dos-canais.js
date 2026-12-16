import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getChannelMappings, normalizeChannelMappingKey } from "./channel-mappings.js";

export const API_BASE_URL = "https://api.reidoscanais.love";

function compactKey(value) {
  return normalizeChannelMappingKey(value).replace(/\s+/g, "");
}

function indexMappings(mappings) {
  const index = new Map();
  const ambiguous = new Set();

  for (const [name, ids] of Object.entries(mappings ?? {})) {
    const key = compactKey(name);
    if (!key || !Array.isArray(ids)) continue;
    if (index.has(key)) {
      ambiguous.add(key);
      continue;
    }
    index.set(key, ids);
  }

  for (const key of ambiguous) index.delete(key);
  return index;
}

function validHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Relates API channel names to existing Nuvio Guide channel IDs.
 * Only embed_url values are copied; they are NOT assumed to be direct media URLs.
 */
export function buildStreamSources(channels, mappings = getChannelMappings()) {
  const mappingIndex = indexMappings(mappings);
  const sources = {};
  const matched = [];
  const unmatched = [];

  for (const channel of Array.isArray(channels) ? channels : []) {
    const channelName = typeof channel?.name === "string" ? channel.name.trim() : "";
    const ids = mappingIndex.get(compactKey(channelName));

    if (!channelName || !ids?.length) {
      if (channelName) unmatched.push(channelName);
      continue;
    }

    const entries = (Array.isArray(channel.embeds) ? channel.embeds : [])
      .map((embed) => {
        const url = validHttpUrl(embed?.embed_url);
        if (!url) return null;

        const provider = typeof embed.provider === "string" && embed.provider.trim()
          ? embed.provider.trim()
          : "Rei dos Canais";
        const quality = typeof embed.quality === "string" && embed.quality.trim()
          ? embed.quality.trim()
          : "Qualidade não informada";

        return {
          name: `Rei dos Canais • ${provider}`,
          title: `${channelName} • ${quality} • Embed`,
          url
        };
      })
      .filter(Boolean);

    if (!entries.length) continue;

    for (const id of ids) {
      if (!Array.isArray(sources[id])) sources[id] = [];
      for (const entry of entries) {
        if (!sources[id].some((existing) => existing.url === entry.url)) {
          sources[id].push(entry);
        }
      }
    }

    matched.push({ channel: channelName, ids, embeds: entries.length });
  }

  return {
    config: { version: 1, sources },
    report: {
      apiChannels: Array.isArray(channels) ? channels.length : 0,
      matched,
      unmatched: [...new Set(unmatched)].sort((a, b) => a.localeCompare(b, "pt-BR")),
      sourceCount: Object.values(sources).reduce((total, entries) => total + entries.length, 0)
    }
  };
}

export async function fetchChannels(fetchImpl = fetch) {
  const response = await fetchImpl(`${API_BASE_URL}/channels`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    throw new Error(`Rei dos Canais API respondeu HTTP ${response.status}`);
  }

  const payload = await response.json();
  if (payload?.success !== true || !Array.isArray(payload.data)) {
    throw new Error("Resposta inválida da API: esperado { success: true, data: [] }");
  }

  if (payload.data.length === 0) {
    throw new Error("A API retornou uma lista vazia; o arquivo existente foi preservado.");
  }

  return payload.data;
}

export async function main() {
  const channels = await fetchChannels();
  const { config, report } = buildStreamSources(channels);
  const outputPath = path.resolve("config/stream-sources.json");

  await fs.writeFile(outputPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    output: path.relative(process.cwd(), outputPath),
    ...report,
    note: "Os endereços gerados são embeds; a compatibilidade com o player do Nuvio precisa ser testada."
  }, null, 2));
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(currentFile).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
