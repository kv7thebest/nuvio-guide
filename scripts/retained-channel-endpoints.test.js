import test from "node:test";
import assert from "node:assert/strict";
import { mergeRetainedStreams } from "./retained-channel-endpoints.js";

test("mantém múltiplas opções com rótulos distintos no mesmo bingeGroup", () => {
  const streams = [
    { name: "TVPlay (direto)", title: "Band SP - TVPlay (direto)", url: "https://cdn.test/direct.m3u8", behaviorHints: { bingeGroup: "tvplay:Band SP" } },
    { name: "TVPlay (compatibilidade)", title: "Band SP - TVPlay (compatibilidade)", url: "https://cdn.test/relay.m3u8", behaviorHints: { bingeGroup: "tvplay:Band SP" } }
  ];
  const merged = mergeRetainedStreams([], streams);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((stream) => stream.url), streams.map((stream) => stream.url));
});

test("deduplica a mesma URL no mesmo bingeGroup e conserva uma URL anterior diferente", () => {
  const current = [
    { name: "Servidor atual", url: "https://cdn.test/current.m3u8", behaviorHints: { bingeGroup: "ntctv:Band" } },
    { name: "Servidor atual duplicado", url: "https://cdn.test/current.m3u8", behaviorHints: { bingeGroup: "ntctv:Band" } }
  ];
  const previous = [
    { name: "Servidor antigo", url: "https://cdn.test/old.m3u8", behaviorHints: { bingeGroup: "ntctv:Band" } },
    { name: "Outro contexto", url: "https://cdn.test/current.m3u8", behaviorHints: { bingeGroup: "ntctv:Band 2" } }
  ];
  const merged = mergeRetainedStreams(previous, current);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.map((stream) => stream.url), [
    "https://cdn.test/current.m3u8",
    "https://cdn.test/old.m3u8",
    "https://cdn.test/current.m3u8"
  ]);
});
