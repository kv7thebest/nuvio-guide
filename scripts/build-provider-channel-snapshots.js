import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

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
export async function getJson(url, fetchImpl = fetch) {
  const headers = [
    { accept: "application/json", "user-agent": "Nuvio-Guide-Cloudflare-Worker/1.0" },
    { accept: "application/json", "accept-language": "pt-BR,pt;q=0.9,en;q=0.8", "cache-control": "no-cache", "user-agent": "Nuvio-Guide-Channel-Snapshot/2.0 (+GitHub Actions)" }
  ];
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const requestHeaders = headers[Math.min(attempt, headers.length - 1)];
    try {
      const response = await fetchImpl(url, {
        headers: requestHeaders,
        signal: AbortSignal.timeout(12000)
      });
      if (response.status === 403 && attempt === 0) {
        lastError = Object.assign(new Error("HTTP_403"), { code: "forbidden", status: 403 });
        continue;
      }
      if (!response.ok) {
        const error = Object.assign(new Error("HTTP_" + response.status), {
          code: response.status === 403 ? "forbidden" : "http_error",
          status: response.status
        });
        if (response.status === 429 || response.status >= 500) {
          lastError = error;
          if (attempt < 2) continue;
        }
        throw error;
      }
      return await response.json();
    } catch (error) {
      lastError = error;
      const retryable = error?.name === "AbortError" || error?.name === "TimeoutError" ||
        error?.name === "TypeError" || error?.status === 429 || error?.status >= 500;
      if (!retryable || attempt >= 2) throw error;
    }
  }
  throw lastError ?? new Error("SNAPSHOT_REQUEST_FAILED");
}
async function getCatalogMetas(base, type, id, fetchImpl = fetch) {
  const collected = [];
  const seen = new Set();
  const pageSize = 200;
  for (let page = 0; page < 20; page += 1) {
    const url = base + "/catalog/" + encodeURIComponent(type) + "/" + encodeURIComponent(id) + ".json" + (page ? "?skip=" + page * pageSize : "");
    const metas = metasFrom(await getJson(url, fetchImpl));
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

export async function buildProviderChannelSnapshots({
  fetchImpl = fetch,
  rootDir = process.cwd(),
  env = process.env
} = {}) {
const providersConfig = JSON.parse(await fs.readFile(path.join(rootDir, "config/addon-providers.json"), "utf8"));
const channelConfig = JSON.parse(await fs.readFile(path.join(rootDir, "config/channel-mappings.json"), "utf8"));
const outputPath = path.join(rootDir, "data/provider-channel-mappings.json");
let previous = { version: 1, providers: {} };
try {
  const parsed = JSON.parse(await fs.readFile(outputPath, "utf8"));
  if (parsed?.version === 1 && parsed.providers && typeof parsed.providers === "object") previous = parsed;
} catch {}

const providers = { ...previous.providers };
const refresh = { ...(previous.refresh ?? {}) };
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
  const baseValue = env[provider.baseUrlEnv];
  if (!baseValue) {
    refresh[provider.id] = { status: "missing_secret", updatedAt: new Date().toISOString() };
    console.log("[channel-snapshot] provider retained; missing refresh secret:", provider.id);
    continue;
  }
  try {
    const base = safeBase(baseValue);
    const manifestPayload = await getJson(base + "/manifest.json", fetchImpl);
    const manifest = manifestPayload?.manifest ?? manifestPayload?.data?.manifest ?? manifestPayload;
    const catalogsRaw = manifest?.catalogs ?? manifest?.catalog ?? manifest?.data?.catalogs ?? manifest?.data?.catalog;
    const catalogs = Array.isArray(catalogsRaw) ? catalogsRaw : (catalogsRaw && typeof catalogsRaw === "object" ? Object.values(catalogsRaw) : []);
    const allowedTypes = Array.isArray(provider.catalogTypes) && provider.catalogTypes.length
      ? provider.catalogTypes : [provider.streamType ?? "channel", "tv"];
    const channelCatalogs = catalogs.filter((item) => item && allowedTypes.includes(item.type) && typeof item.id === "string");
    const groups = await Promise.all(channelCatalogs.map(async (catalog) => ({
      type: catalog.type,
      metas: await getCatalogMetas(base, catalog.type, catalog.id, fetchImpl)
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
    refresh[provider.id] = { status: "ok", updatedAt: new Date().toISOString(), catalogCount: channelCatalogs.length };
    console.log("[channel-snapshot] refreshed", provider.id, "catalogs:", channelCatalogs.length,
      "mappedChannels:", Object.values(channels).filter((items) => items.length).length);
  } catch (error) {
    const status = error?.code === "forbidden" || error?.status === 403 || error?.message === "HTTP_403"
      ? "forbidden"
      : error?.name === "AbortError" || error?.name === "TimeoutError" ? "timeout" : "failed";
    refresh[provider.id] = {
      status,
      updatedAt: new Date().toISOString(),
      error: error?.message ?? "Error",
      retainedPreviousSnapshot: Boolean(previous.providers?.[provider.id])
    };
    console.log("[channel-snapshot] refresh failed; keeping last snapshot:", provider.id, error?.message ?? "Error");
  }
}
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify({ version: 1, providers, refresh }, null, 2) + "\n");
return { version: 1, providers, refresh };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await buildProviderChannelSnapshots();
}
