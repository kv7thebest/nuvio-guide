import fs from "node:fs/promises";
import path from "node:path";

const TIMEZONE = "America/Sao_Paulo";
const BASE_ID = "nuvio-guide-";
const BASE_MANIFEST = {
  id: "br.kv7thebest.nuvio-guide",
  version: "0.1.0",
  name: "Nuvio Guide",
  description: "Guia de partidas e organização das fontes disponíveis nos seus addons instalados.",
  resources: ["catalog", "meta"],
  types: ["channel"],
  idPrefixes: [BASE_ID],
  logo: "https://raw.githubusercontent.com/kv7thebest/nuvio-guide/main/assets/logo.png"
};

function localDate(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function eventMeta(event) {
  const channels = (event.channels ?? []).map((channel) => channel.name).filter(Boolean);
  const description = [
    event.competition?.name,
    event.competition?.stage,
    event.competition?.round,
    `Início: ${event.startTime}`,
    `Status: ${event.status}`,
    channels.length ? `Onde assistir: ${channels.join(", ")}` : null
  ].filter(Boolean).join("\\n");

  return {
    id: BASE_ID + event.id,
    type: "channel",
    name: event.title,
    ...(event.homeTeam?.logo ? { poster: event.homeTeam.logo } : {}),
    posterShape: "landscape",
    description,
    releaseInfo: new Date(event.startTime).toLocaleString("pt-BR", {
      timeZone: TIMEZONE, dateStyle: "short", timeStyle: "short"
    }),
    status: event.status,
    genres: [event.sport ?? "football"]
  };
}

function classifyEvents(events, now = new Date()) {
  const today = localDate(now);
  const tomorrowDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const tomorrow = localDate(tomorrowDate);
  const live = [];
  const todayUpcoming = [];
  const tomorrowEvents = [];

  for (const event of events) {
    const date = localDate(new Date(event.startTime));
    const start = Date.parse(event.startTime);
    if (event.status === "live") {
      live.push(event);
    } else if (event.status === "scheduled" && date === today && start >= now.getTime()) {
      todayUpcoming.push(event);
    } else if (event.status === "scheduled" && date === tomorrow) {
      tomorrowEvents.push(event);
    }
  }

  const byStart = (a, b) => Date.parse(a.startTime) - Date.parse(b.startTime);
  return {
    live: live.sort(byStart),
    today: todayUpcoming.sort(byStart),
    tomorrow: tomorrowEvents.sort(byStart)
  };
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\\n`);
}

async function main() {
  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const groups = classifyEvents(feed.events ?? []);
  const catalogs = [
    { key: "live", id: "live", name: "Ao vivo agora", events: groups.live },
    { key: "today", id: "today", name: "Jogos de hoje", events: groups.today },
    { key: "tomorrow", id: "tomorrow", name: "Jogos de amanhã", events: groups.tomorrow }
  ];

  const manifest = {
    ...BASE_MANIFEST,
    catalogs: catalogs
      .filter((catalog) => catalog.key !== "live" || catalog.events.length > 0)
      .map(({ id, name }) => ({ type: "channel", id, name, extra: [] }))
  };
  await writeJson("addon/manifest.json", manifest);

  let metaCount = 0;
  for (const catalog of catalogs) {
    const metas = catalog.events.map(eventMeta);
    await writeJson(`addon/catalog/channel/${catalog.id}.json`, { metas });
    for (let index = 0; index < catalog.events.length; index += 1) {
      const event = catalog.events[index];
      const meta = metas[index];
      const channels = (event.channels ?? []).map((channel) => ({
        name: channel.name,
        category: "channel"
      }));
      await writeJson(`addon/meta/channel/${meta.id}.json`, {
        meta: {
          ...meta,
          links: channels
        }
      });
      metaCount += 1;
    }
  }

  console.log(JSON.stringify({
    manifestCatalogs: manifest.catalogs.map((catalog) => catalog.name),
    live: groups.live.length,
    today: groups.today.length,
    tomorrow: groups.tomorrow.length,
    metaCount
  }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

export { classifyEvents, eventMeta };
