export function normalizeChannelName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleUpperCase("pt-BR")
    .replace(/[^A-Z0-9+!]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function getChannelNamesFromMeta(meta, channelMappings = {}) {
  const canonicalNames = new Map(
    Object.keys(channelMappings?.mappings ?? {}).map((name) => [normalizeChannelName(name), name])
  );
  const links = Array.isArray(meta?.links) ? meta.links : [];
  const names = [];
  for (const link of links) {
    if (!link || !["channel", "addon-channel"].includes(link.category)) continue;
    const raw = typeof link.name === "string" ? link.name : "";
    const name = raw.replace(/\s+\([^()]+\)\s*$/, "").trim();
    if (name) names.push(canonicalNames.get(normalizeChannelName(name)) ?? name);
  }
  return [...new Map(names.map((name) => [normalizeChannelName(name), name])).values()];
}
