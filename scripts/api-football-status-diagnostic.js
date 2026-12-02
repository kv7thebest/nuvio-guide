import fs from "node:fs/promises";

const API_URL = "https://v3.football.api-sports.io/fixtures";
const TARGET_HOME = "manchester city";
const TARGET_AWAY = "leeds";

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(fc|cf|afc|sc|club|united)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function sameFixture(fixture) {
  const teams = (fixture.teams ? [fixture.teams.home?.name, fixture.teams.away?.name] : [])
    .map(normalize);
  const pair = teams.sort();
  const expected = [TARGET_HOME, TARGET_AWAY].sort();
  return pair.length === 2 && pair[0] === expected[0] && pair[1] === expected[1];
}

async function main() {
  const apiKey = process.env.API_FOOTBALL_KEY;
  if (!apiKey) throw new Error("O segredo API_FOOTBALL_KEY não está configurado no GitHub.");

  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const event = (feed.events ?? []).find((item) =>
    normalize(item.homeTeam?.name) === TARGET_HOME &&
    normalize(item.awayTeam?.name) === TARGET_AWAY
  );
  if (!event) throw new Error("Manchester City x Leeds não foi encontrado em data/events.json.");

  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date(event.startTime));

  const url = new URL(API_URL);
  url.searchParams.set("date", date);
  url.searchParams.set("league", "39");
  url.searchParams.set("season", date.slice(0, 4));
  url.searchParams.set("timezone", "America/Sao_Paulo");

  console.log(`Consultando API-Football: Premier League, ${date} (1 requisição)`);
  const response = await fetch(url, {
    headers: { "x-apisports-key": apiKey, "user-agent": "NuvioGuide/0.1" },
    signal: AbortSignal.timeout(15000)
  });

  const remaining = response.headers.get("x-ratelimit-requests-remaining");
  const limit = response.headers.get("x-ratelimit-requests-limit");
  if (!response.ok) throw new Error(`API-Football respondeu HTTP ${response.status}. Cota restante: ${remaining ?? "não informada"}.`);

  const payload = await response.json();
  if (payload.errors && Object.keys(payload.errors).length) {
    throw new Error(`API-Football retornou erro: ${JSON.stringify(payload.errors)}. Cota restante: ${remaining ?? "não informada"}.`);
  }

  const matches = (payload.response ?? []).filter(sameFixture);
  console.log(`Cota informada pela API: ${remaining ?? "não informada"} restante(s) de ${limit ?? "limite não informado"}.`);
  console.log(`Partidas retornadas na consulta: ${payload.results ?? payload.response?.length ?? 0}.`);

  if (!matches.length) {
    console.log("RESULTADO: Manchester City x Leeds não foi localizado nessa consulta da Premier League.");
    console.log("A API respondeu corretamente, mas não confirmou o status desta partida.");
    return;
  }

  for (const match of matches) {
    console.log(JSON.stringify({
      fixtureId: match.fixture?.id,
      date: match.fixture?.date,
      statusShort: match.fixture?.status?.short,
      statusLong: match.fixture?.status?.long,
      elapsed: match.fixture?.status?.elapsed,
      home: match.teams?.home?.name,
      away: match.teams?.away?.name,
      score: match.goals
    }, null, 2));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
