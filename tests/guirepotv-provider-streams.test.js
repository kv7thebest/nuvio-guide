import test from "node:test";
import assert from "node:assert/strict";
import { loadTvAddonMappings, resolveEventStreams } from "../scripts/tv-addon-resolver.js";

test("GuiRepo TV é tratado como mapeamento de nomes, sem resolução de provedores", () => {
  const configuredMappings = loadTvAddonMappings();
  const addon = configuredMappings.find((item) => item.id === "guirepotv");
  assert.ok(addon);
  assert.equal(addon.enabled, true);

  const result = resolveEventStreams({ channels: ["BAND", "TNT", "ESPN"] }, {
    mappings: [addon],
    priority: ["guirepotv"]
  });

  assert.equal(result.hasStreams, false);
  assert.deepEqual(result.streams, []);
  assert.deepEqual(result.tabs, []);
  assert.ok(result.availableChannelsByAddon.every((item) => item.addonId === "guirepotv"));
  assert.ok(result.availableChannelsByAddon.every((item) =>
    ["addonId", "addonName", "sourceChannel", "channelName"].every((key) => Object.hasOwn(item, key))
  ));
});

test("não há propriedades de provedor, URLs ou bingeGroup nos canais mapeados", () => {
  const mappings = [{
    id: "guirepotv", name: "GuiRepo TV", enabled: true,
    channelMap: new Map([["band", ["Band SP"]]])
  }];
  mappings.pendingChannelKeys = [];
  const result = resolveEventStreams({ channels: ["BAND"] }, { mappings });

  assert.deepEqual(result.availableChannelsByAddon, [{
    addonId: "guirepotv",
    addonName: "GuiRepo TV",
    sourceChannel: "Band",
    channelName: "Band SP"
  }]);
  for (const field of ["url", "ytId", "externalUrl", "proxy", "proxyHeaders", "providerName", "bingeGroup"]) {
    assert.equal(Object.hasOwn(result.availableChannelsByAddon[0], field), false);
  }
});
