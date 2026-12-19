const TIMEZONE = "America/Sao_Paulo";
const MAX_STATUS_LOOKAHEAD_MS = 3 * 60 * 60 * 1000;
const MAX_STATUS_LOOKBACK_MS = 6 * 60 * 60 * 1000;

const ESPN_LEAGUES = [
  [/campeonato espanhol|laliga|la liga/i, "esp.1"],
  [/campeonato ingl[eê]s|premier league/i, "eng.1"],
  [/campeonato italiano|serie a italiana/i, "ita.1"],
  [/campeonato alem[aã]o|bundesliga/i, "ger.1"],
  [/campeonato franc[eê]s|ligue 1/i, "fra.1"],
  [/champions league/i, "uefa.champions"],
  [/europa league/i, "uefa.europa"],
  [/conference league/i, "uefa.europa.conf"],
  [/brasileir[aã]o s[eé]rie a/i, "bra.1"],
  [/brasileir[aã]o s[eé]rie b/i, "bra.2"],
  [/copa do brasil/i, "bra.copa_brazil"],
  [/libertadores/i, "conmebol.libertadores"],
  [/sul-americana|sudamericana/i, "conmebol.sudamericana"],
  [/mls/i, "usa.1"],
  [/liga mx/i, "mex.1"],
  [/primeira liga|liga portugal/i, "por.1"],
  [/eredivisie/i, "ned.1"]
];

const TEAM_ALIASES = new Map([
  ["leeds united", "leeds"],
  ["man city", "manchester city"],
  ["manchester city fc", "manchester city"],
  ["man utd", "manchester united"],
  ["man united", "manchester united"],
  ["manchester utd", "manchester united"],
  ["manchester united fc", "manchester united"],
  ["spurs", "tottenham hotspur"],
  ["tottenham", "tottenham hotspur"],
  ["wolves", "wolverhampton wanderers"]
]);

function normalizeTeamName(value) {
  const normalized = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(fc|cf|afc|sc|club|deportivo)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  return TEAM_ALIASES.get(normalized) ?? normalized;
}

function leagueSlug(competitionName) {
  return ESPN_LEAGUES.find(([pattern]) => pattern.test(competitionName ?? ""))?.[1] ?? null;
}

function eventDate(event) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(event.startTime));
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}${values.month}${values.day}`;
}

function teamsMatch(sourceEvent, espnEvent) {
  const sourceTeams = [
    normalizeTeamName(sourceEvent.homeTeam?.name),
    normalizeTeamName(sourceEvent.awayTeam?.name)
  ].sort();
  const espnTeams = (espnEvent.competitions?.[0]?.competitors ?? [])
    .map((competitor) => normalizeTeamName(competitor.team?.displayName ?? competitor.team?.name))
    .sort();
  return sourceTeams[0] && sourceTeams[1] &&
    espnTeams.length >= 2 &&
    sourceTeams[0] === espnTeams[0] &&
    sourceTeams[1] === espnTeams[1];
}

function getMatchStatus(espnEvent) {
  const status = espnEvent.competitions?.[0]?.status ?? espnEvent.status ?? {};
  const type = status.type ?? {};
  const text = [type.name, type.description, type.detail, type.shortDetail]
    .filter(Boolean).join(" ").toLowerCase();

  if (/postponed|postponement/.test(text)) return "postponed";
  if (/cancelled|canceled|abandoned/.test(text)) return "cancelled";
  if (/suspended|interrupted/.test(text)) return "suspended";
  if (type.completed === true || type.state === "post" ||
      /full time|finalizado|finished|ended|\bft\b/.test(text)) return "finished";
  if (type.state === "in") return "live";
  if (type.state === "pre") return "scheduled";
  return null;
}

function isFinal(espnEvent) {
  return getMatchStatus(espnEvent) === "finished";
}

async function verifyMatchStatuses(events, {
  fetchImpl = fetch,
  now = new Date(),
  logger = console
} = {}) {
  const targets = new Map();
  for (const event of events) {
    const slug = leagueSlug(event.competition?.name);
    const kickoff = Date.parse(event.startTime);
    const delta = kickoff - now.getTime();
    if (!slug || !Number.isFinite(kickoff) ||
        delta > MAX_STATUS_LOOKAHEAD_MS || delta < -MAX_STATUS_LOOKBACK_MS) continue;
    const date = eventDate(event);
    const key = `${slug}:${date}`;
    if (!targets.has(key)) targets.set(key, { slug, date });
  }

  const scoreboards = new Map();
  await Promise.all([...targets].map(async ([key, target]) => {
    const url = new URL(`https://site.api.espn.com/apis/site/v2/sports/soccer/${target.slug}/scoreboard`);
    url.searchParams.set("dates", target.date);
    try {
      const response = await fetchImpl(url, {
        headers: { accept: "application/json", "user-agent": "NuvioGuide/0.1" },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      scoreboards.set(key, await response.json());
    } catch (error) {
      logger.warn?.(`ESPN status check failed for ${target.slug} ${target.date}: ${error.message}`);
    }
  }));

  const updates = new Map();
  for (const event of events) {
    const slug = leagueSlug(event.competition?.name);
    const kickoff = Date.parse(event.startTime);
    const delta = kickoff - now.getTime();
    if (!slug || !Number.isFinite(kickoff) ||
        delta > MAX_STATUS_LOOKAHEAD_MS || delta < -MAX_STATUS_LOOKBACK_MS) continue;
    const scoreboard = scoreboards.get(`${slug}:${eventDate(event)}`);
    const candidates = (scoreboard?.events ?? []).filter((candidate) => teamsMatch(event, candidate));
    const withKickoff = candidates.map((candidate) => ({
      candidate,
      difference: Number.isFinite(Date.parse(candidate.date ?? ""))
        ? Math.abs(Date.parse(candidate.date) - kickoff)
        : null
    }));
    // When the same clubs meet more than once on a date, use kickoff proximity
    // instead of applying the first scoreboard status to every fixture.
    const datedCandidates = withKickoff.filter((item) => item.difference !== null)
      .sort((a, b) => a.difference - b.difference);
    const match = datedCandidates.length
      ? (datedCandidates[0].difference <= 8 * 60 * 60 * 1000 ? datedCandidates[0].candidate : null)
      : candidates.length === 1 ? candidates[0] : null;
    const status = match ? getMatchStatus(match) : null;
    if (status) updates.set(event.id, status);
  }
  return updates;
}

async function verifyFinishedMatches(events, options = {}) {
  const updates = await verifyMatchStatuses(events, options);
  return new Set([...updates].filter(([, status]) =>
    ["finished", "cancelled", "postponed"].includes(status)
  ).map(([id]) => id));
}

export {
  verifyMatchStatuses,
  verifyFinishedMatches,
  leagueSlug,
  normalizeTeamName,
  teamsMatch,
  getMatchStatus,
  isFinal,
  eventDate
};
