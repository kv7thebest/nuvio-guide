import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchAddonRemoteChannels,
  resolveRemoteChannelStreams,
  resolveEventStreams
} from "../scripts/tv-addon-resolver.js";

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

test("GuiRepo TV preserves every dynamic provider stream and labels each provider in the title", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const providers = [
    "BRFlix TV",
    "RedeCanais TV + TV a Cabo",
    "TV a Cabo",
    "Rei dos Embeds"
  ];
  globalThis.fetch = async (url) => {
    const value = String(url);
    requests.push(value);
    if (value.endsWith("/manifest.json")) {
      return jsonResponse({
        catalogs: [{ type: "channel", id: "grtv-canais" }]
      });
    }
    if (value.includes("/catalog/channel/grtv-canais.json")) {
      return jsonResponse({
        metas: [{ id: "grtv:ch:band-sp", type: "channel", name: "Band SP" }]
      });
    }
    if (value.includes("/stream/channel/grtv%3Ach%3Aband-sp.json")) {
      return jsonResponse({
        streams: providers.map((provider, index) => ({
          name: provider,
          title: `Band SP ${index === 0 ? "FHD" : "HD"}\\nAo Vivo • HLS`,
          type: "hls",
          url: `https://cdn.example/${index}.m3u8`
        }))
      });
    }
    throw new Error(`Unexpected request: ${value}`);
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
    const streams = await resolveRemoteChannelStreams(addon, "Band SP", entries, {
      alwaysRefresh: true
    });
    assert.equal(streams.length, providers.length);
    assert.deepEqual(streams.map((stream) => stream.providerName), providers);

    const remote = new Map([["guirepotv::band sp", streams]]);
    const resolved = resolveEventStreams(
      { id: "match-1", title: "Time A x Time B", channels: ["BAND"] },
      { mappings: [addon], remoteStreamsByAddon: remote }
    );
    assert.equal(resolved.streams.length, providers.length);
    assert.deepEqual(
      resolved.streams.map((stream) => stream.title),
      providers.map((provider, index) =>
        `Band SP - ${index === 0 ? "FHD" : "HD"} - GuiRepo TV - (${provider})`
      )
    );
    assert.ok(requests.some((url) => url.includes("/stream/channel/grtv%3Ach%3Aband-sp.json")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider suffix change is isolated to GuiRepo TV", () => {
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
