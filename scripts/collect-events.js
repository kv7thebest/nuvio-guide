import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";

const BASE_URL = "https://www.futebolnatv.com.br";
const TIMEZONE = "America/Sao_Paulo";
const PAGES = [
  { path: "/jogos-aovivo", bucket: "live" },
  { path: "/jogos-hoje", bucket: "today" },
  { path: "/jogos-amanha", bucket: "tomorrow" }
];

const CHANNEL_HINTS = [
  "PREMIERE", "GLOBO", "SPORTV", "ESPN", "DISNEY+", "CAZÉTV", "CAZETV",
  "RECORD", "SBT", "BANDSPORTS", "BAND", "TNT", "MAX", "YOUTUBE",
  "APPLE TV", "PRIME VIDEO", "PARAMOUNT+", "DAZN", "GOAT", "GE TV",
  "XSPORTS", "SPORTYNET", "TV CULTURA", "FIFA+"
];

const STAGE_PATTERN = /(Rodada\\s+\\d+|Oitavas(?: de Final)?|Quartas(?: de Final)?|Semifinal|Final|Apertura|Clausura|Friendly International[^|]*)/i;

function localDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function dateForBucket(bucket) {
  const p = localDateParts();
  const offset = bucket === "tomorrow" ? 1 : 0;
  const date = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + offset));
  return date.toISOString().slice(0, 10);
}

function clean(value) {
  return String(value ?? "").replace(/\\s+/g, " ").trim();
}

function absoluteUrl(value) {
  if (!value) return null;
  try { return new URL(value, BASE_URL).href; } catch { return null; }
}

function teamImages($, node) {
  return node.find("img[alt]").toArray()
    .map((img) => ({
      name: clean($(img).attr("alt")),
      logo: $(img).attr("src") || $(img).attr("data-src") || $(img).attr("data-lazy-src") || null
    }))
    .filter((team) => team.name && team.name.length > 1)
    .filter((team, index, all) => all.findIndex((other) => other.name === team.name) === index);
}

function hasMatchShape($, node) {
  return /\\b\\d{1,2}:\\d{2}\\b/.test(clean(node.text())) && teamImages($, node).length >= 2;
}

function findMatchCandidates($) {
  const candidates = [];
  $("article, li, [class*='match'], [class*='game'], [class*='event'], [class*='jogo'], div").each((_, element) => {
    const node = $(element);
    if (!hasMatchShape($, node)) return;
    // Keep the deepest element that still contains a kickoff time and two team images.
    if (node.find("*").toArray().some((child) => hasMatchShape($, $(child)))) return;
    const teams = teamImages($, node).slice(0, 2);
    const text = clean(node.text());
    const time = text.match(/\\b(\\d{1,2}):(\\d{2})\\b/);
    if (time) candidates.push({ node, teams, time: time[0] });
  });
  return candidates;
}

function contextText($, node) {
  let current = node;
  let best = clean(node.text());
  // Team names/time/channels may be siblings of the tight team-and-clock element.
  for (let depth = 0; depth < 4 && current.length; depth += 1, current = current.parent()) {
    const text = clean(current.text());
    if (text.length > best.length && text.length < 1800) best = text;
    if (CHANNEL_HINTS.some((channel) => text.toLocaleUpperCase("pt-BR").includes(channel))) return text;
  }
  return best;
}

function extractChannels(text) {
  const upper = clean(text).toLocaleUpperCase("pt-BR");
  const found = [];
  for (const name of CHANNEL_HINTS) {
    if (upper.includes(name.toLocaleUpperCase("pt-BR"))) {
      const canonical = name === "CAZETV" ? "CAZÉTV" : name;
      if (!found.some((item) => item.name === canonical)) found.push({ name: canonical });
    }
  }
  return found;
}

function extractCompetition($, node, teams, context) {
  const text = clean(context);
  const stageMatch = text.match(STAGE_PATTERN);
  const teamNames = teams.map((team) => team.name);
  let name = text;
  name = name.replace(/\\b\\d{1,2}:\\d{2}\\b/g, " ");
  for (const team of teamNames) name = name.replace(new RegExp(escapeRegExp(team), "ig"), " ");
  for (const channel of CHANNEL_HINTS) name = name.replace(new RegExp(escapeRegExp(channel), "ig"), " ");
  if (stageMatch) name = name.replace(stageMatch[0], " ");
  name = clean(name.replace(/[|•·]+/g, " ").replace(/\\b(Liga|Horário)\\b/gi, " "));
  // Prefer an explicit group heading over text reconstructed from the card container.
  let current = node;
  for (let depth = 0; depth < 6 && current.length; depth += 1, current = current.parent()) {
    const heading = clean(current.prevAll("h1,h2,h3,h4").first().text());
    if (heading && heading.length < 100) return { name: heading, stage: stageMatch?.[0] ?? null, round: /^rodada/i.test(stageMatch?.[0] ?? "") ? stageMatch[0] : null };
  }
  const parts = name.split(/(?=[A-ZÀ-Ú])/).map(clean).filter((part) => part.length > 2);
  const candidate = parts.sort((a, b) => a.length - b.length)[0] || name;
  return {
    name: clean(candidate).slice(0, 100) || "Futebol",
    stage: stageMatch && !/^rodada/i.test(stageMatch[0]) ? clean(stageMatch[0]) : null,
    round: stageMatch && /^rodada/i.test(stageMatch[0]) ? clean(stageMatch[0]) : null
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");
}

function parsePage(html, page) {
  const $ = cheerio.load(html);
  const events = [];
  const seen = new Set();
  for (const candidate of findMatchCandidates($)) {
    const context = contextText($, candidate.node);
    const channels = extractChannels(context);
    const day = dateForBucket(page.bucket);
    const [hour, minute] = candidate.time.split(":");
    const startTime = `${day}T${hour.padStart(2, "0")}:${minute}:00-03:00`;
    const [homeTeam, awayTeam] = candidate.teams;
    const competition = extractCompetition($, candidate.node, candidate.teams, context);
    const title = `${homeTeam.name} x ${awayTeam.name}`;
    const id = [day, homeTeam.name, awayTeam.name].join("-")
      .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (seen.has(id)) continue;
    seen.add(id);
    events.push({
      id, sport: "football", title,
      homeTeam: { name: homeTeam.name, logo: absoluteUrl(homeTeam.logo) },
      awayTeam: { name: awayTeam.name, logo: absoluteUrl(awayTeam.logo) },
      startTime, status: page.bucket === "live" ? "live" : "scheduled",
      competition, channels
    });
  }
  return events;
}

async function fetchPage(page) {
  const url = new URL(page.path, BASE_URL);
  const response = await fetch(url, {
    headers: { "user-agent": "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)", "accept-language": "pt-BR,pt;q=0.9" },
    signal: AbortSignal.timeout(25000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ao acessar ${url}`);
  return response.text();
}

async function main() {
  const all = new Map();
  const diagnostics = [];
  for (const page of PAGES) {
    try {
      const html = await fetchPage(page);
      const parsed = parsePage(html, page);
      diagnostics.push({
        page: page.path,
        bytes: Buffer.byteLength(html),
        extracted: parsed.length,
        withChannels: parsed.filter((event) => event.channels.length > 0).length,
        missingCompetition: parsed.filter((event) => !event.competition.name || event.competition.name === "Futebol").length
      });
      for (const event of parsed) {
        const previous = all.get(event.id);
        if (!previous || event.status === "live") all.set(event.id, event);
      }
    } catch (error) {
      diagnostics.push({ page: page.path, error: error.message });
    }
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
  await fs.writeFile(output, `${JSON.stringify(feed, null, 2)}\\n`);
  console.log(JSON.stringify({ output, total: feed.events.length, diagnostics }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

export { parsePage };
