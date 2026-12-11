import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { renderMatchCard } from "./render-match-card.js";
import {
  formatChannelList,
  localizeStadium,
  localizeCompetition,
  localizeTeamName,
  resolveChannelNamesWithCache
} from "./pt-br-localizations.js";
import {
  buildRemoteStreamsMapForEvents,
  isPendingChannelName,
  loadTvAddonMappings,
  loadTvAddonPriority,
  resolveEventStreams
} from "./tv-addon-resolver.js";
import {
  mergeRetainedChannelEvents,
  mergeRetainedStreams,
  sortRetainedStreamsByAddonPriority
} from "./retained-channel-endpoints.js";

const TIMEZONE = "America/Sao_Paulo";
const BASE_ID = "nuvio-guide-";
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
  version: "0.1.0",
  name: "Nuvio Guide",
  description: "Guia de partidas e organização das fontes disponíveis nos seus addons instalados.",
  // Nuvio brands stream groups using the manifest of the addon it queried.
  // Aggregated streams therefore belong to this single Guide addon.
  resources: ["catalog", "meta", "stream"],
  types: ["channel"],
  idPrefixes: [BASE_ID],
  logo: "https://raw.githubusercontent.com/kv7thebest/nuvio-guide/main/assets/logo.png"
};

const TEAM_INITIAL_FIXES = new Map([
  ["como", "Como"]
]);

function stripForbiddenGlyphs(value) {
  if (typeof value !== "string") return value;
  return value.replace(/[\u25B2\u25B3\u25B4\u25B5\u25B6\u25B7\u25BC\u25BD\u25BE\u25BF\u25C0\u25C1]/g, "").replace(/[ \t]{2,}/g, " ").trim();
}

function sanitizeStreamRecord(stream) {
  if (!stream || typeof stream !== "object") return stream;
  return {
    ...stream,
    ...(typeof stream.name === "string" ? { name: stripForbiddenGlyphs(stream.name) } : {}),
    ...(typeof stream.title === "string" ? { title: stripForbiddenGlyphs(stream.title) } : {}),
    ...(typeof stream.description === "string" ? { description: stripForbiddenGlyphs(stream.description) } : {})
  };
}

function formatTeamDisplayName(value) {
  const cleaned = String(value ?? "").replace(/\s+/g, " ").trim();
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

function normalizeEventDisplay(event, mappings) {
  const localizedComp = localizeCompetition(event.competition);
  const visibleChannels = Array.isArray(event.channels)
    ? event.channels.filter((channel) => {
        const name = typeof channel === "string" ? channel : channel?.name ?? channel?.title ?? "";
        return !isPendingChannelName(name, mappings);
      })
    : event.channels;
  const rawHome = event.homeTeam?.rawName || event.homeTeam?.name || "";
  const rawAway = event.awayTeam?.rawName || event.awayTeam?.name || "";
  const localizedHome = localizeTeamName(rawHome) || event.homeTeam?.name || "";
  const localizedAway = localizeTeamName(rawAway) || event.awayTeam?.name || "";
  const homeName = formatTeamDisplayName(localizedHome);
  const awayName = formatTeamDisplayName(localizedAway);

  return {
    ...event,
    title: homeName && awayName ? `${homeName} x ${awayName}` : event.title,
    competition: localizedComp,
    channels: visibleChannels,
    homeTeam: event.homeTeam
      ? { ...event.homeTeam, name: homeName, logo: resolveTeamDisplayLogo(event.homeTeam) }
      : event.homeTeam,
    awayTeam: event.awayTeam
      ? { ...event.awayTeam, name: awayName, logo: resolveTeamDisplayLogo(event.awayTeam) }
      : event.awayTeam
  };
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
  // Bound both sides of the live interval. A stale "live" flag cannot keep a
  // fixture from 17:00 in Ao Vivo Agora! at 09:00, nor survive after full time.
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

function eventMeta(rawEvent, now = new Date(), dayLabelOverride = null) {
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
  const channelNames = formatChannelList(event.channels);
  const channelLine = channelNames ? `📺 ${channelNames}` : null;
  const localizedStadium = localizeStadium(event.stadium);
  const stadiumLine = localizedStadium ? `🏟️ ${localizedStadium}` : null;
  const awaitingStart = event.status === "scheduled" &&
    event.statusSource === "espn" && start.getTime() <= now.getTime();
  const statusLine = isPostponed
    ? "⚠️ Partida adiada"
    : isSuspended ? "⚠️ Partida suspensa"
    : isLive ? "🔴 Ao Vivo Agora!"
    : awaitingStart ? "⏳ Aguardando início"
    : `⏳ Começa ${dayLabel.toLowerCase()} às ${time}`;
  const description = [
    `⚽ ${sportCompetitionLine}`,
    `🕒 ${time} • ${dayLabel}`,
    stadiumLine,
    statusLine,
    channelLine
  ].filter(Boolean).join("\n") + "\n\nAbra o jogo para escolher entre os canais que transmitem.";
  const posterUrl = `${POSTER_BASE_URL}/${encodeURIComponent(event.id)}.jpg?v=${POSTER_CACHE_VERSION}`;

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

  for (const originalEvent of events) {
    if (["finished", "cancelled"].includes(originalEvent.status)) continue;
    const isDisrupted = ["postponed", "suspended"].includes(originalEvent.status);
    if (!isDisrupted && hasExpiredByEstimatedEnd(originalEvent, now)) continue;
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

function serializeAddonStream(stream) {
  const behaviorHints = {
    ...(stream.behaviorHints ?? {}),
    bingeGroup: `${stream.addonId}:${stripForbiddenGlyphs(stream.channelName)}`
  };
  const cleanName = stripForbiddenGlyphs(stream.name);
  const cleanTitle = stripForbiddenGlyphs(stream.title);
  if (stream.addonId === "guirepotv") {
    // Keep the complete Stremio playback descriptor for GuiRepo, including
    // HLS proxy headers, sources, infoHash/fileIdx and provider-specific hints.
    const internalFields = new Set([
      "id", "addonId", "addonName", "manifestUrl", "sourceChannel",
      "rawSourceChannel", "channelName", "channelVariantName", "qualityRank", "eventTitle"
    ]);
    const upstream = Object.fromEntries(Object.entries(stream).filter(([key]) => !internalFields.has(key)));
    return sanitizeStreamRecord({ ...upstream, name: cleanName, title: cleanTitle, behaviorHints });
  }
  return sanitizeStreamRecord({
    name: cleanName,
    title: cleanTitle,
    ...(stream.url ? { url: stream.url } : {}),
    ...(stream.ytId ? { ytId: stream.ytId } : {}),
    ...(stream.externalUrl ? { externalUrl: stream.externalUrl } : {}),
    behaviorHints
  });
}

export function buildAddonStreamsPayload(event, mappings, remoteStreamsByAddon) {
  const resolved = resolveEventStreams(event, { mappings, remoteStreamsByAddon });
  return {
    hasStreams: resolved.hasStreams,
    streams: resolved.streams.map((stream) => serializeAddonStream(sanitizeStreamRecord(stream)))
  };
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function writeRefreshedStreamFile(file, refreshedStreams) {
  if (!Array.isArray(refreshedStreams) || refreshedStreams.length === 0) return false;

  let previousStreams = [];
  try {
    const previousPayload = JSON.parse(await fs.readFile(file, "utf8"));
    previousStreams = Array.isArray(previousPayload.streams)
      ? previousPayload.streams.map(sanitizeStreamRecord)
      : [];
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const sanitizedRefreshed = refreshedStreams.map(sanitizeStreamRecord);
  const mergedStreams = mergeRetainedStreams(previousStreams, sanitizedRefreshed);
  const streams = sortRetainedStreamsByAddonPriority(mergedStreams, loadTvAddonPriority())
    .map(sanitizeStreamRecord);
  await writeJson(file, { streams });
  return streams.length > 0;
}

async function prunePendingStreamsFromFile(file, mappings) {
  let previousStreams = [];
  try {
    const previousPayload = JSON.parse(await fs.readFile(file, "utf8"));
    previousStreams = Array.isArray(previousPayload.streams) ? previousPayload.streams : [];
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }

  const filtered = previousStreams
    .map(sanitizeStreamRecord)
    .filter((stream) => {
      const group = String(stream?.behaviorHints?.bingeGroup ?? "");
      const channel = group.includes(":") ? group.slice(group.indexOf(":") + 1) : "";
      return !isPendingChannelName(channel, mappings);
    });
  if (filtered.length === previousStreams.length) return;
  if (filtered.length > 0) {
    await writeJson(file, { streams: filtered });
  } else {
    await fs.rm(file, { force: true });
  }
}

async function main() {
  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const mappings = loadTvAddonMappings();
  const now = new Date();
  const groups = classifyEvents(feed.events ?? [], now);
  await fs.mkdir("addon/posters", { recursive: true });

  // Persist channel-bearing event identities separately from catalog visibility.
  // Finished/expired matches disappear from catalogs, but their stream endpoints
  // remain addressable and are refreshed from provider addons on every 15-minute run.
  const retainedPath = "data/retained-channel-endpoints.json";
  let previousRetainedEvents = [];
  try {
    const retainedData = JSON.parse(await fs.readFile(retainedPath, "utf8"));
    previousRetainedEvents = Array.isArray(retainedData.events) ? retainedData.events : [];
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const retainedChannelEvents = mergeRetainedChannelEvents(previousRetainedEvents, feed.events ?? [])
    .map((event) => normalizeEventDisplay(event, mappings))
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));

  for (const event of retainedChannelEvents) {
    const resolvedNames = await resolveChannelNamesWithCache(event.channels ?? []);
    event.channels = resolvedNames.map((name) => ({ name }));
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
  const currentEvents = [...groups.live, ...groups.today, ...groups.tomorrow]
    .map((event) => normalizeEventDisplay(event, mappings))
    .map((event) => {
      const retained = retainedById.get(event.id);
      return retained ? { ...event, channels: retained.channels } : event;
    })
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const allEvents = currentEvents;
  const activeEventIds = new Set(allEvents.map((event) => event.id));

  // Refresh every retained event's channel URLs, including events no longer listed
  // in any catalog. This keeps provider-issued URLs current without an artificial TTL.
  const remoteStreamsByAddon = await buildRemoteStreamsMapForEvents(retainedChannelEvents, { mappings });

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
    resources: [...(BASE_MANIFEST.resources ?? [])],
    catalogs: catalogs.map(({ id, name }) => ({
      type: "channel", id, name, extra: []
    }))
  };
  await writeJson("addon/manifest.json", manifest);


  let metaCount = 0;
  let streamCount = 0;
  let playableStreamCount = 0;
  const streamDirectory = "addon/stream/channel";
  await fs.mkdir(streamDirectory, { recursive: true });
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

      const resolvedStream = buildAddonStreamsPayload(event, mappings, remoteStreamsByAddon);
      const streamFileName = `${meta.id}.json`;
      const streamFile = path.join(streamDirectory, streamFileName);
      await prunePendingStreamsFromFile(streamFile, mappings);
      if (resolvedStream.hasStreams) {
        if (await writeRefreshedStreamFile(streamFile, resolvedStream.streams)) {
          streamCount += 1;
          const saved = JSON.parse(await fs.readFile(streamFile, "utf8")).streams;
          if (saved.some((stream) => stream.url || stream.ytId || stream.externalUrl)) {
            playableStreamCount += 1;
          }
        }
      }
      // If a provider is temporarily unavailable, keep the last valid stream file.

      metaCount += 1;
    }
    return metas;
  };

  const allMetas = await writeEventMetas(allEvents);

  // Keep metadata endpoints for archived matches. Refresh their channel links,
  // but preserve their last descriptive snapshot and never erase an existing stream
  // file when a provider temporarily returns no playable source.
  const metaDirectory = "addon/meta/channel";
  await fs.mkdir(metaDirectory, { recursive: true });
  for (const event of retainedChannelEvents) {
    if (activeEventIds.has(event.id)) continue;

    const meta = eventMeta(event, now);
    const links = (event.channels ?? []).map((channel) => ({
      name: channel.name,
      category: "channel"
    }));
    const metaPath = path.join(metaDirectory, `${meta.id}.json`);
    let existingMeta = null;
    try {
      existingMeta = JSON.parse(await fs.readFile(metaPath, "utf8"));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const metaPayload = existingMeta?.meta
      ? { ...existingMeta, meta: { ...existingMeta.meta, links } }
      : { meta: { ...meta, links } };
    await writeJson(metaPath, metaPayload);

    const resolvedStream = buildAddonStreamsPayload(event, mappings, remoteStreamsByAddon);
    const streamFile = path.join(streamDirectory, `${meta.id}.json`);
    await prunePendingStreamsFromFile(streamFile, mappings);
    if (resolvedStream.hasStreams) {
      if (await writeRefreshedStreamFile(streamFile, resolvedStream.streams)) {
        streamCount += 1;
        const saved = JSON.parse(await fs.readFile(streamFile, "utf8")).streams;
        if (saved.some((stream) => stream.url || stream.ytId || stream.externalUrl)) {
          playableStreamCount += 1;
        }
      }
    }
    metaCount += 1;
  }

  // Deliberately do not prune addon/meta/channel or addon/stream/channel:
  // catalog membership is not the lifetime of an already-issued playback endpoint.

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
    streamCount,
    playableStreamCount
  }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

export { classifyEvents, eventMeta, CATALOG_DEFINITIONS };
