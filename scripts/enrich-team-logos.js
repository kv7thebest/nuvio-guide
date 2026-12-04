import fs from "node:fs/promises";
import path from "node:path";

const API_URL = "https://v3.football.api-sports.io/teams";
const THESPORTSDB_KEYS = ["3", "123"];
const THESPORTSDB_MAX_REQUESTS_PER_RUN = 25;
const THESPORTSDB_MIN_REQUEST_INTERVAL_MS = 1800;
const CACHE_FILE = "data/team-logos.json";
const IMAGE_DIR = "assets/team-logos";
const DAILY_REQUEST_LIMIT = 70;
const MAX_REQUESTS_PER_RUN = 20;
const NEGATIVE_CACHE_DAYS = 2;
const MIN_REQUEST_INTERVAL_MS = 6500;
const MIN_LOGO_BYTES = 1500;
const MAX_LOGO_BYTES = 2_000_000;

// Escudos revisados manualmente: prioridade máxima e cache permanente no repositório.
const MANUAL_LOGO_OVERRIDES = {
  "athletico pr": {
    teamName: "Athletico Paranaense",
    url: "https://media.api-sports.io/football/teams/134.png",
    fileName: "athletico-paranaense.png"
  },
  "st louis city": {
    teamName: "St. Louis City SC",
    url: "https://media.api-sports.io/football/teams/20787.png",
    fileName: "st-louis-city.png"
  },
  "al ettifaq": {
    teamName: "Al-Ettifaq",
    url: "https://media.api-sports.io/football/teams/2934.png",
    fileName: "al-ettifaq.png"
  }
};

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
  ["paris saint germain", "paris saint germain"],
  ["al ittihad", "al ittihad"],
  ["al-ittihad", "al ittihad"],
  ["al khaleeji saihat", "al khaleej"],
  ["al khaleej saihat", "al khaleej"],
  ["al khaleej", "al khaleej"],
  ["singapura", "singapore"],
  ["bangladesh", "bangladesh"]
]);

const CLUB_STOPWORDS = new Set([
  "fc", "f", "sc", "cf", "ac", "as", "cd", "sd", "ud", "rc", "rcd", "ca",
  "ec", "se", "cr", "afc", "club", "clube", "deportivo", "atletico",
  "real", "sporting", "inter", "city", "united", "utd", "town", "rovers",
  "albion", "wanderers", "athletic", "national", "team", "selecao"
]);

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function canonical(value) {
  const key = normalize(value);
  return ALIASES.get(key) ?? key;
}

function looseCoreName(value) {
  const withoutParens = String(value ?? "").replace(/\s*\([^)]*\)\s*/g, " ");
  const tokens = normalize(withoutParens)
    .split(" ")
    .filter(Boolean)
    .filter((token) => token !== "f" && token !== "w" && token !== "women" && token !== "feminino");
  const filtered = tokens.filter((token) => !CLUB_STOPWORDS.has(token));
  return (filtered.length ? filtered : tokens).join(" ");
}

function isWomensTeamName(name) {
  return /\(\s*(f|w|women|feminino)\s*\)|\s+(f|w|women|feminino)\b/i.test(String(name ?? ""));
}

function isQualityProvider(provider) {
  return provider === "manual" || provider === "api-football" || provider === "thesportsdb";
}

function fresh(timestamp, days) {
  return Number.isFinite(Date.parse(timestamp)) &&
    Date.now() - Date.parse(timestamp) < days * 86400000;
}

async function fileExists(filePath) {
  if (!filePath) return false;
  return fs.access(filePath).then(() => true).catch(() => false);
}

async function readCache() {
  try {
    return JSON.parse(await fs.readFile(CACHE_FILE, "utf8"));
  } catch {
    return { teams: {}, apiUsage: { date: "", count: 0 } };
  }
}

async function writeCache(cache) {
  await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
  await fs.writeFile(CACHE_FILE, `${JSON.stringify(cache, null, 2)}\n`);
}

function teamLogoSlug(teamName) {
  return normalize(teamName).replace(/\s+/g, "-");
}

async function migrateExistingLogoBackup(cache) {
  let migrated = 0;
  for (const entry of Object.values(cache.teams ?? {})) {
    if (!entry?.teamName || !entry.logoPath) continue;
    const oldPath = entry.logoPath;
    const extension = path.extname(oldPath) || ".png";
    const newPath = `${IMAGE_DIR}/${teamLogoSlug(entry.teamName)}${extension}`;
    if (oldPath !== newPath) {
      const sourceExists = await fileExists(oldPath);
      const targetExists = await fileExists(newPath);
      if (sourceExists && !targetExists) {
        await fs.rename(oldPath, newPath);
        entry.logoPath = newPath;
        migrated++;
      } else if (targetExists) {
        entry.logoPath = newPath;
      }
    }
    if (!entry.provider && /^team-\d+\.png$/i.test(path.basename(oldPath))) {
      entry.provider = "api-football";
    }
  }
  return migrated;
}

function matchesTeamName(candidateName, rawQueryName) {
  const exactExpected = canonical(rawQueryName);
  const exactCandidate = canonical(candidateName);
  if (exactExpected && exactCandidate === exactExpected) return true;

  const coreExpected = looseCoreName(rawQueryName);
  const coreCandidate = looseCoreName(candidateName);
  return Boolean(coreExpected && coreCandidate && coreExpected === coreCandidate);
}

async function searchTeam(name, apiKey) {
  const url = new URL(API_URL);
  const cleanedForQuery = String(name)
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const query = cleanedForQuery.length >= 3 ? cleanedForQuery : looseCoreName(name);
  if (!query || query.length < 2) return null;

  url.searchParams.set("search", query);
  const response = await fetch(url, {
    headers: { "x-apisports-key": apiKey, "user-agent": "NuvioGuide/0.1" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`API-Football respondeu HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.errors && Object.keys(payload.errors).length) {
    throw new Error(JSON.stringify(payload.errors));
  }

  const wantsFemale = isWomensTeamName(name);
  const items = (payload.response ?? []).filter((item) => item.team?.name && item.team?.logo);
  const strictMatches = items.filter((item) => canonical(item.team.name) === canonical(name));
  if (strictMatches.length === 1) return strictMatches[0].team;

  const looseMatches = items.filter((item) => {
    if (!matchesTeamName(item.team.name, name)) return false;
    if (wantsFemale) return true;
    return !/\b(women|w|ladies|feminino)\b/i.test(item.team.name);
  });
  if (looseMatches.length === 1) return looseMatches[0].team;

  return null;
}

async function searchTheSportsDb(name) {
  const isWomensTeam = isWomensTeamName(name);
  const cleanedName = String(name)
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+f$/i, "")
    .trim();
  const mappedOrCleaned = ALIASES.get(normalize(cleanedName)) ?? cleanedName;
  const query = mappedOrCleaned.length >= 2 ? mappedOrCleaned : looseCoreName(name);
  if (!query || query.length < 2) return null;

  let payload = null;
  let lastError = null;

  for (const key of THESPORTSDB_KEYS) {
    try {
      const url = new URL(`https://www.thesportsdb.com/api/v1/json/${key}/searchteams.php`);
      url.searchParams.set("t", query);
      const response = await fetch(url, {
        headers: { "user-agent": "NuvioGuide/0.1" },
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) {
        lastError = new Error(`TheSportsDB respondeu HTTP ${response.status}`);
        continue;
      }
      payload = await response.json();
      if (Array.isArray(payload?.teams)) break;
    } catch (error) {
      lastError = error;
    }
  }

  if (!payload) {
    if (lastError) throw lastError;
    return null;
  }

  const soccerTeams = (payload.teams ?? []).filter((item) =>
    item.strSport === "Soccer" &&
    item.strTeam &&
    item.strBadge &&
    (!isWomensTeam || item.strGender === "Female")
  );

  const strictMatches = soccerTeams.filter((item) => canonical(item.strTeam) === canonical(mappedOrCleaned));
  if (strictMatches.length >= 1) return strictMatches[0];

  const looseMatches = soccerTeams.filter((item) => matchesTeamName(item.strTeam, name));
  if (looseMatches.length >= 1) return looseMatches[0];

  if (isWomensTeam && soccerTeams.length >= 1) {
    return soccerTeams[0];
  }

  return null;
}

async function cacheLogoFromUrl(imageUrl, fileName, { minBytes = MIN_LOGO_BYTES } = {}) {
  const response = await fetch(imageUrl, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; NuvioGuide/0.1)" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Não foi possível baixar o escudo (HTTP ${response.status})`);
  const contentType = String(response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType && !contentType.startsWith("image/")) {
    throw new Error(`Resposta não é imagem (${contentType})`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < minBytes || bytes.length > MAX_LOGO_BYTES) {
    throw new Error(`Imagem fora da faixa de qualidade (${bytes.length} bytes)`);
  }
  await fs.mkdir(IMAGE_DIR, { recursive: true });
  const imagePath = `${IMAGE_DIR}/${fileName}`;
  await fs.writeFile(imagePath, bytes);
  return imagePath;
}

async function main() {
  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const cache = await readCache();
  cache.teams ??= {};
  const migratedBackupImages = await migrateExistingLogoBackup(cache);

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  if (cache.apiUsage?.date !== today) cache.apiUsage = { date: today, count: 0 };

  const teams = new Map();
  for (const event of feed.events ?? []) {
    for (const side of ["homeTeam", "awayTeam"]) {
      const team = event[side];
      if (!team?.name) continue;
      const key = normalize(team.name);
      const current = teams.get(key) ?? { name: team.name, siteLogoUrl: null };
      if (!current.siteLogoUrl && /^https?:\/\//i.test(String(team.logo ?? ""))) {
        current.siteLogoUrl = team.logo;
      }
      teams.set(key, current);
    }
  }

  const apiKey = process.env.API_FOOTBALL_KEY;
  let apiFootballRequests = 0;
  let theSportsDbRequests = 0;
  let matchedApiFootball = 0;
  let matchedTheSportsDb = 0;
  let matchedManual = 0;
  let matchedFutebolNaTv = 0;
  let reusedCache = 0;
  let unmatched = 0;
  let apiFootballRateLimited = false;
  let lastApiFootballRequestAt = 0;
  let lastTheSportsDbRequestAt = 0;

  for (const [key, teamInfo] of teams) {
    const { name, siteLogoUrl } = teamInfo;
    let entry = cache.teams[key] ?? {};

    const manualOverride = MANUAL_LOGO_OVERRIDES[key];
    if (manualOverride) {
      let logoPath = `${IMAGE_DIR}/${manualOverride.fileName}`;
      if (!(await fileExists(logoPath))) {
        logoPath = await cacheLogoFromUrl(manualOverride.url, manualOverride.fileName, { minBytes: 500 });
      }
      cache.teams[key] = {
        teamName: manualOverride.teamName,
        logoPath,
        provider: "manual",
        source: manualOverride.url,
        checkedAt: entry.checkedAt ?? now.toISOString()
      };
      matchedManual++;
      continue;
    }

    if (isQualityProvider(entry.provider) && (await fileExists(entry.logoPath))) {
      reusedCache++;
      continue;
    }

    let resolvedFromApi = false;

    const apiFootballNegativeIsFresh = entry.notFound && fresh(entry.checkedAt, NEGATIVE_CACHE_DAYS);
    const apiFootballAvailable =
      !apiFootballNegativeIsFresh &&
      Boolean(apiKey) &&
      !apiFootballRateLimited &&
      cache.apiUsage.count < DAILY_REQUEST_LIMIT &&
      apiFootballRequests < MAX_REQUESTS_PER_RUN;

    if (apiFootballAvailable) {
      try {
        const waitMs = Math.max(0, MIN_REQUEST_INTERVAL_MS - (Date.now() - lastApiFootballRequestAt));
        if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
        lastApiFootballRequestAt = Date.now();
        apiFootballRequests++;
        cache.apiUsage.count++;

        const team = await searchTeam(name, apiKey);
        if (team) {
          const fileName = `team-${team.id}.png`;
          const logoPath = await cacheLogoFromUrl(team.logo, fileName);
          cache.teams[key] = {
            teamId: team.id,
            teamName: team.name,
            logoPath,
            provider: "api-football",
            checkedAt: now.toISOString()
          };
          delete cache.teams[key].notFound;
          matchedApiFootball++;
          resolvedFromApi = true;
        } else {
          entry = { ...entry, notFound: true, checkedAt: now.toISOString() };
          cache.teams[key] = entry;
        }
      } catch (error) {
        console.warn(`Falha na API-Football para "${name}": ${error.message}`);
        if (/HTTP 429/.test(error.message)) apiFootballRateLimited = true;
      }
    }

    if (!resolvedFromApi) {
      const theSportsDbNegativeIsFresh =
        entry.theSportsDbNotFound && fresh(entry.theSportsDbCheckedAt, NEGATIVE_CACHE_DAYS);
      const theSportsDbAvailable =
        !theSportsDbNegativeIsFresh && theSportsDbRequests < THESPORTSDB_MAX_REQUESTS_PER_RUN;

      if (theSportsDbAvailable) {
        try {
          const waitMs = Math.max(
            0,
            THESPORTSDB_MIN_REQUEST_INTERVAL_MS - (Date.now() - lastTheSportsDbRequestAt)
          );
          if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
          lastTheSportsDbRequestAt = Date.now();
          theSportsDbRequests++;

          const team = await searchTheSportsDb(name);
          if (team) {
            const fileName = `thesportsdb-${team.idTeam}.png`;
            const logoPath = await cacheLogoFromUrl(team.strBadge, fileName);
            cache.teams[key] = {
              teamId: Number(team.idTeam),
              teamName: team.strTeam,
              logoPath,
              provider: "thesportsdb",
              checkedAt: now.toISOString()
            };
            delete cache.teams[key].theSportsDbNotFound;
            matchedTheSportsDb++;
            resolvedFromApi = true;
          } else {
            entry = {
              ...entry,
              theSportsDbNotFound: true,
              theSportsDbCheckedAt: now.toISOString()
            };
            cache.teams[key] = entry;
          }
        } catch (error) {
          console.warn(`Falha no TheSportsDB para "${name}": ${error.message}`);
        }
      }
    }

    if (resolvedFromApi) continue;

    if (siteLogoUrl) {
      try {
        const fileName = `futebolnatv-${key.replace(/[^a-z0-9]+/g, "-")}.png`;
        const logoPath = await cacheLogoFromUrl(siteLogoUrl, fileName, { minBytes: 300 });
        cache.teams[key] = {
          ...entry,
          teamName: entry.teamName ?? name,
          logoPath,
          provider: "futebolnatv",
          source: siteLogoUrl,
          updatedAt: now.toISOString()
        };
        matchedFutebolNaTv++;
        continue;
      } catch (error) {
        console.warn(`Falha no escudo do Futebol na TV para "${name}": ${error.message}`);
      }
    }

    unmatched++;
  }

  for (const event of feed.events ?? []) {
    for (const side of ["homeTeam", "awayTeam"]) {
      const team = event[side];
      const entry = team?.name ? cache.teams[normalize(team.name)] : null;
      if (entry?.logoPath && (await fileExists(entry.logoPath))) {
        team.logo = entry.logoPath;
      }
    }
  }

  await fs.writeFile("data/events.json", `${JSON.stringify(feed, null, 2)}\n`);
  await writeCache(cache);
  console.log(JSON.stringify({
    uniqueTeams: teams.size,
    migratedBackupImages,
    cachedTeamImages: Object.values(cache.teams).filter((entry) => entry.logoPath).length,
    apiFootballRequests,
    apiFootballRequestsToday: cache.apiUsage.count,
    theSportsDbRequests,
    matchedApiFootball,
    matchedTheSportsDb,
    matchedManual,
    matchedFutebolNaTv,
    reusedCache,
    unmatched,
    apiKeyConfigured: Boolean(apiKey),
    apiFootballRateLimited
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
