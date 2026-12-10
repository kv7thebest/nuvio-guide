import fs from "node:fs/promises";
import path from "node:path";

const DEFAULT_TIMEOUT_MS = 5000;
const USER_AGENT = "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)";

function responseHeaders(stream) {
  const supplied = stream?.headers ?? stream?.behaviorHints?.headers ?? stream?.behaviorHints?.proxyHeaders ?? {};
  const headers = new Headers({
    "user-agent": USER_AGENT,
    accept: "*/*",
    "cache-control": "no-cache, no-store, max-age=0",
    pragma: "no-cache",
    range: "bytes=0-4095"
  });
  if (supplied && typeof supplied === "object" && !Array.isArray(supplied)) {
    for (const [key, value] of Object.entries(supplied)) {
      if (typeof value === "string" && value.trim()) headers.set(key, value);
    }
  }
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

function isHtml(contentType, bytes) {
  const prefix = Buffer.from(bytes).subarray(0, 256).toString("utf8").trimStart().toLowerCase();
  return contentType.includes("text/html") || prefix.startsWith("<!doctype html") || prefix.startsWith("<html");
}

function hasMediaSignature(bytes) {
  const data = Buffer.from(bytes);
  if (data.length >= 8 && data.toString("ascii", 4, 8) === "ftyp") return true;
  if (data.length >= 3 && data.toString("ascii", 0, 3) === "ID3") return true;
  if (data.length >= 2 && data[0] === 0xff && (data[1] & 0xe0) === 0xe0) return true;
  if (data.length >= 1 && data[0] === 0x47) return true;
  if (data.length >= 4 && data.toString("ascii", 0, 4) === "OggS") return true;
  if (data.length >= 4 && data.toString("ascii", 0, 4) === "fLaC") return true;
  return false;
}

async function request(url, stream, fetchImpl, timeoutMs) {
  return fetchImpl(url, {
    method: "GET",
    headers: responseHeaders(stream),
    cache: "no-store",
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs)
  });
}

function isMediaResponse(contentType, bytes) {\n  if (isHtml(contentType, bytes)) return false;\n  if (/^(video\\/|audio\\/)/.test(contentType)) return true;\n  return hasMediaSignature(bytes);\n}\n\nasync function verifyHls(url, stream, fetchImpl, timeoutMs) {
  const response = await request(url, stream, fetchImpl, timeoutMs);
  if (!response.ok) return false;
  const playlist = await response.text();
  if (!playlist.startsWith("#EXTM3U") || !/#EXTINF:|#EXT-X-STREAM-INF:/.test(playlist)) return false;
  const firstResource = playlist.split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#"));
  if (!firstResource) return false;
  const segmentUrl = new URL(firstResource, url).href;
  const segment = await request(segmentUrl, stream, fetchImpl, timeoutMs);
  if (!segment.ok) return false;
  const bytes = await segment.arrayBuffer();
  const contentType = String(segment.headers.get("content-type") ?? "").toLowerCase();
  return bytes.byteLength > 0 && isMediaResponse(contentType, bytes);
}

async function verifyDash(url, stream, fetchImpl, timeoutMs) {
  const response = await request(url, stream, fetchImpl, timeoutMs);
  if (!response.ok) return false;
  const xml = await response.text();
  if (!/<MPD(?:\s|>)/i.test(xml) || !/<Period(?:\s|>)/i.test(xml) ||
      !/<(?:SegmentTemplate|SegmentList|BaseURL)(?:\s|>|\/)/i.test(xml)) return false;
  const base = xml.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i)?.[1]?.trim();
  if (!base) return false;
  const mediaUrl = new URL(base, url).href;
  const media = await request(mediaUrl, stream, fetchImpl, timeoutMs);
  if (!media.ok) return false;
  const bytes = await media.arrayBuffer();
  const type = String(media.headers.get("content-type") ?? "").toLowerCase();
  return bytes.byteLength > 0 && isMediaResponse(type, bytes);
}

async function verifyDirectMedia(url, stream, fetchImpl, timeoutMs) {
  const response = await request(url, stream, fetchImpl, timeoutMs);
  if (!response.ok) return false;
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength) return false;
  const type = String(response.headers.get("content-type") ?? "").toLowerCase();
  if (isHtml(type, bytes)) return false;
  if (/^(video\/|audio\/|application\/(?:octet-stream|vnd\.apple\.mpegurl|x-mpegurl|dash\+xml))/.test(type)) return true;
  return hasMediaSignature(bytes);
}

async function verifyYouTube(youtubeId, fetchImpl, timeoutMs) {
  const url = new URL("https://www.youtube.com/oembed");
  url.searchParams.set("url", "https://www.youtube.com/watch?v=" + encodeURIComponent(youtubeId));
  url.searchParams.set("format", "json");
  const response = await fetchImpl(url.href, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) return false;
  const payload = await response.json();
  return typeof payload?.title === "string" && payload.title.trim().length > 0;
}

/**
 * Confirms that a URL returns a media-compatible response. HLS checks the
 * playlist and one media segment; DASH checks the MPD and any explicit BaseURL.
 * This is a network-availability check, not a guarantee of native-player DRM or
 * codec compatibility.
 */
export async function verifyStreamHealth(stream, {
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  try {
    if (typeof stream?.url === "string" && isHttpUrl(stream.url)) {
      const url = stream.url.trim();
      const pathname = new URL(url).pathname.toLowerCase();
      if (/\.m3u8$/.test(pathname)) return await verifyHls(url, stream, fetchImpl, timeoutMs);
      if (/\.mpd$/.test(pathname)) return await verifyDash(url, stream, fetchImpl, timeoutMs);
      return await verifyDirectMedia(url, stream, fetchImpl, timeoutMs);
    }
    if (typeof stream?.ytId === "string" && stream.ytId.trim()) {
      return await verifyYouTube(stream.ytId.trim(), fetchImpl, timeoutMs);
    }
    return false;
  } catch {
    return false;
  }
}

export async function filterHealthyStreams(streams, options = {}) {
  const candidates = Array.isArray(streams) ? streams : [];
  const results = await Promise.all(candidates.map(async (stream) => ({
    stream,
    healthy: await verifyStreamHealth(stream, options)
  })));
  return results.filter((item) => item.healthy).map((item) => item.stream);
}

export async function curatePublishedStreamFiles(directory = "addon/stream/channel", options = {}) {
  let files;
  try {
    files = (await fs.readdir(directory)).filter((file) => file.endsWith(".json"));
  } catch (error) {
    if (error?.code === "ENOENT") return { checkedFiles: 0, removedStreams: 0, healthyStreams: 0 };
    throw error;
  }

  let removedStreams = 0;
  let healthyStreams = 0;
  for (const file of files) {
    const filePath = path.join(directory, file);
    const payload = JSON.parse(await fs.readFile(filePath, "utf8"));
    const previous = Array.isArray(payload?.streams) ? payload.streams : [];
    const healthy = await filterHealthyStreams(previous, options);
    removedStreams += previous.length - healthy.length;
    healthyStreams += healthy.length;
    if (healthy.length !== previous.length) {
      await fs.writeFile(filePath, JSON.stringify({ ...payload, streams: healthy }, null, 2) + "\n");
    }
  }
  return { checkedFiles: files.length, removedStreams, healthyStreams };
}
