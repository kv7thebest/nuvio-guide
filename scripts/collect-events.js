import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { verifyMatchStatuses } from "./verify-match-status.js";
import { translateNamesWithCache } from "./ai-name-translator.js";

const BASE_URL = "https://www.futebolnatv.com.br";
const TIMEZONE = "America/Sao_Paulo";
const PRELIVE_LIVE_WINDOW_MS = 15 * 60 * 1000;
const MAX_LIVE_DURATION_MS = 4 * 60 * 60 * 1000;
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

const MONTHS_PT = {
  janeiro: "01", fevereiro: "02", marco: "03", março: "03",
  abril: "04", maio: "05", junho: "06", julho: "07",
  agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12"
};

function localDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function dateForBucket(bucket, now = new Date()) {
  const p = localDateParts(now);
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

function extractTeamNames(node, $) {
  const names = [];
  const add = (value) => {
    const name = clean(value);
    if (name.length > 1 && !names.some((item) => item.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"))) names.push(name);
  };
  node.find(".m-team, [data-team-name]").each((_, element) => {
    const team = $(element);
    add(team.attr("data-team-name"));
    add(team.find("img[alt]").first().attr("alt"));
    add(team.find(".m-name, [class*='team-name']").first().text());
  });
  if (names.length < 2) node.find("img[alt]").each((_, image) => add($(image).attr("alt")));
  if (names.length < 2) node.find(".m-name, [class*='team-name']").each((_, element) => add($(element).text()));
  return names.slice(0, 2).map((name) => ({ name }));
}

function findMatchCandidates($) {
  const candidates = [];
  $("article.match, article, li, [class*='match'], [class*='game'], [class*='event'], [class*='jogo'], div").each((_, element) => {
    const node = $(element);
    const text = clean(node.text());
    if (!/\b\d{1,2}:\d{2}(?!\d)/.test(text)) return;
    const teams = extractTeamNames(node, $);
    if (teams.length < 2) return;
    const parent = node.children();
    if (parent.length && parent.toArray().some((child) => {
      const childNode = $(child);
      return /\b\d{1,2}:\d{2}(?!\d)/.test(clean(childNode.text())) &&
        extractTeamNames(childNode, $).length >= 2;
    })) return;
    candidates.push({ node, text, teams });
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

function isWithinLiveStatusWindow(startTime, nowMs = Date.now()) {
  const kickoff = Date.parse(startTime);
  if (!Number.isFinite(kickoff)) return false;
  const delta = kickoff - nowMs;
  return delta <= PRELIVE_LIVE_WINDOW_MS && delta >= -MAX_LIVE_DURATION_MS;
}

function classifyCardStatus(statusAttribute, text, bucket, startTime, nowMs, cardText = "") {
  const normalizedAttr = clean(statusAttribute).toLocaleLowerCase("pt-BR");
  const normalizedText = clean(text).toLocaleLowerCase("pt-BR");
  const normalizedCardText = clean(cardText).toLocaleLowerCase("pt-BR");
  const combined = `${normalizedAttr} ${normalizedText} ${normalizedCardText}`;
  const liveSignalText = `${normalizedAttr} ${normalizedText}`;

  const isFinished =
    /\b(?:finished|ended|complete|completed|ft|full[- ]?time|fim(?:\s+(?:do|de)\s+jogo)?|jogo\s+encerrado|partida\s+encerrada|encerrad[oa]s?|terminad[oa]s?)\b/i.test(combined);
  const isPostponed = /\b(?:adiad[oa]s?|postponed)\b/i.test(combined);
  const isSuspended = /\b(?:suspens[oa]s?|suspended|interrompid[oa]s?)\b/i.test(combined);
  const hasMinuteIndicator =
    /\b\d{1,3}(?:\s*\+\s*\d{1,2})?\s*['′]/.test(normalizedText);
  const hasLiveKeyword =
    /\b(?:live|in[-_ ]?progress|playing|ao\s+vivo)\b/i.test(liveSignalText);

  if (isPostponed) {
    return { status: "postponed", hasLiveIndicator: false, listedInLiveBucket: false };
  }
  if (isSuspended) {
    return { status: "suspended", hasLiveIndicator: false, listedInLiveBucket: false };
  }
  if (isFinished) {
    return { status: "finished", hasLiveIndicator: false, listedInLiveBucket: false };
  }

  const hasLiveIndicator = hasMinuteIndicator || hasLiveKeyword;
  const inLiveWindow = isWithinLiveStatusWindow(startTime, nowMs);
  // The /jogos-aovivo page is not sufficient proof by itself: it can contain
  // future fixtures. Only classify within the bounded kickoff/live window.
  const status = inLiveWindow && (hasLiveIndicator || bucket === "live") ? "live" : "scheduled";
  const listedInLiveBucket = bucket === "live" && status === "live";

  return { status, hasLiveIndicator, listedInLiveBucket };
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
    const day = dateForBucket(page.bucket, new Date(nowMs));
    const startTime = `${day}T${time[1].padStart(2, "0")}:${time[2]}:00-03:00`;
    const [homeTeam, awayTeam] = candidate.teams;
    const competition = extractCompetition($, candidate.node);
    const title = `${homeTeam.name} x ${awayTeam.name}`;
    const identityAliases = new Map([
      ["man city", "manchester city"], ["manchester city fc", "manchester city"],
      ["man utd", "manchester united"], ["man united", "manchester united"],
      ["spurs", "tottenham hotspur"], ["tottenham", "tottenham hotspur"],
      ["wolves", "wolverhampton wanderers"]
    ]);
    const identityTeam = (value) => {
      const normalized = clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase().replace(/\b(?:fc|cf|afc|sc|club)\b/g, " ")
        .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
      return (identityAliases.get(normalized) ?? normalized).replace(/\s+/g, "-");
    };
    const kickoffKey = time[1].padStart(2, "0") + time[2];
    // Include kickoff, teams and competition: incomplete day+teams keys can collapse fixtures.
    const id = [day, kickoffKey, identityTeam(homeTeam.name), "x", identityTeam(awayTeam.name), identityTeam(competition.name)]
      .filter(Boolean).join("-");

    const statusAttribute = clean(
      candidate.node.attr("data-status") ||
      candidate.node.attr("title") ||
      candidate.node.attr("aria-label") ||
      candidate.node.closest("article.match").attr("data-status") ||
      candidate.node.closest("article.match").attr("title") ||
      candidate.node.closest("article.match").attr("aria-label")
    );
    const leftColumnText = clean(
      article.find(".m-time, .m-status, .match-status, [class*='minute'], [class*='status']").text()
    );
    const { status, listedInLiveBucket } = classifyCardStatus(
      statusAttribute,
      leftColumnText,
      page.bucket,
      startTime,
      nowMs,
      candidate.text
    );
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

function mergePageEvents(all, finishedIds, events, nowMs = Date.now()) {
  for (const event of events) {
    if (event.status === "finished") {
      finishedIds.add(event.id);
      all.delete(event.id);
      continue;
    }
    if (finishedIds.has(event.id)) continue;
    const previous = all.get(event.id);
    if (["postponed", "suspended"].includes(event.status)) {
      all.set(event.id, { ...previous, ...event, listedInLiveBucket: false, missingFromLiveSince: null });
      continue;
    }
    if (["postponed", "suspended"].includes(previous?.status)) {
      if (event.status === "scheduled" && event.startTime && event.startTime !== previous.startTime) {
        all.set(event.id, { ...previous, ...event, status: "scheduled", listedInLiveBucket: false, missingFromLiveSince: null });
      }
      continue;
    }
    if (!previous) {
      const incomingLiveStillValid = event.status === "live" &&
        isWithinLiveStatusWindow(event.startTime, nowMs);
      all.set(event.id, {
        ...event,
        status: event.status === "live" && !incomingLiveStillValid ? "scheduled" : event.status,
        listedInLiveBucket: incomingLiveStillValid && Boolean(event.listedInLiveBucket)
      });
      continue;
    }
    const mergedChannels = event.channels?.length ? event.channels : previous.channels;
    const mergedCompetition = (event.competition?.name && event.competition.name !== "Futebol")
      ? event.competition
      : previous.competition;
    const mergedDetailUrl = event.detailUrl || previous.detailUrl;
    const sameKickoff = !previous.startTime || !event.startTime || previous.startTime === event.startTime;
    const previousLiveStillValid = sameKickoff &&
      previous.status === "live" &&
      isWithinLiveStatusWindow(event.startTime || previous.startTime, nowMs);
    const incomingLiveStillValid = event.status === "live" &&
      isWithinLiveStatusWindow(event.startTime, nowMs);
    const keepLive = incomingLiveStillValid || previousLiveStillValid;

    all.set(event.id, {
      ...previous,
      ...event,
      status: keepLive ? "live" : event.status === "live" ? "scheduled" : event.status,
      statusSource: incomingLiveStillValid ? event.statusSource
        : previousLiveStillValid ? previous.statusSource : event.statusSource,
      listedInLiveBucket: Boolean(
        (incomingLiveStillValid && event.listedInLiveBucket) ||
        (previousLiveStillValid && previous.listedInLiveBucket)
      ),
      channels: mergedChannels,
      competition: mergedCompetition,
      detailUrl: mergedDetailUrl
    });
  }
}

function applyLiveAgoraExitGrace(all, finishedIds, previousEventsById, nowMs = Date.now()) {
  let pendingExit = 0;
  let reclassifiedAfterGrace = 0;

  for (const [id, event] of [...all.entries()]) {
    if (["postponed", "suspended"].includes(event.status)) {
      event.listedInLiveBucket = false;
      event.missingFromLiveSince = null;
      continue;
    }
    const prev = previousEventsById.get(id);
    const wasTrackedInLiveAgora = Boolean(
      prev?.listedInLiveBucket ||
      (prev?.status === "live" && prev?.statusSource === "futebolnatv")
    );

    if (event.status === "finished") {
      all.delete(id);
      finishedIds.add(id);
      reclassifiedAfterGrace += 1;
      continue;
    }

    // Old "live" flags cannot survive outside the kickoff/live interval.
    if (!isWithinLiveStatusWindow(event.startTime, nowMs)) {
      if (event.status === "live") event.status = "scheduled";
      event.listedInLiveBucket = false;
      event.missingFromLiveSince = null;
      continue;
    }

    if (event.listedInLiveBucket) {
      event.missingFromLiveSince = null;
      continue;
    }

    if (!wasTrackedInLiveAgora) continue;

    if (!isWithinLiveStatusWindow(event.startTime, nowMs)) {
      event.status = "scheduled";
      event.missingFromLiveSince = null;
      continue;
    }

    const firstMissingAt = Number.isFinite(Date.parse(prev?.missingFromLiveSince ?? ""))
      ? Date.parse(prev.missingFromLiveSince)
      : nowMs;

    if (nowMs - firstMissingAt >= LIVE_EXIT_GRACE_MS) {
      // Leaving the live page is not proof that the fixture itself is finished.
      event.status = "scheduled";
      event.listedInLiveBucket = false;
      event.missingFromLiveSince = null;
      removedAfterGrace += 1;
    } else {
      event.status = "live";
      event.statusSource = "futebolnatv";
      event.missingFromLiveSince = new Date(firstMissingAt).toISOString();
      pendingExit += 1;
    }
  }

  return { pendingExit, reclassifiedAfterGrace };
}

function extractRescheduledStartTime(text, fallbackStartTime) {
  const cleaned = clean(text);
  const timeMatch = cleaned.match(/\b([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
  if (!timeMatch) return null;

  const hh = timeMatch[1].padStart(2, "0");
  const mm = timeMatch[2];
  const baseDate = Number.isFinite(Date.parse(fallbackStartTime))
    ? new Date(Date.parse(fallbackStartTime))
    : new Date();
  const baseParts = localDateParts(baseDate);
  let dateStr = `${baseParts.year}-${baseParts.month}-${baseParts.day}`;

  const namedDateMatch = cleaned.match(/\b([0-3]?\d)\s+de\s+([a-zçãõéíóú]+)(?:\s+de\s+(\d{4}))?/i);
  if (namedDateMatch) {
    const dayNum = namedDateMatch[1].padStart(2, "0");
    const monthKey = namedDateMatch[2]
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const monthNum = MONTHS_PT[monthKey];
    const yearNum = namedDateMatch[3] || baseParts.year;
    if (monthNum) {
      dateStr = `${yearNum}-${monthNum}-${dayNum}`;
    }
  } else {
    const slashDateMatch = cleaned.match(/\b([0-3]?\d)\/([01]?\d)(?:\/(\d{2,4}))?\b/);
    if (slashDateMatch) {
      const dayNum = slashDateMatch[1].padStart(2, "0");
      const monthNum = slashDateMatch[2].padStart(2, "0");
      const rawYear = slashDateMatch[3];
      const yearNum = rawYear
        ? (rawYear.length === 2 ? `20${rawYear}` : rawYear)
        : baseParts.year;
      dateStr = `${yearNum}-${monthNum}-${dayNum}`;
    }
  }

  return `${dateStr}T${hh}:${mm}:00-03:00`;
}

function extractDetailMatchState(html, currentStartTime) {
  const $ = cheerio.load(html);
  const headerArea = clean(
    $("#fntv-match, .match-header, .m-detail, main, body").first().text()
  );
  const lower = headerArea.toLocaleLowerCase("pt-BR");

  const isPostponed = /\b(?:adiad[oa]s?|postponed)\b/i.test(lower);
  const isSuspended = /\b(?:suspens[oa]s?|suspended|interrompid[oa]s?)\b/i.test(lower);
  const isFinished =
    /\b(?:fim\s+de\s+jogo|fim\s+do\s+jogo|jogo\s+encerrado|partida\s+encerrada|encerrad[oa]|finished|ended)\b/i.test(lower);
  const hasLiveMinute = /\b\d{1,3}(?:\s*\+\s*\d{1,2})?\s*['′]/.test(lower);

  if (isPostponed) {
    const rescheduledStart = extractRescheduledStartTime(headerArea, currentStartTime);
    return { state: "postponed", rescheduledStartTime: rescheduledStart };
  }
  if (isSuspended) {
    const rescheduledStart = extractRescheduledStartTime(headerArea, currentStartTime);
    return { state: "suspended", rescheduledStartTime: rescheduledStart };
  }
  if (isFinished) {
    return { state: "finished", rescheduledStartTime: null };
  }
  if (hasLiveMinute) {
    return { state: "live", rescheduledStartTime: null };
  }
  return { state: null, rescheduledStartTime: null };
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

    if (["finished", "cancelled"].includes(status)) {
      events.delete(id);
      finishedIds.add(id);
      removed += 1;
      continue;
    }

    if (["live", "scheduled", "suspended", "postponed"].includes(status)) {
      if (event.status === "live" && status === "scheduled") continue;
      event.status = status;
      event.statusSource = "espn";
      if (["postponed", "suspended"].includes(status)) event.listedInLiveBucket = false;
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

  const now = Date.now();
  const detailTargets = [...all.values()].filter((event) => {
    if (!event.detailUrl) return false;
    const delta = Date.parse(event.startTime) - now;
    return Number.isFinite(delta) && delta >= -4 * 60 * 60 * 1000 &&
      (event.status === "live" || ["postponed", "suspended"].includes(event.status) || delta <= 6 * 60 * 60 * 1000);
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
      const detailState = extractDetailMatchState(detailHtml, event.startTime);
      if (detailState.state === "postponed" || detailState.state === "suspended") {
        event.status = detailState.state;
        event.statusSource = "futebolnatv";
        event.listedInLiveBucket = false;
        event.missingFromLiveSince = null;
        if (detailState.rescheduledStartTime) {
          event.startTime = detailState.rescheduledStartTime;
        }
      } else if (detailState.state === "finished") {
        event.status = "finished";
        event.statusSource = "futebolnatv";
        event.listedInLiveBucket = false;
      } else if (detailState.state === "live") {
        if (!["postponed", "suspended"].includes(event.status) &&
            isWithinLiveStatusWindow(event.startTime, nowMs)) {
          event.status = "live";
          event.statusSource = "futebolnatv";
          event.listedInLiveBucket = true;
          event.missingFromLiveSince = null;
        } else if (!["postponed", "suspended"].includes(event.status)) {
          event.status = "scheduled";
          event.listedInLiveBucket = false;
          event.missingFromLiveSince = null;
        }
      } else if (["postponed", "suspended"].includes(event.status) && detailState.rescheduledStartTime) {
        event.startTime = detailState.rescheduledStartTime;
        event.status = "scheduled";
        event.statusSource = "futebolnatv";
        event.listedInLiveBucket = false;
        event.missingFromLiveSince = null;
      }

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

  const liveAgoraExitResult = applyLiveAgoraExitGrace(all, finishedIds, previousEventsById, nowMs);
  console.log(
    `Saída da aba Agora: aguardando 15 min em ${liveAgoraExitResult.pendingExit} jogo(s); reclassificados como agendados após 15 min: ${liveAgoraExitResult.reclassifiedAfterGrace}`
  );

  const externalStatuses = await verifyMatchStatuses([...all.values()]);
  const secondaryStatusResult = applySecondaryStatuses(all, finishedIds, externalStatuses);
  console.log(
    `Status consultados na ESPN: ${externalStatuses.size}; atualizações complementares: ${secondaryStatusResult.updated}; partidas encerradas/removidas: ${secondaryStatusResult.removed}`
  );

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
