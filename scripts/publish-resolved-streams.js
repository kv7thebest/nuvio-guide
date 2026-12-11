import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isStructurallyPlayableStream } from "./verify-stream-health.js";
import { mergeRetainedStreams, sortRetainedStreamsByAddonPriority } from "./retained-channel-endpoints.js";
import { loadTvAddonPriority } from "./tv-addon-resolver.js";

const OUTPUT_DIR = "addon/stream/channel";
const PREFIX = "nuvio-guide-";

export async function publishResolvedStreams(result, { directory = OUTPUT_DIR } = {}) {
  const allEvents = Array.isArray(result?.events) ? result.events : [];
  const priorityIds = Array.isArray(result?.prioritizedEventIds) ? new Set(result.prioritizedEventIds.map(String)) : null;
  const events = priorityIds ? allEvents.filter((event) => priorityIds.has(String(event.eventId ?? event.id ?? ""))) : allEvents;
  await fs.mkdir(directory, { recursive: true });
  let written = 0;
  let removed = 0;
  for (const event of events) {
    const eventId = String(event.eventId ?? "").trim().replace(/[^a-zA-Z0-9._:-]+/g, "_");
    if (!eventId) continue;
    const flattened = (event.channels ?? []).flatMap((channel) =>
      (channel.matches ?? []).flatMap((match) => (match.streams ?? []).map((stream) => ({
        ...stream,
        addonId: match.addonId,
        addonName: match.addonName,
        channelName: match.channelName,
        name: match.addonName,
        behaviorHints: { ...(stream.behaviorHints ?? {}), bingeGroup: `${match.addonId}:${match.channelName}` }
      })))
    );
    const file = path.join(directory, `${PREFIX}${eventId}.json`);
    let previous = [];
    try {
      previous = (JSON.parse(await fs.readFile(file, "utf8")).streams ?? []).map((stream) => {
        const group = String(stream?.behaviorHints?.bingeGroup ?? "");
        const separator = group.indexOf(":");
        return {
          ...stream,
          addonId: separator > 0 ? group.slice(0, separator) : stream.addonId,
          channelName: separator > 0 ? group.slice(separator + 1) : stream.channelName
        };
      });
    } catch (error) { if (error.code !== "ENOENT") throw error; }
    const candidates = mergeRetainedStreams(previous, flattened);
    // Keep every structurally playable addon option. Do not probe media hosts
    // from GitHub Actions, where CDN/datacenter restrictions cause false negatives.
    const checked = candidates.filter(isStructurallyPlayableStream);
    removed += candidates.length - checked.length;
    const ordered = sortRetainedStreamsByAddonPriority(checked, loadTvAddonPriority());
    if (!ordered.length) {
      if (previous.length) await fs.rm(file, { force: true });
      continue;
    }
    await fs.writeFile(file, JSON.stringify({ streams: ordered.map((stream) => ({
      name: stream.name ?? stream.addonName,
      title: stream.title,
      ...(stream.url ? { url: stream.url } : {}),
      ...(stream.ytId ? { ytId: stream.ytId } : {}),
      ...(stream.externalUrl ? { externalUrl: stream.externalUrl } : {}),
      ...(stream.headers ? { headers: stream.headers } : {}),
      behaviorHints: { ...(stream.behaviorHints ?? {}), bingeGroup: `${stream.addonId}:${stream.channelName}` }
    })) }, null, 2) + "\n");
    written += 1;
  }
  return { processedEvents: events.length, writtenFiles: written, removedInvalidStreams: removed };
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("Informe o JSON gerado por resolve-event-streams.js");
  const result = JSON.parse(await fs.readFile(file, "utf8"));
  console.log(JSON.stringify(await publishResolvedStreams(result), null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
