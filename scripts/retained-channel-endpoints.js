/**
 * Retains event/channel identity independently from the public match catalogs.
 * Catalog visibility is intentionally time-bounded; playback endpoint identity is not.
 */
function stripForbiddenGlyphs(value) {
  if (typeof value !== "string") return value;
  return value
    .replace(/[\u25B2\u25B3\u25B4\u25B5\u25B6\u25B7\u25BC\u25BD\u25BE\u25BF\u25C0\u25C1]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function sanitizeRetainedStream(stream) {
  if (!stream || typeof stream !== "object") return stream;
  const nextBehaviorHints = stream.behaviorHints && typeof stream.behaviorHints === "object"
    ? {
        ...stream.behaviorHints,
        ...(typeof stream.behaviorHints.bingeGroup === "string"
          ? { bingeGroup: stripForbiddenGlyphs(stream.behaviorHints.bingeGroup) }
          : {})
      }
    : stream.behaviorHints;

  return {
    ...stream,
    ...(typeof stream.name === "string" ? { name: stripForbiddenGlyphs(stream.name) } : {}),
    ...(typeof stream.title === "string" ? { title: stripForbiddenGlyphs(stream.title) } : {}),
    ...(typeof stream.description === "string" ? { description: stripForbiddenGlyphs(stream.description) } : {}),
    ...(nextBehaviorHints !== undefined ? { behaviorHints: nextBehaviorHints } : {})
  };
}

function hasChannelEntries(channels) {
  return Array.isArray(channels) && channels.some((channel) => {
    const name = typeof channel === "string" ? channel : channel?.name ?? channel?.title;
    return typeof name === "string" && name.trim().length > 0;
  });
}

export function mergeRetainedChannelEvents(retainedEvents = [], currentEvents = []) {
  const byId = new Map();

  for (const event of Array.isArray(retainedEvents) ? retainedEvents : []) {
    const id = String(event?.id ?? "").trim();
    if (!id || !hasChannelEntries(event?.channels)) continue;
    byId.set(id, { ...event, id });
  }

  for (const event of Array.isArray(currentEvents) ? currentEvents : []) {
    const id = String(event?.id ?? "").trim();
    if (!id) continue;

    const previous = byId.get(id);
    const incomingChannels = hasChannelEntries(event?.channels) ? event.channels : null;
    const channels = incomingChannels ?? previous?.channels;
    if (!hasChannelEntries(channels)) continue;

    byId.set(id, {
      ...(previous ?? {}),
      ...event,
      id,
      channels
    });
  }

  return [...byId.values()];
}

/**
 * Refresh provider URLs when available, while retaining the last known entry for
 * a provider/channel/quality that temporarily fails to resolve.
 */
export function mergeRetainedStreams(previousStreams = [], refreshedStreams = []) {
  const merged = [];
  const seen = new Set();
  const refreshed = (Array.isArray(refreshedStreams) ? refreshedStreams : []).map(sanitizeRetainedStream);
  const previous = (Array.isArray(previousStreams) ? previousStreams : []).map(sanitizeRetainedStream);
  const optionIdentity = (stream) => {
    const name = stream?.name ?? "";
    const title = stream?.title ?? "";
    return name || title
      ? JSON.stringify([stream?.behaviorHints?.bingeGroup ?? "", name, title])
      : null;
  };
  const refreshedOptions = new Set(refreshed.map(optionIdentity).filter(Boolean));
  // GuiRepo publishes a changing set of providers for a channel. When that
  // channel refreshed successfully, replace its complete previous set rather
  // than retaining obsolete (Direto) titles or providers no longer offered.
  const normalizeGuiRepoGroup = (stream) => {
    const group = String(stream?.behaviorHints?.bingeGroup ?? "");
    if (!group.startsWith("guirepotv:")) return "";
    return group.slice("guirepotv:".length)
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\bguirepo\s+tv\b/g, " ")
      .replace(/\b(?:4k|8k|uhd|fhd|hd|sd)\b/g, " ")
      .replace(/\b(?:direto|ao\s+vivo|stream|hls|dash)\b/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim().replace(/\s+/g, " ");
  };
  const refreshedGuiRepoGroups = new Set(refreshed
    .map(normalizeGuiRepoGroup)
    .filter(Boolean));
  const playbackIdentity = (stream) => {
    const group = String(stream?.behaviorHints?.bingeGroup ?? "");
    const playbackUrl = stream?.url || stream?.ytId || stream?.externalUrl ||
      stream?.infoHash || (Array.isArray(stream?.sources) ? stream.sources.join("|") : "");
    if (!playbackUrl) return optionIdentity(stream);
    if (group.startsWith("guirepotv:")) {
      // Different GuiRepo options may share a proxy URL but carry distinct
      // labels, providers, quality/signal variants or proxy-header behavior.
      return JSON.stringify([
        group, playbackUrl, stream?.externalUrl ?? "",
        stream?.providerName ?? stream?.provider ?? stream?.sourceName ?? "",
        stream?.name ?? "", stream?.title ?? "", stream?.guiRepoSourceLabel ?? "",
        stream?.behaviorHints?.proxyHeaders ?? stream?.behaviorHints ?? {}
      ]);
    }
    return JSON.stringify([group, playbackUrl]);
  };

  // Replace a stale URL only when the provider refreshed the same named option.
  // Other labels/modes from the same channel (direct/relay/compatibility) survive.
  for (const stream of [...refreshed, ...previous]) {
    if (!stream || typeof stream !== "object") continue;
    const cleanStream = sanitizeRetainedStream(stream);
    const group = String(cleanStream?.behaviorHints?.bingeGroup ?? "");
    if (previous.includes(cleanStream) && group.startsWith("guirepotv:") && refreshedGuiRepoGroups.has(normalizeGuiRepoGroup(cleanStream))) continue;
    const optionKey = optionIdentity(cleanStream);
    if (previous.includes(cleanStream) && optionKey && refreshedOptions.has(optionKey)) continue;
    const key = playbackIdentity(cleanStream);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(cleanStream);
  }

  return merged;
}


/**
 * Community/M3U mirrors may namespace the canonical addon id. Resolve only
 * those known wrapper segments so they inherit the same configured priority.
 */
export function normalizeTvAddonPriorityId(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "";
  if (raw === "br.ntctv.live") return "ntctv";
  let normalized = raw;
  if (normalized.startsWith("community.")) normalized = normalized.slice("community.".length);
  if (normalized.startsWith("m3u.")) normalized = normalized.slice("m3u.".length);
  if (normalized.endsWith(".addon")) normalized = normalized.slice(0, -".addon".length);
  const segments = normalized.split(".").filter(Boolean);
  return segments.at(-1) || raw;
}

const STREAM_QUALITY_RANK = Object.freeze({ "4k": 6, uhd: 5, fhd: 4, hd: 3, sd: 2 });
const STREAM_CHANNEL_COLLATOR = new Intl.Collator("pt-BR", {
  sensitivity: "base",
  numeric: true
});

function getRetainedStreamSortData(stream) {
  const group = String(stream?.behaviorHints?.bingeGroup ?? "");
  const separator = group.indexOf(":");
  const addonId = normalizeTvAddonPriorityId(separator >= 0
    ? group.slice(0, separator)
    : stream?.addonId);
  const rawChannel = separator >= 0
    ? group.slice(separator + 1)
    : String(stream?.channelName ?? "");

  // The bingeGroup is the canonical channel identity. Remove only display
  // metadata so quality variants of the same channel stay together.
  const channel = rawChannel
    .replace(/^(?:BR|BRA|PT)\s*:\s*/i, "")
    .replace(/[•|]/g, " ")
    .replace(/(?:^|\s)(?:4K|8K|UHD|FHD|HD|SD)(?=$|\s)/gi, " ")
    .replace(/(?:^|\s)(?:H\.?265|H\.?264|HEVC|AVC|X265|X264)(?=$|\s)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const qualityText = [
    stream?.quality,
    stream?.title,
    stream?.description,
    rawChannel
  ].filter((value) => typeof value === "string").join(" ");
  let qualityRank = Number.isFinite(Number(stream?.qualityRank))
    ? Number(stream.qualityRank)
    : 1;
  for (const match of qualityText.matchAll(/(?:^|[^a-z0-9])(4k|uhd|fhd|hd|sd)(?=$|[^a-z0-9])/gi)) {
    qualityRank = Math.max(qualityRank, STREAM_QUALITY_RANK[match[1].toLowerCase()] ?? 1);
  }

  return { addonId, channel, qualityRank };
}

/**
 * Apply the configured addon order, then sort channel names alphabetically
 * (pt-BR, numeric and accent-insensitive) and quality variants from best to
 * worst. The original index is the stable tie-breaker for equivalent options.
 */
export function sortRetainedStreamsByAddonPriority(streams = [], priority = []) {
  const addonOrder = new Map();
  let nextOrder = 0;
  for (const id of Array.isArray(priority) ? priority : []) {
    const key = normalizeTvAddonPriorityId(id);
    if (key && !addonOrder.has(key)) addonOrder.set(key, nextOrder++);
  }

  return (Array.isArray(streams) ? streams : [])
    .map((stream, index) => {
      const cleanStream = sanitizeRetainedStream(stream);
      const details = getRetainedStreamSortData(cleanStream);
      return {
        stream: cleanStream,
        index,
        addonOrder: addonOrder.get(details.addonId) ?? Number.MAX_SAFE_INTEGER,
        ...details
      };
    })
    .sort((a, b) => {
      const addonOrder = a.addonOrder - b.addonOrder;
      if (addonOrder !== 0) return addonOrder;

      // Unknown addons and legacy entries without a bingeGroup are outside
      // the configured ordering contract; retain their exact input sequence.
      if (a.addonOrder === Number.MAX_SAFE_INTEGER) return a.index - b.index;

      return STREAM_CHANNEL_COLLATOR.compare(a.channel, b.channel) ||
        b.qualityRank - a.qualityRank ||
        a.index - b.index;
    })
    .map(({ stream }) => stream);
}
