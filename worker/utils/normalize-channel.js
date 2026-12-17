export function normalizeChannelName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLocaleUpperCase("pt-BR")
    .replace(/[^A-Z0-9+!]+/g, " ")
    .trim()
    .replace(/\\s+/g, " ");
}

export function getChannelNamesFromMeta(meta) {
  const links = Array.isArray(meta?.links) ? meta.links : [];
  const names = [];
  for (const link of links) {
    if (!link || !["channel", "addon-channel"].includes(link.category)) continue;
    const raw = typeof link.name === "string" ? link.name : "";
    // addon-channel display names may carry a legacy "(Provider)" suffix.
    const name = raw.replace(/\\s+\\([^()]+\\)\\s*$/, "").trim();
    if (name) names.push(name);
  }
  return [...new Map(names.map((name) => [normalizeChannelName(name), name])).values()];
}
