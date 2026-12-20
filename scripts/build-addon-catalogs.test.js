import test from "node:test";
import assert from "node:assert/strict";
import { classifyEvents, eventMeta, CATALOG_DEFINITIONS } from "./build-addon-catalogs.js";
import { formatChannelList, normalizeChannelName } from "./pt-br-localizations.js";
import { mergeRetainedChannelEvents } from "./retained-channel-events.js";

const event = (id, startTime, status = "scheduled") => ({
  id, title: id, startTime, status, channels: []
});

test("separa partidas ao vivo, jogos de hoje e jogos de amanhã na data local de São Paulo", () => {
  const now = new Date("2026-12-02T15:00:00-03:00");
  const groups = classifyEvents([
    event("live", "2026-12-02T14:00:00-03:00", "live"),
    event("today", "2026-12-02T16:00:00-03:00"),
    event("tomorrow", "2026-12-03T10:00:00-03:00"),
    event("yesterday", "2026-12-01T20:00:00-03:00"),
    event("finished", "2026-12-02T14:00:00-03:00", "finished")
  ], now);

  assert.deepEqual(groups.live.map((item) => item.id), ["live"]);
  assert.deepEqual(groups.today.map((item) => item.id), ["today"]);
  assert.deepEqual(groups.tomorrow.map((item) => item.id), ["tomorrow"]);
});

test("promove para Ao Vivo Agora! exatamente 15 minutos antes do início", () => {
  const now = new Date("2026-12-02T19:45:00-03:00");
  const groups = classifyEvents([
    event("starts-in-15", "2026-12-02T20:00:00-03:00"),
    event("starts-in-16", "2026-12-02T20:01:00-03:00")
  ], now);

  assert.deepEqual(groups.live.map((item) => item.id), ["starts-in-15"]);
  assert.deepEqual(groups.today.map((item) => item.id), ["starts-in-16"]);
  assert.equal(groups.live[0].status, "live");
  assert.equal(eventMeta(groups.live[0], now).status, "Jogo em andamento");
  assert.match(eventMeta(groups.live[0], now).description, /🔴 Ao Vivo Agora!/);
});

test("atualiza a URL do card em cache quando a partida é promovida para ao vivo", () => {
  const now = new Date("2026-12-02T19:45:00-03:00");
  const groups = classifyEvents([
    event("cache-refresh", "2026-12-02T20:00:00-03:00")
  ], now);
  const meta = eventMeta(groups.live[0], now);

  assert.equal(groups.live[0].status, "live");
  assert.equal(meta.status, "Jogo em andamento");
  assert.match(meta.description, /🔴 Ao Vivo Agora!/);
  assert.match(meta.poster, /\?v=9$/);
  assert.equal(meta.background, meta.poster);
  assert.equal(meta.posterShape, "landscape");
});

test("não promove antes do horário uma partida que a ESPN confirma como ainda não iniciada", () => {
  const now = new Date("2026-12-02T19:44:00-03:00");
  const groups = classifyEvents([
    { ...event("delayed", "2026-12-02T20:00:00-03:00"), statusSource: "espn" }
  ], now);
  assert.equal(groups.live.length, 0);
  assert.deepEqual(groups.today.map((item) => item.id), ["delayed"]);
  const meta = eventMeta(groups.today[0], now);
  assert.equal(meta.status, "Começará em breve...");
  assert.match(meta.description, /⏳ Começa hoje às 20:00/);
});

test("promove no horário de início mesmo quando a ESPN continua em pré-jogo", () => {
  const now = new Date("2026-12-02T20:00:00-03:00");
  const groups = classifyEvents([
    { ...event("soon", "2026-12-02T20:00:00-03:00"), statusSource: "espn" }
  ], now);
  assert.deepEqual(groups.live.map((item) => item.id), ["soon"]);
  assert.equal(groups.live[0].status, "live");
  assert.equal(eventMeta(groups.live[0], now).status, "Jogo em andamento");
  assert.match(eventMeta(groups.live[0], now).description, /🔴 Ao Vivo Agora!/);
});

test("mantém partidas suspensas em Jogos de Hoje, fora do catálogo ao vivo", () => {
  const groups = classifyEvents([
    event("suspended", "2026-12-02T19:00:00-03:00", "suspended")
  ], new Date("2026-12-02T20:00:00-03:00"));
  assert.equal(groups.live.length, 0);
  assert.deepEqual(groups.today.map((item) => item.id), ["suspended"]);
  assert.equal(groups.tomorrow.length, 0);
});

test("marca como ao vivo quando chega o horário de início", () => {
  const now = new Date("2026-12-02T20:00:00-03:00");
  const groups = classifyEvents([
    event("kickoff", "2026-12-02T20:00:00-03:00")
  ], now);

  assert.deepEqual(groups.live.map((item) => item.id), ["kickoff"]);
  assert.equal(groups.live[0].status, "live");
});

test("expira partida sem confirmação após 1h55 mais 15 minutos", () => {
  const now = new Date("2026-12-02T22:11:00-03:00");
  const groups = classifyEvents([
    event("started-too-long-ago", "2026-12-02T20:00:00-03:00")
  ], now);

  assert.equal(groups.live.length, 0);
  assert.deepEqual(groups.today.map((item) => item.id), ["started-too-long-ago"]);
});

test("remove partidas encerradas e expira jogos de rodada após 1h55 mais 15 minutos", () => {
  const now = new Date("2026-12-02T22:11:00-03:00");
  const groups = classifyEvents([
    event("finished", "2026-12-02T20:00:00-03:00", "finished"),
    event("expired-round", "2026-12-02T20:00:00-03:00"),
    { ...event("still-in-grace", "2026-12-02T20:11:00-03:00"), statusSource: "espn" }
  ], now);

  assert.deepEqual(groups.live.map((item) => item.id), ["still-in-grace"]);
  assert.deepEqual(groups.today.map((item) => item.id), ["expired-round"]);
});

test("mantém mata-mata por 2h45 estimadas mais 15 minutos de tolerância", () => {
  const now = new Date("2026-12-02T22:55:00-03:00");
  const groups = classifyEvents([
    {
      ...event("knockout-in-grace", "2026-12-02T20:00:00-03:00"),
      competition: { name: "Copa", stage: "Semifinal" }
    },
    {
      ...event("round-expired", "2026-12-02T20:00:00-03:00"),
      competition: { name: "Campeonato", round: "Rodada 10" }
    }
  ], now);

  assert.deepEqual(groups.live.map((item) => item.id), ["knockout-in-grace"]);
  assert.deepEqual(groups.today.map((item) => item.id), ["round-expired"]);
});

test("mantém amistoso no tempo padrão de 1h55 mais 15 minutos", () => {
  const now = new Date("2026-12-02T22:11:00-03:00");
  const groups = classifyEvents([
    {
      ...event("friendly-expired", "2026-12-02T20:00:00-03:00"),
      competition: { name: "Amistoso Internacional" }
    }
  ], now);

  assert.equal(groups.live.length, 0);
  assert.deepEqual(groups.today.map((item) => item.id), ["friendly-expired"]);
});

test("mantém partida live do Futebol na TV durante a duração estimada da partida", () => {
  const now = new Date("2026-12-02T21:30:00-03:00");
  const groups = classifyEvents([
    { ...event("futebolnatv-live", "2026-12-02T20:00:00-03:00", "live"), statusSource: "futebolnatv" },
    { ...event("futebolnatv-finished", "2026-12-02T20:00:00-03:00", "finished"), statusSource: "futebolnatv" }
  ], now);

  assert.deepEqual(groups.live.map((item) => item.id), ["futebolnatv-live"]);
  assert.equal(groups.today.length, 0);
});

test("expira status ao vivo secundário da ESPN após a estimativa de duração e 15 minutos", () => {
  const now = new Date("2026-12-02T22:11:00-03:00");
  const groups = classifyEvents([
    { ...event("espn-live", "2026-12-02T20:00:00-03:00", "live"), statusSource: "espn" }
  ], now);

  assert.equal(groups.live.length, 0);
  assert.deepEqual(groups.today.map((item) => item.id), ["espn-live"]);
});

test("promove partida de amanhã para Jogos de Hoje após a meia-noite de São Paulo", () => {
  const now = new Date("2026-12-03T00:10:00-03:00");
  const groups = classifyEvents([
    event("midnight-promoted", "2026-12-03T15:00:00-03:00")
  ], now);

  assert.deepEqual(groups.today.map((item) => item.id), ["midnight-promoted"]);
  assert.equal(groups.tomorrow.length, 0);
});

test("não inclui catálogo ao vivo quando não há jogos live", () => {
  const groups = classifyEvents([
    event("today", "2026-12-02T16:00:00-03:00"),
    event("tomorrow", "2026-12-03T10:00:00-03:00")
  ], new Date("2026-12-02T15:00:00-03:00"));

  assert.equal(groups.live.length, 0);
  assert.equal(groups.today.length, 1);
  assert.equal(groups.tomorrow.length, 1);
});

test("não considera partida de hoje que já começou como jogo em breve", () => {
  const groups = classifyEvents([
    event("past-scheduled", "2026-12-02T14:00:00-03:00")
  ], new Date("2026-12-02T15:00:00-03:00"));

  assert.equal(groups.today.length, 0);
});

test("gera informações da partida em português para jogos futuros", () => {
  const meta = eventMeta({
    id: "match",
    title: "Liverpool x Sunderland",
    sport: "football",
    startTime: "2026-12-02T16:30:00-03:00",
    status: "scheduled",
    competition: { name: "Campeonato Inglês", round: "Rodada 13" },
    channels: [{ name: "ESPN 4" }, { name: "DISNEY+" }],
    stadium: "Estádio Anfield"
  }, new Date("2026-12-02T12:00:00-03:00"));

  assert.equal(meta.genres[0], "Campeonato Inglês • Rodada 13");
  assert.equal(meta.releaseInfo, "16:30 • Hoje");
  assert.equal(meta.status, "Começará em breve...");
  assert.ok(meta.description.startsWith("⚽ Futebol • Campeonato Inglês" + String.fromCharCode(10)));
  assert.match(meta.description, /🕒 16:30 • Hoje/);
  assert.match(meta.description, /🏟️ Estádio Anfield/);
  assert.match(meta.description, /⏳ Começa hoje às 16:30/);
  assert.ok(meta.description.includes("📺 ESPN 4 e Disney+"));
  assert.doesNotMatch(meta.description, /scheduled|Início:/);
});

test("usa AO VIVO AGORA e Ontem para jogo que atravessou a meia-noite", () => {
  const meta = eventMeta({
    id: "live",
    title: "Time A x Time B",
    sport: "football",
    startTime: "2026-12-01T23:30:00-03:00",
    status: "live",
    competition: { name: "Campeonato Brasileiro" },
    channels: [{ name: "CAZÉTV" }, { name: "DISNEY+" }]
  }, new Date("2026-12-02T00:30:00-03:00"));

  assert.equal(meta.releaseInfo, "23:30 • Ontem");
  assert.equal(meta.status, "Jogo em andamento");
  assert.ok(meta.description.startsWith("⚽ Futebol • Campeonato Brasileiro" + String.fromCharCode(10)));
  assert.match(meta.description, /🕒 23:30 • Ontem/);
  assert.match(meta.description, /🔴 Ao Vivo Agora!/);
});

test("usa Amanhã para partidas no dia seguinte", () => {
  const meta = eventMeta({
    id: "tomorrow",
    title: "Time A x Time B",
    sport: "football",
    startTime: "2026-12-03T19:45:00-03:00",
    status: "scheduled",
    competition: { name: "Copa do Brasil" },
    channels: []
  }, new Date("2026-12-02T20:00:00-03:00"));

  assert.equal(meta.releaseInfo, "19:45 • Amanhã");
  assert.ok(meta.description.startsWith("⚽ Futebol • Copa do Brasil" + String.fromCharCode(10)));
  assert.match(meta.description, /🕒 19:45 • Amanhã/);
  assert.match(meta.description, /⏳ Começa amanhã às 19:45/);
  assert.equal(meta.status, "Começará amanhã às 19:45");
});

test("mantém o status de breve para uma partida de hoje próxima do início, sem marcá-la como amanhã", () => {
  const meta = eventMeta({
    id: "today-soon",
    title: "Time A x Time B",
    sport: "football",
    startTime: "2026-12-02T14:45:00-03:00",
    status: "scheduled",
    competition: { name: "Campeonato" },
    channels: []
  }, new Date("2026-12-02T14:44:00-03:00"));

  assert.equal(meta.releaseInfo, "14:45 • Hoje");
  assert.equal(meta.status, "Começará em breve...");
  assert.match(meta.description, /⏳ Começa hoje às 14:45/);
});

test("usa o dia civil de São Paulo para distinguir amanhã mesmo quando a data UTC já mudou", () => {
  const meta = eventMeta({
    id: "tomorrow-sao-paulo",
    title: "Villarreal x Sabah FA",
    sport: "football",
    startTime: "2026-12-08T17:45:00Z",
    status: "scheduled",
    competition: { name: "Amistoso" },
    channels: []
  }, new Date("2026-12-07T23:30:00-03:00"));

  assert.equal(meta.releaseInfo, "14:45 • Amanhã");
  assert.equal(meta.status, "Começará amanhã às 14:45");
  assert.match(meta.description, /⏳ Começa amanhã às 14:45/);
});

test("mantém HOJE no dia em que a partida ao vivo começou", () => {
  const meta = eventMeta({
    id: "live-today", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-02T23:30:00-03:00", status: "live",
    competition: { name: "Campeonato" }, channels: []
  }, new Date("2026-12-02T23:45:00-03:00"));
  assert.equal(meta.releaseInfo, "23:30 • Hoje");
  assert.match(meta.description, /🕒 23:30 • Hoje/);
});

test("muda para ONTEM quando a partida ao vivo atravessa a meia-noite", () => {
  const meta = eventMeta({
    id: "live-yesterday", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-02T23:30:00-03:00", status: "live",
    competition: { name: "Campeonato" }, channels: []
  }, new Date("2026-12-03T00:10:00-03:00"));
  assert.equal(meta.releaseInfo, "23:30 • Ontem");
  assert.match(meta.description, /🕒 23:30 • Ontem/);
  assert.doesNotMatch(meta.releaseInfo, /\d{2}\/\d{2}/);
});

test("exibe fase eliminatória junto ao campeonato", () => {
  const meta = eventMeta({
    id: "final", title: "Boca Juniors x Platense", sport: "football",
    startTime: "2026-12-02T20:00:00-03:00", status: "scheduled",
    competition: { name: "Copa Argentina", stage: "Final" }, channels: []
  }, new Date("2026-12-02T12:00:00-03:00"));
  assert.ok(meta.description.startsWith("⚽ Futebol • Copa Argentina" + String.fromCharCode(10)));
  assert.equal(meta.genres[0], "Copa Argentina • Final");
});

test("prioriza a fase quando fase e rodada estão disponíveis", () => {
  const meta = eventMeta({
    id: "semi", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-02T20:00:00-03:00", status: "scheduled",
    competition: { name: "Copa", stage: "Semifinal", round: "Rodada 2" }, channels: []
  }, new Date("2026-12-02T12:00:00-03:00"));
  assert.ok(meta.description.startsWith("⚽ Futebol • Copa" + String.fromCharCode(10)));
});

test("identifica amistoso como Futebol • Amistoso", () => {
  const meta = eventMeta({
    id: "friendly", title: "Austrália x Colômbia", sport: "football",
    startTime: "2026-12-02T05:35:00-03:00", status: "scheduled",
    competition: { name: "Amistoso Feminino" }, channels: []
  }, new Date("2026-12-02T00:00:00-03:00"));
  assert.equal(meta.genres[0], "Futebol • Amistoso");
  assert.ok(meta.description.startsWith("⚽ Futebol • Amistoso Feminino" + String.fromCharCode(10)));
});

test("mostra campeonato e rodada ou fase sem acrescentar o esporte", () => {
  const round = eventMeta({
    id: "round", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-02T20:00:00-03:00", status: "scheduled",
    competition: { name: "Brasileirão Série A", round: "Rodada 38" }, channels: []
  }, new Date("2026-12-02T12:00:00-03:00"));
  const knockout = eventMeta({
    id: "knockout", title: "Time C x Time D", sport: "football",
    startTime: "2026-12-02T20:00:00-03:00", status: "scheduled",
    competition: { name: "Copa do Brasil", stage: "Quartas de final" }, channels: []
  }, new Date("2026-12-02T12:00:00-03:00"));
  assert.equal(round.genres[0], "Brasileirão Série A • Rodada 38");
  assert.equal(knockout.genres[0], "Copa do Brasil • Quartas de final");
  assert.ok(round.description.startsWith("⚽ Futebol • Brasileirão Série A"));
  assert.ok(knockout.description.startsWith("⚽ Futebol • Copa do Brasil"));
});

test("mantém o mesmo subtítulo de campeonato e rodada também no catálogo ao vivo", () => {
  const meta = eventMeta({
    id: "live-round", title: "Liverpool x Sunderland", sport: "football",
    startTime: "2026-12-02T20:00:00-03:00", status: "live",
    competition: { name: "Campeonato Inglês", round: "Rodada 13" },
    channels: [{ name: "ESPN" }]
  }, new Date("2026-12-02T20:10:00-03:00"));

  assert.equal(meta.genres[0], "Campeonato Inglês • Rodada 13");
  assert.ok(meta.description.startsWith("⚽ Futebol • Campeonato Inglês"));
  assert.match(meta.description, /🔴 Ao Vivo Agora!/);
});

test("aplica a regra do subtítulo uniformemente a cada status de partida", () => {
  const statuses = ["scheduled", "live"];
  for (const status of statuses) {
    const meta = eventMeta({
      id: status, title: "Time A x Time B", sport: "football",
      startTime: "2026-12-02T20:00:00-03:00", status,
      competition: { name: "Copa do Brasil", stage: "Quartas de final" },
      channels: []
    }, new Date("2026-12-02T19:00:00-03:00"));
    assert.equal(meta.genres[0], "Copa do Brasil • Quartas de final");
    assert.ok(meta.description.startsWith("⚽ Futebol • Copa do Brasil"));
  }
});

test("localiza cidades conhecidas sem traduzir o nome oficial do estádio", async () => {
  const { localizeStadium } = await import("./pt-br-localizations.js");
  assert.equal(localizeStadium("Stamford Bridge, London"), "Stamford Bridge, Londres");
  assert.equal(localizeStadium("Etihad Stadium, Manchester"), "Etihad Stadium, Manchester");
  assert.equal(localizeStadium("Allianz Arena, München"), "Allianz Arena, Munique");
  assert.equal(localizeStadium("San Siro, Milano"), "San Siro, Milão");
  assert.equal(localizeStadium("Anfield, Liverpool"), "Anfield, Liverpool");
  assert.equal(localizeStadium("Wembley Stadium"), "Wembley Stadium");
  assert.equal(localizeStadium(null), null);
});

test("aplica a localização em português na descrição da partida", () => {
  const meta = eventMeta({
    id: "london", title: "Chelsea x Crystal Palace", sport: "football",
    startTime: "2026-12-02T16:30:00-03:00", status: "scheduled",
    competition: { name: "Campeonato Inglês" }, channels: [],
    stadium: "Stamford Bridge, London"
  }, new Date("2026-12-02T12:00:00-03:00"));
  assert.match(meta.description, /🏟️ Stamford Bridge, Londres/);
});

test("formata listas de canais com conjunção e pontuação corretas", () => {
  assert.equal(formatChannelList([]), "");
  assert.equal(formatChannelList(["ESPN"]), "ESPN");
  assert.equal(formatChannelList(["ESPN", "DISNEY+"]), "ESPN e Disney+");
  assert.equal(formatChannelList(["GLOBO", "PREMIERE", "CAZÉTV"]), "Globo, Premiere e CazéTV");
  assert.equal(formatChannelList(["ESPN", "SPORTV", "DISNEY+", "APPLE TV"]), "ESPN, sportv, Disney+ e Apple TV");
  assert.equal(formatChannelList(["NOVO CANAL", "HBO MAX", "YOUTUBE (ESPN BRASIL)"]), "Novo Canal, HBO Max e YouTube (ESPN Brasil)");
});

test("padroniza a grafia das marcas e preserva nomes desconhecidos", () => {
  assert.equal(normalizeChannelName("APPLE TV"), "Apple TV");
  assert.equal(normalizeChannelName("BANDSPORTS"), "BandSports");
  assert.equal(normalizeChannelName("CANAL GOAT"), "Canal GOAT");
  assert.equal(normalizeChannelName("CAZÉTV"), "CazéTV");
  assert.equal(normalizeChannelName("GE TV"), "GE TV");
  assert.equal(normalizeChannelName("SPORTV"), "sportv");
  assert.equal(normalizeChannelName("SPORTYNET"), "SportyNet");
  assert.equal(normalizeChannelName("XSPORTS"), "Xsports");
  assert.equal(normalizeChannelName("YOUTUBEESPN BRASIL"), "YouTube (ESPN Brasil)");
  assert.equal(normalizeChannelName("CANAL DESCONHECIDO"), "Canal Desconhecido");
  assert.equal(normalizeChannelName("YOUTUBE (ESPN BRASIL)"), "YouTube (ESPN Brasil)");
  assert.equal(normalizeChannelName("HBO MAX"), "HBO Max");
  assert.equal(normalizeChannelName("TV CULTURA"), "TV Cultura");
  assert.equal(normalizeChannelName("NOVO CANAL HD"), "Novo Canal HD");
});

test("usa nomes padronizados e pontuação correta na descrição", () => {
  const meta = eventMeta({
    id: "channel-grammar", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-02T16:30:00-03:00", status: "scheduled",
    competition: { name: "Campeonato" },
    channels: [{ name: "GLOBO" }, { name: "PREMIERE" }, { name: "CAZÉTV" }]
  }, new Date("2026-12-02T12:00:00-03:00"));
  assert.match(meta.description, /📺 Globo, Premiere e CazéTV/);
});

test("mantém os catálogos na ordem e com os nomes definidos para o addon", () => {
  assert.deepEqual(
    CATALOG_DEFINITIONS.map(({ id, name }) => [id, name]),
    [
      ["live", "Ao Vivo Agora!"],
      ["today", "Jogos de Hoje"],
      ["tomorrow", "Jogos de Amanhã"]
    ]
  );
});

test("expira partidas agendadas ou com status secundário após a estimativa e tolerância de 15 minutos", () => {
  const now = new Date("2026-12-02T22:11:00-03:00");
  const groups = classifyEvents([
    event("stale-scheduled", "2026-12-02T20:00:00-03:00"),
    { ...event("stale-espn-live", "2026-12-02T20:00:00-03:00", "live"), statusSource: "espn" }
  ], now);

  assert.equal(groups.live.length, 0);
  assert.deepEqual(groups.today.map((item) => item.id), ["stale-scheduled", "stale-espn-live"]);
});

test("remove partida encerrada pelo Futebol na TV mesmo antes da estimativa", () => {
  const now = new Date("2026-12-02T20:30:00-03:00");
  const groups = classifyEvents([
    { ...event("futebolnatv-finished", "2026-12-02T20:00:00-03:00", "finished"), statusSource: "futebolnatv" }
  ], now);

  assert.equal(groups.live.length, 0);
  assert.equal(groups.today.length, 0);
});

test("partidas adiadas e suspensas voltam para Jogos de Hoje sem entrar em Ao Vivo Agora", () => {
  const now = new Date("2026-12-02T21:00:00-03:00");
  for (const status of ["postponed", "suspended"]) {
    const groups = classifyEvents([event(status, "2026-12-02T20:00:00-03:00", status)], now);
    assert.equal(groups.live.length, 0);
    assert.deepEqual(groups.today.map((item) => item.status), [status]);
    const meta = eventMeta(groups.today[0], now);
    assert.equal(meta.status, status === "postponed" ? "Partida adiada" : "Partida suspensa");
    assert.match(meta.description, status === "postponed" ? /⚠️ Partida adiada/ : /⚠️ Partida suspensa/);
  }
});
    


test("preserva identidade de partidas encerradas fora do catálogo e atualiza os canais", () => {
  const archived = {
    id: "match-archived",
    title: "Time A x Time B",
    startTime: "2026-12-02T20:00:00-03:00",
    status: "live",
    channels: [{ name: "TNT" }]
  };
  const current = [
    { ...archived, status: "finished", channels: [{ name: "TNT HD" }] },
    { id: "match-without-channels", title: "Time C x Time D", channels: [] }
  ];

  const retained = mergeRetainedChannelEvents([], [archived]);
  const afterFinish = mergeRetainedChannelEvents(retained, current);

  assert.deepEqual(afterFinish.map((item) => item.id), ["match-archived"]);
  assert.deepEqual(afterFinish[0].channels, [{ name: "TNT HD" }]);
  assert.equal(
    classifyEvents(current, new Date("2026-12-03T00:00:00-03:00")).live.length,
    0
  );
});

test("não apaga a última lista de canais retida quando a fonte deixa de enviar canais", () => {
  const retained = mergeRetainedChannelEvents([], [{
    id: "match-1",
    title: "Time A x Time B",
    channels: [{ name: "ESPN" }, { name: "TNT" }]
  }]);

  const updated = mergeRetainedChannelEvents(retained, [{
    id: "match-1",
    title: "Time A x Time B",
    status: "finished",
    channels: []
  }]);

  assert.deepEqual(updated[0].channels, [{ name: "ESPN" }, { name: "TNT" }]);
});

test("mantém histórico de múltiplas partidas e atualiza apenas a partida correspondente", () => {
  const retained = mergeRetainedChannelEvents([], [
    { id: "match-1", title: "A x B", channels: [{ name: "SBT" }] },
    { id: "match-2", title: "C x D", channels: [{ name: "ESPN" }] }
  ]);
  const updated = mergeRetainedChannelEvents(retained, [
    { id: "match-1", title: "A x B", status: "finished", channels: [{ name: "SBT HD" }] }
  ]);

  assert.deepEqual(updated.map((item) => item.id), ["match-1", "match-2"]);
  assert.deepEqual(updated[0].channels, [{ name: "SBT HD" }]);
  assert.deepEqual(updated[1].channels, [{ name: "ESPN" }]);
});


test("eventMeta mantém somente canais originais e não inclui resumos de addons", () => {
  const meta = eventMeta({
    id: "channel-guide", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-02T20:00:00-03:00", status: "scheduled",
    competition: { name: "Campeonato" }, channels: [{ name: "ESPN" }]
  }, new Date("2026-12-02T12:00:00-03:00"));
  assert.match(meta.description, /📺 ESPN/);
  assert.doesNotMatch(meta.description, /NTC TV|BswebTV|Tvvio|Meu Futebol|TVPlay|GuiRepo TV|📡/);
  assert.ok(meta.links.every(link => ["channel", "addon-channel"].includes(link.category)));
  for (const field of ["availableChannelsByAddon", "unmatchedChannels", "streams", "tabs"]) assert.equal(Object.hasOwn(meta, field), false);
});


test("partida marcada como live com início às 17h permanece em Jogos de Hoje pela manhã", () => {
  const now = new Date("2026-12-11T09:40:00-03:00");
  const groups = classifyEvents([
    { ...event("future-live-flag", "2026-12-11T17:00:00-03:00", "live"), statusSource: "futebolnatv", listedInLiveBucket: true }
  ], now);
  assert.equal(groups.live.length, 0);
  assert.deepEqual(groups.today.map((item) => item.id), ["future-live-flag"]);
  assert.equal(groups.today[0].status, "scheduled");
});

test("remove status live antigo depois da duração estimada mesmo quando veio do Futebol na TV", () => {
  const now = new Date("2026-12-11T09:40:00-03:00");
  const groups = classifyEvents([
    { ...event("old-live-flag", "2026-12-10T17:00:00-03:00", "live"), statusSource: "futebolnatv", listedInLiveBucket: true }
  ], now);
  assert.equal(groups.live.length, 0);
  assert.equal(groups.today.length, 0);
  assert.equal(groups.tomorrow.length, 0);
});


test("mantém package, builder e manifesto sincronizados em 0.3.0", async () => {
  const fs = await import("node:fs/promises");
  const packageJson = JSON.parse(await fs.readFile("package.json", "utf8"));
  const builderSource = await fs.readFile("scripts/build-addon-catalogs.js", "utf8");
  const manifest = JSON.parse(await fs.readFile("addon/manifest.json", "utf8"));
  assert.equal(packageJson.version, "0.3.0");
  assert.ok(builderSource.includes('version: "0.3.0"'));
  assert.equal(manifest.version, "0.3.0");
  assert.deepEqual(manifest.resources, ["catalog", "meta", "stream"]);
  assert.deepEqual(manifest.types, ["channel"]);
  assert.deepEqual(manifest.idPrefixes, ["nuvio-guide-"]);
});

test("gera addon-channel com IDs ordenados e mantém canal sem mapeamento como metadata", () => {
  const meta = eventMeta({
    id: "addon-channel-links",
    title: "Time A x Time B",
    sport: "football",
    startTime: "2026-12-15T20:00:00-03:00",
    status: "scheduled",
    competition: { name: "Campeonato" },
    channels: [{ name: "ESPN" }, { name: "SPORTV+" }, { name: "BAND" }]
  }, new Date("2026-12-15T12:00:00-03:00"));

  assert.deepEqual(meta.links.map(({ name, category, ids }) => ({ name, category, ...(ids ? { ids } : {}) })), [
    { name: "ESPN (Fenix TV)", category: "addon-channel", ids: ["tv:fenix:espn"] },
    { name: "sportv+", category: "channel" },
    { name: "Band (Fenix TV)", category: "addon-channel", ids: ["tv:fenix:band", "tv:fenix:bandsp", "tv:fenix:bandsp2"] }
  ]);
  for (const link of meta.links) {
    if (link.providerMappings) {
      assert.ok(Object.keys(link.providerMappings).every((id) => ["froststream", "ntc-tv", "bsweb-tv"].includes(id)));
      assert.ok(Object.values(link.providerMappings).every((items) =>
        Array.isArray(items) && items.every((item) => typeof item.id === "string" && item.streamType === "tv")
      ));
    }
  }
});


test("mantém partida agendada sem canais reconhecidos mesmo após a duração estimada", () => {
  const now = new Date("2026-12-19T18:30:00-03:00");
  const groups = classifyEvents([{
    id: "manchester-city-no-channel",
    title: "Manchester City x Hull City",
    sport: "football",
    startTime: "2026-12-19T12:00:00-03:00",
    status: "scheduled",
    competition: { name: "Campeonato Inglês" },
    channels: []
  }], now);
  assert.equal(groups.live.length, 0);
  assert.equal(groups.today.length, 1);
  assert.deepEqual(groups.today[0].channels, []);
  assert.equal(eventMeta(groups.today[0], now).name, "Manchester City x Hull City");
});
