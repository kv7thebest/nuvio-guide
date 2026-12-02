import test from "node:test";
import assert from "node:assert/strict";
import { classifyEvents } from "./build-addon-catalogs.js";

const event = (id, startTime, status = "scheduled") => ({
  id, title: id, startTime, status, channels: []
});

test("separa partidas ao vivo, hoje e amanhã na data local de São Paulo", () => {
  const now = new Date("2026-12-02T15:00:00-03:00");
  const groups = classifyEvents([
    event("live", "2026-12-02T14:00:00-03:00", "live"),
    event("today", "2026-12-02T16:00:00-03:00"),
    event("tomorrow", "2026-12-03T10:00:00-03:00"),
    event("yesterday", "2026-12-01T20:00:00-03:00"),
    event("finished", "2026-12-02T14:00:00-03:00")
  ], now);

  assert.deepEqual(groups.live.map((item) => item.id), ["live"]);
  assert.deepEqual(groups.today.map((item) => item.id), ["today"]);
  assert.deepEqual(groups.tomorrow.map((item) => item.id), ["tomorrow"]);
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
