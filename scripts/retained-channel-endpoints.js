/**
 * Retains event and channel identity independently from the public match catalogs.
 * Playback URLs and stream payloads are deliberately discarded.
 */

const PLAYBACK_FIELDS = new Set([
  "streams", "tabs", "hasStreams", "url", "ytId", "externalUrl",
  "proxy", "proxyHeaders", "behaviorHints", "bingeGroup"
]);

function withoutPlaybackData(value) {
  if (Array.isArray(value)) return value.map(withoutPlaybackData);
  if (!value || typeof value !== "object") return value;
  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (PLAYBACK_FIELDS.has(key)) continue;
    clean[key] = key === "channels" && Array.isArray(item)
      ? item.map(withoutPlaybackData)
      : withoutPlaybackData(item);
  }
  return clean;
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
    byId.set(id, { ...withoutPlaybackData(event), id });
  }

  for (const event of Array.isArray(currentEvents) ? currentEvents : []) {
    const id = String(event?.id ?? "").trim();
    if (!id) continue;

    const cleanEvent = withoutPlaybackData(event);
    const previous = byId.get(id);
    const incomingChannels = hasChannelEntries(cleanEvent?.channels) ? cleanEvent.channels : null;
    const channels = incomingChannels ?? previous?.channels;
    if (!hasChannelEntries(channels)) continue;

    byId.set(id, {
      ...(previous ?? {}),
      ...cleanEvent,
      id,
      channels
    });
  }

  return [...byId.values()];
}
