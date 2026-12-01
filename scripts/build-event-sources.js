import fs from "node:fs/promises";
import path from "node:path";
import { matchEventChannels } from "./match-channels.js";

async function readJson(file) {
  return JSON.parse(await fs.readFile(path.resolve(file), "utf8"));
}

async function main() {
  const feed = await readJson("data/events.json");
  const catalogs = await readJson("data/provider-catalogs.json");
  const providerChannels = (catalogs.providers ?? []).flatMap((provider) =>
    (provider.channels ?? []).map((channel) => ({
      ...channel,
      addonId: provider.addonId,
      addonName: provider.addonName
    }))
  );

  const events = (feed.events ?? []).map((event) => ({
    eventId: event.id,
    title: event.title,
    sport: event.sport,
    startTime: event.startTime,
    status: event.status,
    competition: event.competition,
    channels: matchEventChannels(event.channels ?? [], providerChannels)
  }));

  const summary = {
    generatedAt: new Date().toISOString(),
    sourceGeneratedAt: feed.generatedAt ?? null,
    catalogsGeneratedAt: catalogs.generatedAt ?? null,
    providerCount: catalogs.providers?.length ?? 0,
    catalogChannelCount: providerChannels.length,
    eventCount: events.length,
    eventsWithMatches: events.filter((event) => event.channels.some((channel) => channel.matches.length)).length,
    matchedOccurrences: events.reduce((total, event) =>
      total + event.channels.reduce((count, channel) => count + channel.matches.length, 0), 0),
    events
  };

  const output = path.resolve("data/event-sources.json");
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({
    output,
    providerCount: summary.providerCount,
    catalogChannelCount: summary.catalogChannelCount,
    eventCount: summary.eventCount,
    eventsWithMatches: summary.eventsWithMatches,
    matchedOccurrences: summary.matchedOccurrences
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
