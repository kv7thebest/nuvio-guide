import test from "node:test";
import assert from "node:assert/strict";
import {
  verifyFinishedMatches,
  leagueSlug,
  normalizeTeamName,
  teamsMatch,
  isFinal
} from "./verify-match-status.js";

const event = (overrides = {}) => ({
  id: "real-sociedad-real-madrid",
  title: "Real Sociedad x Real Madrid",
  startTime: "2026-12-02T15:00:00-03:00",
  status: "live",
  homeTeam: { name: "Real Sociedad" },
  awayTeam: { name: "Real Madrid" },
  competition: { name: "Campeonato Espanhol" },
  ...overrides
});

const espnFinal = {
  id: "401882698",
  competitions: [{
    status: {
      type: {
        name: "STATUS_FULL_TIME",
        state: "post",
        completed: true,
        description: "Full Time",
        detail: "FT"
      }
    },
    competitors: [
      { homeAway: "home", team: { displayName: "Real Sociedad" } },
      { homeAway: "away", team: { displayName: "Real Madrid" } }
    ]
  }]
};

test("mapeia campeonatos conhecidos para placares ESPN", () => {
  assert.equal(leagueSlug("Campeonato Espanhol"), "esp.1");
  assert.equal(leagueSlug("Champions League"), "uefa.champions");
  assert.equal(leagueSlug("Brasileirão Série A"), "bra.1");
  assert.equal(leagueSlug("competição desconhecida"), null);
});

test("normaliza nomes e encontra o mesmo confronto independentemente da ordem", () => {
  assert.equal(normalizeTeamName("Real Sociedad"), "real sociedad");
  assert.equal(normalizeTeamName("São Paulo FC"), "sao paulo");
  assert.equal(teamsMatch(event(), espnFinal), true);
  assert.equal(teamsMatch(event(), {
    ...espnFinal,
    competitions: [{
      competitors: [
        { team: { displayName: "Real Betis" } },
        { team: { displayName: "Real Madrid" } }
      ]
    }]
  }), false);
});

test("reconhece Leeds e Leeds United como o mesmo clube no placar ESPN", () => {
  const leedsFixture = {
    id: "401879218",
    competitions: [{
      status: { type: { state: "post", completed: true, description: "Full Time", detail: "FT" } },
      competitors: [
        { homeAway: "home", team: { displayName: "Manchester City" } },
        { homeAway: "away", team: { displayName: "Leeds United" } }
      ]
    }]
  };
  const manCityEvent = event({
    id: "2026-12-02-manchester-city-leeds",
    title: "Manchester City x Leeds",
    startTime: "2026-12-02T16:30:00-03:00",
    homeTeam: { name: "Manchester City" },
    awayTeam: { name: "Leeds" },
    competition: { name: "Campeonato Inglês" }
  });
  assert.equal(normalizeTeamName("Leeds United"), "leeds");
  assert.equal(teamsMatch(manCityEvent, leedsFixture), true);
});

test("remove Manchester City x Leeds quando ESPN confirma o fim", async () => {
  const leedsFixture = {
    id: "401879218",
    competitions: [{
      status: { type: { state: "post", completed: true, description: "Full Time", detail: "FT" } },
      competitors: [
        { homeAway: "home", team: { displayName: "Manchester City" } },
        { homeAway: "away", team: { displayName: "Leeds United" } }
      ]
    }]
  };
  const manCityEvent = event({
    id: "2026-12-02-manchester-city-leeds",
    title: "Manchester City x Leeds",
    startTime: "2026-12-02T16:30:00-03:00",
    homeTeam: { name: "Manchester City" },
    awayTeam: { name: "Leeds" },
    competition: { name: "Campeonato Inglês" }
  });
  const finished = await verifyFinishedMatches([manCityEvent], {
    now: new Date("2026-12-02T22:00:00-03:00"),
    logger: { warn() {} },
    fetchImpl: async () => ({ ok: true, json: async () => ({ events: [leedsFixture] }) })
  });
  assert.deepEqual([...finished], ["2026-12-02-manchester-city-leeds"]);
});

test("reconhece status final confirmado pela ESPN", () => {
  assert.equal(isFinal(espnFinal), true);
  assert.equal(isFinal({
    competitions: [{ status: { type: { state: "in", completed: false, description: "In Progress" } } }]
  }), false);
});

test("remove partida finalizada mesmo que o Futebol na TV ainda a marque como ao vivo", async () => {
  const urls = [];
  const finished = await verifyFinishedMatches([event()], {
    now: new Date("2026-12-02T20:00:00-03:00"),
    logger: { warn() {} },
    fetchImpl: async (url) => {
      urls.push(String(url));
      return { ok: true, json: async () => ({ events: [espnFinal] }) };
    }
  });

  assert.deepEqual([...finished], ["real-sociedad-real-madrid"]);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /soccer\/esp\.1\/scoreboard\?dates=20261202/);
});

test("não remove jogo em andamento e não consulta partidas futuras", async () => {
  let requests = 0;
  const liveEvent = {
    ...espnFinal,
    competitions: [{
      status: { type: { state: "in", completed: false, description: "In Progress" } },
      competitors: espnFinal.competitions[0].competitors
    }]
  };
  const finished = await verifyFinishedMatches([
    event(),
    event({ id: "future", startTime: "2026-12-02T23:00:00-03:00" })
  ], {
    now: new Date("2026-12-02T20:00:00-03:00"),
    logger: { warn() {} },
    fetchImpl: async () => {
      requests += 1;
      return { ok: true, json: async () => ({ events: [liveEvent] }) };
    }
  });

  assert.equal(finished.size, 0);
  assert.equal(requests, 1);
});

test("falha na fonte secundária não apaga partidas por engano", async () => {
  const finished = await verifyFinishedMatches([event()], {
    now: new Date("2026-12-02T20:00:00-03:00"),
    logger: { warn() {} },
    fetchImpl: async () => { throw new Error("network unavailable"); }
  });
  assert.equal(finished.size, 0);
});
