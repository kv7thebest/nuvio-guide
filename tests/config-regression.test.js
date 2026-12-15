import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("manifesto publica somente catálogo e metadados", () => {
  const manifest = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  assert.deepEqual(manifest.resources, ["catalog", "meta"]);
  assert.deepEqual(manifest.types, ["channel"]);
  assert.deepEqual(manifest.catalogs.map(item => item.id), ["live", "today", "tomorrow"]);
});

test("mapeamento de canais está preparado sem IDs ou endpoints externos", () => {
  const config = JSON.parse(fs.readFileSync("config/channel-mappings.json", "utf8"));
  assert.equal(config.version, 1);
  assert.deepEqual(config.mappings, {});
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
