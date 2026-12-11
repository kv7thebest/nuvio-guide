import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  filterHealthyStreams,
  verifyStreamHealth,
  inspectStreamHealth,
  curatePublishedStreamFiles,
  isStructurallyPlayableStream
} from "./verify-stream-health.js";

test("valida URLs HTTP/HTTPS e IDs do YouTube estruturalmente sem consultar a rede", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error("sondagem proibida"); };
  const valid = [
    { url: "https://cdn.example/live.m3u8" },
    { url: "http://cdn.example/live.ts" },
    { ytId: "abcdefghijk" }
  ];
  for (const stream of valid) {
    assert.equal(isStructurallyPlayableStream(stream), true);
    assert.deepEqual(await inspectStreamHealth(stream, { fetchImpl }), {
      status: "valid",
      reason: "structurally-valid-no-network-probe"
    });
    assert.equal(await verifyStreamHealth(stream, { fetchImpl }), true);
  }
  assert.equal(calls, 0);
});

test("rejeita apenas descritores sem URL HTTP/HTTPS ou ytId válido", async () => {
  const invalid = [
    null,
    {},
    { url: "" },
    { url: "   " },
    { url: "null" },
    { url: "undefined" },
    { url: "javascript:alert(1)" },
    { url: "ftp://cdn.example/live.ts" },
    { url: "https://" },
    { ytId: "bad" },
    { ytId: "undefined" }
  ];
  for (const stream of invalid) {
    assert.equal(isStructurallyPlayableStream(stream), false);
    assert.equal(await verifyStreamHealth(stream), false);
  }
});

test("filterHealthyStreams preserva todas as opções estruturalmente válidas sem chamadas HTTP", async () => {
  let calls = 0;
  const streams = [
    { name: "HLS bloqueado no datacenter", url: "https://cdn.example/blocked.m3u8" },
    { name: "MP4 bloqueado no datacenter", url: "https://cdn.example/blocked.mp4" },
    { name: "YouTube", ytId: "abcdefghijk" },
    { name: "Alternativa HTTP", url: "http://cdn.example/live.ts" },
    { name: "Placeholder", url: "" },
    { name: "URL inválida", url: "file:///tmp/live.ts" }
  ];
  const kept = await filterHealthyStreams(streams, {
    fetchImpl: async () => { calls += 1; throw new Error("sondagem proibida"); }
  });
  assert.deepEqual(kept.map((stream) => stream.name), [
    "HLS bloqueado no datacenter",
    "MP4 bloqueado no datacenter",
    "YouTube",
    "Alternativa HTTP"
  ]);
  assert.equal(calls, 0);
});

test("curatePublishedStreamFiles só remove descritores estruturalmente inválidos e nunca consulta a rede", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nuvio-structural-streams-"));
  try {
    const file = path.join(directory, "event.json");
    await fs.writeFile(file, JSON.stringify({ streams: [
      { name: "CDN bloqueia GitHub", url: "https://cdn.example/blocked.mp4" },
      { name: "YouTube", ytId: "abcdefghijk" },
      { name: "Placeholder", url: "" }
    ] }));
    let calls = 0;
    const result = await curatePublishedStreamFiles(directory, {
      fetchImpl: async () => { calls += 1; throw new Error("sondagem proibida"); }
    });
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual(saved.streams.map((stream) => stream.name), ["CDN bloqueia GitHub", "YouTube"]);
    assert.deepEqual(result, {
      checkedFiles: 1,
      removedStreams: 1,
      healthyStreams: 2,
      uncertainStreams: 0
    });
    assert.equal(calls, 0);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
