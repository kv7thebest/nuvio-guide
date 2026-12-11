import fs from "node:fs/promises";
import path from "node:path";

const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{6,}$/;
const EMPTY_PLACEHOLDERS = new Set(["", "null", "undefined", "none", "n/a", "about:blank"]);

export function isStructurallyValidHttpUrl(value) {
  if (typeof value !== "string") return false;
  const candidate = value.trim();
  if (EMPTY_PLACEHOLDERS.has(candidate.toLowerCase())) return false;
  try {
    const parsed = new URL(candidate);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      Boolean(parsed.hostname) &&
      !EMPTY_PLACEHOLDERS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isStructurallyValidYouTubeId(value) {
  return typeof value === "string" && YOUTUBE_ID_PATTERN.test(value.trim()) &&
    !EMPTY_PLACEHOLDERS.has(value.trim().toLowerCase());
}

export function isStructurallyPlayableStream(stream) {
  return Boolean(stream && typeof stream === "object" && (
    isStructurallyValidHttpUrl(stream.url) ||
    isStructurallyValidYouTubeId(stream.ytId)
  ));
}

function invalid(reason) {
  return { status: "invalid", reason };
}

export async function inspectStreamHealth(stream) {
  if (isStructurallyPlayableStream(stream)) {
    return { status: "valid", reason: "structurally-valid-no-network-probe" };
  }
  return invalid("missing-or-invalid-url-or-youtube-id");
}

export async function verifyStreamHealth(stream) {
  return isStructurallyPlayableStream(stream);
}

export async function filterHealthyStreams(streams) {
  return (Array.isArray(streams) ? streams : []).filter(isStructurallyPlayableStream);
}

// Compatibility export: this is now a local structural cleanup only. It never
// requests a media URL, segment, playlist, or oEmbed endpoint.
export async function curatePublishedStreamFiles(directory = "addon/stream/channel") {
  let files;
  try {
    files = (await fs.readdir(directory)).filter((file) => file.endsWith(".json"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return { checkedFiles: 0, removedStreams: 0, healthyStreams: 0, uncertainStreams: 0 };
    }
    throw error;
  }

  let removedStreams = 0;
  let healthyStreams = 0;
  await Promise.all(files.map(async (file) => {
    const filePath = path.join(directory, file);
    const payload = JSON.parse(await fs.readFile(filePath, "utf8"));
    const streams = Array.isArray(payload?.streams) ? payload.streams : [];
    const kept = streams.filter((stream) => {
      const valid = isStructurallyPlayableStream(stream);
      if (valid) healthyStreams += 1;
      else removedStreams += 1;
      return valid;
    });
    if (kept.length !== streams.length) {
      await fs.writeFile(filePath, JSON.stringify({ ...payload, streams: kept }, null, 2) + "\n");
    }
  }));

  return { checkedFiles: files.length, removedStreams, healthyStreams, uncertainStreams: 0 };
}
