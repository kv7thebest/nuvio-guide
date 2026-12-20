import fs from "node:fs/promises";

const baseValue = process.env.FENIX_ADDON_BASE_URL;
if (!baseValue) throw new Error("Missing FENIX_ADDON_BASE_URL");
const baseUrl = new URL(baseValue.trim());
if (baseUrl.protocol !== "https:" || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
  throw new Error("Invalid FENIX_ADDON_BASE_URL");
}
baseUrl.pathname = baseUrl.pathname.replace(/\\/manifest\\.json\\/?$/i, "").replace(/\\/+$/, "");
const base = baseUrl.href.replace(/\\/$/, "");
const ids = Array.from({ length: 13 }, (_, index) => `tv:fenix:disneyplus${String(index + 1).padStart(2, "0")}`);

async function request(url) {
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "Nuvio-Guide-Fenix-Audit/1.0" },
      signal: AbortSignal.timeout(12000)
    });
    let payload = null;
    try { payload = await response.json(); } catch {}
    return { status: response.status, ok: response.ok, payload };
  } catch (error) {
    return { status: null, ok: false, error: error?.name ?? "FetchError" };
  }
}
function metasFrom(payload) {
  if (Array.isArray(payload)) return payload;
  for (const value of [payload?.metas, payload?.data?.metas, payload?.catalog?.metas,
    payload?.channels, payload?.data?.channels, payload?.items, payload?.results]) {
    if (Array.isArray(value)) return value;
  }
  return [];
}
function streamsFrom(payload) {
  for (const value of [payload?.streams, payload?.data?.streams, payload?.result?.streams, payload?.results, payload?.items]) {
    if (Array.isArray(value)) return value;
  }
  return [];
}

const manifestResult = await request(base + "/manifest.json");
if (!manifestResult.ok) throw new Error("Fenix manifest request failed: HTTP_" + manifestResult.status);
const manifest = manifestResult.payload?.manifest ?? manifestResult.payload?.data?.manifest ?? manifestResult.payload;
const rawCatalogs = manifest?.catalogs ?? manifest?.catalog ?? manifest?.data?.catalogs ?? manifest?.data?.catalog;
const catalogs = Array.isArray(rawCatalogs) ? rawCatalogs : (rawCatalogs && typeof rawCatalogs === "object" ? Object.values(rawCatalogs) : []);
const channelCatalogs = catalogs.filter(item => item && ["tv", "channel"].includes(item.type) && typeof item.id === "string");
const catalogEntries = [];
for (const catalog of channelCatalogs) {
  for (let page = 0; page < 20; page += 1) {
    const url = base + "/catalog/" + encodeURIComponent(catalog.type) + "/" + encodeURIComponent(catalog.id) + ".json" + (page ? "?skip=" + page * 200 : "");
    const result = await request(url);
    if (!result.ok) {
      console.log(JSON.stringify({ kind: "catalog_error", catalogType: catalog.type, catalogId: catalog.id, status: result.status, error: result.error ?? null }));
      break;
    }
    const metas = metasFrom(result.payload);
    catalogEntries.push(...metas.map(meta => ({ type: catalog.type, id: meta?.id, name: meta?.name ?? meta?.title ?? null })));
    if (metas.length < 200) break;
  }
}
const byId = new Map(catalogEntries.filter(item => typeof item.id === "string").map(item => [item.type + "|" + item.id, item]));
const results = [];
for (const id of ids) {
  const catalogMatch = byId.get("tv|" + id) ?? byId.get("channel|" + id) ?? null;
  const streamType = catalogMatch?.type ?? "tv";
  const stream = await request(base + "/stream/" + encodeURIComponent(streamType) + "/" + encodeURIComponent(id) + ".json");
  results.push({
    id,
    catalogExists: Boolean(catalogMatch),
    catalogType: catalogMatch?.type ?? null,
    catalogName: catalogMatch?.name ?? null,
    streamHttpStatus: stream.status,
    streamRequestError: stream.error ?? null,
    rawStreamCount: stream.ok ? streamsFrom(stream.payload).length : null
  });
}
console.log("FENIX_DISNEY_AUDIT " + JSON.stringify({
  checkedAt: new Date().toISOString(),
  baseHost: baseUrl.host,
  manifestHttpStatus: manifestResult.status,
  catalogsChecked: channelCatalogs.length,
  catalogEntriesScanned: catalogEntries.length,
  results
}, null, 2));
