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

function sportLabel(sport) {
  const labels = {
    football: "Futebol",
    soccer: "Futebol",
    basketball: "Basquete",
    tennis: "Tênis",
    volleyball: "Vôlei",
    baseball: "Beisebol",
    motorsport: "Automobilismo",
    mma: "MMA"
  };
  return labels[String(sport ?? "").toLowerCase()] ?? (sport || "Esporte");
}

function localTime(date) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(date);
}

function dayDifference(date, now) {
  const eventDay = localDate(date);
  const currentDay = localDate(now);
  const [eventYear, eventMonth, eventDate] = eventDay.split("-").map(Number);
  const [currentYear, currentMonth, currentDate] = currentDay.split("-").map(Number);
  return Math.round(
    (Date.UTC(eventYear, eventMonth - 1, eventDate) -
      Date.UTC(currentYear, currentMonth - 1, currentDate)) / 86400000
  );
}

function eventMeta(event, now = new Date(), dayLabelOverride = null) {
  const start = new Date(event.startTime);
  const time = localTime(start);
  const dayOffset = dayDifference(start, now);
  const dayLabel = dayLabelOverride ?? (dayOffset === 0 ? "Hoje"
    : dayOffset < 0 ? "Ontem"
    : dayOffset === 1 ? "Amanhã"
    : new Intl.DateTimeFormat("pt-BR", {
        timeZone: TIMEZONE, day: "2-digit", month: "2-digit"
      }).format(start));
  const isLive = event.status === "live";
  const sport = sportLabel(event.sport);
  const competition = event.competition?.name ?? "Competição";
  const competitionStage = event.competition?.stage || event.competition?.round || null;
  const isFriendly = /amistoso|friendly/i.test(competition) ||
    /amistoso|friendly/i.test(competitionStage ?? "");
  // O subtítulo do catálogo mostra campeonato e fase/rodada.
  // A descrição mantém a identificação original do esporte e da competição.
  const subtitleLine = isFriendly
    ? `${sport} • Amistoso`
    : competitionStage ? `${competition} • ${competitionStage}` : competition;
  const sportCompetitionLine = `${sport} • ${competition}`;
  const channels = (event.channels ?? []).map((channel) => channel.name).filter(Boolean);
  const channelLine = channels.length ? `📺 ${channels.join(" e ")}` : null;
  const stadiumLine = event.stadium ? `🏟️ ${event.stadium}` : null;
  const statusLine = isLive
    ? "🔴 Ao Vivo Agora!"
    : `⏳ Começa ${dayLabel.toLowerCase()} às ${time}`;
  const description = [
    `⚽ ${sportCompetitionLine}`,
    `🕒 ${time} ${dayLabel}`,
    stadiumLine,
    statusLine,
    channelLine
  ].filter(Boolean).join("\n") + "\n\nAbra o jogo para escolher entre os canais que transmitem.";

  return {
    id: BASE_ID + event.id,
    type: "channel",
    name: event.title,
    ...(event.homeTeam?.logo ? { poster: event.homeTeam.logo } : {}),
    posterShape: "landscape",
    description,
    releaseInfo: `${time} • ${dayLabel.toUpperCase()}`,
    status: isLive ? "Jogo em andamento" : "Começará em breve...",
    genres: [subtitleLine]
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
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function main() {
  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const now = new Date();
  const groups = classifyEvents(feed.events ?? [], now);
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
  const writeEventMetas = async (events, dayLabel = null) => {
    const metas = events.map((event) => eventMeta(event, now, dayLabel));
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index];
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
    return metas;
  };

  // Mantém também o catálogo agregado legado sincronizado com a mesma
  // formatação usada em Hoje, Amanhã e Ao vivo.
  const allEvents = [...(feed.events ?? [])].sort(
    (a, b) => Date.parse(a.startTime) - Date.parse(b.startTime)
  );
  const allMetas = await writeEventMetas(allEvents);
  await writeJson("addon/catalog/channel/events.json", { metas: allMetas });

  for (const catalog of catalogs) {
    const dayLabel = catalog.key === "today" ? "Hoje"
      : catalog.key === "tomorrow" ? "Amanhã" : null;
    const metas = catalog.key === "live"
      ? allMetas.filter((meta) => groups.live.some((event) => BASE_ID + event.id === meta.id))
      : await writeEventMetas(catalog.events, dayLabel);
    await writeJson(`addon/catalog/channel/${catalog.id}.json`, { metas });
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
