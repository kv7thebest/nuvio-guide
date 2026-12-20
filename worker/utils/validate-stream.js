const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

export function inspectStreams(streams, providerName = "Provider") {
  const output = [];
  const seen = new Map();
  const rejected = { invalidObject: 0, missingUrl: 0, invalidUrl: 0, unsupportedProtocol: 0, credentials: 0, duplicate: 0 };

  for (const item of Array.isArray(streams) ? streams : []) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      rejected.invalidObject++;
      continue;
    }
    if (typeof item.url !== "string" || !item.url.trim()) {
      rejected.missingUrl++;
      continue;
    }

    let url;
    try {
      url = new URL(item.url.trim());
    } catch {
      rejected.invalidUrl++;
      continue;
    }
    if (!ALLOWED_PROTOCOLS.has(url.protocol) || !url.hostname) {
      rejected.unsupportedProtocol++;
      continue;
    }
    if (url.username || url.password) {
      rejected.credentials++;
      continue;
    }
    const identity = JSON.stringify([
      url.href,
      typeof item.name === "string" ? item.name.trim() : "",
      typeof item.title === "string" ? item.title.trim() : "",
      typeof item.description === "string" ? item.description.trim() : "",
      typeof item._nuvioGuideIdentity === "string" ? item._nuvioGuideIdentity : "",
      item.behaviorHints && typeof item.behaviorHints === "object" ? item.behaviorHints : {},
      item.proxyHeaders && typeof item.proxyHeaders === "object" ? item.proxyHeaders : {}
    ]);
    if (seen.has(identity)) {
      rejected.duplicate++;
      continue;
    }
    seen.set(identity, output.length);

    const result = { url: url.href };
    for (const key of ["name", "title", "description"]) {
      if (typeof item[key] === "string" && item[key].trim()) result[key] = item[key].trim();
    }
    if (!result.name) result.name = providerName;
    if (!result.title) result.title = result.name;

    // Stremio-compatible playback hints can carry required request headers.
    // Preserve them rather than silently stripping authenticated stream metadata.
    if (item.behaviorHints && typeof item.behaviorHints === "object" && !Array.isArray(item.behaviorHints)) {
      result.behaviorHints = item.behaviorHints;
    }
    if (item.proxyHeaders && typeof item.proxyHeaders === "object" && !Array.isArray(item.proxyHeaders)) {
      result.proxyHeaders = item.proxyHeaders;
    }
    output.push(result);
  }

  return { streams: output, rejected, rawStreamCount: Array.isArray(streams) ? streams.length : 0, acceptedStreamCount: output.length };
}

export function validateStream(stream, providerName = "Provider") {
  return inspectStreams([stream], providerName).streams[0] ?? null;
}

export function validateAndDedupeStreams(streams, providerName) {
  return inspectStreams(streams, providerName).streams;
}
