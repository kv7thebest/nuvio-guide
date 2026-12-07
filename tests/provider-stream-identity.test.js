import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchAddonRemoteChannels,
  buildRemoteStreamsMapForEvents,
  resolveEventStreams
} from "../scripts/tv-addon-resolver.js";
import {
  buildProviderManifest,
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

test("published Guide manifest delegates streams to the NTC TV provider manifest", async () => {
  const fs = await import("node:fs");
  const guide = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  const provider = JSON.parse(fs.readFileSync("addon/providers/ntctv/manifest.json", "utf8"));

  assert.deepEqual(guide.resources, ["catalog", "meta"]);
  assert.equal(guide.name, "Nuvio Guide");
  assert.deepEqual(provider.resources, ["stream"]);
  assert.equal(provider.name, "NTC TV");
  assert.deepEqual(provider.idPrefixes, ["nuvio-guide-"]);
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
    const streams = await buildRemoteStreamsMapForEvents([{ id: "no-channels", channels: [] }], {
      mappings: [addon],
      timeoutMs: 100
    });
    assert.equal(streams.size, 0);
    assert.equal(addon.logo, "https://ntc.example/assets/ntctv-current.png");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
