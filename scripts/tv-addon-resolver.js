import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeChannelName } from "./pt-br-localizations.js";
import { normalizeTvAddonPriorityId } from "./retained-channel-endpoints.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MAPPINGS_PATH = path.resolve(__dirname, "../config/tv-addon-mappings.json");

export const DEFAULT_PROVIDER_SOURCE_LIMITS_PATH = path.resolve(__dirname, "../config/tv-addon-provider-source-limits.json");

export function loadProviderSourceLimits(limitsPath = DEFAULT_PROVIDER_SOURCE_LIMITS_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(limitsPath, "utf8"));
    return Array.isArray(parsed?.rules) ? parsed.rules : [];
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

function getProviderSourceLimit(rules, addon, channelName, providerName) {
  const addonId = String(addon?.id ?? "").trim().toLowerCase();
  const channelKey = normalizeManifestChannelName(channelName);
  const providerKey = normalizeLookupKey(providerName);
  for (const rule of rules) {
    if (String(rule?.addonId ?? "").trim().toLowerCase() !== addonId) continue;
    const channels = Array.isArray(rule?.channels) ? rule.channels : [];
    if (!channels.some((channel) => normalizeManifestChannelName(channel) === channelKey)) continue;
    const providers = rule?.providers && typeof rule.providers === "object" ? rule.providers : {};
    for (const [provider, limit] of Object.entries(providers)) {
      if (normalizeLookupKey(provider) === providerKey && ((Number.isInteger(limit) && limit >= 0) || (limit && typeof limit === "object" && Array.isArray(limit.selectIndices)))) return limit;
    }
  }
  return null;
}

const UNAVAILABLE_VALUES = new Set([
  "",
  "null",
  "undefined",
  "nao disponivel",
  "não disponível",
  "canal nao disponivel",
  "canal não disponível",
  "indisponivel",
  "indisponível"
]);

export function normalizeLookupKey(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // Preserve plus-suffixed channel identities such as SPORTV+ and SPORTYNET+.
    .replace(/\+/g, " plus ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function isPendingChannelName(value, mappings = [], addon = null) {
  const pending = Array.isArray(mappings?.pendingChannelKeys) ? mappings.pendingChannelKeys : [];
  if (pending.length === 0) return false;
  const keys = [
    normalizeLookupKey(value),
    normalizeLookupKey(normalizeChannelName(value)),
    normalizeLookupKey(normalizeManifestChannelName(value))
  ].filter(Boolean);
  // Disney+ stays pending globally; only an explicit GuiRepo TV mapping approves it.
  if (isGuiRepoTvAddon(addon) && keys.some((key) => {
    const targets = addon.channelMap?.get(key);
    return Array.isArray(targets) && targets.length > 0;
  })) return false;
  return keys.some((key) => pending.includes(key));
}

export function isUnavailableMappingValue(value) {
  if (value === null || value === undefined || value === false) return true;
  if (typeof value === "string") {
    return UNAVAILABLE_VALUES.has(normalizeLookupKey(value));
  }
  if (Array.isArray(value)) {
    const valid = value.filter((item) => !isUnavailableMappingValue(item));
    return valid.length === 0;
  }
  return false;
}

export function normalizeTargetChannelList(value, { preserveDistinctVariants = false } = {}) {
  if (isUnavailableMappingValue(value)) return [];
  const rawList = Array.isArray(value) ? value : [value];
  const seen = new Set();
  const result = [];

  for (const item of rawList) {
    if (isUnavailableMappingValue(item)) continue;
    const cleaned = String(item).trim().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const key = normalizeLookupKey(cleaned);
    if (!preserveDistinctVariants && seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  return result;
}

function extractAddonsArray(parsed) {
  if (Array.isArray(parsed?.addons)) return parsed.addons;
  if (Array.isArray(parsed)) return parsed;
  if (parsed?.addons && typeof parsed.addons === "object") {
    return Object.entries(parsed.addons).map(([id, value]) => ({
      id,
      ...(value && typeof value === "object" ? value : { channels: value })
    }));
  }
  return [];
}

export function loadTvAddonMappings(mappingsPath = DEFAULT_MAPPINGS_PATH) {
  const rawText = fs.readFileSync(mappingsPath, "utf8");
  const parsed = JSON.parse(rawText);
  const addons = extractAddonsArray(parsed);

  const mappedAddons = addons.map((addon) => {
    const channelMap = new Map();
    const rawChannels = addon?.channels && typeof addon.channels === "object" ? addon.channels : {};

    for (const [sourceChannel, targetValue] of Object.entries(rawChannels)) {
      const normalizedList = normalizeTargetChannelList(targetValue, { preserveDistinctVariants: addon?.id === "tvplay" });
      const keys = [
        normalizeLookupKey(sourceChannel),
        normalizeLookupKey(normalizeChannelName(sourceChannel))
      ].filter(Boolean);

      for (const key of keys) {
        if (!channelMap.has(key) || channelMap.get(key).length === 0) {
          channelMap.set(key, normalizedList);
        }
      }
    }

    return {
      id: String(addon?.id ?? addon?.slug ?? "").trim(),
      name: String(addon?.name ?? addon?.title ?? "").trim(),
      manifestUrl: String(addon?.manifestUrl ?? addon?.url ?? "").trim(),
      enabled: addon?.enabled !== false,
      channelMap
    };
  });
  mappedAddons.pendingChannelKeys = (Array.isArray(parsed?.pendingChannels) ? parsed.pendingChannels : [])
    .flatMap((value) => [
      normalizeLookupKey(value),
      normalizeLookupKey(normalizeManifestChannelName(value))
    ])
    .filter((key, index, all) => key && all.indexOf(key) === index);
  return mappedAddons;
}

function extractEventChannelNames(eventOrChannels) {
  const rawChannels = Array.isArray(eventOrChannels)
    ? eventOrChannels
    : Array.isArray(eventOrChannels?.channels)
      ? eventOrChannels.channels
      : [];

  const names = [];
  for (const ch of rawChannels) {
    const rawName = typeof ch === "string" ? ch : ch?.name ?? ch?.title ?? "";
    const trimmed = String(rawName).trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    names.push({
      raw: trimmed,
      displayName: normalizeChannelName(trimmed),
      lookupKey: normalizeLookupKey(trimmed)
    });
  }
  return names;
}

function lookupAddonTargets(addon, eventChannel) {
  const candidates = [
    eventChannel.lookupKey,
    normalizeLookupKey(eventChannel.displayName),
    normalizeLookupKey(normalizeManifestChannelName(eventChannel.raw)),
    normalizeLookupKey(normalizeManifestChannelName(eventChannel.displayName))
  ].filter(Boolean);

  for (const key of candidates) {
    if (addon.channelMap.has(key)) {
      return addon.channelMap.get(key);
    }
  }
  return [];
}

function buildBaseUrlFromManifest(manifestUrl) {
  const trimmed = String(manifestUrl ?? "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    parsed.pathname = parsed.pathname.replace(/\/manifest\.json$/i, "");
    if (!parsed.pathname.endsWith("/")) {
      parsed.pathname = `${parsed.pathname}/`;
    }
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return trimmed.replace(/\/manifest\.json(?:\?.*)?$/i, "").replace(/\/?$/, "/");
  }
}

function buildGuiRepoRequest(url) {
  const target = new URL(url);
  const relayValue = String(process.env.GUIREPO_RELAY_URL ?? "").trim();
  let requestUrl = target.toString();
  let relayEnabled = false;

  if (relayValue && target.hostname === "guirepo-tv-addon.guirepo.workers.dev") {
    const relay = new URL(relayValue);
    if (relay.protocol !== "https:" || relay.username || relay.password) {
      throw new Error("GUIREPO_RELAY_URL must be an HTTPS URL without credentials");
    }
    requestUrl = new URL(`${target.pathname}${target.search}`, relay.origin).toString();
    relayEnabled = true;
  }

  return {
    url: requestUrl,
    relayEnabled,
    headers: {
      // Android Chrome/WebView profile commonly used by Stremio Web clients.
      "user-agent": "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      accept: "application/json",
      "accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
      origin: "https://web.stremio.com",
      referer: "https://web.stremio.com/",
      "cache-control": "no-cache, no-store, max-age=0",
      pragma: "no-cache"
    }
  };
}

async function fetchJsonWithTimeout(url, timeoutMs = 6000, retries = 0, options = {}) {
  const maxAttempts = Math.max(1, Number(retries) + 1);
  let lastResult = { ok: false, status: 0, data: null, error: "Request not attempted" };
  const guiRepoRequest = options.guiRepo === true ? buildGuiRepoRequest(url) : null;
  const requestUrl = guiRepoRequest?.url ?? url;
  const requestHeaders = guiRepoRequest?.headers ?? {
    "user-agent": "Mozilla/5.0 (compatible; NuvioGuide/1.0)",
    accept: "application/json, text/plain, */*",
    "cache-control": "no-cache, no-store, max-age=0",
    pragma: "no-cache"
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(requestUrl, {
        signal: controller.signal,
        headers: requestHeaders,
        cache: "no-store"
      });
      if (!response.ok) {
        lastResult = { ok: false, status: response.status, data: null };
        // Retry only transient upstream/server throttling errors.
        if (attempt < maxAttempts && (response.status === 408 || response.status === 429 || response.status >= 500)) {
          continue;
        }
        return lastResult;
      }
      const text = await response.text();
      if (!text) return { ok: true, status: response.status, data: null };
      try {
        return { ok: true, status: response.status, data: JSON.parse(text) };
      } catch {
        return { ok: false, status: response.status, data: null, parseError: true };
      }
    } catch (err) {
      lastResult = { ok: false, status: 0, data: null, error: String(err?.message ?? err), attempt };
      if (attempt >= maxAttempts) return lastResult;
    } finally {
      clearTimeout(timer);
    }
  }

  return lastResult;
}

const CHANNEL_QUALITY_RANK = Object.freeze({ "4k": 6, uhd: 5, fhd: 4, hd: 3, sd: 2 });

const CHANNEL_REGION_TOKENS = new Set([
  "sp", "rj", "mg", "pr", "sc", "rs", "ba", "pe", "ce", "go", "df", "es",
  "am", "pa", "pb", "rn", "al", "pi", "ma", "se", "to", "mt", "ms", "ro",
  "ac", "ap", "rr", "sao", "paulo", "rio", "rpc", "rbs", "tv"
]);

export function normalizeManifestChannelName(value) {
  let text = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bh[.\s]?265\b/g, " h265 ")
    .replace(/\bh[.\s]?264\b/g, " h264 ")
    .replace(/\bbr\s*:/g, " ")
    // GuiRepo upstream sometimes uses the compact spelling "max7".
    .replace(/\bmax([2-7])\b/g, "max $1")
    // Disney+ numbered pages may arrive with or without the plus/space.
    .replace(/\bdisney\s*\+\s*([2-8])\b/g, "disney $1")
    .replace(/\bdisney([2-8])\b/g, "disney $1")
    // DAZN 1 aliases the base channel; compact 2-10 names remain distinct.
    .replace(/\bdazn\s*1\b/g, "dazn")
    .replace(/\bdazn([2-9]|10)\b/g, "dazn $1")
    // GuiRepo may publish numbered Premiere channels without a separating space.
    .replace(/\bpremiere([1-8])\b/g, "premiere $1")
    // GuiRepo may publish compact Apple TV 2 identities.
    .replace(/\bappletv([2-6])\b/g, "apple tv $1")
    // GuiRepo may publish compact SporTV 2/3 identities.
    .replace(/\bsportv([2-3])\b/g, "sportv $1")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  if (!text) return "";

  const tokens = text.split(" ").filter(Boolean);
  while (tokens.length && ["br", "brazil", "brasil"].includes(tokens[0])) tokens.shift();
  if (tokens[0] === "tv" && tokens[1] === "globo") tokens.shift();

  // Quality/codec markers are metadata wherever they appear, not channel identity.
  const metadata = /^(?:4k|8k|uhd|fhd|hd|sd|h\.?265|h\.?264|hevc|avc|x265|x264)$/i;
  const withoutMetadata = tokens.filter((token) => !metadata.test(token));
  const filtered = withoutMetadata.filter((token, index) => {
    if (index === 0) return true;
    // Preserve channel numbers; remove only regional/affiliate labels.
    return !CHANNEL_REGION_TOKENS.has(token);
  });
  if (filtered[0] === "premiere" && filtered[1] === "clubes") filtered.splice(1, 1);
  return filtered.join(" ").trim();
}

export function getChannelQualityRank(value) {
  const text = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const tags = [...text.matchAll(/(?:^|[^a-z0-9])(4k|uhd|fhd|hd|sd)(?=$|[^a-z0-9])/g)];
  let rank = 1;
  for (const match of tags) {
    rank = Math.max(rank, CHANNEL_QUALITY_RANK[match[1]] ?? 1);
  }
  return rank;
}

function normalizeExplicitManifestChannelName(value) {
  const text = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bh[.\s]?265\b/g, " h265 ")
    .replace(/\bh[.\s]?264\b/g, " h264 ")
    .replace(/\bbr\s*:/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");  if (!text) return "";  const metadata = /^(?:4k|8k|uhd|fhd|hd|sd|h\.?265|h\.?264|hevc|avc|x265|x264)$/i;
  const tokens = text.split(" ").filter((token) => token && !metadata.test(token));  while (tokens.length && ["br", "brazil", "brasil"].includes(tokens[0])) tokens.shift();
  if (tokens[0] === "tv" && tokens[1] === "globo") tokens.shift();
  if (tokens[0] === "premiere" && tokens[1] === "clubes") tokens.splice(1, 1);
  return tokens.join(" ").trim();
}

function scoreCandidateName(targetChannel, candidateName, preserveRegion = false) {
  const normalize = preserveRegion ? normalizeExplicitManifestChannelName : normalizeManifestChannelName;
  const targetKey = normalize(targetChannel);
  const candidateKey = normalize(candidateName);
  if (!targetKey || !candidateKey) return 0;
  if (targetKey === candidateKey) return 100;
  // Unnumbered SporTV conventionally denotes SporTV 1 only in automatic discovery.
  if (!preserveRegion && targetKey === "sportv" && candidateKey === "sportv 1") return 95;
  return 0;
}


function isTvvioAddon(addon) {
  return String(addon?.id ?? "").trim().toLowerCase() === "tvvio";
}

function isTvplayAddon(addon) {
  return String(addon?.id ?? "").trim().toLowerCase() === "tvplay";
}

function isGuiRepoTvAddon(addon) {
  return String(addon?.id ?? "").trim().toLowerCase() === "guirepotv";
}

function isGuiRepoDisneyChannel(value) {
  return /^disney(?: [2-8])?$/.test(normalizeManifestChannelName(value));
}

function isGuiRepoParamountChannel(value) {
  return /^paramount(?: [2-4])?$/.test(normalizeManifestChannelName(value));
}

function getGuiRepoPrimeVideoChannelKey(value) {
  const normalized = normalizeLookupKey(value).replace(/^amazon /, "");
  const match = normalized.match(/^prime ?video ?([1-4])?$/);
  if (!match) return "";
  const number = match[1] && match[1] !== "1" ? Number(match[1]) : 0;
  return number ? `prime video ${number}` : "prime video";
}

function isGuiRepoPrimeVideoChannel(value) {
  return Boolean(getGuiRepoPrimeVideoChannelKey(value));
}

function isGuiRepoSportyNetChannel(value) {
  return /^sportynet(?: ?[1-3])?$/.test(normalizeManifestChannelName(value));
}

function isGuiRepoTvCulturaChannel(value) {
  return normalizeLookupKey(value) === "tv cultura" || normalizeLookupKey(value) === "cultura" || normalizeLookupKey(value) === "tvcultura";
}

function isGuiRepoTvGazetaChannel(value) {
  const key = normalizeLookupKey(value);
  return key === "tv gazeta" || key === "tvgazeta" || key === "gazeta";
}

function isGuiRepoTvBandSportsChannel(value) {
  const key = normalizeLookupKey(value);
  return key === "band sports" || key === "bandsports" || key === "bandsports1";
}

function isBlockedGuiRepoChannel(addon, channelName) {
  if (!isGuiRepoTvAddon(addon)) return false;
  const normalized = normalizeLookupKey(channelName);
  const raw = String(channelName ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim().replace(/\s+/g, " ");
  const blockedParamount =
    /^paramount plus(?: \d+)?(?: (?:4k|uhd|fhd|hd|sd))?$/.test(raw) ||
    /^paramount(?:\s*\+\s*|\s+plus\s+)extra(?:\s+opcao\s+\d+)?$/.test(raw);
  return blockedParamount ||
    /^caze ?tv ?\d*$/.test(normalized) ||
    /^ge ?tv(?: ?\d+)?(?: ?(?:uhd|4k|fhd|hd|sd))?$/.test(normalized) ||
    /^n ?sports(?: ?\d+)?(?: ?(?:uhd|4k|fhd|hd|sd))?$/.test(normalized);
}

function isDisallowedGuiRepoAppleTvTarget(addon, channelName) {
  if (!isGuiRepoTvAddon(addon)) return false;
  const normalized = normalizeManifestChannelName(channelName);
  return /^(?:apple|apple [3-6])$/.test(normalized);
}

function usesPromotionalFiltering() {
  // Promotional catalog cards and external-only links are never playback sources,
  // regardless of which provider supplied them.
  return true;
}

const TVVIO_PROMOTIONAL_PHRASES = [
  "ajude o projeto",
  "gostou do addon",
  "livepix",
  "doacao",
  "doe para",
  "apoie o projeto",
  "de seu apoio",
  "de apoio",
  "apoio ao projeto",
  "contribua",
  "contribuicao",
  "sugestoes ou criticas",
  "mande para nos"
];

function isPlayableExternalUrl(value) {
  const raw = String(value ?? "").trim();
  if (!/^https?:\/\//i.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    const path = parsed.pathname.toLowerCase();
    if (/(?:^|\/)(?:contact|support|donate|about|privacy|terms|livepix|telegram|whatsapp|instagram|facebook|youtube|twitter|tiktok)(?:[-_/]|$)/i.test(path)) {
      return false;
    }
    const mediaPath = /\.(?:m3u8|mpd|mp4|m4v|ts|webm|mkv)(?:$|\/)/i.test(path) ||
      /(?:^|\/)(?:live|stream|play|embed|watch|video|hls|dash)(?:\/|$)/i.test(path);
    const playbackQuery = [...parsed.searchParams.keys()].some((key) =>
      /^(?:url|src|id|stream|token|embed|player|ref|p|label)$/i.test(key)
    );
    // externalUrl is a hand-off URL in Stremio. Treat an otherwise ordinary
    // non-root route as a playback option unless it is clearly contact/promo.
    return mediaPath || playbackQuery || path !== "/";
  } catch {
    return false;
  }
}

function isPromotionalItem(item, addon = null) {
  if (!item || typeof item !== "object") return false;
  const descriptiveText = [item.name, item.title, item.description, item.meta?.name, item.meta?.title, item.meta?.description]
    .filter((value) => typeof value === "string")
    .join(" ");
  const normalizedText = normalizeLookupKey(descriptiveText);
  if (TVVIO_PROMOTIONAL_PHRASES.some((phrase) => normalizedText.includes(phrase))) return true;

  const hasExternalUrl = typeof item.externalUrl === "string" && /^https?:\/\//i.test(item.externalUrl.trim());
  const hasPlayableExternalUrl = isPlayableExternalUrl(item.externalUrl);
  const hasPlayableUrl = typeof item.url === "string" && item.url.trim().length > 0;
  const hasPlayableYoutubeId = typeof item.ytId === "string" && item.ytId.trim().length > 0;
  // GuiRepo externalUrl-only entries can be legitimate hand-off/playback sources.
  // Promotional phrases above still take precedence and are filtered as usual.
  if (isGuiRepoTvAddon(addon) && hasPlayableExternalUrl) return false;
  return hasExternalUrl && !hasPlayableUrl && !hasPlayableYoutubeId;
}

function scoreAddonEntryName(addon, targetChannel, candidateName, preserveRegion = false) {
  if (!usesPromotionalFiltering(addon)) {
    return scoreCandidateName(targetChannel, candidateName, preserveRegion);
  }
  // Tvvio sometimes labels a real channel entry as "TNT (direto)" or "TNT Stream".
  // These are playback descriptors, not a different channel identity.
  let channelName = String(candidateName ?? "");
  if (isGuiRepoTvAddon(addon)) {
    // GuiRepo may put addon branding and playback mode in the catalog name.
    channelName = channelName
      .replace(/\s*\(?\s*(?:direto|ao vivo|stream|hls|dash)\s*\)?\s*$/i, "")
      .replace(/\s*[-–—|]\s*GuiRepo TV\b/ig, " ")
      .replace(/\s+/g, " ")
      .trim();
  } else {
    const suffixPattern = isTvplayAddon(addon)
      ? /\s*(?:\(\s*(?:direto|compatibilidade|relay)\s*\)|\b(?:direto|compatibilidade|relay|stream)\b)\s*$/i
      : /\s*(?:\(\s*direto\s*\)|\bdireto\b|\bstream\b)\s*$/i;
    channelName = channelName.replace(suffixPattern, "").trim();
  }
  return scoreCandidateName(targetChannel, channelName, preserveRegion);
}

function getGuiRepoProviderName(stream, addonName, channelName) {
  const ignored = new Set([
    normalizeLookupKey(addonName),
    normalizeLookupKey(channelName),
    "gui repo tv", "direto", "ao vivo", "stream", "hls", "dash",
    "hls proxy", "proxy hls", "hls (proxy)", "proxy", "mpegts", "m3u8"
  ]);
  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const isUseful = (value) => {
    const candidate = clean(value);
    const key = normalizeLookupKey(candidate);
    return Boolean(candidate && key && !ignored.has(key) && !/^(?:4k|8k|uhd|fhd|hd|sd)$/.test(key));
  };

  const normalizeProviderLabel = (value) => clean(value)
    .replace(/\s*[-–—|]\s*\(?\s*(?:direto|ao vivo|stream|hls|dash)\s*\)?\s*$/i, "")
    .replace(/^\(?\s*(?:direto|ao vivo|stream|hls|dash)\s*\)?$/i, "")
    .trim();
  for (const value of [
    stream?.providerName, stream?.provider, stream?.sourceName, stream?.providerLabel,
    stream?.sourceLabel, stream?.provider_title, stream?.sourceTitle,
    stream?.label, stream?.source, stream?.streamer, stream?.name,
    stream?.behaviorHints?.providerName, stream?.behaviorHints?.provider,
    stream?.behaviorHints?.sourceName, stream?.behaviorHints?.label,
    stream?.behaviorHints?.providerLabel, stream?.behaviorHints?.streamer,
    stream?.behaviorHints?.source, stream?.meta?.providerName,
    stream?.meta?.provider, stream?.meta?.sourceName, stream?.meta?.label
  ]) {
    const candidate = normalizeProviderLabel(value);
    if (isUseful(candidate) && !/^(?:sinal\\s*\\d+|op\\s*\\d+|fonte\\s*\\d+)$/i.test(candidate)) return candidate;
  }

  const channelKey = normalizeLookupKey(channelName);
  for (const value of [stream?.title, stream?.description, stream?.name]) {
    const segments = clean(value).split(/[-–—|·•]/).map(clean).filter(Boolean);
    const candidate = segments.find((segment) => {
      const key = normalizeLookupKey(segment);
      return isUseful(segment) &&
        (!channelKey || !key.includes(channelKey)) &&
        !/\b(?:ao vivo|direto|compatibilidade|relay|hls|dash|proxy|sinal\s*\d+|op\s*\d+)\b/i.test(segment);
    });
    if (candidate) return candidate;
  }

  const rawUrl = clean(stream?.url);
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const label = clean(parsed.searchParams.get("label"));
      if (label) {
        const parts = label.split(/\s*[-–—]\s*/).map(clean).filter(Boolean);
        while (parts.length && (
          normalizeLookupKey(parts.at(-1)) === channelKey ||
          /^(?:4k|8k|uhd|fhd|hd|sd)$/i.test(parts.at(-1))
        )) parts.pop();
        const provider = parts.join(" - ").trim();
        if (isUseful(provider)) return provider;
      }

      const providerCode = clean(parsed.searchParams.get("p")).toLowerCase();
      if (providerCode === "reid") return "Rei dos Embeds";

      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      if (host === "brflix.online" || host.endsWith(".brflix.online")) return "BRFlix TV";
      if (host && host !== "guirepo-tv-addon.guirepo.workers.dev") {
        const hostParts = host.split(".");
        return hostParts.length > 2 ? hostParts.slice(-2).join(".") : host;
      }
    } catch {
      // Continue to the stable fallback below.
    }
  }

  return stream?.ytId ? "YouTube" : "Fonte não identificada";
}

function getPrimaryStreamIdentity(stream) {
  for (const field of ["url", "ytId", "externalUrl"]) {
    const value = typeof stream?.[field] === "string" ? stream[field].trim() : "";
    if (value) return `${field}:${value}`;
  }
  return "";
}

function getAddonStreamIdentity(stream, addon) {
  const primary = getPrimaryStreamIdentity(stream);
  if (!primary || !isGuiRepoTvAddon(addon)) return primary;
  // GuiRepo can expose distinct signals (Sinal 1/2, OP2, HLS Proxy)
  // through the same proxy URL. Keep each distinct provider option.
  const option = [
    stream?.providerName, stream?.provider, stream?.sourceName, stream?.providerLabel,
    stream?.sourceLabel, stream?.provider_title, stream?.sourceTitle,
    stream?.label, stream?.source, stream?.streamer, stream?.name,
    stream?.title, stream?.description,
    stream?.behaviorHints?.providerName, stream?.behaviorHints?.provider,
    stream?.behaviorHints?.sourceName, stream?.behaviorHints?.label,
    stream?.behaviorHints?.providerLabel, stream?.meta?.providerName,
    stream?.meta?.provider, stream?.meta?.sourceName, stream?.meta?.label
  ].map((value) => String(value ?? "").trim()).filter(Boolean).join("|");
  const external = String(stream?.externalUrl ?? "").trim();
  return [primary, external, option].join("::");
}

function pickPlayableFields(rawStream, { allowExternalOnly = false, preserveProviderPayload = false } = {}) {
  if (!rawStream || typeof rawStream !== "object") return null;
  // Preserve the upstream Stremio payload for GuiRepo. In particular, HLS
  // proxy streams may depend on headers, sources, infoHash/fileIdx or custom
  // behaviorHints that a narrow URL-only projection would silently discard.
  const playable = preserveProviderPayload ? { ...rawStream } : {};
  // GuiRepo variants may expose an equivalent playback URL under a provider-
  // specific alias. Normalize only an explicit URL string and retain the
  // complete original payload (including headers/behaviorHints) unchanged.
  const urlFields = ["url", "streamUrl", "playbackUrl", "contentUrl", "src", "uri", "hlsUrl", "dashUrl"];
  const urlValue = urlFields.map((field) => rawStream[field])
    .find((value) => typeof value === "string" && value.trim());
  if (urlValue) playable.url = urlValue.trim();
  const youtubeValue = [rawStream.ytId, rawStream.youtubeId, rawStream.youtube_id]
    .find((value) => typeof value === "string" && value.trim());
  if (youtubeValue) playable.ytId = youtubeValue.trim();
  // externalUrl is only a playback hint when the stream also supplies a
  // reproducible video URL or YouTube ID; a redirect/contact link alone is not playable.
  if (typeof rawStream.externalUrl === "string" && /^https?:\/\//i.test(rawStream.externalUrl.trim()) &&
      (playable.url || playable.ytId || (allowExternalOnly && isPlayableExternalUrl(rawStream.externalUrl)))) {
    playable.externalUrl = rawStream.externalUrl.trim();
  }
  const hasStremioHashSource = typeof rawStream.infoHash === "string" && rawStream.infoHash.trim().length > 0;
  const hasStremioSources = Array.isArray(rawStream.sources) && rawStream.sources.some((source) =>
    typeof source === "string" && source.trim().length > 0
  );
  if (!playable.url && !playable.ytId && !(allowExternalOnly && playable.externalUrl) &&
      !(preserveProviderPayload && (hasStremioHashSource || hasStremioSources))) {
    return null;
  }
  // GuiRepo carries the real upstream provider in fields that are not part
  // of the generic Stremio stream shape. Preserve them until display formatting.
  for (const field of [
    "name", "title", "description", "providerName", "provider", "sourceName",
    "providerLabel", "sourceLabel", "provider_title", "sourceTitle",
    "label", "source", "streamer"
  ]) {
    if (typeof rawStream[field] === "string" && rawStream[field].trim()) {
      playable[field] = rawStream[field].trim();
    }
  }
  if (rawStream.behaviorHints && typeof rawStream.behaviorHints === "object") {
    playable.behaviorHints = rawStream.behaviorHints;
  }
  if (rawStream.meta && typeof rawStream.meta === "object") playable.meta = rawStream.meta;
  return playable;
}

export async function fetchAddonRemoteChannels(addon, options = {}) {
  const timeoutMs = options.timeoutMs ?? 6000;
  const manifestUrl = String(addon?.manifestUrl ?? "").trim();
  if (!manifestUrl) return [];

  const guiRepoRequest = isGuiRepoTvAddon(addon);
  const manifestRes = await fetchJsonWithTimeout(manifestUrl, timeoutMs, 0, { guiRepo: guiRepoRequest });
  const manifest = manifestRes.data;
  // Keep the provider's own branding for the provider-specific Stremio manifest.
  addon.logo = typeof manifest?.logo === "string" && /^https?:\/\//i.test(manifest.logo.trim())
    ? manifest.logo.trim()
    : null;
  const baseUrl = buildBaseUrlFromManifest(manifestUrl);
  if (!baseUrl) return [];

  const catalogs = Array.isArray(manifest?.catalogs) ? manifest.catalogs : [];
  const entries = [];
  const catalogDiagnostics = [];

  for (const cat of catalogs) {
    const catType = encodeURIComponent(String(cat?.type ?? "tv").trim() || "tv");
    const catId = encodeURIComponent(String(cat?.id ?? "").trim());
    if (!catId) continue;

    // Stremio catalogs are paginated with `skip`. Do not assume the first
    // response contains every channel: providers commonly cap it at 100/200.
    const pageDiagnostics = [];
    const seenCatalogItems = new Set();
    let skip = 0;
    let catalogEntryCount = 0;
    for (let page = 0; ; page += 1) {
      const query = skip > 0 ? `?skip=${skip}` : "";
      const catalogUrl = `${baseUrl}catalog/${catType}/${catId}.json${query}`;
      const catalogRes = await fetchJsonWithTimeout(catalogUrl, timeoutMs, 0, { guiRepo: guiRepoRequest });
      const catalogData = catalogRes.data;
      const metas = Array.isArray(catalogData?.metas) ? catalogData.metas : [];
      pageDiagnostics.push({
        skip,
        ok: catalogRes.ok,
        status: catalogRes.status,
        metasCount: metas.length,
        error: catalogRes.error ?? null
      });

      if (!catalogRes.ok || metas.length === 0) break;

      let newItemsOnPage = 0;
      for (const item of metas) {
        const itemId = String(item?.id ?? "").trim();
        const itemName = String(item?.name ?? item?.title ?? "").trim();
        if (!itemId || !itemName || (usesPromotionalFiltering(addon) && isPromotionalItem(item, addon))) continue;
        const itemType = String(item?.type ?? cat?.type ?? "tv").trim() || "tv";
        const identity = `${itemType}::${itemId}`;
        if (seenCatalogItems.has(identity)) continue;
        seenCatalogItems.add(identity);
        newItemsOnPage += 1;

        const directPlayable = pickPlayableFields(item);
        const embeddedStreams = Array.isArray(item?.streams)
          ? item.streams
          : Array.isArray(item?.meta?.streams) ? item.meta.streams : [];
        const directStreams = embeddedStreams
          .filter((stream) => !usesPromotionalFiltering(addon) || !isPromotionalItem(stream, addon))
          .map((stream) => pickPlayableFields(stream, { allowExternalOnly: isGuiRepoTvAddon(addon), preserveProviderPayload: isGuiRepoTvAddon(addon) })).filter(Boolean);
        const embeddedMetaPlayable = pickPlayableFields(item?.meta);
        const playableStreams = directStreams.length > 0 ? directStreams
          : directPlayable ? [directPlayable]
          : embeddedMetaPlayable ? [embeddedMetaPlayable] : null;

        entries.push({ id: itemId, type: itemType, name: itemName, streams: playableStreams });
        catalogEntryCount += 1;
      }

      // Some addons ignore `skip` and return the first page repeatedly.
      // Stop rather than looping forever or duplicating the same channel set.
      if (newItemsOnPage === 0) break;
      skip += metas.length;
    }

    catalogDiagnostics.push({
      catalogId: cat?.id,
      type: cat?.type ?? "tv",
      ok: pageDiagnostics[0]?.ok ?? false,
      status: pageDiagnostics[0]?.status ?? 0,
      metasCount: catalogEntryCount,
      pagesCount: pageDiagnostics.length,
      pages: pageDiagnostics,
      error: pageDiagnostics.find((page) => page.error)?.error ?? null
    });
  }

  console.log("[tv-addon-resolver] Remote manifest check:", JSON.stringify({
    addonId: addon.id,
    addonName: addon.name,
    manifestOk: manifestRes.ok,
    manifestStatus: manifestRes.status,
    manifestError: manifestRes.error ?? null,
    catalogsCount: catalogs.length,
    catalogs: catalogs.map((catalog) => ({ type: catalog?.type ?? "tv", id: catalog?.id ?? null })),
    entriesCount: entries.length,
    catalogDiagnostics
  }));

  console.log("[tv-addon-resolver] All remote entry names:", JSON.stringify({
    addonId: addon.id,
    names: entries.map((e) => e.name)
  }));

  return entries;
}

function extractRemoteStreams(payload) {
  if (Array.isArray(payload)) return payload;
  const candidates = [
    payload?.streams,
    payload?.data?.streams,
    payload?.result?.streams,
    payload?.result?.data?.streams,
    payload?.items
  ];
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue;
    if (candidate.length === 0 || candidate.some((item) =>
      item && typeof item === "object" && [
        "url", "streamUrl", "playbackUrl", "contentUrl", "src", "uri",
        "hlsUrl", "dashUrl", "ytId", "youtubeId", "externalUrl",
        "infoHash", "sources"
      ].some((field) => item[field] !== undefined)
    )) return candidate;
  }
  return [];
}

export async function resolveRemoteChannelStreams(addon, targetChannel, remoteEntries = [], options = {}) {
  if (isBlockedGuiRepoChannel(addon, targetChannel) || isDisallowedGuiRepoAppleTvTarget(addon, targetChannel)) return [];
  const timeoutMs = options.timeoutMs ?? 6000;
  const baseUrl = buildBaseUrlFromManifest(addon?.manifestUrl);
  if (!baseUrl || !Array.isArray(remoteEntries)) return [];
  if (remoteEntries.length === 0) {
    console.log("[tv-addon-resolver] Manifest não declarou canais nos catálogos:", JSON.stringify({
      addonId: addon.id,
      targetChannel,
      normalizedTarget: normalizeManifestChannelName(targetChannel),
      candidateCount: 0
    }));
    return [];
  }

  const preserveRegion = options.preserveRegion === true;
  const normalizedTargetForMatching = normalizeManifestChannelName(targetChannel);
  const isGuiRepoAppleTv2 = isGuiRepoTvAddon(addon) && normalizedTargetForMatching === "apple 2";
  const scored = remoteEntries
    .filter((entry) => !usesPromotionalFiltering(addon) || !isPromotionalItem(entry, addon))
    .filter((entry) => !isGuiRepoAppleTv2 || normalizeManifestChannelName(entry?.name) === "apple 2")
    .filter((entry) => !isGuiRepoTvAddon(addon) || !isGuiRepoTvBandSportsChannel(targetChannel) || normalizeLookupKey(entry?.name) === "band sports")
    .map((entry) => ({
      entry,
      score: scoreAddonEntryName(addon, targetChannel, entry.name, preserveRegion),
      quality: getChannelQualityRank(entry.name)
    }))
    .filter((item) => item.score >= 95)
    .sort((a, b) => b.quality - a.quality);

  if (scored.length === 0) {
    console.log("[tv-addon-resolver] Manifest sem correspondência exata para canal:", JSON.stringify({
      addonId: addon.id,
      targetChannel,
      normalizedTarget: normalizeManifestChannelName(targetChannel),
      candidateCount: remoteEntries.length,
      candidates: remoteEntries.slice(0, 8).map((entry) => ({
        name: entry.name,
        normalized: normalizeManifestChannelName(entry.name)
      }))
    }));
    return [];
  }

  // Collect every playable quality. A missing/broken UHD feed must not hide FHD/HD/SD.
  const allResolvedStreams = [];
  const seenStreamIdentities = new Set();
  for (const candidate of scored) {
    const entry = candidate.entry;
    let resolvedStreams = Array.isArray(entry.streams)
      ? entry.streams
        .filter((stream) => !usesPromotionalFiltering(addon) || !isPromotionalItem(stream, addon))
        .map((stream) => pickPlayableFields(stream, { allowExternalOnly: isGuiRepoTvAddon(addon), preserveProviderPayload: isGuiRepoTvAddon(addon) })).filter(Boolean)
      : [];
    let streamRes = null;
    let rawStreams = [];

    // The production build marks every lookup as alwaysRefresh. Catalog-embedded
    // streams remain available only for legacy direct callers, never for publication.
    if (options.alwaysRefresh === true || resolvedStreams.length === 0) {
      const streamUrl = `${baseUrl}stream/${encodeURIComponent(entry.type)}/${encodeURIComponent(entry.id)}.json`;
      // GuiRepo's Cloudflare Worker may take longer to assemble proxy-backed
      // HLS sources than its manifest/catalog endpoints. Production logs showed
      // repeated 6s aborts (status 0) before any stream payload was received.
      // Give only this addon a longer budget and one transient retry; all other
      // addons keep their existing timeout and request behavior.
      const streamTimeoutMs = isGuiRepoTvAddon(addon) ? Math.max(timeoutMs, 20000) : timeoutMs;
      const streamRetries = isGuiRepoTvAddon(addon) ? 1 : 0;
      streamRes = await fetchJsonWithTimeout(streamUrl, streamTimeoutMs, streamRetries, { guiRepo: isGuiRepoTvAddon(addon) });
      rawStreams = streamRes.ok ? extractRemoteStreams(streamRes.data) : [];
      resolvedStreams = streamRes.ok
        ? rawStreams
          .filter((stream) => !usesPromotionalFiltering(addon) || !isPromotionalItem(stream, addon))
          .map((stream) => pickPlayableFields(stream, { allowExternalOnly: isGuiRepoTvAddon(addon), preserveProviderPayload: isGuiRepoTvAddon(addon) })).filter(Boolean)
        : [];
    }
    console.log("[tv-addon-resolver] Stream endpoint check:", JSON.stringify({
      addonId: addon.id,
      targetChannel,
      matchedEntryName: entry.name,
      matchedEntryId: entry.id,
      qualityRank: candidate.quality,
      streamOk: streamRes?.ok ?? null,
      streamStatus: streamRes?.status ?? null,
      rawStreamsCount: rawStreams.length,
      playableCount: resolvedStreams.length,
      providersReceived: isGuiRepoTvAddon(addon)
        ? [...new Set(rawStreams.map((stream) => getGuiRepoProviderName(stream, addon.name, entry.name)))].filter(Boolean)
        : undefined,
      relayEnabled: isGuiRepoTvAddon(addon) && Boolean(String(process.env.GUIREPO_RELAY_URL ?? "").trim()),
      responseShape: streamRes?.data && typeof streamRes.data === "object"
        ? (Array.isArray(streamRes.data) ? "array" : Array.isArray(streamRes.data.streams) ? "streams"
          : Array.isArray(streamRes.data.data?.streams) ? "data.streams"
          : Array.isArray(streamRes.data.result?.streams) ? "result.streams"
          : Array.isArray(streamRes.data.result?.data?.streams) ? "result.data.streams"
          : Array.isArray(streamRes.data.items) ? "items" : "unrecognized")
        : "empty-or-non-object"
    }));

    const providerSourceIndices = new Map();
    if (isGuiRepoTvAddon(addon) && rawStreams.length) {
      const providerPositions = new Map();
      for (const rawStream of rawStreams) {
        const providerKey = normalizeLookupKey(getGuiRepoProviderName(rawStream, addon.name, entry.name));
        if (!providerKey) continue;
        const position = providerPositions.get(providerKey) ?? 0;
        providerPositions.set(providerKey, position + 1);
        const sourceUrl = String(rawStream.url ?? rawStream.externalUrl ?? rawStream.ytId ?? "").trim();
        if (sourceUrl) providerSourceIndices.set(providerKey + "::" + sourceUrl, position);
      }
    }

    for (const stream of resolvedStreams) {
      const identity = getAddonStreamIdentity(stream, addon);
      if (!identity || seenStreamIdentities.has(identity)) continue;
      seenStreamIdentities.add(identity);
      allResolvedStreams.push({
        ...stream,
        // GuiRepo TV exposes the upstream provider in Stremio's stream.name
        // (for example BRFlix TV, TV a Cabo or Rei dos Embeds). Keep it as
        // internal metadata so only this addon's display title uses it.
        ...(isGuiRepoTvAddon(addon)
          ? {
              providerName: getGuiRepoProviderName(stream, addon.name, entry.name),
              ...(providerSourceIndices.has(normalizeLookupKey(getGuiRepoProviderName(stream, addon.name, entry.name)) + "::" + String(stream.url ?? stream.externalUrl ?? stream.ytId ?? "").trim())
                ? { providerSourceIndex: providerSourceIndices.get(normalizeLookupKey(getGuiRepoProviderName(stream, addon.name, entry.name)) + "::" + String(stream.url ?? stream.externalUrl ?? stream.ytId ?? "").trim()) }
                : {}),
              guiRepoSourceLabel: String(stream.title ?? stream.description ?? stream.name ?? "").trim(),
              ...(isGuiRepoDisneyChannel(options.providerSourceLimitChannel)
                ? { logicalChannelName: options.providerSourceLimitChannel }
                : {})
            }
          : {}),
        channelVariantName: entry.name,
        qualityRank: (/^espn(?: [2-6])?$/.test(normalizeManifestChannelName(targetChannel)) || /^dazn(?: [2-9]| 10)?$/.test(normalizeManifestChannelName(targetChannel)) || /^premiere [1-8]$/.test(normalizeManifestChannelName(targetChannel)) || /^sportv(?: [2-3])?$/.test(normalizeManifestChannelName(targetChannel)) || /^disney(?: [2-8])?$/.test(normalizeManifestChannelName(targetChannel)) || isGuiRepoParamountChannel(targetChannel) || isGuiRepoPrimeVideoChannel(targetChannel) || isGuiRepoTvCulturaChannel(targetChannel) || isGuiRepoTvBandSportsChannel(targetChannel) || normalizeLookupKey(targetChannel) === "record sp")
          ? Math.max(candidate.quality, getChannelQualityRank([
              stream.name, stream.title, stream.description, stream.quality
            ].filter(Boolean).join(" ")))
          : candidate.quality
      });
    }
  }

  const sourceLimitRules = options.providerSourceLimits ?? loadProviderSourceLimits();
  const sourceCounts = new Map();
  const sourceLimitChannel = options.providerSourceLimitChannel ?? targetChannel;
  const limitedStreams = allResolvedStreams.filter((stream) => {
    const providerKey = normalizeLookupKey(stream.providerName);
    const rule = getProviderSourceLimit(sourceLimitRules, addon, sourceLimitChannel, stream.providerName);
    if (rule === null) return true;
    if (rule && typeof rule === "object") {
      const indices = rule.selectIndices.filter((index) => Number.isInteger(index) && index >= 0);
      return Number.isInteger(stream.providerSourceIndex) && indices.includes(stream.providerSourceIndex);
    }
    const count = sourceCounts.get(providerKey) ?? 0;
    if (count >= rule) return false;
    sourceCounts.set(providerKey, count + 1);
    return true;
  });

  const normalizedTargetChannel = normalizeManifestChannelName(targetChannel);
  const usesGuiRepoProviderOrder = isGuiRepoTvAddon(addon) && (
    /^max(?: [2-7])?$/.test(normalizedTargetChannel) ||
    /^espn(?: [2-6])?$/.test(normalizedTargetChannel) ||
    /^premiere [1-8]$/.test(normalizedTargetChannel) ||
    /^sportv(?: [2-3])?$/.test(normalizedTargetChannel) ||
    /^dazn(?: [2-9]| 10)?$/.test(normalizedTargetChannel) ||
    normalizedTargetChannel === "apple 2" ||
    /^disney(?: [2-8])?$/.test(normalizedTargetChannel) ||
    isGuiRepoParamountChannel(targetChannel) ||
    isGuiRepoPrimeVideoChannel(targetChannel) ||
    isGuiRepoSportyNetChannel(targetChannel) ||
    isGuiRepoTvCulturaChannel(targetChannel) ||
    isGuiRepoTvGazetaChannel(targetChannel) ||
    isGuiRepoTvBandSportsChannel(targetChannel) ||
    normalizeLookupKey(targetChannel) === "record sp"
  );
  return limitedStreams.sort((a, b) => {
    if (usesGuiRepoProviderOrder) {
      const providerOrder = new Map([["brflix tv", 0], ["rei dos embeds", 1], ["embedtv", 2]]);
      const providerA = providerOrder.get(normalizeLookupKey(a.providerName)) ?? 3;
      const providerB = providerOrder.get(normalizeLookupKey(b.providerName)) ?? 3;
      if (providerA !== providerB) return providerA - providerB;
    }
    return b.qualityRank - a.qualityRank;
  });
}

export const DEFAULT_ADDON_PRIORITY_PATH = path.resolve(__dirname, "../config/tv-addon-priority.json");
const DISPLAY_REGION_TOKENS = new Set(["sp","rj","mg","pr","sc","rs","ba","pe","ce","go","df","es","am","pa","pb","rn","al","pi","ma","se","to","mt","ms","ro","ac","ap","rr"]);

export function loadTvAddonPriority(priorityPath = DEFAULT_ADDON_PRIORITY_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(priorityPath, "utf8"));
    return Array.isArray(parsed) ? parsed.map(String) : Array.isArray(parsed?.addons) ? parsed.addons.map(String) : [];
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

function parseDisplayChannel(value, addonName = "") {
  let raw = String(value ?? "").replace(/[•|]/g, " ").replace(/\s+/g, " ").trim();
  raw = raw.replace(/^(?:BR|BRA|PT)\s*:\s*/i, "");
  if (addonName) {
    const addonSuffix = String(addonName).trim();
    while (addonSuffix && raw.toLocaleLowerCase("pt-BR").endsWith(addonSuffix.toLocaleLowerCase("pt-BR"))) {
      raw = raw.slice(0, -addonSuffix.length).trim().replace(/[-–—]+$/, "").trim();
    }
  }
  const qualityMatches = [...raw.matchAll(/(?:^|\s)(4K|UHD|FHD|HD|SD)(?=\s|$)/gi)];
  const token = qualityMatches.at(-1)?.[1]?.toUpperCase() ?? "";
  const quality = token;
  raw = raw.replace(/(?:^|\s)(?:4K|UHD|FHD|HD|SD)(?=\s|$)/gi, " ")
    .replace(/\b(?:H\.?265|H\.?264|HEVC|AVC|X265|X264)\b/gi, " ").replace(/\s+/g, " ").trim();
  const tokens = raw.split(" ").filter(Boolean), base = [], region = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tokenValue = tokens[i], upper = tokenValue.toLocaleUpperCase("pt-BR");
    if (upper === "SÃO" && tokens[i + 1]?.toLocaleUpperCase("pt-BR") === "PAULO") { region.push("SP"); i += 1; }
    else if (upper === "RIO" && tokens[i + 1]?.toLocaleUpperCase("pt-BR") === "DE" && tokens[i + 2]?.toLocaleUpperCase("pt-BR") === "JANEIRO") { region.push("RJ"); i += 2; }
    else if (DISPLAY_REGION_TOKENS.has(tokenValue.toLowerCase())) region.push(upper);
    else base.push(tokenValue);
  }
  return { baseName: normalizeChannelName(base.join(" ")), region: [...new Set(region)].join(" "), quality, qualityRank: getChannelQualityRank(quality) };
}

// Strip forbidden glyphs from upstream stream labels.
export function sanitizeStreamDisplayText(value) { return String(value ?? "").replace(/\u25B3/g, "").replace(/[ \t]{2,}/g, " ").trim(); }

// Keep provider branding outside the canonical channel/region/quality label.
export function formatStreamDisplayTitle(channelName, addonName) {
  const parsed = parseDisplayChannel(sanitizeStreamDisplayText(channelName), addonName);
  const channel = sanitizeStreamDisplayText([parsed.baseName, parsed.region, parsed.quality].filter(Boolean).join(" "));
  const addon = sanitizeStreamDisplayText(addonName);
  return addon ? [channel, addon].filter(Boolean).join(" - ") : channel;
}

function formatStreamChannelName(channelName) {
  const parsed = parseDisplayChannel(channelName);
  const variant = String(channelName ?? "").includes("²") ? "²" : "";
  return [parsed.baseName.replace(/²/g, ""), variant, parsed.region].filter(Boolean).join(" ").trim();
}

function formatStreamOptionDetails(channelName, remoteStream) {
  const raw = [channelName, remoteStream?.channelVariantName, remoteStream?.name, remoteStream?.title, remoteStream?.description].filter((value) => typeof value === "string").map(sanitizeStreamDisplayText).join(" ");
  const quality = [...raw.matchAll(/(?:^|[^a-z0-9])(4K|UHD|FHD|HD|SD)(?=$|[^a-z0-9])/gi)].map((match) => match[1].toUpperCase()).at(-1) ?? "";
  const optionText = [remoteStream?.name, remoteStream?.title, remoteStream?.description].filter((value) => typeof value === "string").map(sanitizeStreamDisplayText).join(" ");
  const directMatch = /\b(?:conex[aã]o\s+direta|diret[oa])\b/i.test(optionText);
  const compatibilityMatch = /\bcompatibilidade\b/i.test(optionText);
  const relayMatch = /\b(?:reprodu[cç][aã]o\s+pelo\s+relay|relay)\b/i.test(optionText);
  const liveMatch = /\bao\s+vivo\b/i.test(optionText);
  const mode = directMatch ? "Direto" : compatibilityMatch ? "Compatibilidade" : relayMatch ? "Relay" : liveMatch ? "Direto" : "";
  return { quality, mode };
}

export function sortResolvedStreams(streams, activeAddons, priority = loadTvAddonPriority()) {
  const addonOrder = new Map();
  let nextOrder = 0;
  for (const id of priority) {
    const key = normalizeTvAddonPriorityId(id);
    if (key && !addonOrder.has(key)) addonOrder.set(key, nextOrder++);
  }
  for (const addon of activeAddons) {
    const id = normalizeTvAddonPriorityId(addon.id || addon.name);
    if (id && !addonOrder.has(id)) addonOrder.set(id, nextOrder++);
  }
  return [...streams].sort((a, b) => {
    const addonA = addonOrder.get(normalizeTvAddonPriorityId(a.addonId)) ?? Number.MAX_SAFE_INTEGER;
    const addonB = addonOrder.get(normalizeTvAddonPriorityId(b.addonId)) ?? Number.MAX_SAFE_INTEGER;
    if (addonA !== addonB) return addonA - addonB;
    const channelA = parseDisplayChannel(a.channelName, a.addonName);
    const channelB = parseDisplayChannel(b.channelName, b.addonName);
    const labelA = `${channelA.baseName} ${channelA.region}`.trim();
    const labelB = `${channelB.baseName} ${channelB.region}`.trim();
    const channelOrder = labelA.localeCompare(labelB, "pt-BR", { sensitivity: "base", numeric: true });
    if (channelOrder !== 0) return channelOrder;
    if (String(a.addonId) === "guirepotv" && isGuiRepoDisneyChannel(a.channelName) && isGuiRepoDisneyChannel(b.channelName)) {
      const providerOrder = new Map([["brflix tv", 0], ["rei dos embeds", 1], ["embedtv", 2]]);
      const providerA = providerOrder.get(normalizeLookupKey(a.providerName)) ?? 3;
      const providerB = providerOrder.get(normalizeLookupKey(b.providerName)) ?? 3;
      if (providerA !== providerB) return providerA - providerB;
    }
    if (String(a.addonId) === "guirepotv" && isGuiRepoPrimeVideoChannel(a.channelName) &&
        isGuiRepoPrimeVideoChannel(b.channelName) &&
        getGuiRepoPrimeVideoChannelKey(a.channelName) === getGuiRepoPrimeVideoChannelKey(b.channelName)) {
      const providerOrder = new Map([["brflix tv", 0], ["rei dos embeds", 1], ["embedtv", 2]]);
      const providerA = providerOrder.get(normalizeLookupKey(a.providerName)) ?? 3;
      const providerB = providerOrder.get(normalizeLookupKey(b.providerName)) ?? 3;
      if (providerA !== providerB) return providerA - providerB;
    }
    const rankA = Number(a.qualityRank ?? channelA.qualityRank);
    const rankB = Number(b.qualityRank ?? channelB.qualityRank);
    return rankB - rankA;
  });
}
export function resolveEventStreams(event, options = {}) {
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);
  const activeAddons = mappings.filter((addon) => addon.enabled);
  const eventChannels = extractEventChannelNames(event);
  const eventId = String(event?.id ?? "").trim();
  const eventTitle = String(event?.title ?? "").trim();
  const remoteStreamsByAddon = options.remoteStreamsByAddon ?? null;

  const streams = [];
  const unmatchedChannels = [];
  const seenPlayableStreams = new Set();
  const addonBuckets = new Map();

  for (const addon of activeAddons) {
    addonBuckets.set(addon.id || addon.name, {
      addonId: addon.id,
      addonName: addon.name,
      addonLogo: addon.logo ?? null,
      manifestUrl: addon.manifestUrl,
      streams: []
    });
  }

  for (const ch of eventChannels) {
    let matchedAnyAddon = false;

    for (const addon of activeAddons) {
      if (isPendingChannelName(ch.raw, mappings, addon)) continue;
      if (isBlockedGuiRepoChannel(addon, ch.raw)) continue;
      const targets = lookupAddonTargets(addon, ch);
      const channelKeys = [
        ch.lookupKey, normalizeLookupKey(ch.displayName),        normalizeLookupKey(normalizeManifestChannelName(ch.raw)),        normalizeLookupKey(normalizeManifestChannelName(ch.displayName))
      ].filter(Boolean);
      const explicitlyConfigured = channelKeys.some((key) => addon.channelMap.has(key));
      const canDiscover = remoteStreamsByAddon instanceof Map;
      const effectiveTargets = targets.length > 0
        ? targets
        : explicitlyConfigured || !canDiscover ? [] : [ch.raw];
      if (effectiveTargets.length === 0) continue;

      const bucket = addonBuckets.get(addon.id || addon.name);

      for (const targetChannel of effectiveTargets) {
        const disneyContextKey = isGuiRepoTvAddon(addon) && isGuiRepoDisneyChannel(ch.raw)
          ? "::" + normalizeLookupKey(normalizeManifestChannelName(ch.raw))
          : "";
        const primeVideoContextKey = isGuiRepoTvAddon(addon) && isGuiRepoPrimeVideoChannel(ch.raw)
          ? "::" + getGuiRepoPrimeVideoChannelKey(ch.raw)
          : "";
        const channelContextKey = disneyContextKey || primeVideoContextKey;
        const key = addon.id + "::" + normalizeLookupKey(normalizeManifestChannelName(targetChannel)) + channelContextKey;
        const resolvedRemoteList = remoteStreamsByAddon?.get(key) ?? [];

        // A provided remote index is authoritative: never synthesize streams when it has no playable entry.
        // Calls without an index retain the resolver's historical mapping-only behavior for compatibility.
        const remoteIndexProvided = remoteStreamsByAddon instanceof Map;
        if (remoteIndexProvided && resolvedRemoteList.length === 0) continue;
        matchedAnyAddon = true;

        const playableCandidates = remoteIndexProvided
          ? resolvedRemoteList
          : [null];
        for (const remoteStream of playableCandidates) {
          const streamContext = `${addon.id}::${ch.lookupKey}`;
          const primaryIdentity = remoteStream ? getAddonStreamIdentity(remoteStream, addon) : "";
          const playableIdentity = primaryIdentity ? `${streamContext}::${primaryIdentity}` : "";
          if (playableIdentity && seenPlayableStreams.has(playableIdentity)) continue;
          if (playableIdentity) seenPlayableStreams.add(playableIdentity);
          const displayChannelName = sanitizeStreamDisplayText(isGuiRepoTvAddon(addon)
            ? (remoteStream?.logicalChannelName || targetChannel)
            : remoteStream?.channelVariantName || targetChannel);
          const optionLabel = remoteStream?.name || remoteStream?.title || "";
          const details = formatStreamOptionDetails(displayChannelName, remoteStream);
          const providerLabel = sanitizeStreamDisplayText(isGuiRepoTvAddon(addon)
            ? getGuiRepoProviderName(remoteStream ?? {}, addon.name, displayChannelName)
            : "");
          const titleSuffix = isGuiRepoTvAddon(addon)
            ? `(${providerLabel})`
            : (details.mode ? `(${details.mode})` : "");
          const titleParts = [formatStreamChannelName(displayChannelName), details.quality, sanitizeStreamDisplayText(addon.name), sanitizeStreamDisplayText(titleSuffix)].filter(Boolean);
          const streamEntry = {
            ...(remoteStream ?? {}),
            id: `${eventId || "event"}:${addon.id}:${targetChannel}:${displayChannelName}:${encodeURIComponent(remoteStream?.url || remoteStream?.ytId || optionLabel || "stream")}`,
            addonId: addon.id,
            addonName: addon.name,
            manifestUrl: addon.manifestUrl,
            sourceChannel: ch.displayName,
            rawSourceChannel: ch.raw,
            channelName: displayChannelName,
            title: sanitizeStreamDisplayText(titleParts.join(" - ")),
            name: sanitizeStreamDisplayText(addon.name),
            description: sanitizeStreamDisplayText(remoteStream?.description),
            eventTitle,
            behaviorHints: {
              ...(remoteStream?.behaviorHints ?? {}),
              bingeGroup: `${addon.id}:${displayChannelName}`
            }
          };
          streams.push(streamEntry);
          bucket.streams.push(streamEntry);
        }
      }
    }

    if (!matchedAnyAddon) {
      unmatchedChannels.push(ch.displayName);
    }
  }

  const orderedStreams = sortResolvedStreams(streams, activeAddons, options.addonPriority ?? loadTvAddonPriority());
  streams.splice(0, streams.length, ...orderedStreams);
  for (const bucket of addonBuckets.values()) {
    bucket.streams.sort((a, b) => streams.indexOf(a) - streams.indexOf(b));
  }

  const tabs = [
    {
      id: "all",
      label: "Todos",
      count: streams.length,
      streams
    },
    ...Array.from(addonBuckets.values())
      .filter((bucket) => bucket.streams.length > 0)
      .map((bucket) => ({
        id: bucket.addonId,
        label: bucket.addonName,
        addonLogo: bucket.addonLogo,
        manifestUrl: bucket.manifestUrl,
        count: bucket.streams.length,
        streams: bucket.streams
      }))
  ];

  return {
    hasStreams: streams.length > 0,
    playButtonLabel: streams.length > 0 ? "Reproduzir" : "Reprodução indisponível",
    streams,
    tabs,
    unmatchedChannels
  };
}

async function mapWithConcurrency(items, limit, mapper) {
  const list = Array.isArray(items) ? items : [];
  const results = new Array(list.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= list.length) return;
      results[index] = await mapper(list[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), list.length) }, worker));
  return results;
}

export async function buildRemoteStreamsMapForEvents(events, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);
  const activeAddons = mappings.filter((addon) => addon.enabled && addon.manifestUrl);
  const map = new Map();

  if (activeAddons.length === 0) {
    return map;
  }

  const neededTargetsByAddon = new Map();
  for (const event of list) {
    const eventChannels = extractEventChannelNames(event);
    for (const ch of eventChannels) {
      for (const addon of activeAddons) {
        if (isPendingChannelName(ch.raw, mappings, addon)) continue;
        if (isBlockedGuiRepoChannel(addon, ch.raw)) continue;
        const targets = lookupAddonTargets(addon, ch);
        const channelKeys = [
          ch.lookupKey, normalizeLookupKey(ch.displayName),
          normalizeLookupKey(normalizeManifestChannelName(ch.raw)),
          normalizeLookupKey(normalizeManifestChannelName(ch.displayName))
        ].filter(Boolean);
        const explicitlyConfigured = channelKeys.some((key) => addon.channelMap.has(key));
        // Explicit empty mappings mean unsupported. Auto-discover only unmapped channels.
        const effectiveTargets = targets.length > 0 ? targets : explicitlyConfigured ? [] : [ch.raw];
        if (effectiveTargets.length === 0) continue;
        let set = neededTargetsByAddon.get(addon.id);
        if (!set) {
          set = new Map();
          neededTargetsByAddon.set(addon.id, set);
        }
        for (const target of effectiveTargets) {
          const normKey = normalizeLookupKey(normalizeManifestChannelName(target));
          if (!normKey) continue;
          const disneyContextKey = isGuiRepoTvAddon(addon) && isGuiRepoDisneyChannel(ch.raw)
            ? "::" + normalizeLookupKey(normalizeManifestChannelName(ch.raw))
            : "";
          const primeVideoContextKey = isGuiRepoTvAddon(addon) && isGuiRepoPrimeVideoChannel(ch.raw)
            ? "::" + getGuiRepoPrimeVideoChannelKey(ch.raw)
            : "";
          const sportyNetContext = isGuiRepoTvAddon(addon) && isGuiRepoSportyNetChannel(ch.raw);
          const tvCulturaContext = isGuiRepoTvAddon(addon) && isGuiRepoTvCulturaChannel(ch.raw);
          const tvGazetaContext = isGuiRepoTvAddon(addon) && isGuiRepoTvGazetaChannel(ch.raw);
          const bandSportsContext = isGuiRepoTvAddon(addon) && isGuiRepoTvBandSportsChannel(ch.raw);
          const channelContextKey = disneyContextKey || primeVideoContextKey;
          const groupKey = normKey + channelContextKey;
          let targetGroup = set.get(groupKey);
          if (!targetGroup) {
            targetGroup = {
              targets: [],
              preserveRegion: targets.length > 0,
              ...(disneyContextKey || primeVideoContextKey || sportyNetContext || tvCulturaContext || tvGazetaContext || bandSportsContext || (isGuiRepoTvAddon(addon) && isGuiRepoParamountChannel(ch.raw))
                ? { sourceChannel: sportyNetContext ? target : tvCulturaContext ? "TV Cultura" : tvGazetaContext ? "Gazeta" : bandSportsContext ? "Band Sports" : primeVideoContextKey
                    ? (getGuiRepoPrimeVideoChannelKey(ch.raw) === "prime video" ? "Prime Video" : "Prime Video " + getGuiRepoPrimeVideoChannelKey(ch.raw).slice("prime video ".length))
                    : ch.raw }
                : {})
            };
            set.set(groupKey, targetGroup);
          }
          if (!targetGroup.targets.includes(target)) targetGroup.targets.push(target);
        }
      }
    }
  }

  // Bounded parallelism removes serial network waits while preserving order.
  const addonResults = await mapWithConcurrency(activeAddons, options.addonConcurrency ?? 3, async (addon) => {
    const remoteEntries = await fetchAddonRemoteChannels(addon, options);
    const targetMap = neededTargetsByAddon.get(addon.id);
    if (!targetMap || targetMap.size === 0) return [];

    return mapWithConcurrency([...targetMap.entries()], options.targetConcurrency ?? 4, async ([normKey, targetGroup]) => {
      const targetResults = await mapWithConcurrency(targetGroup.targets, options.targetConcurrency ?? 4, async (targetLabel) =>
        resolveRemoteChannelStreams(addon, targetLabel, remoteEntries, {
          ...options,
          alwaysRefresh: true,
          preserveRegion: targetGroup.preserveRegion,
          ...(targetGroup.sourceChannel ? { providerSourceLimitChannel: targetGroup.sourceChannel } : {})
        })
      );
      const resolved = [];
      const seen = new Set();
      for (const targetStreams of targetResults) {
        for (const stream of targetStreams) {
          const identity = getAddonStreamIdentity(stream, addon);
          if (!identity || seen.has(identity)) continue;
          seen.add(identity);
          resolved.push(stream);
        }
      }
      if (!targetGroup.sourceChannel) resolved.sort((a, b) => b.qualityRank - a.qualityRank);
      if (resolved.length === 0) {
        const targetLabel = targetGroup.targets[0];
        console.log("[tv-addon-resolver] Canal configurado não encontrado/reproduzível no manifest:", JSON.stringify({
          addonId: addon.id,
          targetChannel: targetLabel,
          normalizedTarget: normalizeManifestChannelName(targetLabel),
          preserveRegion: targetGroup.preserveRegion,
          manifestEntryCount: remoteEntries.length
        }));
      }
      return { key: addon.id + "::" + normKey, streams: resolved, keepEmpty: addon.id === "meufutebol" };
    });
  });

  for (const addonGroups of addonResults) {
    for (const result of addonGroups) {
      if (result.streams.length > 0 || result.keepEmpty) map.set(result.key, result.streams);
    }
  }

  return map;
}

export function attachResolvedStreamsToEvents(events, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const mappings = options.mappings ?? loadTvAddonMappings(options.mappingsPath);

  return list.map((event) => {
    const resolved = resolveEventStreams(event, { ...options, mappings });
    return {
      ...event,
      hasStreams: resolved.hasStreams,
      playButtonLabel: resolved.playButtonLabel,
      streams: resolved.streams,
      tabs: resolved.tabs,
      unmatchedChannels: resolved.unmatchedChannels
    };
  });
}

export function writeResolvedStreamsFiles(events, outputDir, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const resolvedEvents = attachResolvedStreamsToEvents(list, options);
  const typeDir = String(options.type ?? "tv").trim() || "tv";
  const targetDir = path.resolve(outputDir, "stream", typeDir);

  fs.mkdirSync(targetDir, { recursive: true });

  const activeFiles = new Set(resolvedEvents
    .filter((event) => event?.hasStreams && String(event?.id ?? "").trim())
    .map((event) => `${String(event.id).replace(/[^a-zA-Z0-9._:-]+/g, "_")}.json`));
  for (const file of fs.readdirSync(targetDir)) {
    if (file.endsWith(".json") && !activeFiles.has(file)) {
      fs.rmSync(path.join(targetDir, file), { force: true });
    }
  }

  let writtenCount = 0;
  for (const event of resolvedEvents) {
    const eventId = String(event?.id ?? "").trim();
    if (!eventId || !event.hasStreams) continue;

    const safeId = eventId.replace(/[^a-zA-Z0-9._:-]+/g, "_");
    const filePath = path.join(targetDir, `${safeId}.json`);
    const payload = {
      streams: event.streams.map((s) => ({
        name: s.name,
        title: s.title,
        ...(s.url ? { url: s.url } : {}),
        ...(s.ytId ? { ytId: s.ytId } : {}),
        ...(s.externalUrl ? { externalUrl: s.externalUrl } : {}),
        behaviorHints: {
          ...(s.behaviorHints ?? {}),
          bingeGroup: `${s.addonId}:${s.channelName}`
        }
      }))
    };

    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    writtenCount += 1;
  }

  return {
    events: resolvedEvents,
    writtenCount,
    outputDir: targetDir
  };
}