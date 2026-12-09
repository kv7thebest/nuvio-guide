import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRemoteStreamsMapForEvents,
  fetchAddonRemoteChannels,
  isPendingChannelName,
  resolveRemoteChannelStreams,
  resolveEventStreams
} from "../scripts/tv-addon-resolver.js";
import { buildAddonStreamsPayload } from "../scripts/build-addon-catalogs.js";
import { mergeRetainedStreams } from "../scripts/retained-channel-endpoints.js";

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

test("GuiRepo TV extracts the actual provider for every source shape and keeps all streams", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const rawStreams = [
    {
      name: "GuiRepo TV",
      providerName: "BRFlix TV",
      title: "Band SP UHD\nAo Vivo • HLS",
      url: "https://brflix.online/api/stream-proxy?url=https%3A%2F%2Fcdn.example%2Fbrflix.m3u8"
    },
    {
      name: "GuiRepo TV",
      provider: "RedeCanais TV + TV a Cabo",
      title: "Band SP FHD\nAo Vivo • HLS",
      url: "https://guirepo-tv-addon.guirepo.workers.dev/live.m3u8?label=RedeCanais+TV+%2B+TV+a+Cabo+-+Band+SP"
    },
    {
      name: "TV a Cabo",
      title: "Band SP HD\nAo Vivo • HLS",
      url: "https://cdn.example/tvacabo.m3u8"
    },
    {
      name: "GuiRepo TV",
      sourceName: "Rei dos Embeds",
      title: "Band SP SD\nAo Vivo • HLS",
      url: "https://guirepo-tv-addon.guirepo.workers.dev/live.m3u8?id=grtv%3Ach%3Aband&p=reid&label=Rei+dos+Embeds+-+Band+SP"
    }
  ];
  const providers = ["BRFlix TV", "RedeCanais TV + TV a Cabo", "TV a Cabo", "Rei dos Embeds"];
  globalThis.fetch = async (url) => {
    const value = String(url);
    requests.push(value);
    if (value.endsWith("/manifest.json")) {
      return jsonResponse({ catalogs: [{ type: "channel", id: "grtv-canais" }] });
    }
    if (value.includes("/catalog/channel/grtv-canais.json")) {
      return jsonResponse({ metas: [{ id: "grtv:ch:band-sp", type: "channel", name: "Band SP" }] });
    }
    if (value.includes("/stream/channel/grtv%3Ach%3Aband-sp.json")) {
      return jsonResponse({ streams: rawStreams });
    }
    throw new Error("Unexpected request: " + value);
  };

  try {
    const addon = {
      id: "guirepotv",
      name: "GuiRepo TV",
      manifestUrl: "https://guirepo.example/manifest.json",
      enabled: true,
      channelMap: new Map([["band", ["Band SP"]]])
    };
    const entries = await fetchAddonRemoteChannels(addon);
    const streams = await resolveRemoteChannelStreams(addon, "Band SP", entries, { alwaysRefresh: true });
    assert.equal(streams.length, 4);
    assert.deepEqual(streams.map((stream) => stream.providerName), providers);

    const resolved = resolveEventStreams(
      { id: "match-1", title: "Time A x Time B", channels: ["BAND"] },
      {
        mappings: [addon],
        remoteStreamsByAddon: new Map([["guirepotv::band", streams]])
      }
    );
    assert.equal(resolved.streams.length, 4);
    assert.deepEqual(
      resolved.streams.map((stream) => stream.title),
      providers.map((provider, index) =>
        "Band SP - " + ["UHD", "FHD", "HD", "SD"][index] + " - GuiRepo TV - (" + provider + ")"
      )
    );

    // Assert the exact serialized shape consumed by Nuvio, after the resolver
    // and build-addon-catalogs formatter/serializer have both run.
    const payload = buildAddonStreamsPayload(
      { id: "match-1", title: "Time A x Time B", channels: ["BAND"] },
      [addon],
      new Map([["guirepotv::band", streams]])
    );
    assert.equal(payload.hasStreams, true);
    assert.equal(payload.streams.length, 4);
    for (const stream of payload.streams) {
      assert.doesNotMatch(stream.title, /\(\s*Direto\s*\)/i);
      assert.match(stream.title, /\([^()]+\)$/);
    }
    assert.deepEqual(payload.streams.map((stream) => stream.title), resolved.streams.map((stream) => stream.title));
    assert.ok(requests.some((url) => url.includes("/stream/channel/grtv%3Ach%3Aband-sp.json")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pending Disney+ variants cannot be auto-discovered or returned by any addon", async () => {
  const originalFetch = globalThis.fetch;
  const addon = {
    id: "bswebtv",
    name: "BswebTV",
    manifestUrl: "https://provider.example/manifest.json",
    enabled: true,
    channelMap: new Map()
  };
  const mappings = [addon];
  mappings.pendingChannelKeys = ["disney plus", "disney", "disney 02"];
  assert.equal(isPendingChannelName("DISNEY+", mappings), true);
  assert.equal(isPendingChannelName("Disney 02", mappings), true);

  globalThis.fetch = async (url) => {
    assert.ok(String(url).endsWith("/manifest.json"));
    return jsonResponse({ catalogs: [] });
  };
  try {
    const remote = await buildRemoteStreamsMapForEvents(
      [{ id: "match-disney", channels: ["DISNEY+"] }],
      { mappings }
    );
    assert.equal(remote.size, 0);

    const resolved = resolveEventStreams(
      { id: "match-disney", title: "Time A x Time B", channels: ["DISNEY+"] },
      {
        mappings,
        remoteStreamsByAddon: new Map([["bswebtv::disney plus", [{
          name: "BswebTV",
          title: "Disney+ - BswebTV - (Direto)",
          url: "https://cdn.example/disney.m3u8"
        }]]])
      }
    );
    assert.equal(resolved.streams.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("successful GuiRepo refresh replaces obsolete provider labels without retaining Direto entries", () => {
  const previous = [
    {
      name: "GuiRepo TV",
      title: "TNT - UHD - GuiRepo TV - (Direto)",
      url: "https://old.example/old.m3u8",
      behaviorHints: { bingeGroup: "guirepotv:TNT" }
    }
  ];
  const refreshed = [
    {
      name: "GuiRepo TV",
      title: "TNT - UHD - GuiRepo TV - (BRFlix TV)",
      url: "https://new.example/brflix.m3u8",
      behaviorHints: { bingeGroup: "guirepotv:TNT" }
    },
    {
      name: "GuiRepo TV",
      title: "TNT - HD - GuiRepo TV - (Rei dos Embeds)",
      url: "https://new.example/reid.m3u8",
      behaviorHints: { bingeGroup: "guirepotv:TNT" }
    }
  ];
  const merged = mergeRetainedStreams(previous, refreshed);
  assert.deepEqual(merged.map((stream) => stream.title), refreshed.map((stream) => stream.title));
});

test("provider suffix change remains isolated to GuiRepo TV", () => {
  const ntc = {
    id: "ntctv",
    name: "NTC TV",
    enabled: true,
    channelMap: new Map([["espn", ["ESPN FHD"]]])
  };
  const resolved = resolveEventStreams(
    { id: "match-2", title: "Time A x Time B", channels: ["ESPN"] },
    {
      mappings: [ntc],
      remoteStreamsByAddon: new Map([["ntctv::espn", [{
        url: "https://cdn.example/espn.m3u8",
        name: "BRFlix TV",
        title: "ESPN FHD"
      }]]])
    }
  );
  assert.equal(resolved.streams[0].title, "ESPN - FHD - NTC TV");
});
