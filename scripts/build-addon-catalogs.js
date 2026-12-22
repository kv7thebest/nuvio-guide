import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { renderMatchCard } from "./render-match-card.js";
import {
  formatChannelList,
  localizeStadium,
  localizeCompetition,
  localizeTeamName,
  normalizeChannelName
} from "./pt-br-localizations.js";
import { mergeRetainedChannelEvents } from "./retained-channel-events.js";
import { getChannelIds } from "./channel-mappings.js";
import { getStreamsForEvent } from "./stream-mappings.js";
import providerChannelMappings from "../data/provider-channel-mappings.json" with { type: "json" };
import { createReiDosCanaisIndex, refreshReiDosCanaisCatalog, toReiDosCanaisMetadata } from "./integrations/reidoscanais-adapter.js";
import { normalizeChannelName as normalizeExternalChannelName } from "../worker/utils/normalize-channel.js";

function sanitizeChannelDisplayText(value) {
  return typeof value === "string" ? value.replace(/[▲-◁]/g, "").replace(/[ \t]{2,}/g, " ").trim() : "";
}

const TIMEZONE = "America/Sao_Paulo";
const BASE_ID = "nuvio-guide-";
const CHANNEL_ADDON_DISPLAY_NAME = "Fenix TV";
const POSTER_BASE_URL = "https://raw.githubusercontent.com/kv7thebest/nuvio-guide/main/addon/posters";
const POSTER_CACHE_VERSION = "9";
const LOGO_DIR = "assets/team-logos";
const DEFAULT_LOGO = "assets/team-logos/default.webp";
const PRELIVE_WINDOW_MS = 15 * 60 * 1000;
const REGULAR_MATCH_DURATION_MS = (1 * 60 + 55) * 60 * 1000;
const KNOCKOUT_MATCH_DURATION_MS = (2 * 60 + 45) * 60 * 1000;
const MATCH_END_GRACE_MS = 15 * 60 * 1000;
const CATALOG_DEFINITIONS = [
  { key: "live", id: "live", name: "Ao Vivo Agora!" },
  { key: "today", id: "today", name: "Jogos de Hoje" },
  { key: "tomorrow", id: "tomorrow", name: "Jogos de Amanhã" }
];
const BASE_MANIFEST = {
  id: "br.kv7thebest.nuvio-guide",
  version: "0.3.0",
  name: "Nuvio Guide",
  description: "Guia esportivo com agenda, partidas, metadados e opções de transmissão.",
  resources: ["catalog", "meta", "stream"],
  types: ["channel"],
  idPrefixes: [BASE_ID],
  logo: "https://raw.githubusercontent.com/kv7thebest/nuvio-guide/main/assets/logo.png"
};

const TEAM_INITIAL_FIXES = new Map([
  ["como", "Como"]
]);

function formatTeamDisplayName(value) {
  const cleaned = sanitizeChannelDisplayText(String(value ?? "").replace(/\s+/g, " ").trim());
  if (!cleaned) return "";
  const exactFix = TEAM_INITIAL_FIXES.get(cleaned.toLocaleLowerCase("pt-BR"));
  if (exactFix) return exactFix;
  return cleaned.charAt(0).toLocaleUpperCase("pt-BR") + cleaned.slice(1);
}

function hasCustomLocalLogo(logoValue) {
  if (!logoValue || typeof logoValue !== "string") return false;
  const normalized = path.posix.normalize(logoValue.replace(/\\/g, "/"));
  if (!normalized.startsWith(`${LOGO_DIR}/`) || normalized === DEFAULT_LOGO) {
    return false;
  }
  return existsSync(path.resolve(normalized));
}

function resolveTeamDisplayLogo(team) {
  if (hasCustomLocalLogo(team?.logo)) {
    return path.posix.normalize(team.logo.replace(/\\/g, "/"));
  }
  return DEFAULT_LOGO;
}

function normalizeEventDisplay(event) {
  const localizedComp = localizeCompetition(event.competition);
  const visibleChannels = Array.isArray(event.channels) ? event.channels.map((channel) => {
    const name = typeof channel === "string" ? channel : channel?.name ?? channel?.title ?? "";
    const cleanName = sanitizeChannelDisplayText(normalizeChannelName(name));
    return typeof channel === "string" ? cleanName : { ...channel, name: cleanName };
  }) : event.channels;
  const rawHome = event.homeTeam?.rawName || event.homeTeam?.name || "";
  const rawAway = event.awayTeam?.rawName || event.awayTeam?.name || "";
  const localizedHome = localizeTeamName(rawHome) || event.homeTeam?.name || "";
  const localizedAway = localizeTeamName(rawAway) || event.awayTeam?.name || "";
  const homeName = formatTeamDisplayName(localizedHome);
  const awayName = formatTeamDisplayName(localizedAway);
  return { ...event, title: sanitizeChannelDisplayText(homeName && awayName ? `${homeName} x ${awayName}` : event.title),
    competition: localizedComp, channels: visibleChannels,
    homeTeam: event.homeTeam ? { ...event.homeTeam, name: homeName, logo: resolveTeamDisplayLogo(event.homeTeam) } : event.homeTeam,
    awayTeam: event.awayTeam ? { ...event.awayTeam, name: awayName, logo: resolveTeamDisplayLogo(event.awayTeam) } : event.awayTeam };
}

function localDate(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isKnockoutMatch(event) {
  const context = [
    event.competition?.name,
    event.competition?.stage,
    event.competition?.round
  ].filter(Boolean).join(" ");

  if (/\b(?:amistoso|friendly|rodada|grupo|group|1[ºo]?\s*jogo|jogo\s*de\s*ida|1st\s*leg|first\s*leg|apertura|clausura)\b/i.test(context)) {
    return false;
  }

  return /\b(?:final|semifinal|semi-final|quartas?|oitavas?|round of 16|quarter[- ]finals?|semi[- ]finals?|knockout|play-?offs?|3rd place|third place|disputa do terceiro lugar|2[ºo]?\s*jogo|jogo\s*de\s*volta|2nd\s*leg|second\s*leg|jogo\s*[úu]nico|single[- ]leg)\b/i.test(context);
}

function hasExpiredByEstimatedEnd(event, now) {
  if (event.status === "finished") return true;
  if (event.missingFromLiveSince) {
    const missingSinceMs = Date.parse(event.missingFromLiveSince);
    if (Number.isFinite(missingSinceMs) && (now.getTime() - missingSinceMs) >= MATCH_END_GRACE_MS) {
      return true;
    }
  }
  const kickoff = Date.parse(event.startTime);
  if (!Number.isFinite(kickoff)) return true;
  const estimatedDuration = isKnockoutMatch(event)
    ? KNOCKOUT_MATCH_DURATION_MS
    : REGULAR_MATCH_DURATION_MS;
  return now.getTime() > kickoff + estimatedDuration + MATCH_END_GRACE_MS;
}

function isWithinLiveWindow(event, now) {
  if (["finished", "cancelled", "postponed", "suspended"].includes(event.status)) return false;
  const kickoff = Date.parse(event.startTime);
  if (!Number.isFinite(kickoff)) return false;

  if (hasExpiredByEstimatedEnd(event, now)) return false;
  const delta = kickoff - now.getTime();
  if (!["live", "scheduled"].includes(event.status)) return false;
  return delta <= PRELIVE_WINDOW_MS;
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


function eventMeta(rawEvent, now = new Date(), dayLabelOverride = null, reiDosCanaisIndex = null) {
  const event = normalizeEventDisplay(rawEvent);
  const start = new Date(event.startTime);
  const time = localTime(start);
  const dayOffset = dayDifference(start, now);
  const isLive = event.status === "live";
  const isPostponed = event.status === "postponed";
  const isSuspended = event.status === "suspended";
  const crossedMidnightWhileLive = isLive && dayOffset < 0;
  const dayLabel = dayLabelOverride ?? (crossedMidnightWhileLive ? "Ontem"
    : dayOffset === 0 ? "Hoje"
    : dayOffset < 0 ? "Ontem"
    : dayOffset === 1 ? "Amanhã"
    : new Intl.DateTimeFormat("pt-BR", {
        timeZone: TIMEZONE, day: "2-digit", month: "2-digit"
      }).format(start));
  const sport = sportLabel(event.sport);
  const competition = event.competition?.name ?? "Competição";
  const competitionStage = event.competition?.stage || event.competition?.round || null;
  const isFriendly = /amistoso|friendly/i.test(competition) ||
    /amistoso|friendly/i.test(competitionStage ?? "");
  const subtitleLine = isFriendly
    ? `${sport} • Amistoso`
    : competitionStage ? `${competition} • ${competitionStage}` : competition;
  const sportCompetitionLine = `${sport} • ${competition}`;
  const channelNames = sanitizeChannelDisplayText(formatChannelList(event.channels));
  const channelLine = channelNames ? `📺 ${channelNames}` : null;
  const localizedStadium = localizeStadium(event.stadium);
  const stadiumLine = localizedStadium ? `🏟️ ${localizedStadium}` : null;
  const awaitingStart = event.status === "scheduled" && start.getTime() <= now.getTime();
  const statusLine = isPostponed
    ? "⚠️ Partida adiada"
    : isSuspended ? "⚠️ Partida suspensa"
    : isLive ? "🔴 Ao Vivo Agora!"
    : awaitingStart ? "⏳ Aguardando início"
    : `⏳ Começa ${dayLabel.toLowerCase()} às ${time}`;
  const description = sanitizeChannelDisplayText([
    `⚽ ${sportCompetitionLine}`,
    `🕒 ${time} • ${dayLabel}`,
    stadiumLine,
    statusLine,
    channelLine
  ].filter(Boolean).join("\n"));
  const posterUrl = `${POSTER_BASE_URL}/${encodeURIComponent(event.id)}.jpg?v=${POSTER_CACHE_VERSION}`;

  const links = [
    ...(event.channels ?? []).map((channel) => {
      const channelName = sanitizeChannelDisplayText(
        typeof channel === "string" ? channel : channel?.name ?? channel?.title ?? ""
      );
      const ids = getChannelIds(channelName);
      const normalizedName = normalizeChannelName(channelName);
      const providerMappings = Object.fromEntries(Object.entries(providerChannelMappings.providers ?? {}).filter(([providerId]) => providerId !== "fenix-tv")
        .map(([providerId, snapshot]) => [providerId, snapshot?.channels?.[normalizedName] ?? []])
        .filter(([, entries]) => Array.isArray(entries) && entries.length > 0));
      const snapshotFields = Object.keys(providerMappings).length ? { providerMappings } : {};
      const externalRecord = reiDosCanaisIndex?.get(normalizeExternalChannelName(channelName));
      const externalFields = externalRecord
        ? { reiDosCanais: toReiDosCanaisMetadata(externalRecord, now.getTime() / 1000) }
        : {};
      return ids.length
        ? { name: channelName + " (" + CHANNEL_ADDON_DISPLAY_NAME + ")", category: "addon-channel", ids, ...snapshotFields, ...externalFields }
        : { name: channelName, category: "channel", ...snapshotFields, ...externalFields };
    }),
  ];

  return {
    id: BASE_ID + event.id,
    type: "channel",
    name: event.title,
    poster: posterUrl,
    background: posterUrl,
    posterShape: "landscape",
    description,
    releaseInfo: `${time} • ${dayLabel}`,
    status: isPostponed ? "Partida adiada"
      : isSuspended ? "Partida suspensa"
      : isLive ? "Jogo em andamento" : awaitingStart ? "Aguardando início"
      : dayOffset === 1 ? `Começará amanhã às ${time}`
      : "Começará em breve...",
    genres: [subtitleLine],
    links,
  };
}

function classifyEvents(events, now = new Date()) {
  const today = localDate(now);
  const tomorrowDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const tomorrow = localDate(tomorrowDate);
  const live = [];
  const todayUpcoming = [];
  const tomorrowEvents = [];

  for (const originalEvent of events) {
    if (["finished", "cancelled"].includes(originalEvent.status)) continue;
    const isDisrupted = ["postponed", "suspended"].includes(originalEvent.status);
    // Keep uncertain/late fixtures visible in today's catalog. Estimated duration
    // is used by isWithinLiveWindow to avoid stale live promotion, not deletion.
    const start = Date.parse(originalEvent.startTime);
    if (!Number.isFinite(start)) continue;
    const date = localDate(new Date(start));

    if (isDisrupted && date === today) {
      todayUpcoming.push(originalEvent);
    } else if (isWithinLiveWindow(originalEvent, now)) {
      const liveEvent = originalEvent.status === "live"
        ? originalEvent
        : { ...originalEvent, status: "live" };
      live.push(liveEvent);
    } else if (["scheduled", "live"].includes(originalEvent.status) && date === today) {
      todayUpcoming.push({
        ...originalEvent,
        status: "scheduled",
        listedInLiveBucket: false
      });
    } else if (["scheduled", "live"].includes(originalEvent.status) && date === tomorrow) {
      tomorrowEvents.push({
        ...originalEvent,
        status: "scheduled",
        listedInLiveBucket: false
      });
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
  // Optional catalog/EPG enrichment. This snapshot is isolated from stream generation.
  const reiSnapshotPath = "data/reidoscanais-catalog.json";
  let previousReiSnapshot = null;
  try {
    previousReiSnapshot = JSON.parse(await fs.readFile(reiSnapshotPath, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const previousReiRecords = Array.isArray(previousReiSnapshot?.channels) ? previousReiSnapshot.channels : [];
  const reiRefresh = await refreshReiDosCanaisCatalog({
    url: process.env.REI_DOS_CANAIS_API_URL,
    allowedHosts: process.env.REI_DOS_CANAIS_ALLOWED_HOSTS,
    previousRecords: previousReiRecords
  });
  const reiRecords = reiRefresh.records;
  const reiSnapshot = {
    schemaVersion: 1,
    source: "rei-dos-canais",
    updatedAt: reiRefresh.updated ? now.toISOString() : (previousReiSnapshot?.updatedAt ?? null),
    channels: reiRecords
  };
  if (reiRecords.length) {
    await writeJson(reiSnapshotPath, reiSnapshot);
    await writeJson("addon/catalog/channel/reidoscanais.json", {
      source: "rei-dos-canais", updatedAt: reiSnapshot.updatedAt, channels: reiRecords
    });
  }
  const reiDosCanaisIndex = createReiDosCanaisIndex(reiRecords);

  await fs.mkdir("addon/posters", { recursive: true });
  const retainedPath = "data/retained-channel-events.json";
  let previousRetainedEvents = [];
  try {
    const retainedData = JSON.parse(await fs.readFile(retainedPath, "utf8"));
    previousRetainedEvents = Array.isArray(retainedData.events) ? retainedData.events : [];
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const retainedChannelEvents = mergeRetainedChannelEvents(previousRetainedEvents, feed.events ?? [])
    .map((event) => normalizeEventDisplay(event))
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));

  for (const event of retainedChannelEvents) {
    event.channels = (event.channels ?? []).map((channel) => {
      const rawName = typeof channel === "string" ? channel : channel?.name ?? channel?.title ?? "";
      const name = sanitizeChannelDisplayText(normalizeChannelName(rawName));
      return typeof channel === "string" ? name : { ...channel, name };
    }).filter((channel) => typeof channel === "string" ? Boolean(channel) : Boolean(channel.name));
  }

  const retainedJson = JSON.stringify({ schemaVersion: 1, events: retainedChannelEvents }, null, 2) + "\n";
  let previousRetainedJson = "";
  try {
    previousRetainedJson = await fs.readFile(retainedPath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (retainedJson !== previousRetainedJson) {
    await fs.mkdir(path.dirname(retainedPath), { recursive: true });
    await fs.writeFile(retainedPath, retainedJson);
  }

  const retainedById = new Map(retainedChannelEvents.map((event) => [event.id, event]));
  const allEvents = [...groups.live, ...groups.today, ...groups.tomorrow]
    .map((event) => normalizeEventDisplay(event))
    .map((event) => {
      const retained = retainedById.get(event.id);
      return retained ? { ...event, channels: retained.channels } : event;
    })
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const activeEventIds = new Set(allEvents.map((event) => event.id));

  const activePosterNames = new Set(allEvents.map((event) => `${event.id}.jpg`));
  for (const file of await fs.readdir("addon/posters")) {
    if (file.endsWith(".jpg") && !activePosterNames.has(file)) await fs.rm(`addon/posters/${file}`);
  }
  for (const event of allEvents) {
    await renderMatchCard(event, now, `addon/posters/${event.id}.jpg`);
  }

  const catalogs = CATALOG_DEFINITIONS.map((catalog) => ({
    ...catalog,
    events: groups[catalog.key]
  }));

  const manifest = {
    ...BASE_MANIFEST,
    resources: [...BASE_MANIFEST.resources],
    catalogs: catalogs.map(({ id, name }) => ({
      type: "channel", id, name, extra: []
    }))
  };
  await writeJson("addon/manifest.json", manifest);

  let metaCount = 0;
  const metaDirectory = "addon/meta/channel";
  await fs.mkdir(metaDirectory, { recursive: true });

  const allMetas = [];
  for (const event of allEvents) {
    const meta = eventMeta(event, now, null, reiDosCanaisIndex);
    allMetas.push(meta);
    await writeJson(path.join(metaDirectory, `${meta.id}.json`), { meta });
    metaCount += 1;
  }

  for (const event of retainedChannelEvents) {
    if (activeEventIds.has(event.id)) continue;
    const meta = eventMeta(event, now, null, reiDosCanaisIndex);
    const metaPath = path.join(metaDirectory, `${meta.id}.json`);
    await writeJson(metaPath, { meta });
    metaCount += 1;
  }

  const streamDirectory = "addon/stream/channel";
  await fs.mkdir(streamDirectory, { recursive: true });
  const streamMetaIds = new Set();
  for (const event of allEvents) {
    const metaId = BASE_ID + event.id;
    streamMetaIds.add(metaId);
    await writeJson(path.join(streamDirectory, `${metaId}.json`), { streams: getStreamsForEvent(event) });
  }
  for (const event of retainedChannelEvents) {
    if (activeEventIds.has(event.id)) continue;
    const metaId = BASE_ID + event.id;
    streamMetaIds.add(metaId);
    await writeJson(path.join(streamDirectory, `${metaId}.json`), { streams: getStreamsForEvent(event) });
  }
  // Keep a valid stream response beside every retained meta file, including legacy metas
  // that are no longer present in the current retained-event dataset.
  for (const file of await fs.readdir(metaDirectory)) {
    if (!file.endsWith(".json")) continue;
    const metaId = file.slice(0, -5);
    if (streamMetaIds.has(metaId)) continue;
    await writeJson(path.join(streamDirectory, `${metaId}.json`), { streams: [] });
    streamMetaIds.add(metaId);
  }
  for (const file of await fs.readdir(streamDirectory)) {
    if (!file.endsWith(".json")) continue;
    if (!streamMetaIds.has(file.slice(0, -5))) await fs.rm(path.join(streamDirectory, file));
  }

  await writeJson("addon/catalog/channel/events.json", { metas: allMetas });

  for (const catalog of catalogs) {
    const catalogIds = new Set(catalog.events.map((event) => BASE_ID + event.id));
    const metas = allMetas.filter((meta) => catalogIds.has(meta.id));
    await writeJson(`addon/catalog/channel/${catalog.id}.json`, { metas });
  }

  console.log(JSON.stringify({
    manifestCatalogs: manifest.catalogs.map((catalog) => catalog.name),
    live: groups.live.length,
    today: groups.today.length,
    tomorrow: groups.tomorrow.length,
    metaCount,
  }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

export { classifyEvents, eventMeta, CATALOG_DEFINITIONS };
