import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { verifyMatchStatuses } from "./verify-match-status.js";
import { translateNamesWithCache } from "./ai-name-translator.js";

const BASE_URL = "https://www.futebolnatv.com.br";
const TIMEZONE = "America/Sao_Paulo";
const PRELIVE_LIVE_WINDOW_MS = 15 * 60 * 1000;
const LIVE_EXIT_GRACE_MS = 15 * 60 * 1000;
const PAGES = [
  { path: "/jogos-aovivo", bucket: "live" },
  { path: "/jogos-hoje", bucket: "today" },
  { path: "/jogos-amanha", bucket: "tomorrow" }
];

const CHANNEL_HINTS = [
  "PREMIERE", "GLOBO", "SPORTV", "SporTV", "ESPN", "DISNEY+", "CAZÉTV",
  "CAZETV", "RECORD", "SBT", "BAND", "BANDSPORTS", "TNT", "MAX",
  "YOUTUBE", "APPLE TV", "PRIME VIDEO", "PARAMOUNT+", "DAZN", "GOAT",
  "GE TV", "XSPORTS", "SPORTYNET", "TV CULTURA", "FIFA+"
];

function localDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function dateForBucket(bucket) {
  const p = localDateParts();
  const date = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + (bucket === "tomorrow" ? 1 : 0)));
  return date.toISOString().slice(0, 10);
}

function clean(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function extractChannels(text) {
  const upper = clean(text).toLocaleUpperCase("pt-BR");
  return [...new Set(CHANNEL_HINTS.filter((name) => upper.includes(name.toLocaleUpperCase("pt-BR"))))]
    .map((name) => ({ name }));
}

function findMatchCandidates($) {
  const candidates = [];
  $("article, li, [class*='match'], [class*='game'], [class*='event'], [class*='jogo'], div").each((_, element) => {
    const node = $(element);
    const text = clean(node.text());
    if (!/\b\d{1,2}:\d{2}(?!\d)/.test(text)) return;
    const teams = node.find("img[alt]").toArray()
      .map((img) => ({ name: clean($(img).attr("alt")) }))
      .filter((team) => team.name && team.name.length > 1)
      .filter((team, index, all) => all.findIndex((other) => other.name === team.name) === index);
    if (teams.length < 2) return;
    const parent = node.children();
    if (parent.length && parent.toArray().some((child) => {
      const childNode = $(child);
      return /\b\d{1,2}:\d{2}(?!\d)/.test(clean(childNode.text())) && childNode.find("img[alt]").length >= 2;
    })) return;
    candidates.push({ node, text, teams: teams.slice(0, 2) });
  });
  return candidates;
}

function extractCompetition($, node) {
  const article = node.closest("article.match");
  const headerText = clean(article.find(".m-head p").first().text());
  const headerMatch = headerText.match(/^(.+?)\s*[-–—]\s*(Rodada\s+\d+|Oitavas[^,]*|Quartas[^,]*|Semifinal|Final|3rd\s+place|Third\s+place|Disputa do terceiro lugar|Apertura|Clausura|Friendly[^,]*)$/i);
  if (headerMatch) {
    const suffix = clean(headerMatch[2]);
    return {
      name: clean(headerMatch[1]),
      stage: /rodada|friendly/i.test(suffix) ? null : suffix,
      round: /rodada/i.test(suffix) ? suffix.replace(/\s+/g, " ") : null
    };
  }
  const leagueName = clean(article.closest("section.league").find(".league-head a span span").first().text());
  if (leagueName) return { name: leagueName, stage: null, round: null };

  let current = node;
  for (let depth = 0; depth < 7 && current.length; depth += 1, current = current.parent()) {
    const text = clean(current.text());
    const match = text.match(/([A-ZÀ-Ú][^\n]{2,90}?)\s*[-–—]\s*(Rodada\s+\d+|Oitavas[^,]*|Quartas[^,]*|Semifinal|Final|Apertura|Clausura|Friendly[^,]*)/i);
    if (match) {
      const suffix = match[2];
      return { name: clean(match[1]), stage: /rodada/i.test(suffix) ? null : clean(suffix), round: /rodada/i.test(suffix) ? clean(suffix) : null };
    }
    const heading = current.prevAll("h1,h2,h3,h4").first().text();
    if (heading) return { name: clean(heading), stage: null, round: null };
  }
  return { name: "Futebol", stage: null, round: null };
}

function isNearOrPastKickoff(startTime, nowMs = Date.now()) {
  const kickoff = Date.parse(startTime);
  if (!Number.isFinite(kickoff)) return false;
  return (kickoff - nowMs) <= PRELIVE_LIVE_WINDOW_MS;
}

function parsePage(html, page, nowMs = Date.now()) {
  const $ = cheerio.load(html);
  const events = [];
  for (const candidate of findMatchCandidates($)) {
    const time = candidate.text.match(/\b(\d{1,2}):(\d{2})(?!\d)/);
    if (!time) continue;
    const detailLinkSelector = "a.m-link[href], a[href*='/aovivo/'], a[href*='/jogo/'], a[href*='/partida/']";
    const slugifyTeam = (value) => clean(value)
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const teamPairSlug = `${slugifyTeam(candidate.teams[0].name)}-x-${slugifyTeam(candidate.teams[1].name)}`;
    let matchContainer = candidate.node;
    while (matchContainer.length) {
      const hasTeams = matchContainer.find("img[alt]").length >= 2;
      const hasDetailLink = matchContainer.is(detailLinkSelector) ||
        matchContainer.find(detailLinkSelector).length > 0;
      if (hasTeams && hasDetailLink) break;
      matchContainer = matchContainer.parent();
    }
    const matchingDetailLink = $("a[href*='/aovivo/'], a[href*='/jogo/'], a[href*='/partida/']")
      .toArray()
      .find((anchor) => slugifyTeam($(anchor).attr("href") || "").includes(teamPairSlug));
    const localDetailLink = matchContainer.length
      ? (matchContainer.is(detailLinkSelector) ? matchContainer : matchContainer.find(detailLinkSelector).first())
      : candidate.node.closest("article.match").find(detailLinkSelector).first();
    const detailPath = localDetailLink.length
      ? localDetailLink.attr("href")
      : (matchingDetailLink ? $(matchingDetailLink).attr("href") : null);
    const article = matchContainer.length ? matchContainer : candidate.node.closest("article.match");
    const listingChannelNames = article.find(".m-channels span").toArray()
      .map((span) => clean($(span).text()))
      .filter(Boolean);
    const channels = listingChannelNames.length
      ? [...new Set(listingChannelNames)].map((name) => ({ name }))
      : extractChannels(candidate.text);
    const day = dateForBucket(page.bucket);
    const startTime = `${day}T${time[1].padStart(2, "0")}:${time[2]}:00-03:00`;
    const [homeTeam, awayTeam] = candidate.teams;
    const competition = extractCompetition($, candidate.node);
    const title = `${homeTeam.name} x ${awayTeam.name}`;
    const id = [day, homeTeam.name, awayTeam.name].join("-")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const statusAttribute = clean(
      candidate.node.attr("data-status") ||
      candidate.node.closest("article.match").attr("data-status")
    ).toLocaleLowerCase("pt-BR");
    const statusText = `${statusAttribute} ${candidate.text}`.toLocaleLowerCase("pt-BR");
    const isFinished = /\b(?:finished|ended|complete|completed|fim|encerrado)\b/i.test(statusText);
    const isPostponed = /\b(?:adiad[oa]s?|postponed)\b/i.test(statusText);
    const isSuspended = /\b(?:suspens[oa]s?|suspended|interrompid[oa]s?)\b/i.test(statusText);
    const hasLiveIndicator = /\b(?:live|in[-_ ]?progress|playing|ao vivo)\b/i.test(statusText) ||
      /\b\d{1,3}\s*['′]\s*\d{1,2}:\d{2}(?!\d)/.test(candidate.text) ||
      /\b\d{1,3}\s*['′]/.test(candidate.text);
    const inLiveWindow = isNearOrPastKickoff(startTime, nowMs);
    const listedInLiveBucket = page.bucket === "live" && (hasLiveIndicator || inLiveWindow);
    const isLive = hasLiveIndicator || listedInLiveBucket;
    const status = isFinished ? "finished"
      : isPostponed ? "postponed"
      : isSuspended ? "suspended"
      : isLive ? "live" : "scheduled";
    events.push({
      id, sport: "football", title,
      homeTeam: { name: homeTeam.name, logo: null },
      awayTeam: { name: awayTeam.name, logo: null },
      startTime, status, statusSource: "futebolnatv",
      listedInLiveBucket,
      competition, channels, detailUrl: absoluteUrl(detailPath)
    });
  }
  return events;
}

function mergePageEvents(all, finishedIds, events) {
  for (const event of events) {
    if (event.status === "finished") {
      finishedIds.add(event.id);
      all.delete(event.id);
      continue;
    }
    if (finishedIds.has(event.id)) continue;
    const previous = all.get(event.id);
    if (["postponed", "suspended"].includes(event.status)) {
      all.set(event.id, event);
      continue;
    }
    if (["postponed", "suspended"].includes(previous?.status)) continue;
    if (!previous) {
      all.set(event.id, event);
      continue;
    }
    const mergedChannels = event.channels?.length ? event.channels : previous.channels;
    const mergedCompetition = (event.competition?.name && event.competition.name !== "Futebol")
      ? event.competition
      : previous.competition;
    const mergedDetailUrl = event.detailUrl || previous.detailUrl;
    const mergedListedInLiveBucket = Boolean(previous.listedInLiveBucket || event.listedInLiveBucket);
    if (event.status === "live") {
      all.set(event.id, {
        ...previous,
        ...event,
        listedInLiveBucket: mergedListedInLiveBucket,
        channels: mergedChannels,
        competition: mergedCompetition,
        detailUrl: mergedDetailUrl
      });
    } else {
      all.set(event.id, {
        ...previous,
        listedInLiveBucket: mergedListedInLiveBucket,
        channels: mergedChannels,
        competition: mergedCompetition,
        detailUrl: mergedDetailUrl
      });
    }
  }
}
function applyLiveAgoraExitGrace(all, finishedIds, previousEventsById, nowMs = Date.now()) {
  let pendingExit = 0;
  let removedAfterGrace = 0;

  for (const [id, event] of [...all.entries()]) {
    if (["postponed", "suspended"].includes(event.status)) continue;
    const prev = previousEventsById.get(id);
    const wasTrackedInLiveAgora = Boolean(
      prev?.listedInLiveBucket ||
      (prev?.status === "live" && prev?.statusSource === "futebolnatv")
    );

    if (event.listedInLiveBucket) {
      event.missingFromLiveSince = null;
      continue;
    }

    if (!wasTrackedInLiveAgora) continue;

    if (!isNearOrPastKickoff(event.startTime, nowMs)) {
      event.status = "scheduled";
      event.missingFromLiveSince = null;
      continue;
    }

    const firstMissingAt = Number.isFinite(Date.parse(prev?.missingFromLiveSince ?? ""))
      ? Date.parse(prev.missingFromLiveSince)
      : nowMs;

    if (nowMs - firstMissingAt >= LIVE_EXIT_GRACE_MS) {
      all.delete(id);
      finishedIds.add(id);
      removedAfterGrace += 1;
    } else {
      event.status = "live";
      event.statusSource = "futebolnatv";
      event.missingFromLiveSince = new Date(firstMissingAt).toISOString();
      pendingExit += 1;
    }
  }

  return { pendingExit, removedAfterGrace };
}

function absoluteUrl(value) {
  if (!value) return null;
  try { return new URL(value, BASE_URL).href; } catch { return null; }
}

async function fetchPage(page) {
  const url = new URL(page.path, BASE_URL);
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const requestUrl = new URL(url);
      requestUrl.searchParams.set("_", `${Date.now()}-${attempt}`);
      const response = await fetch(requestUrl, {
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; NuvioGuide/0.1; +https://github.com/kv7thebest/nuvio-guide)",
          "accept-language": "pt-BR,pt;q=0.9",
          "cache-control": "no-cache",
          "pragma": "no-cache"
        },
        cache: "no-store",
        signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} ao acessar ${url}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }
  throw new Error(`Falha após 3 tentativas ao acessar ${url}: ${lastError?.message ?? "erro desconhecido"}`);
}

function inspectArticleCards(html) {
  const $ = cheerio.load(html);
  return $("article.match").toArray().slice(0, 5).map((element) => {
    const card = $(element);
    return {
      status: card.attr("data-status") ?? null,
      text: clean(card.text()).slice(0, 220),
      teams: card.find("img[alt]").toArray().map((img) => clean($(img).attr("alt"))).filter(Boolean),
      time: clean(card.find(".m-time").first().text()),
      html: card.html()?.slice(0, 1600) ?? ""
    };
  });
}

function inspectMatchLinks(html) {
  const $ = cheerio.load(html);
  return findMatchCandidates($).slice(0, 3).map((candidate) => {
    const chain = [];
    let current = candidate.node;
    for (let depth = 0; depth < 5 && current.length; depth += 1, current = current.parent()) {
      const element = current.get(0);
      chain.push({
        tag: element?.tagName,
        attributes: element?.attribs ?? {},
        links: current.find("a[href]").toArray().slice(0, 8).map((a) => ({
          text: clean($(a).text()).slice(0, 100),
          href: $(a).attr("href")
        })),
        html: current.html()?.slice(0, 1200) ?? ""
      });
    }
    return { teams: candidate.teams.map((team) => team.name), chain };
  });
}

function findBroadcastHeading($) {
  return $("body *").filter((_, element) =>
    /Canais de transmissão do jogo ao vivo pela/i.test(clean($(element).text()))
  ).toArray()
    .sort((a, b) => clean($(a).text()).length - clean($(b).text()).length)[0] || null;
}

function inspectDetailChannelStructure(html) {
  const $ = cheerio.load(html);
  const marker = findBroadcastHeading($);
  if (!marker) {
    const bodyText = clean($("body").text());
    return {
      markerFound: false,
      title: clean($("title").text()),
      keywordContexts: ["Onde assistir", "Canais", "Transmissão"].map((word) => {
        const index = bodyText.toLocaleLowerCase("pt-BR").indexOf(word.toLocaleLowerCase("pt-BR"));
        return { word, context: index >= 0 ? bodyText.slice(Math.max(0, index - 250), index + 900) : null };
      })
    };
  }

  const ancestors = [];
  let current = $(marker);
  for (let depth = 0; depth < 5 && current.length; depth += 1, current = current.parent()) {
    ancestors.push({
      tag: current.get(0)?.tagName,
      class: current.attr("class") || "",
      text: clean(current.text()).slice(0, 1200),
      links: current.find("a").toArray().slice(0, 20).map((a) => clean($(a).text())).filter(Boolean),
      html: current.html()?.slice(0, 3500) || ""
    });
  }
  return { markerFound: true, heading: clean($(marker).text()), ancestors };
}

function extractDetailChannels(html) {
  const $ = cheerio.load(html);
  const panel = $("#tabpanel-onde-assistir");
  if (!panel.length) return [];

  const names = panel.find('a[href^="/canal/"]').toArray()
    .map((anchor) => clean($(anchor).text()))
    .filter((name) => name && name.length <= 80);

  return [...new Set(names)].map((name) => ({ name }));
}

function extractDetailStadium(html) {
  const $ = cheerio.load(html);
  const isReferee = (value) => /^Árbitro\s*:/i.test(clean(value));
  const isValidVenue = (value) => {
    const text = clean(value);
    return Boolean(text) &&
      text.length <= 90 &&
      !isReferee(text) &&
      !/escalações|escalacoes|perto do início|perto do inicio|line[- ]?ups?|onde assistir|transmissão|transmissao|canais?\s*:/i.test(text) &&
      !/estatísticas|estatisticas|não disponíveis|nao disponiveis|sem informações|sem informacoes|aguardando/i.test(text) &&
      !/^(?:informações|informacoes|resumo|detalhes)$/i.test(text);
  };
  const isDateTime = (value) =>
    /\b\d{1,2}:\d{2}(?!\d)/.test(clean(value)) &&
    (/[0-3]?\d\s+de\s+\w+/i.test(clean(value)) ||
      /\b(?:segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo)(?:-feira)?\b/i.test(clean(value)) ||
      /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/.test(clean(value)));

  const summary = $('[data-part="tabpanel-resumo"]');
  if (summary.length) {
    const rows = summary.find("dl dd").toArray()
      .map((node) => clean($(node).text())).filter(Boolean);
    const dateIndex = rows.findIndex(isDateTime);
    if (dateIndex >= 0) {
      const venue = rows.slice(dateIndex + 1).find(isValidVenue);
      if (venue) return clean(venue);
    }
  }

  const bodyText = clean($("body").text());
  const labeled = bodyText.match(/((?:Estádio|Estadio)\s*:?[ ]*[^,]+?)(?=\s*,|\s+em\s+|\s+Árbitro:|\s+Arbitro:|$)/i);
  if (labeled) {
    const candidate = clean(labeled[1].replace(/:\s*/, " "));
    if (isValidVenue(candidate)) return candidate;
  }

  const heading = $("body *").filter((_, element) =>
    clean($(element).text()) === "Informações"
  ).first();
  if (heading.length) {
    let section = heading;
    for (let depth = 0; depth < 7 && section.length; depth += 1, section = section.parent()) {
      const rows = section.find("*").toArray()
        .filter((element) => $(element).children().length === 0)
        .map((element) => clean($(element).text()))
        .filter(Boolean);
      const dateIndex = rows.findIndex(isDateTime);
      if (dateIndex < 0) continue;
      const venue = rows.slice(dateIndex + 1).find((row) =>
        isValidVenue(row) &&
        !/^(?:Informações|Informacoes|Brasileirão|Campeonato|Rodada\s+\d+)/i.test(row)
      );
      if (venue) return clean(venue.replace(/^(?:Estádio|Estadio)\s*:?\s*/i, ""));
    }
  }
  return null;
      }
    async function fetchDetailSummary(detailUrl, detailHtml) {
  const $ = cheerio.load(detailHtml);
  const detailsPath = $("#fntv-match").attr("data-details");
  if (!detailsPath) return null;
  const response = await fetch(new URL(detailsPath, detailUrl), {
    headers: {
      "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
      "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "pt-BR,pt;q=0.9",
      "referer": detailUrl
    },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ao carregar Resumo de ${detailUrl}`);
  return response.text();
}

async function mapWithConcurrency(items, limit, mapper) {
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
}

function normalizeTeamLogoKey(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\s+/g, " ");
}

function applyCachedTeamLogos(events, cache) {
  let applied = 0;
  for (const event of events) {
    for (const side of ["homeTeam", "awayTeam"]) {
      const team = event[side];
      if (!team?.name) continue;
      const entry = cache?.teams?.[normalizeTeamLogoKey(team.name)];
      const logoPath = entry?.logoPath;
      if (!logoPath || !logoPath.startsWith("assets/team-logos/")) continue;
      team.logo = logoPath;
      applied += 1;
    }
  }
  return applied;
}

async function applyLocalizedNames(events) {
  const entries = [];
  for (const event of events) {
    if (event.homeTeam?.name) entries.push({ category: "team", value: event.homeTeam.name });
    if (event.awayTeam?.name) entries.push({ category: "team", value: event.awayTeam.name });
    if (event.stadium) entries.push({ category: "stadium", value: event.stadium });
    if (event.competition?.name) entries.push({ category: "competition", value: event.competition.name });
  }

  const map = await translateNamesWithCache(entries);
  for (const event of events) {
    if (event.homeTeam?.name) {
      const key = `team:${String(event.homeTeam.name).trim().replace(/\s+/g, " ").toLowerCase()}`;
      if (map.has(key)) event.homeTeam.name = map.get(key);
    }
    if (event.awayTeam?.name) {
      const key = `team:${String(event.awayTeam.name).trim().replace(/\s+/g, " ").toLowerCase()}`;
      if (map.has(key)) event.awayTeam.name = map.get(key);
    }
    if (event.homeTeam?.name && event.awayTeam?.name) {
      event.title = `${event.homeTeam.name} x ${event.awayTeam.name}`;
    }
    if (event.stadium) {
      const key = `stadium:${String(event.stadium).trim().replace(/\s+/g, " ").toLowerCase()}`;
      if (map.has(key)) event.stadium = map.get(key);
    }
    if (event.competition?.name) {
      const key = `competition:${String(event.competition.name).trim().replace(/\s+/g, " ").toLowerCase()}`;
      if (map.has(key)) event.competition.name = map.get(key);
    }
  }
}

function applySecondaryStatuses(events, finishedIds, externalStatuses) {
  let updated = 0;
  let removed = 0;

  for (const [id, status] of externalStatuses) {
    const event = events.get(id);
    if (!event) continue;
    if (["postponed", "suspended"].includes(event.status)) continue;
    if (event.missingFromLiveSince) continue;

    if (["finished", "cancelled", "postponed"].includes(status)) {
      events.delete(id);
      finishedIds.add(id);
      removed += 1;
      continue;
    }

    if (event.status !== "scheduled") continue;

    if (["live", "scheduled", "suspended"].includes(status)) {
      event.status = status;
      event.statusSource = "espn";
      updated += 1;
    }
  }

  return { updated, removed };
}

async function loadPreviousEventsById() {
  const map = new Map();
  try {
    const previousFeed = JSON.parse(await fs.readFile(path.resolve("data/events.json"), "utf8"));
    for (const item of previousFeed.events ?? []) {
      if (item?.id) map.set(item.id, item);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return map;
}

async function main() {
  const all = new Map();
  const finishedIds = new Set();
  const previousEventsById = await loadPreviousEventsById();
  const nowMs = Date.now();
  const diagnostics = [];
  let detailPagesFetched = 0;
  let detailPagesFailed = 0;
  let detailChannelsExtracted = 0;
  let detailChannelTotal = 0;
  const detailChannelSamples = [];
  const detailChannelDiagnostics = [];

  const pageResults = await Promise.all(PAGES.map(async (page) => {
    try {
      const html = await fetchPage(page);
      const parsed = parsePage(html, page, nowMs);
      return {
        page,
        parsed,
        diagnostic: {
          page: page.path,
          bytes: Buffer.byteLength(html),
          extracted: parsed.length,
          matchLinkSamples: page.bucket === "tomorrow" || page.bucket === "live" ? inspectMatchLinks(html) : undefined,
          liveCardSamples: page.bucket === "live" ? inspectArticleCards(html) : undefined
        }
      };
    } catch (error) {
      return { page, parsed: [], diagnostic: { page: page.path, error: error.message } };
    }
  }));

  for (const result of pageResults) {
    diagnostics.push(result.diagnostic);
    mergePageEvents(all, finishedIds, result.parsed);
  }

  const liveAgoraExitResult = applyLiveAgoraExitGrace(all, finishedIds, previousEventsById, nowMs);
  console.log(
    `Saída da aba Agora: aguardando 15 min em ${liveAgoraExitResult.pendingExit} jogo(s); removidos após 15 min: ${liveAgoraExitResult.removedAfterGrace}`
  );

  const externalStatuses = await verifyMatchStatuses([...all.values()]);
  const secondaryStatusResult = applySecondaryStatuses(all, finishedIds, externalStatuses);
  console.log(
    `Status consultados na ESPN: ${externalStatuses.size}; atualizações complementares: ${secondaryStatusResult.updated}; partidas encerradas/removidas: ${secondaryStatusResult.removed}`
  );

  const now = Date.now();
  const detailTargets = [...all.values()].filter((event) => {
    if (!event.detailUrl) return false;
    const delta = Date.parse(event.startTime) - now;
    return Number.isFinite(delta) && delta >= -4 * 60 * 60 * 1000 &&
      (event.status === "live" || delta <= 6 * 60 * 60 * 1000);
  });

  await mapWithConcurrency(detailTargets, 8, async (event) => {
    try {
      const detailResponse = await fetch(event.detailUrl, {
        headers: {
          "user-agent": "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)",
          "accept-language": "pt-BR,pt;q=0.9"
        },
        signal: AbortSignal.timeout(12000)
      });
      if (!detailResponse.ok) throw new Error(`HTTP ${detailResponse.status} ao acessar detalhe ${event.detailUrl}`);
      const detailHtml = await detailResponse.text();
      const detailChannels = extractDetailChannels(detailHtml);
      let stadium = extractDetailStadium(detailHtml);
      try {
        const summaryHtml = await fetchDetailSummary(event.detailUrl, detailHtml);
        if (summaryHtml) stadium = extractDetailStadium(summaryHtml) || stadium;
      } catch (summaryError) {
        console.warn(`Não foi possível carregar Resumo de ${event.title}: ${summaryError.message}`);
      }
      if (stadium) event.stadium = stadium;
      detailPagesFetched += 1;
      if (detailChannelDiagnostics.length < 2 && event.channels.length > 0) {
        detailChannelDiagnostics.push({
          event: event.title,
          detailUrl: event.detailUrl,
          listingChannels: event.channels.map((channel) => channel.name),
          structure: inspectDetailChannelStructure(detailHtml)
        });
      }
      if (detailChannels.length) {
        detailChannelsExtracted += 1;
        detailChannelTotal += detailChannels.length;
        event.channels = detailChannels;
      }
      if (detailChannelSamples.length < 5) {
        detailChannelSamples.push({
          event: event.title,
          detailUrl: event.detailUrl,
          channels: detailChannels.map((channel) => channel.name)
        });
      }
    } catch (error) {
      detailPagesFailed += 1;
      console.warn(`Não foi possível enriquecer ${event.title}: ${error.message}`);
    }
  });

  for (const event of all.values()) delete event.detailUrl;

  await applyLocalizedNames([...all.values()]);

  let cachedLogosApplied = 0;
  try {
    const logoCache = JSON.parse(await fs.readFile("data/team-logos.json", "utf8"));
    const events = [...all.values()];
    for (const event of events) {
      for (const side of ["homeTeam", "awayTeam"]) {
        const team = event[side];
        if (!team?.name) continue;
        const key = normalizeTeamLogoKey(team.name);
        const logoPath = logoCache.teams?.[key]?.logoPath;
        if (!logoPath || !logoPath.startsWith("assets/team-logos/")) continue;
        try {
          await fs.access(path.resolve(logoPath));
          team.logo = logoPath;
          cachedLogosApplied += 1;
        } catch {
          console.warn(`Escudo em cache não encontrado para "${team.name}": ${logoPath}`);
        }
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    console.warn("Cache local de escudos ainda não existe; mantendo as imagens de origem.");
  }

  const failedPages = diagnostics.filter((item) => item.error);
  if (failedPages.length) {
    throw new Error(`Falha ao consultar páginas do Futebol na TV; feed anterior preservado. Diagnóstico: ${JSON.stringify(failedPages)}`);
  }

  if (all.size === 0) {
    throw new Error(`Nenhum evento extraído. Feed anterior será preservado. Diagnóstico: ${JSON.stringify(diagnostics)}`);
  }

  const feed = {
    schemaVersion: "1.0",
    generatedAt: new Date().toISOString(),
    timezone: TIMEZONE,
    events: [...all.values()].sort((a, b) => a.startTime.localeCompare(b.startTime))
  };
  const output = path.resolve("data/events.json");
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, `${JSON.stringify(feed, null, 2)}\n`);
  console.log(JSON.stringify({ output, total: feed.events.length, cachedLogosApplied, detailPagesFetched, detailPagesFailed, detailChannelsExtracted, detailChannelTotal, detailChannelSamples, detailChannelDiagnostics, diagnostics }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

export { parsePage, extractDetailStadium, mergePageEvents, applyCachedTeamLogos, applySecondaryStatuses, applyLiveAgoraExitGrace };
