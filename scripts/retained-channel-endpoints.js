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
  const identity = (stream) => {
    const playbackUrl = stream?.url || stream?.ytId || stream?.externalUrl;
    if (playbackUrl) {
      // A bingeGroup identifies the channel grouping, not a unique playback
      // option. Distinct URLs/modes from the same channel must remain selectable.
      return JSON.stringify([stream?.behaviorHints?.bingeGroup ?? "", playbackUrl]);
    }
    return JSON.stringify([stream?.name ?? "", stream?.title ?? "", stream?.behaviorHints?.bingeGroup ?? ""]);
  };

  for (const stream of [
    ...(Array.isArray(refreshedStreams) ? refreshedStreams : []),
    ...(Array.isArray(previousStreams) ? previousStreams : [])
  ]) {
    if (!stream || typeof stream !== "object") continue;
    const key = identity(stream);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(stream);
  }

  return merged;
}
