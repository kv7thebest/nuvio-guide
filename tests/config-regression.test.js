import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const required = ["HBO MAX","ESPN","PREMIERE","SPORTV","CAZÉTV","APPLE TV","DAZN","DISNEY+","GE TV","NSPORTS","PARAMOUNT+","PRIME VIDEO","RECORD","SPORTYNET","TV CULTURA","TV GAZETA","BANDSPORTS","Band Sports"];
test("mantém a ordem de prioridade dos addons", () => {
  const config = JSON.parse(fs.readFileSync("config/tv-addon-priority.json", "utf8"));
  assert.deepEqual(config.addons, ["ntctv","bswebtv","tvvio","meufutebol","tvplay","guirepotv"]);
});
test("mantém os grupos de canais já validados", () => {
  const config = JSON.parse(fs.readFileSync("config/tv-addon-mappings.json", "utf8"));
  const names = new Set(config.addons.flatMap((addon) => Object.keys(addon.channels ?? {})));
  for (const name of required) assert.ok(names.has(name), "grupo ausente: " + name);
});
test("mantém a ordem BRFlix TV, Rei dos Embeds e EmbedTV nos limites", () => {
  const config = JSON.parse(fs.readFileSync("config/tv-addon-provider-source-limits.json", "utf8"));
  const order = ["BRFlix TV","Rei dos Embeds","EmbedTV"];
  for (const rule of config.rules) {
    const keys = Object.keys(rule.providers ?? {});
    assert.deepEqual(keys, order.filter((name) => keys.includes(name)));
  }
});

// Revalidate CI after syncing the latest main commit.
