import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { eventMeta } from "../scripts/build-addon-catalogs.js";
import { getChannelIds } from "../scripts/channel-mappings.js";

test("metadados preservam canais da grade sem resolver IDs ou streams", () => {
  const meta = eventMeta({
    id: "metadata-only", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-15T20:00:00-03:00", status: "scheduled",
    competition: { name: "Campeonato" }, channels: [{ name: "ESPN" }, { name: "TNT" }]
  }, new Date("2026-12-15T12:00:00-03:00"));

  assert.deepEqual(meta.links, [
    { name: "ESPN (Fenix TV)", category: "addon-channel", ids: ["tv:fenix:espn"] },
    { name: "TNT (Fenix TV)", category: "addon-channel", ids: ["tv:fenix:tnt"] }
  ]);
  assert.match(meta.description, /📺 ESPN e TNT/);
  for (const field of ["streams", "tabs", "availableChannelsByAddon", "unmatchedChannels"]) {
    assert.equal(Object.hasOwn(meta, field), false);
  }
});

test("normalização encontra mapeamentos sem inventar IDs para canais indisponíveis", () => {
  assert.deepEqual(getChannelIds("disney+"), [
    "tv:fenix:disneyplus01", "tv:fenix:disneyplus02", "tv:fenix:disneyplus03",
    "tv:fenix:disneyplus04", "tv:fenix:disneyplus05", "tv:fenix:disneyplus06",
    "tv:fenix:disneyplus07", "tv:fenix:disneyplus08", "tv:fenix:disneyplus09",
    "tv:fenix:disneyplus10", "tv:fenix:disneyplus11", "tv:fenix:disneyplus12",
    "tv:fenix:disneyplus13"
  ]);
  assert.deepEqual(getChannelIds("ESPN 4"), ["tv:fenix:espn4"]);
  assert.deepEqual(getChannelIds("SPORTV"), ["tv:fenix:sportv"]);
  assert.deepEqual(getChannelIds("SPORTV+"), []);
  assert.deepEqual(getChannelIds("SPORTYNET+"), []);
  assert.deepEqual(getChannelIds("REDETV!"), ["tv:fenix:redetv", "tv:fenix:redetv!"]);
  assert.deepEqual(getChannelIds("PARAMOUNT+"), ["tv:fenix:paramount", "tv:fenix:paramountplus1", "tv:fenix:paramountplus2", "tv:fenix:paramountplus3", "tv:fenix:paramountplus03", "tv:fenix:paramountplus4", "tv:fenix:paramountplus05"]);
  assert.deepEqual(getChannelIds("CANAL GOAT"), []);
  assert.deepEqual(getChannelIds("YOUTUBE (UOL ESPORTE)"), []);
  assert.deepEqual(getChannelIds("REDE FURACÃO"), []);
});

test("build gera manifesto padrão sem recurso stream e não cria diretório de streams", () => {
  execFileSync(process.execPath, ["scripts/build-addon-catalogs.js"], {
    cwd: process.cwd(), encoding: "utf8", timeout: 120000
  });
  const manifest = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  const catalog = JSON.parse(fs.readFileSync("addon/catalog/channel/events.json", "utf8"));
  assert.deepEqual(manifest.resources, ["catalog", "meta"]);
  assert.equal(fs.existsSync("addon/stream"), false);
  assert.ok(catalog.metas.length > 0);
  for (const meta of catalog.metas) {
    assert.ok((meta.links || []).every(link => ["channel", "addon-channel"].includes(link.category)));
    assert.ok((meta.links || []).every(link => !link.ids || (link.category === "addon-channel" && /\\(Fenix TV\\)$/.test(link.name) && link.ids.every(id => /^tv:fenix:[a-z0-9!]+$/i.test(id)))));
    assert.doesNotMatch(meta.description || "", /Fenix TV|FENIXTV|📡/i);
  }
});
