export function normalizeChannelName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleUpperCase("pt-BR")
    // Ignore spacing/hyphen variations while preserving semantic + and ! suffixes.
    .replace(/[\s-]+/g, "")
    .trim();
}

function splitProviderSuffix(value) {
  const match = String(value ?? "").trim().match(/^(.*?)\s+\(([^()]+)\)\s*$/);
  return match
    ? { name: match[1].trim(), providerName: match[2].trim() }
    : { name: String(value ?? "").trim(), providerName: null };
}

export function getChannelEntriesFromMeta(meta, channelMappings = {}) {
  const canonicalNames = new Map(
    Object.keys(channelMappings?.mappings ?? {}).map((name) => [normalizeChannelName(name), name])
  );
  const links = Array.isArray(meta?.links) ? meta.links : [];
  const entries = [];
  const seen = new Set();

  for (const link of links) {
    if (!link || !["channel", "addon-channel"].includes(link.category)) continue;
    const { name: rawName, providerName } = splitProviderSuffix(link.name);
    if (!rawName) continue;

    const name = canonicalNames.get(normalizeChannelName(rawName)) ?? rawName;
    const ids = link.category === "addon-channel" && Array.isArray(link.ids)
      ? link.ids.filter((id) => typeof id === "string" && id.trim())
      : [];
    const providerMappings = link.providerMappings && typeof link.providerMappings === "object" && !Array.isArray(link.providerMappings)
      ? link.providerMappings : null;
    const key = [normalizeChannelName(name), normalizeChannelName(providerName), ...ids].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ name, providerName, ids, ...(providerMappings ? { providerMappings } : {}) });
  }

  return entries;
}

export function getChannelNamesFromMeta(meta, channelMappings = {}) {
  return [...new Map(
    getChannelEntriesFromMeta(meta, channelMappings)
      .map(({ name }) => [normalizeChannelName(name), name])
  ).values()];
}
