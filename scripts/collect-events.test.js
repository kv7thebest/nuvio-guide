import test from "node:test";
import assert from "node:assert/strict";
import { extractDetailStadium, mergePageEvents } from "./collect-events.js";

test("extrai o nome do estádio da seção Informações da partida", () => {
  const html = `
    <main>
      <section>
        <h2>Informações</h2>
        <p>Brasileirão Série A · Rodada 30</p>
        <p>Domingo, 11 de outubro de 2026, 17:30</p>
        <p>Estádio do Maracanã, Rio de Janeiro</p>
        <p>Árbitro: Rafael Rodrigo Klein, Brazil</p>
      </section>
    </main>`;
  assert.equal(extractDetailStadium(html), "Estádio do Maracanã");
});

test("não inventa estádio quando a informação não está disponível", () => {
  const html = "<main><h2>Informações</h2><p>Data: 02/12</p><p>Hora: 15:00</p></main>";
  assert.equal(extractDetailStadium(html), null);
});

test("encontra o link da ficha mesmo quando o cartão não é article.match", async () => {
  const { parsePage } = await import("./collect-events.js");
  const html = `
    <div class="match-card">
      <a class="m-link" href="/aovivo/flamengo-x-chapecoense-30aefe3599ee.html">
        <div class="match-info">
          <span>21:30</span>
          <img alt="Flamengo" src="/flamengo.png">
          <img alt="Chapecoense" src="/chapecoense.png">
        </div>
      </a>
    </div>`;
  const [event] = parsePage(html, { bucket: "today" });
  assert.equal(event.detailUrl, "https://www.futebolnatv.com.br/aovivo/flamengo-x-chapecoense-30aefe3599ee.html");
});

test("aceita estádio com rótulo seguido de dois-pontos e remove a cidade", () => {
  const html = "<main><h2>Informações</h2><p>Estádio: Arena Fonte Nova, em Salvador</p></main>";
  assert.equal(extractDetailStadium(html), "Estádio Arena Fonte Nova");
});

test("associa a ficha da partida pelo nome dos times mesmo fora do cartão", async () => {
  const { parsePage } = await import("./collect-events.js");
  const html = '<div class="match-card"><div class="match-info"><span>16:30</span><img alt="Liverpool" src="/liverpool.png"><img alt="Sunderland" src="/sunderland.png"></div></div><a href="/aovivo/liverpool-x-sunderland-7ab57e3f5834.html">Detalhes</a>';
  const [event] = parsePage(html, { bucket: "today" });
  assert.equal(event.detailUrl, "https://www.futebolnatv.com.br/aovivo/liverpool-x-sunderland-7ab57e3f5834.html");
});

test("associa cada cartão à sua própria ficha quando há várias partidas na página", async () => {
  const { parsePage } = await import("./collect-events.js");
  const html = `
    <article class="match">
      <a class="m-link" href="/aovivo/athletico-pr-x-sao-paulo-111111.html"></a>
      <div class="m-body"><div class="m-time">18:00</div><div class="m-teams">
        <img alt="Athletico PR"><img alt="São Paulo">
      </div></div>
    </article>
    <article class="match">
      <a class="m-link" href="/aovivo/flamengo-x-chapecoense-222222.html"></a>
      <div class="m-body"><div class="m-time">20:00</div><div class="m-teams">
        <img alt="Flamengo"><img alt="Chapecoense">
      </div></div>
    </article>`;
  const events = parsePage(html, { bucket: "today" });
  assert.equal(events.length, 2);
  assert.equal(events[0].detailUrl, "https://www.futebolnatv.com.br/aovivo/athletico-pr-x-sao-paulo-111111.html");
  assert.equal(events[1].detailUrl, "https://www.futebolnatv.com.br/aovivo/flamengo-x-chapecoense-222222.html");
});


test("extrai estádio e cidade quando a aba Resumo não usa o rótulo Estádio", () => {
  const html = `
    <section class="summary">
      <div class="information-card">
        <h3>Informações</h3>
        <div class="row"><span>Brasileirão Série A · Rodada 38</span></div>
        <div class="row"><span>Quarta-feira, 2 de dezembro de 2026, 21:30</span></div>
        <div class="row"><span>Arena da Baixada, Curitiba</span></div>
        <div class="row"><span>Árbitro: Wilton Sampaio</span></div>
      </div>
    </section>`;
  assert.equal(extractDetailStadium(html), "Arena da Baixada, Curitiba");
});

test("não confunde competição ou horário com o estádio", () => {
  const html = `
    <section><h3>Informações</h3>
      <div>Brasileirão Série A · Rodada 38</div>
      <div>Quarta-feira, 2 de dezembro de 2026, 21:30</div>
      <div>Árbitro: Wilton Sampaio</div>
    </section>`;
  assert.equal(extractDetailStadium(html), null);
});


test("extrai o estádio do fragmento dinâmico da aba Resumo", () => {
  const html = `
    <div data-part="tabpanel-resumo">
      <section>
        <h2>Informações</h2>
        <dl>
          <div><dd>Brasileirão Série A · Rodada 38</dd></div>
          <div><dd>Quarta-feira, 2 de dezembro de 2026, 21:30</dd></div>
          <div><dd>Estádio do Maracanã, Rio de Janeiro</dd></div>
          <div><dd>Árbitro: Edina Alves Batista</dd></div>
        </dl>
      </section>
    </div>`;
  assert.equal(extractDetailStadium(html), "Estádio do Maracanã, Rio de Janeiro");
});

test("extrai o estádio sem o prefixo quando o site mostra apenas nome e cidade", () => {
  const html = `
    <div data-part="tabpanel-resumo">
      <dl>
        <div><dd>Brasileirão Série A · Rodada 38</dd></div>
        <div><dd>Quarta-feira, 2 de dezembro de 2026, 21:30</dd></div>
        <div><dd>Arena da Baixada, Curitiba</dd></div>
        <div><dd>Árbitro: Wilton Sampaio</dd></div>
      </dl>
    </div>`;
  assert.equal(extractDetailStadium(html), "Arena da Baixada, Curitiba");
});

test("extrai o estádio do Resumo mesmo quando não existe campo de árbitro", () => {
  const html = `
    <div data-part="tabpanel-resumo">
      <dl>
        <div><dd>Campeonato Espanhol · Rodada 23</dd></div>
        <div><dd>02/12/2026, 15:00</dd></div>
        <div><dd>Reale Arena, San Sebastián</dd></div>
      </dl>
    </div>`;
  assert.equal(extractDetailStadium(html), "Reale Arena, San Sebastián");
});

test("extrai o estádio do Resumo quando a data não contém dia da semana", () => {
  const html = `
    <div data-part="tabpanel-resumo">
      <dl>
        <div><dd>Rodada 16</dd></div>
        <div><dd>2 de dezembro, 16:45</dd></div>
        <div><dd>Dens Park, Dundee</dd></div>
        <div><dd>Árbitro: John Beaton</dd></div>
      </dl>
    </div>`;
  assert.equal(extractDetailStadium(html), "Dens Park, Dundee");
});

test("não confunde aviso de escalações com nome de estádio", () => {
  const html = `
    <div data-part="tabpanel-resumo">
      <dl>
        <div><dd>2 de dezembro, 22:00</dd></div>
        <div><dd>As escalações aparecem aqui perto do início da partida.</dd></div>
      </dl>
    </div>`;
  assert.equal(extractDetailStadium(html), null);
});


test("detecta partida ao vivo na página de hoje pelo minuto de jogo", async () => {
  const { parsePage } = await import("./collect-events.js");
  const html = `
    <article class="match">
      <a class="m-link" href="/aovivo/real-sociedad-x-real-madrid-333333.html"></a>
      <div class="m-body"><div class="m-time">1' 15:00</div><div class="m-teams">
        <img alt="Real Sociedad"><img alt="Real Madrid">
      </div></div>
    </article>`;
  const [match] = parsePage(html, { bucket: "today" }, Date.parse("2026-12-02T15:01:00-03:00"));
  assert.equal(match.status, "live");
  assert.match(match.startTime, /T15:00:00-03:00$/);
});

test("identifica partida encerrada na página de hoje", async () => {
  const { parsePage } = await import("./collect-events.js");
  const html = `
    <article class="match">
      <a class="m-link" href="/aovivo/time-a-x-time-b-444444.html"></a>
      <div class="m-body"><div class="m-time">15:00 FIM</div><div class="m-teams">
        <img alt="Time A"><img alt="Time B">
      </div></div>
    </article>`;
  const [match] = parsePage(html, { bucket: "today" });
  assert.equal(match.status, "finished");
});


test("extrai horário quando o minuto e os nomes dos times ficam colados no texto", async () => {
  const { parsePage } = await import("./collect-events.js");
  const html = `
    <article class="match" data-status="live">
      <a class="m-link" href="/aovivo/real-sociedad-x-real-madrid-555555.html"></a>
      <div class="m-head"><p>Campeonato Espanhol - Rodada 23</p></div>
      <div class="m-body">
        <div class="m-time"><strong>5'</strong> <small>15:00</small></div>
        <div class="m-teams">
          <div class="m-team"><img alt="Real Sociedad"><span class="m-name">Real Sociedad</span></div>
          <div class="m-team"><img alt="Real Madrid"><span class="m-name">Real Madrid</span></div>
        </div>
      </div>
    </article>`;
  const [match] = parsePage(html, { bucket: "today" }, Date.parse("2026-12-02T15:05:00-03:00"));
  assert.equal(match.title, "Real Sociedad x Real Madrid");
  assert.equal(match.status, "live");
  assert.match(match.startTime, /T15:00:00-03:00$/);
});


test("partida encerrada é removida e não volta por uma cópia agendada na mesma coleta", () => {
  const all = new Map();
  const finishedIds = new Set();
  const scheduled = { id: "match-1", title: "Time A x Time B", startTime: "2026-12-02T20:00:00-03:00", status: "scheduled" };
  const live = { ...scheduled, status: "live" };
  const finished = { ...scheduled, status: "finished" };

  mergePageEvents(all, finishedIds, [live], Date.parse("2026-12-02T20:10:00-03:00"));
  assert.equal(all.get("match-1").status, "live");

  mergePageEvents(all, finishedIds, [finished], Date.parse("2026-12-02T20:10:00-03:00"));
  assert.equal(all.has("match-1"), false);

  // A página Jogos de hoje pode ainda trazer uma cópia antiga como agendada.
  mergePageEvents(all, finishedIds, [scheduled], Date.parse("2026-12-02T20:10:00-03:00"));
  assert.equal(all.has("match-1"), false);
});

test("partida ao vivo substitui a versão agendada e a agendada não a rebaixa", () => {
  const all = new Map();
  const finishedIds = new Set();
  const scheduled = { id: "match-2", startTime: "2026-12-02T20:00:00-03:00", status: "scheduled" };
  const live = { id: "match-2", startTime: "2026-12-02T20:00:00-03:00", status: "live" };

  const now = Date.parse("2026-12-02T20:10:00-03:00");
  mergePageEvents(all, finishedIds, [scheduled], now);
  mergePageEvents(all, finishedIds, [live], now);
  mergePageEvents(all, finishedIds, [scheduled], now);

  assert.equal(all.get("match-2").status, "live");
});

test("reaplica os escudos oficiais em cache e não deixa o site sobrescrevê-los", async () => {
  const { applyCachedTeamLogos } = await import("./collect-events.js");
  const events = [{
    homeTeam: { name: "São Paulo", logo: "https://site.example/mini-sao-paulo.png" },
    awayTeam: { name: "Time sem cache", logo: "https://site.example/time.png" }
  }];
  const applied = applyCachedTeamLogos(events, {
    teams: { "sao paulo": { logoPath: "assets/team-logos/sao-paulo.png", provider: "api-football" } }
  });
  assert.equal(applied, 1);
  assert.equal(events[0].homeTeam.logo, "assets/team-logos/sao-paulo.png");
  assert.equal(events[0].awayTeam.logo, "https://site.example/time.png");
});

test("não aceita caminhos fora do diretório oficial de escudos", async () => {
  const { applyCachedTeamLogos } = await import("./collect-events.js");
  const events = [{ homeTeam: { name: "Time A", logo: "https://site.example/time.png" } }];
  applyCachedTeamLogos(events, { teams: { "time a": { logoPath: "../../outside.png" } } });
  assert.equal(events[0].homeTeam.logo, "https://site.example/time.png");
});


test("mantém o Futebol na TV como fonte principal quando já marcou a partida como ao vivo", async () => {
  const { applySecondaryStatuses } = await import("./collect-events.js");
  const events = new Map([["match-live", {
    id: "match-live", status: "live", statusSource: "futebolnatv"
  }]]);
  const finishedIds = new Set();

  const result = applySecondaryStatuses(events, finishedIds, new Map([
    ["match-live", "scheduled"]
  ]));

  assert.equal(events.get("match-live").status, "live");
  assert.equal(events.get("match-live").statusSource, "futebolnatv");
  assert.deepEqual(result, { updated: 0, removed: 0 });
});

test("usa a ESPN apenas como complemento para uma partida ainda agendada", async () => {
  const { applySecondaryStatuses } = await import("./collect-events.js");
  const events = new Map([["match-pending", {
    id: "match-pending", status: "scheduled"
  }]]);
  const finishedIds = new Set();

  const result = applySecondaryStatuses(events, finishedIds, new Map([
    ["match-pending", "live"]
  ]));

  assert.equal(events.get("match-pending").status, "live");
  assert.equal(events.get("match-pending").statusSource, "espn");
  assert.deepEqual(result, { updated: 1, removed: 0 });
});

test("remove partida ao vivo quando a ESPN confirma oficialmente o encerramento", async () => {
  const { applySecondaryStatuses } = await import("./collect-events.js");
  const events = new Map([["match-finished", {
    id: "match-finished", status: "live", statusSource: "futebolnatv"
  }]]);
  const finishedIds = new Set();

  const result = applySecondaryStatuses(events, finishedIds, new Map([
    ["match-finished", "finished"]
  ]));

  assert.equal(events.has("match-finished"), false);
  assert.equal(finishedIds.has("match-finished"), true);
  assert.deepEqual(result, { updated: 0, removed: 1 });
});


test("identifica partidas adiadas e suspensas no texto do Futebol na TV", async () => {
  const { parsePage } = await import("./collect-events.js");
  const makeHtml = (label) => `
    <article class="match">
      <a class="m-link" href="/aovivo/time-a-x-time-b-999999.html"></a>
      <div class="m-body"><div class="m-time">20:00</div><div class="m-teams">
        <img alt="Time A"><img alt="Time B">
      </div><span>${label}</span></div>
    </article>`;
  const [postponed] = parsePage(makeHtml("Partida adiada"), { bucket: "today" });
  const [suspended] = parsePage(makeHtml("Partida suspensa"), { bucket: "live" });
  assert.equal(postponed.status, "postponed");
  assert.equal(suspended.status, "suspended");
  assert.equal(postponed.statusSource, "futebolnatv");
  assert.equal(suspended.statusSource, "futebolnatv");
});

test("status adiado ou suspenso prevalece sobre cópias agendadas ou ao vivo", () => {
  for (const status of ["postponed", "suspended"]) {
    const all = new Map();
    const finishedIds = new Set();
    mergePageEvents(all, finishedIds, [{ id: "match-status", status }]);
    mergePageEvents(all, finishedIds, [{ id: "match-status", status: "live" }]);
    mergePageEvents(all, finishedIds, [{ id: "match-status", status: "scheduled" }]);
    assert.equal(all.get("match-status").status, status);
  }
});


test("não classifica como ao vivo uma partida das 17h só porque a página/card menciona transmissão ao vivo", async () => {
  const { parsePage } = await import("./collect-events.js");
  const now = Date.parse("2026-12-11T09:40:00-03:00");
  const html = `
    <article class="match">
      <a class="m-link" href="/aovivo/time-a-x-time-b-101010.html"></a>
      <div class="m-body">
        <div class="m-time">17:00</div>
        <div class="m-teams"><img alt="Time A"><img alt="Time B"></div>
        <span class="badge">Transmissão ao vivo</span>
      </div>
    </article>`;
  const [match] = parsePage(html, { bucket: "live" }, now);
  assert.equal(match.status, "scheduled");
  assert.equal(match.listedInLiveBucket, false);
  assert.match(match.startTime, /T17:00:00-03:00$/);
});

test("status live antigo é rebaixado quando a cópia atual está fora da janela de início", () => {
  const all = new Map();
  const finishedIds = new Set();
  const now = Date.parse("2026-12-11T09:40:00-03:00");
  const kickoff = "2026-12-11T17:00:00-03:00";
  mergePageEvents(all, finishedIds, [{
    id: "future-match", startTime: kickoff, status: "live",
    statusSource: "futebolnatv", listedInLiveBucket: true
  }], now);
  mergePageEvents(all, finishedIds, [{
    id: "future-match", startTime: kickoff, status: "scheduled",
    statusSource: "futebolnatv", listedInLiveBucket: false
  }], now);
  assert.equal(all.get("future-match").status, "scheduled");
  assert.equal(all.get("future-match").listedInLiveBucket, false);
});

test("partida confirmada como encerrada é removida imediatamente, sem carência artificial", async () => {
  const { applyLiveAgoraExitGrace } = await import("./collect-events.js");
  const all = new Map([["ended", {
    id: "ended", status: "finished", startTime: "2026-12-11T08:00:00-03:00"
  }]]);
  const finishedIds = new Set();
  const result = applyLiveAgoraExitGrace(all, finishedIds, new Map(),
    Date.parse("2026-12-11T09:40:00-03:00"));
  assert.equal(all.has("ended"), false);
  assert.equal(finishedIds.has("ended"), true);
  assert.equal(result.pendingExit, 0);
});


test("não preserva status live antigo quando a partida ainda vai começar", () => {
  const all = new Map();
  const finishedIds = new Set();
  const now = Date.parse("2026-12-11T09:40:00-03:00");
  const future = {
    id: "future-live", startTime: "2026-12-11T17:00:00-03:00",
    status: "live", statusSource: "futebolnatv", listedInLiveBucket: true
  };
  mergePageEvents(all, finishedIds, [future], now);
  assert.equal(all.get("future-live").status, "scheduled");
  assert.equal(all.get("future-live").listedInLiveBucket, false);
});


test("inclui Manchester City mesmo sem canais reconhecidos e cria identidade com horário", async () => {
  const { parsePage } = await import("./collect-events.js");
  const html = "<article class='match'><a class='m-link' href='/aovivo/manchester-city-x-hull-city-abc123.html'></a>" +
    "<div class='m-head'><p>Campeonato Inglês - Rodada 16</p></div><div class='m-body'>" +
    "<div class='m-time'>12:00</div><div class='m-teams'>" +
    "<div class='m-team' data-team-name='Manchester City'><span class='m-name'>Manchester City</span></div>" +
    "<div class='m-team'><span class='m-name'>Hull City</span></div></div></div></article>";
  const [match] = parsePage(html, { bucket: "today" }, Date.parse("2026-12-19T09:00:00-03:00"));
  assert.equal(match.title, "Manchester City x Hull City");
  assert.deepEqual(match.channels, []);
  assert.match(match.id, /2026-12-19-1200-manchester-city-x-hull-city/);
});

test("não colapsa duas partidas dos mesmos clubes em horários diferentes no mesmo dia", async () => {
  const { parsePage } = await import("./collect-events.js");
  const card = (time, slug) => "<article class='match'><a class='m-link' href='/aovivo/manchester-city-x-hull-city-" + slug +
    ".html'></a><div class='m-body'><div class='m-time'>" + time +
    "</div><div class='m-teams'><img alt='Manchester City'><img alt='Hull City'></div></div></article>";
  const events = parsePage(card("12:00", "one") + card("20:00", "two"), {
    bucket: "today"
  }, Date.parse("2026-12-19T09:00:00-03:00"));
  assert.equal(events.length, 2);
  assert.notEqual(events[0].id, events[1].id);
});

test("não remove fixture só porque saiu da página ao vivo após a tolerância", async () => {
  const { applyLiveAgoraExitGrace } = await import("./collect-events.js");
  const id = "fixture-kept";
  const now = Date.parse("2026-12-19T15:30:00-03:00");
  const event = { id, startTime: "2026-12-19T13:00:00-03:00", status: "live",
    statusSource: "futebolnatv", listedInLiveBucket: false };
  const all = new Map([[id, event]]);
  const previous = new Map([[id, { id, listedInLiveBucket: true,
    missingFromLiveSince: "2026-12-19T15:00:00-03:00" }]]);
  const result = applyLiveAgoraExitGrace(all, new Set(), previous, now);
  assert.equal(all.has(id), true);
  assert.equal(all.get(id).status, "scheduled");
  assert.equal(all.get(id).listedInLiveBucket, false);
  assert.equal(result.reclassifiedAfterGrace, 1);
});

test("status externo adiado é preservado no catálogo em vez de excluir a partida", async () => {
  const { applySecondaryStatuses } = await import("./collect-events.js");
  const event = { id: "postponed-game", status: "scheduled", channels: [] };
  const events = new Map([[event.id, event]]);
  const result = applySecondaryStatuses(events, new Set(), new Map([[event.id, "postponed"]]));
  assert.equal(events.has(event.id), true);
  assert.equal(event.status, "postponed");
  assert.deepEqual(result, { updated: 1, removed: 0 });
});
