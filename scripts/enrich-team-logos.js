import fs from "node:fs/promises";
import path from "node:path";

const API_URL = "https://v3.football.api-sports.io/teams";
const THESPORTSDB_API_URL = "https://www.thesportsdb.com/api/v1/json/123/searchteams.php";
const THESPORTSDB_MAX_REQUESTS_PER_RUN = 20;
const THESPORTSDB_MIN_REQUEST_INTERVAL_MS = 2200;
const CACHE_FILE = "data/team-logos.json";
const IMAGE_DIR = "assets/team-logos";
const DAILY_REQUEST_LIMIT = 70;
const NEGATIVE_CACHE_DAYS = 30;
const MIN_REQUEST_INTERVAL_MS = 6500;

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

function teamLogoSlug(teamName) {
  return normalize(teamName).replace(/\\s+/g, "-");
}

// Migra o acervo já existente para nomes legíveis por time. Não faz nenhuma
// consulta externa: apenas reorganiza os arquivos que já estão versionados.
async function migrateExistingLogoBackup(cache) {
  let migrated = 0;
  for (const entry of Object.values(cache.teams ?? {})) {
    if (!entry?.teamName || !entry.logoPath) continue;
    const oldPath = entry.logoPath;
    const extension = path.extname(oldPath) || ".png";
    const newPath = `${IMAGE_DIR}/${teamLogoSlug(entry.teamName)}${extension}`;
    if (oldPath !== newPath) {
      const sourceExists = await fs.access(oldPath).then(() => true).catch(() => false);
      const targetExists = await fs.access(newPath).then(() => true).catch(() => false);
      if (sourceExists && !targetExists) {
        await fs.rename(oldPath, newPath);
        entry.logoPath = newPath;
        migrated++;
      } else if (targetExists) {
        // O destino legível já existe; mantém o arquivo de destino como cópia oficial.
        entry.logoPath = newPath;
      }
    }
    // Os registros antigos team-{id}.png vieram da API-Football.
    if (!entry.provider && /^team-\\d+\\.png$/i.test(path.basename(oldPath))) {
      entry.provider = "api-football";
    }
  }
  return migrated;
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

async function searchTheSportsDb(name) {
  const url = new URL(THESPORTSDB_API_URL);
  const isWomensTeam = /\(\s*f\s*\)|\s+f$/i.test(String(name));
  const cleanedName = String(name)
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+f$/i, "")
    .trim();
  url.searchParams.set("t", cleanedName);
  const response = await fetch(url, {
    headers: { "user-agent": "NuvioGuide/0.1" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`TheSportsDB respondeu HTTP ${response.status}`);
  const payload = await response.json();
  const expected = canonical(cleanedName);
  const candidates = (payload.teams ?? []).filter((item) =>
    item.strSport === "Soccer" &&
    item.strTeam && item.strBadge &&
    canonical(item.strTeam) === expected &&
    (!isWomensTeam || item.strGender === "Female")
  );
  if (candidates.length !== 1) return null;
  return candidates[0];
}

async function cacheLogoFromUrl(imageUrl, fileName) {
  const response = await fetch(imageUrl, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; NuvioGuide/0.1)" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Não foi possível baixar o escudo (HTTP ${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 2_000_000) throw new Error("Imagem de escudo inválida ou muito grande");
  await fs.mkdir(IMAGE_DIR, { recursive: true });
  const imagePath = `${IMAGE_DIR}/${fileName}`;
  await fs.writeFile(imagePath, bytes);
  return imagePath;
}

async function main() {
  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const cache = await readCache();
  const migratedBackupImages = await migrateExistingLogoBackup(cache);
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  if (cache.apiUsage?.date !== today) cache.apiUsage = { date: today, count: 0 };
  // Agrupa todos os times da agenda e preserva a URL original do Futebol na TV
  // para usá-la somente se as duas APIs não fornecerem um escudo.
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
      let logoPath = `assets/team-logos/${manualOverride.fileName}`;
      const alreadyCached = await fs.access(logoPath).then(() => true).catch(() => false);
      if (!alreadyCached) {
        logoPath = await cacheLogoFromUrl(manualOverride.url, manualOverride.fileName);
      }
      cache.teams[key] = {
        teamName: manualOverride.teamName,
        logoPath,
        provider: "manual",
        source: manualOverride.url,
        checkedAt: entry.checkedAt ?? now.toISOString()
      };
      for (const event of feed.events ?? []) {
        for (const side of ["homeTeam", "awayTeam"]) {
          if (normalize(event[side]?.name) === key) event[side].logo = logoPath;
        }
      }
      matchedManual++;
      continue;
    }

    if (entry.logoPath && await fs.access(entry.logoPath).then(() => true).catch(() => false)) {
      reusedCache++;
      continue;
    }

    const apiFootballNegativeIsFresh = entry.notFound && fresh(entry.checkedAt, NEGATIVE_CACHE_DAYS);
    const apiFootballAvailable = !apiFootballNegativeIsFresh && apiKey &&
      !apiFootballRateLimited && cache.apiUsage.count < DAILY_REQUEST_LIMIT;
    // Se a API primária ainda pode ser consultada, mas o limite desta execução
    // foi atingido, deixa o time pendente para o próximo ciclo.
    if (apiFootballAvailable && apiFootballRequests >= 20) continue;
    if (apiFootballAvailable) {
      try {
        const waitMs = Math.max(0, MIN_REQUEST_INTERVAL_MS - (Date.now() - lastApiFootballRequestAt));
        if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
        lastApiFootballRequestAt = Date.now();
        // Conta a tentativa antes da chamada: falhas de rede/HTTP também podem
        // consumir quota no provedor e não devem provocar tentativas ilimitadas.
        apiFootballRequests++;
        cache.apiUsage.count++;
        const team = await searchTeam(name, apiKey);
        if (team) {
          const logoPath = await cacheLogoFromUrl(team.logo, `team-${team.id}`);
          cache.teams[key] = {
            teamId: team.id, teamName: team.name, logoPath,
            provider: "api-football", checkedAt: now.toISOString()
          };
          matchedApiFootball++;
          continue;
        }
        entry = { ...entry, notFound: true, checkedAt: now.toISOString() };
        cache.teams[key] = entry;
      } catch (error) {
        console.warn(`Falha na API-Football para "${name}": ${error.message}`);
        if (/HTTP 429/.test(error.message)) apiFootballRateLimited = true;
      }
    }

    const theSportsDbNegativeIsFresh =
      entry.theSportsDbNotFound && fresh(entry.theSportsDbCheckedAt, NEGATIVE_CACHE_DAYS);
    // Não grava um fallback inferior só porque o limite secundário desta
    // execução acabou; o próximo ciclo continua a busca.
    if (!theSportsDbNegativeIsFresh && theSportsDbRequests >= THESPORTSDB_MAX_REQUESTS_PER_RUN) continue;
    if (!theSportsDbNegativeIsFresh) {
    try {
      const waitMs = Math.max(
        0,
        THESPORTSDB_MIN_REQUEST_INTERVAL_MS - (Date.now() - lastTheSportsDbRequestAt)
      );
      if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
      lastTheSportsDbRequestAt = Date.now();
      const team = await searchTheSportsDb(name);
      theSportsDbRequests++;
      if (team) {
        const logoPath = await cacheLogoFromUrl(team.strBadge, `thesportsdb-${team.idTeam}`);
        cache.teams[key] = {
          teamId: Number(team.idTeam), teamName: team.strTeam, logoPath,
          provider: "thesportsdb", checkedAt: now.toISOString()
        };
        matchedTheSportsDb++;
        continue;
      }
      cache.teams[key] = {
        ...entry, theSportsDbNotFound: true,
        theSportsDbCheckedAt: now.toISOString()
      };
    } catch (error) {
      console.warn(`Falha no TheSportsDB para "${name}": ${error.message}`);
      // Falhas temporárias não entram no cache negativo; ainda tentamos a imagem do site.
    }
    }

    // Último recurso: escudo publicado no card do Futebol na TV.
    // Também é baixado para o repositório, portanto não será necessário
    // consultar o site novamente quando esse time voltar a jogar.
    if (siteLogoUrl) {
      try {
        const fileName = `futebolnatv-${key.replace(/[^a-z0-9]+/g, "-")}.png`;
        const logoPath = await cacheLogoFromUrl(siteLogoUrl, fileName);
        cache.teams[key] = {
          teamName: name,
          logoPath,
          provider: "futebolnatv",
          source: siteLogoUrl,
          checkedAt: now.toISOString()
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
      if (entry?.logoPath) team.logo = entry.logoPath;
    }
  }

  await fs.writeFile("data/events.json", `${JSON.stringify(feed, null, 2)}\n`);
  await writeCache(cache);
  console.log(JSON.stringify({
    uniqueTeams: teams.size,
    migratedBackupImages,
    cachedTeamImages: Object.values(cache.teams).filter((entry) => entry.logoPath).length,
    apiFootballRequests, apiFootballRequestsToday: cache.apiUsage.count,
    theSportsDbRequests, matchedApiFootball, matchedTheSportsDb, matchedManual,
    matchedFutebolNaTv, reusedCache, unmatched,
    apiKeyConfigured: Boolean(apiKey), apiFootballRateLimited
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
