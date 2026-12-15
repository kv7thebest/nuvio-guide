import test from "node:test";
import assert from "node:assert/strict";
import { mergeRetainedChannelEvents } from "./retained-channel-endpoints.js";

test("mantém identidade do evento e os nomes de canais entre atualizações", () => {
  const retained = mergeRetainedChannelEvents([], [{
    id: "match-1", title: "Time A x Time B", status: "live",
    channels: [{ id: "espn", name: "ESPN" }, { name: "TNT" }]
  }]);
  const updated = mergeRetainedChannelEvents(retained, [{
    id: "match-1", title: "Time A x Time B", status: "finished",
    channels: [{ id: "espn", name: "ESPN HD" }]
  }]);

  assert.equal(updated.length, 1);
  assert.equal(updated[0].status, "finished");
  assert.deepEqual(updated[0].channels, [{ id: "espn", name: "ESPN HD" }]);
});

test("não apaga os últimos canais retidos quando a atualização chega sem canais", () => {
  const retained = mergeRetainedChannelEvents([], [{
    id: "match-1", title: "A x B", channels: [{ name: "ESPN" }, { name: "TNT" }]
  }]);
  const updated = mergeRetainedChannelEvents(retained, [{
    id: "match-1", status: "finished", channels: []
  }]);
  assert.deepEqual(updated[0].channels, [{ name: "ESPN" }, { name: "TNT" }]);
});

test("mantém histórico de partidas distintas e atualiza somente o evento correspondente", () => {
  const retained = mergeRetainedChannelEvents([], [
    { id: "match-1", title: "A x B", channels: [{ name: "SBT" }] },
    { id: "match-2", title: "C x D", channels: [{ name: "ESPN" }] }
  ]);
  const updated = mergeRetainedChannelEvents(retained, [
    { id: "match-1", title: "A x B", status: "finished", channels: [{ name: "SBT HD" }] }
  ]);

  assert.deepEqual(updated.map((event) => event.id), ["match-1", "match-2"]);
  assert.deepEqual(updated[0].channels, [{ name: "SBT HD" }]);
  assert.deepEqual(updated[1].channels, [{ name: "ESPN" }]);
});

test("descarta URLs, streams, proxies e bingeGroup durante a retenção", () => {
  const retained = mergeRetainedChannelEvents([{
    id: "match-1",
    title: "A x B",
    url: "https://cdn.example/live.m3u8",
    ytId: "abc123",
    externalUrl: "https://example.com/watch",
    proxy: "https://proxy.example",
    proxyHeaders: { authorization: "secret" },
    streams: [{ url: "https://cdn.example/old.m3u8" }],
    tabs: [{ bingeGroup: "addon:channel" }],
    channels: [{
      id: "espn", name: "ESPN",
      url: "https://cdn.example/channel.m3u8",
      streams: [{ url: "https://cdn.example/nested.m3u8" }],
      behaviorHints: { bingeGroup: "addon:ESPN" }
    }]
  }], []);

  assert.deepEqual(retained, [{
    id: "match-1", title: "A x B", channels: [{ id: "espn", name: "ESPN" }]
  }]);
});
