import test from "node:test";
import assert from "node:assert/strict";
import { extractPlayableStreams, resolveEventStreams } from "./resolve-event-streams.js";

test("mantém somente streams com URL HTTP ou HTTPS", () => {
  const streams = extractPlayableStreams({ streams: [
    { name: "Canal", url: "https://cdn.example/live.m3u8" },
    { name: "YouTube", ytId: "abcdefghijk" },
    { name: "Mensagem promocional", title: "Apoie o addon" },
    { name: "URL inválida", url: "javascript:alert(1)" },
    { name: "ID inválido", ytId: "bad" },
    { name: "Sem URL", url: "" }
  ] });

  assert.equal(streams.length, 2);
  assert.equal(streams[0].url, "https://cdn.example/live.m3u8");
  assert.equal(streams[1].ytId, "abcdefghijk");
});

test("consulta uma única vez cada addon/ID e preserva ocorrências distintas", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return {
      ok: true,
      json: async () => ({ streams: [
        { name: "Ao vivo", url: "https://cdn.example/live.m3u8" },
        { name: "Mensagem", title: "Apoie", url: null }
      ] })
    };
  };
  const result = await resolveEventStreams({
    eventSources: {
      generatedAt: "2026-12-01T10:00:00.000Z",
      events: [{
        eventId: "game-1",
        channels: [
          { eventChannel: "ESPN", matches: [
            { addonId: "addon.a", addonName: "Addon A", channelId: "espn-1", channelName: "ESPN HD" },
            { addonId: "addon.a", addonName: "Addon A", channelId: "espn-1", channelName: "ESPN HD" },
            { addonId: "addon.b", addonName: "Addon B", channelId: "espn-1", channelName: "ESPN HD" }
          ]}
        ]
      }]
    },
    providerCatalogs: { providers: [
      { addonId: "addon.a", catalogId: "catalog-a" },
      { addonId: "addon.b", catalogId: "catalog-b" }
    ]},
    providerConfig: { providers: [
      { catalogId: "catalog-a", manifestUrl: "https://a.example/manifest.json" },
      { catalogId: "catalog-b", manifestUrl: "https://b.example/manifest.json" }
    ]},
    fetchImpl
  });

  assert.equal(calls.length, 2);
  assert.equal(result.candidateCount, 2);
  assert.equal(result.candidatesWithUrls, 2);
  assert.equal(result.events[0].channels[0].matches.length, 3);
  assert.equal(result.events[0].channels[0].matches[0].streams.length, 1);
  assert.equal(result.events[0].channels[0].matches[2].addonId, "addon.b");
});

test("registra falhas por canal sem interromper os demais", async () => {
  const result = await resolveEventStreams({
    eventSources: { events: [{ channels: [{ matches: [
      { addonId: "addon.a", addonName: "Addon A", channelId: "broken", channelName: "ESPN" }
    ]}] }] },
    providerCatalogs: { providers: [{ addonId: "addon.a", catalogId: "catalog-a" }] },
    providerConfig: { providers: [{ catalogId: "catalog-a", manifestUrl: "https://a.example/manifest.json" }] },
    fetchImpl: async () => ({ ok: false, status: 503 })
  });

  assert.equal(result.failedCandidates, 1);
  assert.equal(result.events[0].channels[0].matches[0].status, "request-failed");
});


test("serializa resultado do resolvedor como JSON puro com newline real", async () => {
  const { formatResolverOutput } = await import("./resolve-event-streams.js");
  const result = { candidateCount: 1, events: [{ eventId: "game-1" }] };
  const output = formatResolverOutput(result);

  assert.equal(output.endsWith("\n"), true);
  assert.deepEqual(JSON.parse(output), result);
  assert.equal(output.includes("\\n"), false);
});


test("preserva todas as streams estruturais do endpoint do addon sem sondar URLs de mídia", async () => {
  let calls = 0;
  const result = await resolveEventStreams({
    eventSources: { events: [{ eventId: "game-all", channels: [{ eventChannel: "ESPN", matches: [
      { addonId: "addon", addonName: "Addon", channelId: "espn", channelName: "ESPN" }
    ] }] }] },
    providerCatalogs: { providers: [{ addonId: "addon", catalogId: "catalog" }] },
    providerConfig: { providers: [{ catalogId: "catalog", manifestUrl: "https://addon.example/manifest.json" }] },
    fetchImpl: async (url) => {
      calls += 1;
      assert.equal(String(url), "https://addon.example/stream/tv/espn.json");
      return { ok: true, json: async () => ({ streams: [
        { name: "CDN 403 no runner", url: "https://cdn.example/blocked.m3u8" },
        { name: "MP4", url: "http://cdn.example/live.mp4" },
        { name: "YouTube", ytId: "abcdefghijk" },
        { name: "Placeholder", url: "" },
        { name: "URL inválida", url: "file:///tmp/live.ts" }
      ] }) };
    }
  });

  const streams = result.events[0].channels[0].matches[0].streams;
  assert.equal(calls, 1, "somente o endpoint JSON do addon deve ser consultado");
  assert.equal(streams.length, 3);
  assert.deepEqual(streams.map((stream) => stream.name), ["CDN 403 no runner", "MP4", "YouTube"]);
});
