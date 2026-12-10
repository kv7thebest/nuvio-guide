import fs from "node:fs/promises";
import path from "node:path";
const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_CONCURRENCY = 8;
const MAX_PLAYLIST_BYTES = 64 * 1024;
const MAX_MEDIA_BYTES = 4096;
const USER_AGENT = "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)";
function responseHeaders(stream) {
  const supplied = stream?.headers ?? stream?.behaviorHints?.headers ?? stream?.behaviorHints?.proxyHeaders ?? {};
  const headers = new Headers({ "user-agent": USER_AGENT, accept: "*/*", "cache-control": "no-cache, no-store, max-age=0", pragma: "no-cache", range: "bytes=0-" + (MAX_MEDIA_BYTES - 1) });
  if (supplied && typeof supplied === "object" && !Array.isArray(supplied)) for (const [key, value] of Object.entries(supplied)) if (typeof value === "string" && value.trim()) headers.set(key, value);
  return headers;
}
function isHttpUrl(value) { try { const url = new URL(value); return url.protocol === "http:" || url.protocol === "https:"; } catch { return false; } }
function isHtml(type, bytes) { const prefix = Buffer.from(bytes).subarray(0, 256).toString("utf8").trimStart().toLowerCase(); return type.includes("text/html") || prefix.startsWith("<!doctype html") || prefix.startsWith("<html"); }
function hasMediaSignature(bytes) {
  const data = Buffer.from(bytes);
  return (data.length >= 8 && data.toString("ascii", 4, 8) === "ftyp") || (data.length >= 3 && data.toString("ascii", 0, 3) === "ID3") || (data.length >= 2 && data[0] === 0xff && (data[1] & 0xe0) === 0xe0) || (data.length >= 1 && data[0] === 0x47) || (data.length >= 4 && ["OggS", "fLaC"].includes(data.toString("ascii", 0, 4)));
}
async function readPrefix(response, maxBytes) {
  if (!response.body?.getReader) return Buffer.from(await response.arrayBuffer()).subarray(0, maxBytes);
  const reader = response.body.getReader(); const chunks = []; let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read(); if (done) break;
      const chunk = Buffer.from(value).subarray(0, maxBytes - total);
      if (chunk.length) { chunks.push(chunk); total += chunk.length; }
      if (value.length > chunk.length) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks, total);
}
async function request(url, stream, fetchImpl, timeoutMs) {
  return fetchImpl(url, { method: "GET", headers: responseHeaders(stream), cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
}
function isMediaResponse(type, bytes) { if (isHtml(type, bytes)) return false; return /^(video\\/|audio\\/)/.test(type) || hasMediaSignature(bytes); }
async function verifyHls(url, stream, fetchImpl, timeoutMs) {
  const response = await request(url, stream, fetchImpl, timeoutMs); if (!response.ok) return false;
  const playlist = (await readPrefix(response, MAX_PLAYLIST_BYTES)).toString("utf8");
  if (!playlist.startsWith("#EXTM3U") || !/#EXTINF:|#EXT-X-STREAM-INF:/.test(playlist)) return false;
  const first = playlist.split(/\\r?\\n/).map((line) => line.trim()).find((line) => line && !line.startsWith("#"));
  if (!first) return false;
  const segment = await request(new URL(first, url).href, stream, fetchImpl, timeoutMs); if (!segment.ok) return false;
  const bytes = await readPrefix(segment, MAX_MEDIA_BYTES); const type = String(segment.headers.get("content-type") ?? "").toLowerCase();
  return bytes.length > 0 && isMediaResponse(type, bytes);
}
async function verifyDash(url, stream, fetchImpl, timeoutMs) {
  const response = await request(url, stream, fetchImpl, timeoutMs); if (!response.ok) return false;
  const xml = (await readPrefix(response, MAX_PLAYLIST_BYTES)).toString("utf8");
  if (!/<MPD(?:\\s|>)/i.test(xml) || !/<Period(?:\\s|>)/i.test(xml) || !/<(?:SegmentTemplate|SegmentList|BaseURL)(?:\\s|>|\\/)/i.test(xml)) return false;
  const base = xml.match(/<BaseURL[^>]*>([^<]+)<\\/BaseURL>/i)?.[1]?.trim(); if (!base) return false;
  const media = await request(new URL(base, url).href, stream, fetchImpl, timeoutMs); if (!media.ok) return false;
  const bytes = await readPrefix(media, MAX_MEDIA_BYTES); const type = String(media.headers.get("content-type") ?? "").toLowerCase();
  return bytes.length > 0 && isMediaResponse(type, bytes);
}
async function verifyDirectMedia(url, stream, fetchImpl, timeoutMs) {
  const response = await request(url, stream, fetchImpl, timeoutMs); if (!response.ok) return false;
  const bytes = await readPrefix(response, MAX_MEDIA_BYTES); if (!bytes.length) return false;
  return isMediaResponse(String(response.headers.get("content-type") ?? "").toLowerCase(), bytes);
}
async function verifyYouTube(id, fetchImpl, timeoutMs) {
  const url = new URL("https://www.youtube.com/oembed"); url.searchParams.set("url", "https://www.youtube.com/watch?v=" + encodeURIComponent(id)); url.searchParams.set("format", "json");
  const response = await fetchImpl(url.href, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) return false; const payload = await response.json(); return typeof payload?.title === "string" && payload.title.trim().length > 0;
}
function streamKey(stream) {
  const headers = stream?.headers ?? stream?.behaviorHints?.headers ?? stream?.behaviorHints?.proxyHeaders ?? {};
  const normalized = Object.entries(headers && typeof headers === "object" ? headers : {}).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([stream?.url ?? null, stream?.ytId ?? null, normalized]);
}
async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length); let next = 0;
  async function worker() { while (true) { const index = next++; if (index >= items.length) return; results[index] = await mapper(items[index]); } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker)); return results;
}
export async function verifyStreamHealth(stream, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  try {
    if (typeof stream?.url === "string" && isHttpUrl(stream.url)) {
      const url = stream.url.trim(); const pathname = new URL(url).pathname.toLowerCase();
      if (/\\.m3u8$/.test(pathname)) return await verifyHls(url, stream, fetchImpl, timeoutMs);
      if (/\\.mpd$/.test(pathname)) return await verifyDash(url, stream, fetchImpl, timeoutMs);
      return await verifyDirectMedia(url, stream, fetchImpl, timeoutMs);
    }
    if (typeof stream?.ytId === "string" && stream.ytId.trim()) return await verifyYouTube(stream.ytId.trim(), fetchImpl, timeoutMs);
    return false;
  } catch { return false; }
}
export async function filterHealthyStreams(streams, options = {}) {
  const candidates = Array.isArray(streams) ? streams : [];
  const concurrency = Math.max(1, Math.min(16, Number(options.concurrency) || DEFAULT_CONCURRENCY));
  const checks = new Map(); const unique = [];
  for (const stream of candidates) { const key = streamKey(stream); if (!checks.has(key)) { checks.set(key, false); unique.push({ key, stream }); } }
  await mapWithConcurrency(unique, concurrency, async ({ key, stream }) => checks.set(key, await verifyStreamHealth(stream, options)));
  return candidates.filter((stream) => checks.get(streamKey(stream)) === true);
}
export async function curatePublishedStreamFiles(directory = "addon/stream/channel", options = {}) {
  let files;
  try { files = (await fs.readdir(directory)).filter((file) => file.endsWith(".json")); }
  catch (error) { if (error?.code === "ENOENT") return { checkedFiles: 0, removedStreams: 0, healthyStreams: 0 }; throw error; }
  const records = await Promise.all(files.map(async (file) => {
    const filePath = path.join(directory, file); const payload = JSON.parse(await fs.readFile(filePath, "utf8"));
    return { filePath, payload, streams: Array.isArray(payload?.streams) ? payload.streams : [] };
  }));
  const healthy = await filterHealthyStreams(records.flatMap((record) => record.streams), options);
  const healthySet = new Set(healthy); let removedStreams = 0; let healthyCount = 0;
  await Promise.all(records.map(async ({ filePath, payload, streams }) => {
    const kept = streams.filter((stream) => healthySet.has(stream)); removedStreams += streams.length - kept.length; healthyCount += kept.length;
    if (kept.length !== streams.length) await fs.writeFile(filePath, JSON.stringify({ ...payload, streams: kept }, null, 2) + "\\n");
  }));
  return { checkedFiles: files.length, removedStreams, healthyStreams: healthyCount };
}
