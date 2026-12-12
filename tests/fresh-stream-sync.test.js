import test from "node:test";
import assert from "node:assert/strict";
import {
  loadTvAddonMappings,
  resolveEventStreams,
  buildRemoteStreamsMapForEvents
} from "../scripts/tv-addon-resolver.js";

test("a resolução de partidas usa somente os mapeamentos locais e não faz fetch", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (...args) => {
    requests.push(args);
    throw new Error("resolução de metadados não pode fazer requisições");
  };

  try {
    const result = resolveEventStreams({ channels: ["ESPN", "SBT", "YOUTUBE"] }, {
      mappings: loadTvAddonMappings()
    });
    assert.equal(result.hasStreams, false);
    assert.deepEqual(result.streams, []);
    assert.deepEqual(result.tabs, []);
    assert.ok(result.availableChannelsByAddon.some((item) => item.addonId === "ntctv" && item.sourceChannel === "ESPN"));
    assert.deepEqual(requests, []);
    assert.equal((await buildRemoteStreamsMapForEvents([])).size, 0);
    assert.deepEqual(requests, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("metadados não carregam campos de reprodução ou links externos", () => {
  const mappings = [{
    id: "ntctv", name: "NTC TV", enabled: true,
    channelMap: new Map([["espn", ["ESPN HD"]]])
  }];
  mappings.pendingChannelKeys = [];
  const result = resolveEventStreams({ channels: ["ESPN"] }, { mappings });

  assert.deepEqual(result.availableChannelsByAddon, [{
    addonId: "ntctv", addonName: "NTC TV", sourceChannel: "ESPN", channelName: "ESPN HD"
  }]);
  for (const field of ["url", "ytId", "externalUrl", "proxy", "proxyHeaders", "bingeGroup"]) {
    assert.equal(Object.hasOwn(result, field), false);
  }
});
