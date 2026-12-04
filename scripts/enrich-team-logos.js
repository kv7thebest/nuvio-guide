import fs from "node:fs/promises";
import path from "node:path";

const CACHE_FILE = "data/team-logos.json";
const IMAGE_DIR = "assets/team-logos";
const DEFAULT_LOGO_FILE = "default.webp";
const DEFAULT_LOGO_PATH = `${IMAGE_DIR}/${DEFAULT_LOGO_FILE}`;
const SUPPORTED_EXTENSIONS = [".webp", ".png", ".jpg", ".jpeg", ".svg"];

const CLUB_SUFFIXES = new Set([
  "cp", "fc", "sc", "cd", "ac", "cf", "afc", "ssc", "ud", "sd", "fk", "sk", "bk", "if", "sv", "vfl", "vfb", "rb"
]);

const ALIASES = new Map([
  ["atletico mg", "atletico-mineiro"],
  ["atletico mineiro", "atletico-mineiro"],
  ["atletico pr", "athletico-paranaense"],
  ["athletico pr", "athletico-paranaense"],
  ["athletico paranaense", "athletico-paranaense"],
  ["red bull bragantino", "bragantino"],
  ["rb bragantino", "bragantino"],
  ["internacional", "internacional"],
  ["inter", "internacional"],
  ["man united", "manchester-united"],
  ["manchester utd", "manchester-united"],
  ["psg", "paris-saint-germain"],
  ["paris saint germain", "paris-saint-germain"],
  ["sporting", "sporting-cp"],
  ["sporting cp", "sporting-cp"],
  ["sporting lisbon", "sporting-cp"],
  ["sporting clube de portugal", "sporting-cp"],
  ["al ittihad", "al-ittihad"],
  ["al-ittihad", "al-ittihad"],
  ["al khaleeji saihat", "al-khaleej"],
  ["al khaleej saihat", "al-khaleej"],
  ["al khaleej", "al-khaleej"]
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

function teamSlug(value) {
  const key = normalize(value);
  return ALIASES.get(key) ?? key.replace(/\s+/g, "-");
}

function buildSlugVariants(teamName) {
  const normKey = normalize(teamName);
  const withoutParens = normalize(String(teamName ?? "").replace(/\s*\([^)]*\)\s*/g, " "));
  const baseBases = new Set();

  const addVariantsForPhrase = (phrase) => {
    if (!phrase) return;
    const words = phrase.split(" ").filter(Boolean);
    if (!words.length) return;

    baseBases.add(words.join("-"));

    const trimmedWords = words.filter((word, idx) => {
      const isEdge = idx === 0 || idx === words.length - 1;
      return !(isEdge && CLUB_SUFFIXES.has(word));
    });
    if (trimmedWords.length) {
      baseBases.add(trimmedWords.join("-"));
    }

    if (trimmedWords.length > 1) {
      baseBases.add(trimmedWords[0]);
    }
  };

  addVariantsForPhrase(teamSlug(teamName).replace(/-/g, " "));
  addVariantsForPhrase(normKey);
  addVariantsForPhrase(withoutParens);

  if (baseBases.has("sporting")) {
    baseBases.add("sporting-cp");
  }
  if (baseBases.has("sporting-cp")) {
    baseBases.add("sporting");
  }

  return [...baseBases].filter(Boolean);
}

async function fileExists(filePath) {
  if (!filePath) return false;
  return fs.access(filePath).then(() => true).catch(() => false);
}

async function writeCache(cache) {
  await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
  await fs.writeFile(CACHE_FILE, `${JSON.stringify(cache, null, 2)}\n`);
}

async function findLocalLogoPath(teamName, existingFilesSet) {
  const slugVariants = buildSlugVariants(teamName);
  const candidates = new Set();

  for (const base of slugVariants) {
    for (const ext of SUPPORTED_EXTENSIONS) {
      candidates.add(`${base}${ext}`);
    }
  }

  for (const fileName of candidates) {
    if (fileName === DEFAULT_LOGO_FILE) continue;
    if (existingFilesSet.has(fileName)) {
      const fullPath = `${IMAGE_DIR}/${fileName}`;
      if (await fileExists(fullPath)) return fullPath;
    }
  }

  return null;
}

async function main() {
  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const cache = { teams: {} };

  await fs.mkdir(IMAGE_DIR, { recursive: true });
  const dirEntries = await fs.readdir(IMAGE_DIR, { withFileTypes: true }).catch(() => []);
  const existingFilesSet = new Set(
    dirEntries.filter((item) => item.isFile()).map((item) => item.name.toLowerCase())
  );

  const hasDefaultLogo =
    existingFilesSet.has(DEFAULT_LOGO_FILE) && (await fileExists(DEFAULT_LOGO_PATH));

  const uniqueTeams = new Map();
  for (const event of feed.events ?? []) {
    for (const side of ["homeTeam", "awayTeam"]) {
      const team = event[side];
      if (!team?.name) continue;
      const key = normalize(team.name);
      if (key && !uniqueTeams.has(key)) {
        uniqueTeams.set(key, team.name);
      }
    }
  }

  let matchedManual = 0;
  let usedDefault = 0;
  let missingManual = 0;

  for (const [key, teamName] of uniqueTeams) {
    const logoPath = await findLocalLogoPath(teamName, existingFilesSet);
    if (logoPath) {
      cache.teams[key] = { teamName, logoPath, provider: "manual-local" };
      matchedManual += 1;
    } else if (hasDefaultLogo) {
      cache.teams[key] = { teamName, logoPath: DEFAULT_LOGO_PATH, provider: "manual-default" };
      usedDefault += 1;
    } else {
      missingManual += 1;
    }
  }

  for (const event of feed.events ?? []) {
    for (const side of ["homeTeam", "awayTeam"]) {
      const team = event[side];
      if (!team?.name) continue;
      const entry = cache.teams[normalize(team.name)];
      if (entry?.logoPath) {
        team.logo = entry.logoPath;
      }
    }
  }

  await fs.writeFile("data/events.json", `${JSON.stringify(feed, null, 2)}\n`);
  await writeCache(cache);

  console.log(JSON.stringify({
    autoDownloadDisabled: true,
    imageDir: IMAGE_DIR,
    defaultLogoAvailable: hasDefaultLogo,
    uniqueTeams: uniqueTeams.size,
    matchedManual,
    usedDefault,
    missingManual
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
