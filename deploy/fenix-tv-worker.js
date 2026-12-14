const RAW = "https://raw.githubusercontent.com/kv7thebest/nuvio-guide/main";
const TTL = 300000;
let cached = { expires: 0, items: [] };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "access-control-allow-origin": "*" } });
const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, " ").trim().replace(/\s+/g, " ");
async function get(url) { const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) }); if (!response.ok) throw new Error("HTTP " + response.status); return response.json(); }
async function upstreamBase(env) {
  if (env.FENIXTV_BASE_URL) return env.FENIXTV_BASE_URL.replace(/\/+$/, "");
  const config = await get(RAW + "/config/tv-addon-mappings.json");
  const manifestUrl = config.addons.find(item => item.id === "fenixtv").manifestUrl;
  return manifestUrl.replace(/\/manifest\.json$/, "");
}
async function channels(base) {
  if (cached.expires > Date.now()) return cached.items;
  const manifest = await get(base + "/manifest.json"), items = [];
  for (const catalog of manifest.catalogs || []) {
    if (!catalog.id || !catalog.type) continue;
    let skip = 0;
    while (skip < 50000) {
      const page = await get(base + "/catalog/" + encodeURIComponent(catalog.type) + "/" + encodeURIComponent(catalog.id) + (skip ? "/skip=" + skip : "") + ".json");
      const metas = Array.isArray(page.metas) ? page.metas : [];
      for (const meta of metas) if (meta?.id && (meta.name || meta.title)) items.push({ id: String(meta.id), type: String(meta.type || catalog.type), name: String(meta.name || meta.title) });
      if (metas.length < 100) break;
      skip += 100;
    }
  }
  cached = { items, expires: Date.now() + TTL };
  return items;
}
async function event(id) { return get(RAW + "/addon/meta/channel/" + encodeURIComponent(id) + ".json"); }
async function mapLimit(items, limit, mapper) { const out = new Array(items.length); let next = 0; async function run() { while (true) { const i = next++; if (i >= items.length) return; out[i] = await mapper(items[i]); } } await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run)); return out; }
async function resolve(id, env) {
  const meta = (await event(id)).meta;
  const names = (meta.links || []).filter(link => link.category === "channel").map(link => link.name);
  const config = await get(RAW + "/config/tv-addon-mappings.json");
  const mapping = config.addons.find(item => item.id === "fenixtv").channels;
  const wanted = new Set(names.flatMap(name => mapping[name] || []).map(normalize));
  const base = await upstreamBase(env), list = (await channels(base)).filter(item => wanted.has(normalize(item.name)));
  const batches = await mapLimit(list, 6, async item => {
    try { return { item, payload: await get(base + "/stream/" + encodeURIComponent(item.type) + "/" + encodeURIComponent(item.id) + ".json") }; }
    catch { return { item, payload: { streams: [] } }; }
  });
  const streams = [], seen = new Set();
  for (const { item, payload } of batches) for (const stream of payload.streams || []) {
    if (typeof stream.url !== "string") continue;
    let url; try { url = new URL(stream.url); } catch { continue; }
    if (!["http:", "https:"].includes(url.protocol) || seen.has(stream.url)) continue;
    seen.add(stream.url);
    streams.push({ name: stream.name || stream.title || item.name, title: stream.title || stream.name || item.name, url: stream.url, ...(stream.behaviorHints ? { behaviorHints: stream.behaviorHints } : {}) });
  }
  return { streams };
}
function cleanMeta(meta) {
  if (!meta || typeof meta !== "object") return meta;
  if (typeof meta.description === "string") meta.description = meta.description.split("\n").filter(line => !/^\s*📡\s*/u.test(line)).join("\n");
  if (Array.isArray(meta.links)) meta.links = meta.links.filter(link => link?.category !== "addon-channel");
  delete meta.availableChannelsByAddon;
  delete meta.unmatchedChannels;
  return meta;
}
async function staticResource(kind, id) {
  const response = await fetch(RAW + "/addon/" + kind + "/channel/" + id + ".json");
  if (!response.ok) return response;
  const payload = await response.json();
  if (kind === "meta") { if (payload.meta) payload.meta = cleanMeta(payload.meta); else cleanMeta(payload); }
  if (kind === "catalog" && Array.isArray(payload.metas)) payload.metas = payload.metas.map(cleanMeta);
  return json(payload);
}
export default { async fetch(request, env) {
  const url = new URL(request.url);
  if (request.method !== "GET") return json({ err: "method not allowed" }, 405);
  if (url.pathname === "/manifest.json") {
    const manifest = await get(RAW + "/addon/manifest.json");
    return json({ ...manifest, resources: [...new Set([...(manifest.resources || []), "stream"])] });
  }
  const resource = url.pathname.match(/^\/(catalog|meta)\/channel\/([^/]+)\.json$/);
  if (resource) return staticResource(resource[1], resource[2]);
  const stream = url.pathname.match(/^\/stream\/channel\/([^/]+)\.json$/);
  if (stream) { try { return json(await resolve(decodeURIComponent(stream[1]), env)); } catch (error) { return json({ streams: [], err: error.message }, 502); } }
  return json({ err: "not found" }, 404);
} };
