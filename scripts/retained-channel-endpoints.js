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
