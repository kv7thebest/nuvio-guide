import { normalizeTeamName, isFinal } from "./verify-match-status.js";

const DATE = "20261202";
const TARGETS = ["manchester city", "leeds"];

function getTeams(event) {
  const competitors = event.competitions?.[0]?.competitors ?? [];
  return {
    home: competitors.find((item) => item.homeAway === "home")?.team?.displayName ??
      competitors[0]?.team?.displayName ?? "",
    away: competitors.find((item) => item.homeAway === "away")?.team?.displayName ??
      competitors[1]?.team?.displayName ?? ""
  };
}

function isTarget(event) {
  const teams = getTeams(event);
  return [normalizeTeamName(teams.home), normalizeTeamName(teams.away)].sort()
    .join("|") === [...TARGETS].sort().join("|");
}

async function main() {
  const url = new URL("https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard");
  url.searchParams.set("dates", DATE);
  console.log("Consultando placar público da ESPN: Premier League, 2026-12-02 (sem chave/API paga).");

  const response = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "NuvioGuide/0.1" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`ESPN respondeu HTTP ${response.status}.`);

  const payload = await response.json();
  const events = payload.events ?? [];
  console.log(`Partidas retornadas pela ESPN: ${events.length}.`);

  const match = events.find(isTarget);
  if (!match) {
    const related = events.map((item) => {
      const teams = getTeams(item);
      return `${teams.home} x ${teams.away}`;
    }).filter((name) => /leeds|manchester city/i.test(name));
    console.log("Partida exata não localizada no placar ESPN.");
    console.log(`Partidas relacionadas: ${related.join("; ") || "nenhuma"}`);
    process.exitCode = 2;
    return;
  }

  const teams = getTeams(match);
  const status = match.competitions?.[0]?.status ?? match.status ?? {};
  const type = status.type ?? {};
  const competitors = match.competitions?.[0]?.competitors ?? [];
  const score = Object.fromEntries(competitors.map((item) => [
    item.team?.displayName ?? item.team?.name,
    item.score
  ]));

  console.log(JSON.stringify({
    eventId: match.id,
    home: teams.home,
    away: teams.away,
    score,
    statusName: type.name,
    statusState: type.state,
    statusDescription: type.description,
    statusDetail: type.detail,
    completed: type.completed === true,
    confirmedFinal: isFinal(match)
  }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
