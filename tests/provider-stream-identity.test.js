import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchAddonRemoteChannels,
  buildRemoteStreamsMapForEvents,
  resolveEventStreams
} from "../scripts/tv-addon-resolver.js";
import {
  buildProviderManifest,
  buildProviderManifests,
  buildAddonStreamsPayload
} from "../scripts/build-addon-catalogs.js";

test("provider manifest carries the upstream addon identity and logo, not the Guide branding", () => {
  const manifest = buildProviderManifest({
    id: "ntctv",
    name: "NTC TV",
    logo: "https://ntc.example/assets/logo.png"
  });

  assert.equal(manifest.id, "br.kv7thebest.nuvio-guide.provider.ntctv");
  assert.equal(manifest.name, "NTC TV");
  assert.equal(manifest.logo, "https://ntc.example/assets/logo.png");
  assert.deepEqual(manifest.resources, ["stream"]);
  assert.deepEqual(manifest.types, ["channel"]);
  assert.deepEqual(manifest.idPrefixes, ["nuvio-guide-"]);
  assert.equal("catalogs" in manifest, false);
});

test("provider manifest never falls back to the Nuvio Guide logo when the upstream logo is absent", () => {
  const manifest = buildProviderManifest({ id: "ntctv", name: "NTC TV" });
  assert.equal("logo" in manifest, false);
  assert.equal(manifest.name, "NTC TV");
});

test("remote provider manifest logo is captured for the generated source manifest", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url) === "https://ntc.example/manifest.json") {
      return new Response(JSON.stringify({
        logo: "https://ntc.example/assets/ntctv.png",
        catalogs: []
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ metas: [] }), {
      status: 200, headers: { "content-type": "application/json" }
    });
  };

  try {
    const addon = {
      id: "ntctv",
      name: "NTC TV",
      manifestUrl: "https://ntc.example/manifest.json"
    };
    await fetchAddonRemoteChannels(addon, { timeoutMs: 100 });
    assert.equal(addon.logo, "https://ntc.example/assets/ntctv.png");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("event stream payloads are partitioned by upstream addon without changing playable URLs", () => {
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

  const resolved = resolveEventStreams({
    id: "nuvio-guide-barcelona-x-manchester-city",
    title: "Barcelona x Manchester City",
    channels: ["ESPN"]
  }, { mappings: [addon], remoteStreamsByAddon: remote });

  assert.deepEqual(resolved.tabs.map((tab) => [tab.id, tab.label, tab.addonLogo ?? null]), [
    ["all", "Todos", null],
    ["ntctv", "NTC TV", "https://ntc.example/assets/ntctv.png"]
  ]);

  const payload = buildAddonStreamsPayload({
    id: "nuvio-guide-barcelona-x-manchester-city",
    title: "Barcelona x Manchester City",
    channels: ["ESPN"]
  }, [addon], remote);

  assert.equal(payload.streamsByAddon.get("ntctv").length, 1);
  assert.equal(payload.streamsByAddon.get("ntctv")[0].url, "https://cdn.example/espn.m3u8?token=live");
  assert.equal(payload.streamsByAddon.has("nuvio-guide"), false);
});

test("provider manifest generation is generic for every enabled TV addon", () => {
  const providers = buildProviderManifests([
    { id: "ntctv", name: "NTC TV", manifestUrl: "https://ntc.example/manifest.json", enabled: true, logo: "https://ntc.example/logo.png" },
    { id: "sports-hub", name: "Sports Hub", manifestUrl: "https://sports.example/manifest.json", enabled: true, logo: "https://sports.example/logo.svg" },
    { id: "disabled-addon", name: "Disabled", manifestUrl: "https://disabled.example/manifest.json", enabled: false }
  ]);

  assert.deepEqual(providers.map(({ providerId }) => providerId), ["ntctv", "sports-hub"]);
  assert.deepEqual(providers.map(({ manifest }) => [manifest.name, manifest.logo, manifest.resources]), [
    ["NTC TV", "https://ntc.example/logo.png", ["stream"]],
    ["Sports Hub", "https://sports.example/logo.svg", ["stream"]]
  ]);
  assert.notEqual(providers[0].manifest.id, providers[1].manifest.id);
});

test("provider manifest generation rejects IDs that collide after path normalization", () => {
  assert.throws(() => buildProviderManifests([
    { id: "sports.hub", name: "Sports Hub", manifestUrl: "https://a.example/manifest.json", enabled: true },
    { id: "sports-hub", name: "Sports Hub 2", manifestUrl: "https://b.example/manifest.json", enabled: true }
  ]), /collide after normalization/);
});

test("Guide manifest stays focused on catalogs and metadata", async () => {
  const fs = await import("node:fs");
  const guide = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  assert.deepEqual(guide.resources, ["catalog", "meta"]);
  assert.equal(guide.name, "Nuvio Guide");
});

test("streams are partitioned into independent source groups for multiple providers", () => {
  const addons = [
    {
      id: "ntctv", name: "NTC TV", enabled: true,
      channelMap: new Map([["espn", ["ESPN FHD"]]])
    },
    {
      id: "sports-hub", name: "Sports Hub", enabled: true,
      channelMap: new Map([["espn", ["ESPN HD"]]])
    }
  ];
  const remote = new Map([
    ["ntctv::espn", [{ url: "https://ntc.example/espn.m3u8", channelVariantName: "ESPN FHD", qualityRank: 4 }]],
    ["sports-hub::espn", [{ url: "https://sports.example/espn.m3u8", channelVariantName: "ESPN HD", qualityRank: 3 }]]
  ]);
  const event = {
    id: "nuvio-guide-barcelona-x-manchester-city",
    title: "Barcelona x Manchester City",
    channels: ["ESPN"]
  };
  const resolved = resolveEventStreams(event, { mappings: addons, remoteStreamsByAddon: remote });

  assert.deepEqual(resolved.tabs.map((tab) => tab.label), ["Todos", "NTC TV", "Sports Hub"]);
  assert.deepEqual(resolved.tabs.slice(1).map((tab) => tab.streams[0].url), [
    "https://ntc.example/espn.m3u8",
    "https://sports.example/espn.m3u8"
  ]);
  const payload = buildAddonStreamsPayload(event, addons, remote);
  assert.equal(payload.streamsByAddon.get("ntctv").length, 1);
  assert.equal(payload.streamsByAddon.get("sports-hub").length, 1);
  assert.equal(payload.streamsByAddon.get("ntctv")[0].url, "https://ntc.example/espn.m3u8");
  assert.equal(payload.streamsByAddon.get("sports-hub")[0].url, "https://sports.example/espn.m3u8");
});

test("build refreshes the logo for every enabled provider even when no current event needs streams", async () => {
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
