import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
test("somente Fenix TV permanece habilitado", () => {
  const mappings = JSON.parse(fs.readFileSync("config/tv-addon-mappings.json", "utf8"));
  assert.deepEqual(mappings.addons.map(x => x.id), ["fenixtv"]);
  assert.equal(mappings.addons[0].name, "Fenix TV");
  const names = mappings.addons[0].channels;
  assert.deepEqual(names["APPLE TV"], ["Apple TV 01", "Apple TV+"]);
  assert.deepEqual(names["DAZN"], ["DAZN 2"]);
  assert.equal(names["HBO MAX"].length, 21);
  assert.deepEqual(names["DISNEY+"].slice(-3), ["DISNEY+ 11", "DISNEY+ 12", "DISNEY+ 13"]);
  assert.deepEqual(JSON.parse(fs.readFileSync("config/tv-addon-priority.json", "utf8")).addons, ["fenixtv"]);
  assert.deepEqual(JSON.parse(fs.readFileSync("config/providers.json", "utf8")).providers.map(x => x.addonId), ["fenixtv"]);
  assert.deepEqual(JSON.parse(fs.readFileSync("config/tv-addon-provider-source-limits.json", "utf8")).rules, []);
});
