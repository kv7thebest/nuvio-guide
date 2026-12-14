import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { loadTvAddonMappings, resolveEventStreams } from "../scripts/tv-addon-resolver.js";

test("event channels resolve only to configured Fenix TV labels without static playback URLs", () => {
  const result = resolveEventStreams({ channels: ["ESPN", "HBO MAX", "UNKNOWN"] }, { mappings: loadTvAddonMappings() });
  assert.equal(result.availableChannelsByAddon.every(x => x.addonId === "fenixtv"), true);
  assert.ok(result.availableChannelsByAddon.some(x => x.channelName === "ESPN"));
  assert.deepEqual(result.unmatchedChannels, ["Unknown"]);
  assert.deepEqual(result.streams, []);
});

test("build publishes stream in manifest but does not generate static stream files", () => {
  const output = execFileSync(process.execPath, ["scripts/build-addon-catalogs.js"], { cwd: process.cwd(), encoding: "utf8", timeout: 120000 });
  const summary = JSON.parse(output);
  const manifest = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  const catalog = JSON.parse(fs.readFileSync("addon/catalog/channel/events.json", "utf8"));
  assert.deepEqual(manifest.resources, ["catalog", "meta", "stream"]);
  assert.deepEqual(manifest.types, ["channel"]);
  assert.deepEqual(manifest.idPrefixes, ["nuvio-guide-"]);
  assert.deepEqual(manifest.catalogs.map(x => x.id), ["live", "today", "tomorrow"]);
  assert.equal(fs.existsSync("addon/stream"), false);
  assert.ok(catalog.metas.length > 0);
  assert.ok(Array.isArray(summary.manifestCatalogs));
  assert.equal(summary.metaCount >= catalog.metas.length, true);
  assert.equal(Object.hasOwn(summary, "channelMatchCount"), false);
  for (const meta of catalog.metas) {
    assert.doesNotMatch(meta.description || "", /NTC TV|BswebTV|Tvvio|Meu Futebol|TVPlay|GuiRepo TV|📡/);
    assert.ok((meta.links || []).every(link => link.category === "channel"));
    for (const field of ["availableChannelsByAddon", "unmatchedChannels", "streams", "tabs"]) assert.equal(Object.hasOwn(meta, field), false);
  }
});
