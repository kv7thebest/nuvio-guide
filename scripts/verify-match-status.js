const TIMEZONE = "America/Sao_Paulo";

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
  ["leeds united", "leeds"]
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
  return new Date(event.startTime).toISOString().slice(0, 10).replace(/-/g, "");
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

function isFinal(espnEvent) {
  const status = espnEvent.competitions?.[0]?.status ?? espnEvent.status ?? {};
  const type = status.type ?? {};
  return type.completed === true ||
    type.state === "post" ||
    /full time|finalizado|finished|ended|ft\b/i.test(
      [type.name, type.description, type.detail, type.shortDetail].filter(Boolean).join(" ")
    );
}

async function verifyFinishedMatches(events, {
  fetchImpl = fetch,
  now = new Date(),
  logger = console
} = {}) {
  const targets = new Map();
  for (const event of events) {
    const slug = leagueSlug(event.competition?.name);
    const kickoff = Date.parse(event.startTime);
    if (!slug || !Number.isFinite(kickoff) || kickoff > now.getTime()) continue;
    const key = `${slug}:${eventDate(event)}`;
    if (!targets.has(key)) targets.set(key, { slug, date: eventDate(event) });
  }

  const scoreboards = new Map();
  await Promise.all([...targets].map(async ([key, target]) => {
    const url = new URL(`https://site.api.espn.com/apis/site/v2/sports/soccer/${target.slug}/scoreboard`);
    url.searchParams.set("dates", target.date);
    try {
      const response = await fetchImpl(url, {
        headers: { "accept": "application/json", "user-agent": "NuvioGuide/0.1" },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      scoreboards.set(key, await response.json());
    } catch (error) {
      logger.warn?.(`ESPN status check failed for ${target.slug} ${target.date}: ${error.message}`);
    }
  }));

  const finishedIds = new Set();
  for (const event of events) {
    const slug = leagueSlug(event.competition?.name);
    const kickoff = Date.parse(event.startTime);
    if (!slug || !Number.isFinite(kickoff) || kickoff > now.getTime()) continue;
    const scoreboard = scoreboards.get(`${slug}:${eventDate(event)}`);
    const match = scoreboard?.events?.find((candidate) => teamsMatch(event, candidate));
    if (match && isFinal(match)) finishedIds.add(event.id);
  }
  return finishedIds;
}

export { verifyFinishedMatches, leagueSlug, normalizeTeamName, teamsMatch, isFinal };
