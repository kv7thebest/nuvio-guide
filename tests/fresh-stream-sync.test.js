import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { eventMeta } from "../scripts/build-addon-catalogs.js";

test("metadados preservam canais da grade sem resolver IDs ou streams", () => {
  const meta = eventMeta({
    id: "metadata-only", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-15T20:00:00-03:00", status: "scheduled",
    competition: { name: "Campeonato" }, channels: [{ name: "ESPN" }, { name: "TNT" }]
  }, new Date("2026-12-15T12:00:00-03:00"));

  assert.deepEqual(meta.links, [
    { name: "ESPN", category: "channel" },
    { name: "TNT", category: "channel" }
  ]);
  assert.match(meta.description, /📺 ESPN e TNT/);
  for (const field of ["streams", "tabs", "availableChannelsByAddon", "unmatchedChannels"]) {
    assert.equal(Object.hasOwn(meta, field), false);
  }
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
    assert.ok((meta.links || []).every(link => link.category === "channel"));
    assert.doesNotMatch(meta.description || "", /Fenix TV|FENIXTV|📡/i);
  }
});
