/**
 * Conservative channel matching between event listings and addon catalogs.
 *
 * Provider channel IDs are always runtime data. This module never invents IDs,
 * rewrites provider IDs, or deduplicates distinct addon/channel occurrences.
 */

const QUALITY_SUFFIX = /\s+(?:4k|uhd|fhd|hd|sd)\s*$/i;

const ALIASES = new Map([
  ["premiere", "premiere clubes"],
  ["premiere clubes", "premiere clubes"],
  ["disney plus", "disney+"],
  ["disney+", "disney+"],
  ["n sports", "nsports"],
  ["nsports", "nsports"],
  ["caze tv", "cazetv"],
  ["cazetv", "cazetv"],
]);

export function normalizeChannelName(value) {
  if (typeof value !== "string") return "";
  const normalized = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}+]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");

  const withoutQuality = normalized.replace(QUALITY_SUFFIX, "").trim();
  return ALIASES.get(withoutQuality) ?? withoutQuality;
}

/**
 * @param {Array<{name:string}>} eventChannels
 * @param {Array<{addonId:string,addonName:string,channelId:string,channelName:string,streamUrl?:string|null}>} providerChannels
 * @returns {Array<{eventChannel:string,matches:Array<object>}>}
 */
export function matchEventChannels(eventChannels, providerChannels) {
  const safeProviders = Array.isArray(providerChannels) ? providerChannels : [];

  return (Array.isArray(eventChannels) ? eventChannels : []).map((eventChannel) => {
    const eventName = typeof eventChannel === "string" ? eventChannel : eventChannel?.name;
    const key = normalizeChannelName(eventName);

    const matches = key
      ? safeProviders
          .filter((candidate) => normalizeChannelName(candidate.channelName) === key)
          .map((candidate) => ({
            addonId: candidate.addonId,
            addonName: candidate.addonName,
            channelId: candidate.channelId,
            channelName: candidate.channelName,
            streamUrl: candidate.streamUrl ?? null,
          }))
      : [];

    return { eventChannel: eventName ?? "", matches };
  });
}
