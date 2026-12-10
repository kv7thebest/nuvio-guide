import fs from "node:fs/promises";
import path from "node:path";

const DEFAULT_TIMEOUT_MS = 4500;
const DEFAULT_CONCURRENCY = 8;
const REQUEST_ATTEMPTS = 2;
const MAX_PLAYLIST_BYTES = 64 * 1024;
const MAX_MEDIA_BYTES = 4096;
const USER_AGENT = "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)";
const INCONCLUSIVE_STATUSES = new Set([401, 403, 408, 425, 429]);

function suppliedHeaders(stream) {
  const value = stream?.headers ?? stream?.behaviorHints?.headers ?? stream?.behaviorHints?.proxyHeaders ?? {};
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function requestHeaders(stream, range) {
  const headers = new Headers({
    "user-agent": USER_AGENT,
    accept: "*/*",
    "cache-control": "no-cache, no-store, max-age=0",
    pragma: "no-cache"
  });
  for (const [key, value] of Object.entries(suppliedHeaders(stream))) {
    if (typeof value === "string" && value.trim()) headers.set(key, value);
  }
  if (range) headers.set("range", range);
  return headers;
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function result(status, reason) {
  return { status, reason };
}

function classifyHttpStatus(status) {
  if (status >= 200 && status < 300) return null;
  if (INCONCLUSIVE_STATUSES.has(status)) return result("unknown", "http-" + status);
  if (status === 404 || status === 410) return result("invalid", "http-" + status);
  if (status >= 500) return result("retry", "http-" + status);
  if (status === 416) return result("retry-without-range", "http-416");
  return result("invalid", "http-" + status);
}

async function fetchResponse(url, stream, fetchImpl, timeoutMs, range) {
  let lastError;
  for (let attempt = 1; attempt <= REQUEST_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: requestHeaders(stream, range),
        cache: "no-store",
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs)
      });
      const classification = classifyHttpStatus(response.status);
      if (!classification) return { response, classification: null };
      if (classification.status === "unknown") {
        const type = String(response.headers.get("content-type") ?? "").toLowerCase();
        const prefix = await readPrefix(response, 512);
        if (isHtml(type, prefix)) return { response: null, classification: result("invalid", "html-error-or-block-page") };
        return { response: null, classification };
      }
      if (classification.status === "invalid") return { response: null, classification };
      if (classification.status === "retry-without-range" && range) {
        const retry = await fetchImpl(url, {
          method: "GET",
          headers: requestHeaders(stream, null),
          cache: "no-store",
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs)
        });
        const retryClass = classifyHttpStatus(retry.status);
        if (!retryClass) return { response: retry, classification: null };
        if (retryClass.status === "unknown") return { response: null, classification: retryClass };
        if (retryClass.status === "invalid") return { response: null, classification: retryClass };
        lastError = new Error("HTTP " + retry.status);
      } else {
        await response.body?.cancel().catch(() => {});
        lastError = new Error("HTTP " + response.status);
      }
    } catch (error) {
      lastError = error;
    }
    if (attempt < REQUEST_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 180));
  }
  if (/^HTTP 5/.test(lastError?.message ?? "")) return { response: null, classification: result("invalid", "repeated-server-error") };
  return { response: null, classification: result("unknown", lastError?.name === "TimeoutError" ? "timeout" : "network-error") };
}

async function readPrefix(response, maxBytes) {
  if (!response.body?.getReader) return Buffer.from(await response.arrayBuffer()).subarray(0, maxBytes);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value).subarray(0, maxBytes - total);
      if (chunk.length) {
        chunks.push(chunk);
        total += chunk.length;
      }
      if (value.length > chunk.length) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks, total);
}

function isHtml(type, bytes) {
  const prefix = Buffer.from(bytes).subarray(0, 512).toString("utf8").trimStart().toLowerCase();
  return type.includes("text/html") ||
    /^<!doctype html|^<html(?:\s|>)/.test(prefix) ||
    /^(access denied|request blocked|error 403|404 not found|502 bad gateway|503 service unavailable)/.test(prefix);
}

function hasMediaSignature(bytes) {
  const data = Buffer.from(bytes);
  return (data.length >= 8 && data.toString("ascii", 4, 8) === "ftyp") ||
    (data.length >= 3 && data.toString("ascii", 0, 3) === "ID3") ||
    (data.length >= 2 && data[0] === 0xff && (data[1] & 0xe0) === 0xe0) ||
    (data.length >= 188 && data[0] === 0x47 && data[188] === 0x47) ||
    (data.length >= 4 && ["OggS", "fLaC"].includes(data.toString("ascii", 0, 4)));
}

function inspectMediaPayload(type, bytes) {
  if (!bytes.length) return result("invalid", "empty-media-response");
  if (isHtml(type, bytes)) return result("invalid", "html-error-page");
  if (hasMediaSignature(bytes) || /^(video\/|audio\/)/.test(type)) return result("valid", "media-payload");
  const prefix = Buffer.from(bytes).subarray(0, 512).toString("utf8").trim().toLowerCase();
  if (/^(\{|\[)/.test(prefix) || /^(error|not found|forbidden|unauthorized|invalid|access denied)\b/.test(prefix)) {
    return result("invalid", "error-payload");
  }
  if (/^(text\/|application\/(json|xml))/.test(type)) return result("invalid", "non-media-content-type");
  if (type === "application/octet-stream" || !type || type === "binary/octet-stream") {
    return result("unknown", "opaque-binary-payload");
  }
  return result("unknown", "unrecognized-content-type");
}

async function inspectMediaUrl(url, stream, fetchImpl, timeoutMs) {
  const fetched = await fetchResponse(url, stream, fetchImpl, timeoutMs, "bytes=0-" + (MAX_MEDIA_BYTES - 1));
  if (fetched.classification) return fetched.classification;
  const bytes = await readPrefix(fetched.response, MAX_MEDIA_BYTES);
  return inspectMediaPayload(String(fetched.response.headers.get("content-type") ?? "").toLowerCase(), bytes);
}

function parseHlsPlaylist(text) {
  if (!text.startsWith("#EXTM3U")) return null;
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const hasMedia = lines.some((line) => /^#EXTINF:|^#EXT-X-PART:|^#EXT-X-MAP:/.test(line));
  const hasMaster = lines.some((line) => line.startsWith("#EXT-X-STREAM-INF:"));
  const resources = lines.filter((line) => !line.startsWith("#"));
  if (!hasMedia && !hasMaster) return null;
  return { kind: hasMaster ? "master" : "media", firstResource: resources[0] ?? null };
}

async function inspectHls(url, stream, fetchImpl, timeoutMs, depth = 0) {
  const fetched = await fetchResponse(url, stream, fetchImpl, timeoutMs, "bytes=0-" + (MAX_PLAYLIST_BYTES - 1));
  if (fetched.classification) return fetched.classification;
  const type = String(fetched.response.headers.get("content-type") ?? "").toLowerCase();
  const bytes = await readPrefix(fetched.response, MAX_PLAYLIST_BYTES);
  if (isHtml(type, bytes)) return result("invalid", "html-instead-of-playlist");
  const playlist = parseHlsPlaylist(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  if (!playlist) return result("invalid", "invalid-hls-playlist");
  if (!playlist.firstResource) return result("valid", "valid-hls-without-immediate-segment");
  if (depth >= 2) return result("valid", "valid-hls-master");
  let resourceUrl;
  try {
    resourceUrl = new URL(playlist.firstResource, url).href;
  } catch {
    return result("invalid", "invalid-hls-resource-url");
  }
  if (/\.m3u8(?:$|[?#])/i.test(resourceUrl)) return inspectHls(resourceUrl, stream, fetchImpl, timeoutMs, depth + 1);
  return inspectMediaUrl(resourceUrl, stream, fetchImpl, timeoutMs);
}

async function inspectDash(url, stream, fetchImpl, timeoutMs) {
  const fetched = await fetchResponse(url, stream, fetchImpl, timeoutMs, "bytes=0-" + (MAX_PLAYLIST_BYTES - 1));
  if (fetched.classification) return fetched.classification;
  const type = String(fetched.response.headers.get("content-type") ?? "").toLowerCase();
  const bytes = await readPrefix(fetched.response, MAX_PLAYLIST_BYTES);
  if (isHtml(type, bytes)) return result("invalid", "html-instead-of-mpd");
  const xml = bytes.toString("utf8");
  if (!/<MPD(?:\s|>)/i.test(xml) || !/<Period(?:\s|>)/i.test(xml)) return result("invalid", "invalid-mpd");
  const base = xml.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i)?.[1]?.trim();
  if (base) {
    try {
      return inspectMediaUrl(new URL(base, url).href, stream, fetchImpl, timeoutMs);
    } catch {
      return result("invalid", "invalid-dash-base-url");
    }
  }
  if (/<(?:SegmentTemplate|SegmentList)(?:\s|>|\/)/i.test(xml)) return result("unknown", "dash-template-without-probeable-base-url");
  return result("invalid", "mpd-without-segments");
}

async function inspectYouTube(id, fetchImpl, timeoutMs) {
  const url = new URL("https://www.youtube.com/oembed");
  url.searchParams.set("url", "https://www.youtube.com/watch?v=" + encodeURIComponent(id));
  url.searchParams.set("format", "json");
  const fetched = await fetchResponse(url.href, null, fetchImpl, timeoutMs, null);
  if (fetched.classification) return fetched.classification;
  try {
    const payload = await fetched.response.json();
    return typeof payload?.title === "string" && payload.title.trim()
      ? result("valid", "youtube-oembed")
      : result("invalid", "invalid-youtube-oembed");
  } catch {
    return result("invalid", "invalid-youtube-oembed");
  }
}

function streamKey(stream) {
  const headers = suppliedHeaders(stream);
  const normalized = Object.entries(headers).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([stream?.url ?? null, stream?.ytId ?? null, normalized]);
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function inspectStreamHealth(stream, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof stream?.url === "string" && isHttpUrl(stream.url)) {
    const url = stream.url.trim();
    const pathname = new URL(url).pathname.toLowerCase();
    if (/\.m3u8$/.test(pathname)) return inspectHls(url, stream, fetchImpl, timeoutMs);
    if (/\.mpd$/.test(pathname)) return inspectDash(url, stream, fetchImpl, timeoutMs);
    return inspectMediaUrl(url, stream, fetchImpl, timeoutMs);
  }
  if (typeof stream?.ytId === "string" && stream.ytId.trim()) return inspectYouTube(stream.ytId.trim(), fetchImpl, timeoutMs);
  return result("invalid", "missing-or-invalid-url");
}

export async function verifyStreamHealth(stream, options = {}) {
  try {
    const checked = await inspectStreamHealth(stream, options);
    return checked.status !== "invalid";
  } catch {
    // Unexpected parser/runtime failures are inconclusive; never prune a stream on an exception.
    return true;
  }
}

export async function filterHealthyStreams(streams, options = {}) {
  const candidates = Array.isArray(streams) ? streams : [];
  const concurrency = Math.max(1, Math.min(16, Number(options.concurrency) || DEFAULT_CONCURRENCY));
  const checks = new Map();
  const unique = [];
  for (const stream of candidates) {
    const key = streamKey(stream);
    if (!checks.has(key)) {
      checks.set(key, result("unknown", "not-checked"));
      unique.push({ key, stream });
    }
  }
  await mapWithConcurrency(unique, concurrency, async ({ key, stream }) => {
    try {
      checks.set(key, await inspectStreamHealth(stream, options));
    } catch {
      checks.set(key, result("unknown", "check-exception"));
    }
  });
  return candidates.filter((stream) => checks.get(streamKey(stream)).status !== "invalid");
}

export async function curatePublishedStreamFiles(directory = "addon/stream/channel", options = {}) {
  let files;
  try {
    files = (await fs.readdir(directory)).filter((file) => file.endsWith(".json"));
  } catch (error) {
    if (error?.code === "ENOENT") return { checkedFiles: 0, removedStreams: 0, healthyStreams: 0, uncertainStreams: 0 };
    throw error;
  }
  const records = await Promise.all(files.map(async (file) => {
    const filePath = path.join(directory, file);
    const payload = JSON.parse(await fs.readFile(filePath, "utf8"));
    return { filePath, payload, streams: Array.isArray(payload?.streams) ? payload.streams : [] };
  }));
  const allStreams = records.flatMap((record) => record.streams);
  const checks = new Map();
  const unique = new Map();
  for (const stream of allStreams) {
    const key = streamKey(stream);
    if (!unique.has(key)) unique.set(key, stream);
  }
  const concurrency = Math.max(1, Math.min(16, Number(options.concurrency) || DEFAULT_CONCURRENCY));
  await mapWithConcurrency([...unique.entries()], concurrency, async ([key, stream]) => {
    try {
      checks.set(key, await inspectStreamHealth(stream, options));
    } catch {
      checks.set(key, result("unknown", "check-exception"));
    }
  });
  let removedStreams = 0;
  let healthyStreams = 0;
  let uncertainStreams = 0;
  await Promise.all(records.map(async ({ filePath, payload, streams }) => {
    const kept = streams.filter((stream) => {
      const status = checks.get(streamKey(stream))?.status ?? "unknown";
      if (status === "invalid") {
        removedStreams += 1;
        return false;
      }
      if (status === "unknown") uncertainStreams += 1;
      else healthyStreams += 1;
      return true;
    });
    if (kept.length !== streams.length) {
      await fs.writeFile(filePath, JSON.stringify({ ...payload, streams: kept }, null, 2) + "\n");
    }
  }));
  return { checkedFiles: files.length, removedStreams, healthyStreams, uncertainStreams };
}
