import test from "node:test";
import assert from "node:assert/strict";
import {
  verifyFinishedMatches,
  verifyMatchStatuses,
  getMatchStatus,
  eventDate,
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

test("mapeia estados ESPN para agendada, ao vivo, encerrada e adiada", () => {
  const statusEvent = (state, extra = {}) => ({
    competitions: [{
      status: { type: { state, completed: state === "post", ...extra } }
    }]
  });
  assert.equal(getMatchStatus(statusEvent("pre")), "scheduled");
  assert.equal(getMatchStatus(statusEvent("in")), "live");
  assert.equal(getMatchStatus(statusEvent("post")), "finished");
  assert.equal(getMatchStatus(statusEvent("pre", { name: "STATUS_POSTPONED", description: "Postponed" })), "postponed");
  assert.equal(getMatchStatus(statusEvent("pre", { name: "STATUS_CANCELED", description: "Canceled" })), "cancelled");
  assert.equal(getMatchStatus(statusEvent("in", { name: "STATUS_SUSPENDED", description: "Suspended" })), "suspended");
});

test("consulta placar ESPN e atualiza o status de cada partida correspondente", async () => {
  const makeFixture = (home, away, state, completed = false) => ({
    competitions: [{
      status: { type: { state, completed } },
      competitors: [
        { homeAway: "home", team: { displayName: home } },
        { homeAway: "away", team: { displayName: away } }
      ]
    }]
  });
  const events = [
    event({ id: "live-match", homeTeam: { name: "Time Live" }, awayTeam: { name: "Rival Live" } }),
    event({ id: "scheduled-match", homeTeam: { name: "Time Future" }, awayTeam: { name: "Rival Future" } }),
    event({ id: "finished-match", homeTeam: { name: "Time Final" }, awayTeam: { name: "Rival Final" } })
  ];
  const updates = await verifyMatchStatuses(events, {
    now: new Date("2026-12-02T20:00:00-03:00"),
    logger: { warn() {} },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        events: [
          makeFixture("Time Live", "Rival Live", "in"),
          makeFixture("Time Future", "Rival Future", "pre"),
          makeFixture("Time Final", "Rival Final", "post", true)
        ]
      })
    })
  });
  assert.deepEqual([...updates], [
    ["live-match", "live"],
    ["scheduled-match", "scheduled"],
    ["finished-match", "finished"]
  ]);
});

test("usa a data local de São Paulo para consultar o placar perto da meia-noite", () => {
  assert.equal(eventDate({ startTime: "2026-12-02T23:30:00-03:00" }), "20261202");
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


test("reconhece variações de Manchester City e aplica status ao jogo mais próximo do horário", async () => {
  const manCity = (date, state) => ({
    date,
    competitions: [{
      status: { type: { state, completed: state === "post", description: state === "post" ? "Full Time" : "Scheduled" } },
      competitors: [
        { homeAway: "home", team: { displayName: "Manchester City" } },
        { homeAway: "away", team: { displayName: "Hull City" } }
      ]
    }]
  });
  const fixture = event({
    id: "man-city-1200",
    homeTeam: { name: "Man City" },
    awayTeam: { name: "Hull City FC" },
    startTime: "2026-12-19T12:00:00-03:00",
    competition: { name: "Campeonato Inglês" }
  });
  const updates = await verifyMatchStatuses([fixture], {
    now: new Date("2026-12-19T13:00:00-03:00"),
    logger: { warn() {} },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ events: [
        manCity("2026-12-19T09:00:00Z", "post"),
        manCity("2026-12-19T15:00:00Z", "pre")
      ] })
    })
  });
  assert.deepEqual([...updates], [["man-city-1200", "postponed"]].filter(() => false));
  assert.equal(updates.get("man-city-1200"), "scheduled");
});
