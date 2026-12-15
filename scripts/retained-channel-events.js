/**
 * Retains event identity and associated channel names independently from public match catalogs.
 */

function cloneEvent(value) {
  return value && typeof value === "object" ? structuredClone(value) : value;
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
    byId.set(id, { ...cloneEvent(event), id });
  }

  for (const event of Array.isArray(currentEvents) ? currentEvents : []) {
    const id = String(event?.id ?? "").trim();
    if (!id) continue;

    const cleanEvent = cloneEvent(event);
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
