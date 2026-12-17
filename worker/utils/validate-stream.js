const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

export function validateStream(stream, providerName = "Provider") {
  if (!stream || typeof stream !== "object" || typeof stream.url !== "string") return null;
  let url;
  try {
    url = new URL(stream.url);
  } catch {
    return null;
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol) || !url.hostname || url.username || url.password) return null;

  const result = { url: url.href };
  for (const key of ["name", "title", "description"]) {
    if (typeof stream[key] === "string" && stream[key].trim()) result[key] = stream[key].trim();
  }
  if (!result.name) result.name = providerName;
  if (!result.title) result.title = result.name;
  if (stream.behaviorHints && typeof stream.behaviorHints === "object" && !Array.isArray(stream.behaviorHints)) {
    result.behaviorHints = stream.behaviorHints;
  }
  return result;
}

export function validateAndDedupeStreams(streams, providerName) {
  const output = [];
  const seen = new Set();
  for (const item of Array.isArray(streams) ? streams : []) {
    const stream = validateStream(item, providerName);
    if (!stream || seen.has(stream.url)) continue;
    seen.add(stream.url);
    output.push(stream);
  }
  return output;
}
