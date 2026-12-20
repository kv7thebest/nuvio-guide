import fs from "node:fs/promises";
import path from "node:path";

const providersConfig = JSON.parse(await fs.readFile("config/addon-providers.json", "utf8"));
const channelConfig = JSON.parse(await fs.readFile("config/channel-mappings.json", "utf8"));
const outputPath = "data/provider-channel-mappings.json";

function normalize(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleUpperCase("pt-BR").replace(/[^A-Z0-9+!]+/g, " ").trim().replace(/\s+/g, " ")
    .replace(/\s+(?:FHD|FULL HD|HD|SD|UHD|4K|H265|HEVC)$/i, "").trim();
}
function metasFrom(payload) {
  if (Array.isArray(payload)) return payload;
  for (const value of [payload?.metas, payload?.data?.metas, payload?.catalog?.metas,
    payload?.channels, payload?.data?.channels, payload?.items, payload?.results]) {
    if (Array.isArray(value)) return value;
  }
  return [];
}
async function getJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "Nuvio-Guide-Channel-Snapshot/1.0" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("HTTP_" + response.status);
  return response.json();
}
async function getCatalogMetas(base, type, id) {
  const collected = [];
  const seen = new Set();
  const pageSize = 200;
  for (let page = 0; page < 20; page += 1) {
    const url = base + "/catalog/" + encodeURIComponent(type) + "/" + encodeURIComponent(id) + ".json" + (page ? "?skip=" + page * pageSize : "");
    const metas = metasFrom(await getJson(url));
    let added = 0;
    for (const meta of metas) {
      const key = typeof meta?.id === "string" ? meta.id : JSON.stringify(meta);
      if (seen.has(key)) continue;
      seen.add(key); collected.push(meta); added += 1;
    }
    if (metas.length < pageSize || added === 0) break;
  }
  return collected;
}
function safeBase(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const url = new URL(value.trim());
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("INVALID_BASE_URL");
  url.pathname = url.pathname.replace(/\/manifest\.json\/?$/i, "").replace(/\/+$/, "");
  return url.href.replace(/\/$/, "");
}

let previous = { version: 1, providers: {} };
try {
  const parsed = JSON.parse(await fs.readFile(outputPath, "utf8"));
  if (parsed?.version === 1 && parsed.providers && typeof parsed.providers === "object") previous = parsed;
} catch {}

const providers = { ...previous.providers };
for (const provider of providersConfig.providers ?? []) {
  if (!provider?.enabled) continue;
  if (provider.id === "fenix-tv") {
    const channels = {};
    for (const [name, ids] of Object.entries(channelConfig.mappings ?? {})) {
      channels[normalize(name)] = (Array.isArray(ids) ? ids : []).map((id) => ({ id, streamType: provider.streamType ?? "tv" }));
    }
    providers[provider.id] = { channels, source: "repository_mapping" };
    continue;
  }
  const baseValue = process.env[provider.baseUrlEnv];
  if (!baseValue) {
    console.log("[channel-snapshot] provider retained; missing refresh secret:", provider.id);
    continue;
  }
  try {
    const base = safeBase(baseValue);
    const manifestPayload = await getJson(base + "/manifest.json");
    const manifest = manifestPayload?.manifest ?? manifestPayload?.data?.manifest ?? manifestPayload;
    const catalogsRaw = manifest?.catalogs ?? manifest?.catalog ?? manifest?.data?.catalogs ?? manifest?.data?.catalog;
    const catalogs = Array.isArray(catalogsRaw) ? catalogsRaw : (catalogsRaw && typeof catalogsRaw === "object" ? Object.values(catalogsRaw) : []);
    const allowedTypes = Array.isArray(provider.catalogTypes) && provider.catalogTypes.length
      ? provider.catalogTypes : [provider.streamType ?? "channel", "tv"];
    const channelCatalogs = catalogs.filter((item) => item && allowedTypes.includes(item.type) && typeof item.id === "string");
    const groups = await Promise.all(channelCatalogs.map(async (catalog) => ({
      type: catalog.type,
      metas: await getCatalogMetas(base, catalog.type, catalog.id)
    })));
    const channels = {};
    for (const [channelName, aliases] of Object.entries(provider.channelMap ?? {})) {
      const wanted = new Set((Array.isArray(aliases) ? aliases : []).map(normalize));
      const resolved = [];
      const seen = new Set();
      for (const group of groups) for (const meta of group.metas) {
        if (!meta || typeof meta.id !== "string" || !meta.id.trim()) continue;
        if (!wanted.has(normalize(meta.name)) && !wanted.has(normalize(meta.title))) continue;
        const key = group.type + "|" + meta.id;
        if (seen.has(key)) continue;
        seen.add(key);
        resolved.push({ id: meta.id.trim(), streamType: group.type });
      }
      channels[normalize(channelName)] = resolved;
    }
    providers[provider.id] = { channels, source: "provider_catalog", catalogCount: channelCatalogs.length };
    console.log("[channel-snapshot] refreshed", provider.id, "catalogs:", channelCatalogs.length,
      "mappedChannels:", Object.values(channels).filter((items) => items.length).length);
  } catch (error) {
    console.log("[channel-snapshot] refresh failed; keeping last snapshot:", provider.id, error?.message ?? "Error");
  }
}
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify({ version: 1, providers }, null, 2) + "\n");
