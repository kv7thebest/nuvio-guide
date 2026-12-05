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
    if
