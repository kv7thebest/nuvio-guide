/**
 * Retains event/channel identity independently from the public match catalogs.
 * Catalog visibility is intentionally time-bounded; playback endpoint identity is not.
 */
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
  const refreshed = Array.isArray(refreshedStreams) ? refreshedStreams : [];
  const previous = Array.isArray(previousStreams) ? previousStreams : [];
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
    const group = String(stream?.behaviorHints?.bingeGroup ?? "");
    if (previous.includes(stream) && group.startsWith("guirepotv:") && refreshedGuiRepoGroups.has(normalizeGuiRepoGroup(stream))) continue;
    const optionKey = optionIdentity(stream);
    if (previous.includes(stream) && optionKey && refreshedOptions.has(optionKey)) continue;
    const key = playbackIdentity(stream);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(stream);
  }

  return merged;
}


/**
 * Reapply the configured provider order after merging refreshed and retained
 * streams. The sort is stable so each addon's existing channel/quality/source
 * order is preserved exactly.
 */
export function sortRetainedStreamsByAddonPriority(streams = [], priority = []) {
  const addonOrder = new Map();
  let nextOrder = 0;
  for (const id of Array.isArray(priority) ? priority : []) {
    const key = String(id ?? "").trim();
    if (key && !addonOrder.has(key)) addonOrder.set(key, nextOrder++);
  }

  return (Array.isArray(streams) ? streams : [])
    .map((stream, index) => {
      const group = String(stream?.behaviorHints?.bingeGroup ?? "");
      const addonId = group.includes(":") ? group.slice(0, group.indexOf(":")) : "";
      return {
        stream,
        index,
        order: addonOrder.get(addonId) ?? Number.MAX_SAFE_INTEGER
      };
    })
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(({ stream }) => stream);
}
