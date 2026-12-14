import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("a configuração possui exclusivamente o addon Fenix TV", () => {
  const mappings = JSON.parse(fs.readFileSync("config/tv-addon-mappings.json", "utf8"));
  assert.deepEqual(mappings.addons.map(addon => addon.id), ["fenixtv"]);
  assert.equal(mappings.addons[0].name, "Fenix TV");
  const providers = JSON.parse(fs.readFileSync("config/providers.json", "utf8"));
  assert.deepEqual(providers.providers.map(provider => provider.addonId), ["fenixtv"]);
  const priority = JSON.parse(fs.readFileSync("config/tv-addon-priority.json", "utf8"));
  assert.deepEqual(priority.addons, ["fenixtv"]);
  assert.deepEqual(JSON.parse(fs.readFileSync("config/tv-addon-provider-source-limits.json", "utf8")).rules, []);
});
test("nenhuma descrição de evento contém resumo por addon ou links addon-channel", () => {
  const builder = fs.readFileSync("scripts/build-addon-catalogs.js", "utf8");
  assert.doesNotMatch(builder, /formatGroupedAddonChannels|availableChannelsByAddon|addon-channel|NTC TV|BswebTV|Tvvio|Meu Futebol|TVPlay|GuiRepo TV/);
});
