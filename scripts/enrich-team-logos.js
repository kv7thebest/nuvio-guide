import fs from "node:fs/promises";
import path from "node:path";

const API_URL = "https://v3.football.api-sports.io/teams";
const CACHE_FILE = "data/team-logos.json";
const IMAGE_DIR = "assets/team-logos";
const DAILY_REQUEST_LIMIT = 70;
const NEGATIVE_CACHE_DAYS = 30;
const MIN_REQUEST_INTERVAL_MS = 6500;

const ALIASES = new Map([
  ["atletico mg", "atletico mineiro"],
  ["atletico mineiro", "atletico mineiro"],
  ["atletico pr", "athletico paranaense"],
  ["athletico pr", "athletico paranaense"],
  ["athletico paranaense", "athletico paranaense"],
  ["red bull bragantino", "bragantino"],
  ["rb bragantino", "bragantino"],
  ["internacional", "internacional"],
  ["inter", "internacional"],
  ["man united", "manchester united"],
  ["manchester utd", "manchester united"],
  ["psg", "paris saint germain"],
  ["paris saint germain", "paris saint germain"]
]);

function normalize(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\s+/g, " ");
}

function canonical(value) {
  const key = normalize(value);
  return ALIASES.get(key) ?? key;
}

function fresh(timestamp, days) {
  return Number.isFinite(Date.parse(timestamp)) &&
    Date.now() - Date.parse(timestamp) < days * 86400000;
}

async function readCache() {
  try { return JSON.parse(await fs.readFile(CACHE_FILE, "utf8")); }
  catch { return { teams: {}, apiUsage: { date: "", count: 0 } }; }
}

async function writeCache(cache) {
  await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
  await fs.writeFile(CACHE_FILE, `${JSON.stringify(cache, null, 2)}\n`);
}

async function searchTeam(name, apiKey) {
  const url = new URL(API_URL);
  const searchName = String(name).replace(/\s*\([^)]*\)\s*/g, " ").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  url.searchParams.set("search", searchName);
  const response = await fetch(url, {
    headers: { "x-apisports-key": apiKey, "user-agent": "NuvioGuide/0.1" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`API-Football respondeu HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.errors && Object.keys(payload.errors).length) {
    throw new Error(JSON.stringify(payload.errors));
  }
  const expected = canonical(name);
  const candidates = (payload.response ?? []).filter((item) =>
    item.team?.name && item.team?.logo &&
    canonical(item.team.name) === expected
  );
  if (candidates.length !== 1) return null;
  return candidates[0].team;
}

async function cacheLogo(team) {
  const response = await fetch(team.logo, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; NuvioGuide/0.1)" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Não foi possível baixar o escudo (HTTP ${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 2_000_000) throw new Error("Imagem de escudo inválida ou muito grande");
  await fs.mkdir(IMAGE_DIR, { recursive: true });
  const imagePath = `${IMAGE_DIR}/team-${team.id}.png`;
  await fs.writeFile(imagePath, bytes);
  return imagePath;
}

async function main() {
  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const cache = await readCache();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  if (cache.apiUsage?.date !== today) cache.apiUsage = { date: today, count: 0 };
  const teams = new Map();
  for (const event of feed.events ?? []) {
    for (const side of ["homeTeam", "awayTeam"]) {
      const team = event[side];
      if (team?.name) teams.set(normalize(team.name), team.name);
    }
  }

  const apiKey = process.env.API_FOOTBALL_KEY;
  let requests = 0;
  let matched = 0;
  let unmatched = 0;
  let rateLimited = false;
  let lastRequestAt = 0;

  for (const [key, name] of teams) {
    const cached = cache.teams[key];
    if (cached?.logoPath && await fs.access(cached.logoPath).then(() => true).catch(() => false)) {
      matched++;
      continue;
    }
    if (cached?.notFound && fresh(cached.checkedAt, NEGATIVE_CACHE_DAYS)) {
      unmatched++;
      continue;
    }
    if (!apiKey || cache.apiUsage.count >= DAILY_REQUEST_LIMIT || requests >= 20) continue;

    try {
      const waitMs = Math.max(0, MIN_REQUEST_INTERVAL_MS - (Date.now() - lastRequestAt));
      if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
      lastRequestAt = Date.now();
      const team = await searchTeam(name, apiKey);
      requests++;
      cache.apiUsage.count++;
      if (!team) {
        cache.teams[key] = { notFound: true, checkedAt: now.toISOString() };
        unmatched++;
        continue;
      }
      const logoPath = await cacheLogo(team);
      cache.teams[key] = {
        teamId: team.id, teamName: team.name, logoPath,
        checkedAt: now.toISOString()
      };
      matched++;
    } catch (error) {
      console.warn(`Falha ao localizar o escudo de "${name}": ${error.message}`);
      if (/HTTP 429/.test(error.message)) {
        rateLimited = true;
        break;
      }
      // Não registrar falhas temporárias como ausência definitiva.
    }
  }

  for (const event of feed.events ?? []) {
    for (const side of ["homeTeam", "awayTeam"]) {
      const team = event[side];
      const entry = team?.name ? cache.teams[normalize(team.name)] : null;
      if (entry?.logoPath) team.logo = entry.logoPath;
    }
  }

  await fs.writeFile("data/events.json", `${JSON.stringify(feed, null, 2)}\n`);
  await writeCache(cache);
  console.log(JSON.stringify({
    uniqueTeams: teams.size, apiRequestsThisRun: requests,
    apiRequestsToday: cache.apiUsage.count, matched, unmatched,
    apiKeyConfigured: Boolean(apiKey), rateLimited
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
