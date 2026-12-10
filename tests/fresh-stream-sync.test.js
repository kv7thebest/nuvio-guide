import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  fetchAddonRemoteChannels,
  resolveRemoteChannelStreams,
  writeResolvedStreamsFiles
} from "../scripts/tv-addon-resolver.js";
import { collectProvider } from "../scripts/collect-provider-catalogs.js";
import { resolveEventStreams } from "../scripts/resolve-event-streams.js";
import {
  mergeRetainedStreams,
  sortRetainedStreamsByAddonPriority
} from "../scripts/retained-channel-endpoints.js";

const addon = {
  id: "provider",
  name: "Provider",
  manifestUrl: "https://provider.example/manifest.json"
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("manifest, catalog and stream requests bypass HTTP caches", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).endsWith("/manifest.json")) {
      return jsonResponse({
        catalogs: [{ type: "tv", id: "sports" }]
      });
    }
    if (String(url).includes("/catalog/tv/sports.json")) {
      return jsonResponse({ metas: [] });
    }
    return jsonResponse({ streams: [{ url: "https://cdn.example/live.m3u8" }] });
  };

  try {
    await fetchAddonRemoteChannels(addon);
    await resolveRemoteChannelStreams(addon, "ESPN", [
      { id: "espn", type: "tv", name: "ESPN", streams: [{ url: "https://old.example/live.m3u8" }] }
    ], { alwaysRefresh: true });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.equal(request.options.cache, "no-store");
    assert.equal(request.options.headers["cache-control"], "no-cache, no-store, max-age=0");
    assert.equal(request.options.headers.pragma, "no-cache");
  }
});

test("stream endpoint is re-read and changed URL/token replaces catalog-embedded data", async () => {
  const originalFetch = globalThis.fetch;
  const returnedUrls = [
    "https://cdn.example/live.m3u8?token=first",
    "https://cdn.example/live.m3u8?token=rotated"
  ];
  let call = 0;
  globalThis.fetch = async () => jsonResponse({
    streams: [{ url: returnedUrls[call++] }]
  });

  try {
    const entry = {
      id: "espn",
      type: "tv",
      name: "ESPN FHD",
      streams: [{ url: "https://expired.example/old.m3u8" }]
    };
    const first = await resolveRemoteChannelStreams(addon, "ESPN", [entry], { alwaysRefresh: true });
    const second = await resolveRemoteChannelStreams(addon, "ESPN", [entry], { alwaysRefresh: true });
    assert.equal(first[0].url, returnedUrls[0]);
    assert.equal(second[0].url, returnedUrls[1]);
    assert.equal(call, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("empty or failed stream resolution removes previously published stream files", () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "nuvio-stream-sync-"));
  const streamDir = path.join(outputDir, "stream", "tv");
  fs.mkdirSync(streamDir, { recursive: true });
  fs.writeFileSync(path.join(streamDir, "match-1.json"), JSON.stringify({
    streams: [{ url: "https://expired.example/live.m3u8" }]
  }));

  try {
    const result = writeResolvedStreamsFiles(
      [{ id: "match-1", channels: [] }],
      outputDir,
      { mappings: [], remoteStreamsByAddon: new Map() }
    );
    assert.equal(result.writtenCount, 0);
    assert.equal(fs.existsSync(path.join(streamDir, "match-1.json")), false);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test("standalone provider catalog collector bypasses caches for manifests and pages", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).endsWith("/manifest.json")) {
      return jsonResponse({
        id: "provider",
        name: "Provider",
        resources: ["catalog"],
        types: ["tv"],
        catalogs: [{ type: "tv", id: "sports" }]
      });
    }
    return jsonResponse({ metas: [] });
  };

  try {
    await collectProvider({
      manifestUrl: addon.manifestUrl,
      catalogId: "sports",
      pageSize: 100
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.options.cache, "no-store");
    assert.equal(request.options.headers["cache-control"], "no-cache, no-store, max-age=0");
    assert.equal(request.options.headers.pragma, "no-cache");
  }
});

test("standalone event stream resolver bypasses caches", async () => {
  const requests = [];
  const result = await resolveEventStreams({
    eventSources: {
      events: [{
        channels: [{
          matches: [{
            addonId: "provider",
            addonName: "Provider",
            channelId: "espn",
            channelName: "ESPN"
          }]
        }]
      }]
    },
    providerCatalogs: {
      providers: [{ addonId: "provider", catalogId: "sports" }]
    },
    providerConfig: {
      providers: [{
        catalogId: "sports",
        manifestUrl: addon.manifestUrl
      }]
    },
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      return jsonResponse({ streams: [{ url: "https://cdn.example/espn.m3u8" }] });
    }
  });

  assert.equal(result.candidatesWithUrls, 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.cache, "no-store");
  assert.equal(requests[0].options.headers["cache-control"], "no-cache, no-store, max-age=0");
  assert.equal(requests[0].options.headers.pragma, "no-cache");
});

test("reaplica prioridade global dos addons após reter streams antigos sem reordenar opções internas", () => {
  const priority = ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"];
  const previous = [
    { name: "Meu Futebol", title: "TNT - HD - Meu Futebol - (Direto)", behaviorHints: { bingeGroup: "meufutebol:TNT" } }
  ];
  const refreshed = [
    { name: "TVPlay", title: "TNT - FHD - TVPlay - (Direto)", behaviorHints: { bingeGroup: "tvplay:TNT" } },
    { name: "GuiRepo TV", title: "TNT - FHD - GuiRepo TV - (BRFlix TV)", behaviorHints: { bingeGroup: "guirepotv:TNT" } },
    { name: "TVPlay", title: "TNT - HD - TVPlay - (Compatibilidade)", behaviorHints: { bingeGroup: "tvplay:TNT" } }
  ];

  const merged = mergeRetainedStreams(previous, refreshed);
  assert.deepEqual(merged.map((stream) => stream.name), ["TVPlay", "GuiRepo TV", "TVPlay", "Meu Futebol"]);

  const sorted = sortRetainedStreamsByAddonPriority(merged, priority);
  assert.deepEqual(sorted.map((stream) => stream.name), ["Meu Futebol", "TVPlay", "TVPlay", "GuiRepo TV"]);
  assert.deepEqual(sorted.filter((stream) => stream.name === "TVPlay").map((stream) => stream.title), [
    "TNT - FHD - TVPlay - (Direto)",
    "TNT - HD - TVPlay - (Compatibilidade)"
  ]);
});

test("prioridade pós-retenção mantém ordem estável de addons desconhecidos e streams sem bingeGroup", () => {
  const streams = [
    { title: "novo B", behaviorHints: { bingeGroup: "addon-novo-b:TNT" } },
    { title: "sem grupo" },
    { title: "novo A", behaviorHints: { bingeGroup: "addon-novo-a:TNT" } }
  ];
  assert.deepEqual(
    sortRetainedStreamsByAddonPriority(streams, ["ntctv"]).map((stream) => stream.title),
    ["novo B", "sem grupo", "novo A"]
  );
});

test("resolver de eventos oculta URL sem saúde confirmada e mantém apenas a fonte validada", async () => {
  const base = {
    eventSources: { events: [{ channels: [{ matches: [{
      addonId: "provider", addonName: "Provider", channelId: "espn", channelName: "ESPN"
    }] }] }] },
    providerCatalogs: { providers: [{ addonId: "provider", catalogId: "sports" }] },
    providerConfig: { providers: [{ catalogId: "sports", manifestUrl: addon.manifestUrl }] },
    verifyHealth: true
  };
  const failed = await resolveEventStreams({
    ...base,
    fetchImpl: async (url) => String(url).includes("/stream/tv/")
      ? jsonResponse({ streams: [{ url: "https://cdn.example/offline.m3u8" }] })
      : jsonResponse({ error: "offline" }, 503)
  });
  assert.equal(failed.candidatesWithoutUrls, 1);
  assert.deepEqual(failed.events[0].channels[0].matches[0].streams, []);

  const healthy = await resolveEventStreams({
    ...base,
    fetchImpl: async (url) => {
      if (String(url).includes("/stream/tv/")) return jsonResponse({
        streams: [{ name: "ESPN", url: "https://cdn.example/live.m3u8" }]
      });
      if (String(url).endsWith(".m3u8")) return new Response("#EXTM3U\\n#EXTINF:5,\\nsegment.ts\\n", {
        status: 200, headers: { "content-type": "application/vnd.apple.mpegurl" }
      });
      return new Response(Uint8Array.from([0x47, 0, 0, 0]), {
        status: 200, headers: { "content-type": "video/mp2t" }
      });
    }
  });
  assert.equal(healthy.candidatesWithUrls, 1);
  assert.equal(healthy.events[0].channels[0].matches[0].streams.length, 1);
});
