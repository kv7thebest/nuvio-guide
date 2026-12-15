import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("manifesto publica somente catálogo e metadados", () => {
  const manifest = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  assert.deepEqual(manifest.resources, ["catalog", "meta"]);
  assert.deepEqual(manifest.types, ["channel"]);
  assert.deepEqual(manifest.catalogs.map(item => item.id), ["live", "today", "tomorrow"]);
});

test("mapeamento segue o schema e contém somente IDs de canal no formato permitido", () => {
  const config = JSON.parse(fs.readFileSync("config/channel-mappings.json", "utf8"));
  const schema = JSON.parse(fs.readFileSync("config/channel-mappings.schema.json", "utf8"));
  assert.equal(config.version, 1);
  assert.ok(Object.keys(config.mappings).length > 0);
  assert.equal(schema.properties.version.const, 1);
  for (const [name, ids] of Object.entries(config.mappings)) {
    assert.ok(name.trim().length > 0);
    assert.ok(Array.isArray(ids) && ids.length > 0);
    assert.equal(new Set(ids).size, ids.length, name);
    for (const id of ids) assert.match(id, /^tv:fenix:[a-z0-9!]+$/i, name);
  }
  assert.equal(Object.hasOwn(config.mappings, "BAND PLAY"), false);
  assert.equal(Object.hasOwn(config.mappings, "REDE FURACÃO"), false);
  assert.deepEqual(config.mappings["HBO MAX"].at(-1), "tv:fenix:hbomax18");
});

test("o projeto não mantém artefatos ou configurações de resolução externa", () => {
  for (const path of [
    "deploy/fenix-tv-worker.js",
    "deploy/fenix-tv-worker.test.js",
    "wrangler.toml",
    "config/providers.json",
    "config/tv-addon-mappings.json",
    "config/tv-addon-priority.json",
    "config/tv-addon-provider-source-limits.json",
    "scripts/tv-addon-resolver.test.js",
    "scripts/tv-addon-resolver.js"
  ]) assert.equal(fs.existsSync(path), false, path);
});
