import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchAddonRemoteChannels,
  buildRemoteStreamsMapForEvents,
  resolveEventStreams
} from "../scripts/tv-addon-resolver.js";
import {
  buildAddonStreamsPayload
} from "../scripts/build-addon-catalogs.js";

test("the single Guide manifest exposes catalog, metadata and stream resources", async () => {
  const fs = await import("node:fs");
  const guide = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  assert.deepEqual(guide.resources, ["catalog", "meta", "stream"]);
  assert.equal(guide.name, "Nuvio Guide");
  assert.equal(guide.id, "br.kv7thebest.nuvio-guide");
});

test("aggregated stream entries retain provider labels and playable URLs", () => {
  const addon = {
    id: "ntctv",
    name: "NTC TV",
    logo: "https://ntc.example/assets/ntctv.png",
    enabled: true,
    channelMap: new Map([["espn", ["ESPN FHD"]]])
  };
  const remote = new Map([["ntctv::espn", [{
    url: "https://cdn.example/espn.m3u8?token=live",
    channelVariantName: "ESPN FHD",
    qualityRank: 4
  }]]]);
  const event = {
    id: "nuvio-guide-barcelona-manchester-city",
    title: "Barcelona x Manchester City",
    channels: ["ESPN"]
  };

  const payload = buildAddonStreamsPayload(event, [addon], remote);
  assert.equal(payload.hasStreams, true);
  assert.equal(payload.streams.length, 1);
  assert.equal(payload.streams[0].name, "NTC TV");
  assert.equal(payload.streams[0].title, "ESPN FHD • NTC TV");
  assert.equal(payload.streams[0].url, "https://cdn.example/espn.m3u8?token=live");
  assert.equal(payload.streams[0].behaviorHints.bingeGroup, "ntctv:ESPN FHD");
  assert.equal("addonName" in payload.streams[0], false);
  assert.equal("addonLogo" in payload.streams[0], false);
});

test("multiple providers are aggregated into one Guide response without rewriting their URLs", () => {
  const addons = [
    { id: "ntctv", name: "NTC TV", enabled: true, channelMap: new Map([["espn", ["ESPN FHD"]]]) },
    { id: "sports-hub", name: "Sports Hub", enabled: true, channelMap: new Map([["espn", ["ESPN HD"]]]) }
  ];
  const remote = new Map([
    ["ntctv::espn", [{ url: "https://ntc.example/espn.m3u8", channelVariantName: "ESPN FHD", qualityRank: 4 }]],
    ["sports-hub::espn", [{ url: "https://sports.example/espn.m3u8", channelVariantName: "ESPN HD", qualityRank: 3 }]]
  ]);
  const event = {
    id: "nuvio-guide-barcelona-manchester-city",
    title: "Barcelona x Manchester City",
    channels: ["ESPN"]
  };

  const resolved = resolveEventStreams(event, { mappings: addons, remoteStreamsByAddon: remote });
  assert.deepEqual(resolved.tabs.map((tab) => tab.label), ["Todos", "NTC TV", "Sports Hub"]);

  const payload = buildAddonStreamsPayload(event, addons, remote);
  assert.deepEqual(payload.streams.map((stream) => stream.url), [
    "https://ntc.example/espn.m3u8",
    "https://sports.example/espn.m3u8"
  ]);
  assert.deepEqual(payload.streams.map((stream) => stream.name), ["NTC TV", "Sports Hub"]);
});

test("provider manifest logo is still read for provider catalog resolution, without generating another addon", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    logo: "https://ntc.example/assets/ntctv-current.png",
    catalogs: []
  }), { status: 200, headers: { "content-type": "application/json" } });

  try {
    const addon = {
      id: "ntctv",
      name: "NTC TV",
      manifestUrl: "https://ntc.example/manifest.json"
    };
    await fetchAddonRemoteChannels(addon, { timeoutMs: 100 });
    assert.equal(addon.logo, "https://ntc.example/assets/ntctv-current.png");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("build refreshes enabled provider manifests even when no current event needs streams", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    logo: "https://ntc.example/assets/ntctv-current.png",
    catalogs: []
  }), { status: 200, headers: { "content-type": "application/json" } });

  try {
    const addon = {
      id: "ntctv",
      name: "NTC TV",
      manifestUrl: "https://ntc.example/manifest.json",
      enabled: true,
      channelMap: new Map()
    };
    const streams = await buildRemoteStreamsMapForEvents([], {
      mappings: [addon],
      timeoutMs: 100
    });
    assert.equal(streams.size, 0);
    assert.equal(addon.logo, "https://ntc.example/assets/ntctv-current.png");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
