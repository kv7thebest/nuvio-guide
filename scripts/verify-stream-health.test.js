import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { filterHealthyStreams, verifyStreamHealth, curatePublishedStreamFiles } from "./verify-stream-health.js";
function response(body, { status = 200, type = "application/octet-stream" } = {}) { return new Response(body, { status, headers: { "content-type": type } }); }

test("confirma HLS e solicita somente um prefixo por requisição", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), range: options.headers.get("range") });
    return String(url).endsWith(".m3u8")
      ? response("#EXTM3U\n#EXTINF:6,\nsegment.ts\n", { type: "application/vnd.apple.mpegurl" })
      : response(Uint8Array.from([0x47, 0, 0, 0]), { type: "video/mp2t" });
  };
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, { fetchImpl }), true);
  assert.deepEqual(calls, [
    { url: "https://cdn.example/live.m3u8", range: "bytes=0-4095" },
    { url: "https://cdn.example/segment.ts", range: "bytes=0-4095" }
  ]);
});

test("rejeita HTTP com erro, HTML e playlist vazia", async () => {
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, { fetchImpl: async () => response("#EXTM3U", { status: 503 }) }), false);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.mp4" }, { fetchImpl: async () => response("<html>bloqueado</html>", { type: "text/html" }) }), false);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, { fetchImpl: async () => response("#EXTM3U\n#EXT-X-ENDLIST\n") }), false);
});

test("confirma DASH e mídia direta", async () => {
  const dashFetch = async (url) => String(url).endsWith(".mpd")
    ? response('<?xml version="1.0"?><MPD><Period><BaseURL>chunk.m4s</BaseURL></Period></MPD>', { type: "application/dash+xml" })
    : response(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), { type: "video/mp4" });
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.mpd" }, { fetchImpl: dashFetch }), true);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.bin" }, { fetchImpl: async () => response(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])) }), true);
});

test("filtra fontes quebradas e permite recuperação após nova verificação positiva", async () => {
  let recovered = false;
  const streams = [{ name: "A", url: "https://cdn.example/a.m3u8" }, { name: "B", url: "https://cdn.example/b.m3u8" }];
  const fetchImpl = async (url) => {
    if (String(url).includes("/a.m3u8")) return response("#EXTM3U\n#EXTINF:5,\na.ts\n");
    if (!recovered) return response("offline", { status: 503 });
    return response("#EXTM3U\n#EXTINF:5,\nb.ts\n");
  };
  const segmentFetch = async (url) => String(url).endsWith(".ts") ? response(Uint8Array.from([0x47, 0, 0, 0]), { type: "video/mp2t" }) : fetchImpl(url);
  assert.deepEqual((await filterHealthyStreams(streams, { fetchImpl: segmentFetch })).map((x) => x.name), ["A"]);
  recovered = true;
  assert.deepEqual((await filterHealthyStreams(streams, { fetchImpl: segmentFetch })).map((x) => x.name), ["A", "B"]);
});

test("limita concorrência e deduplica URL no lote", async () => {
  let active = 0; let peak = 0; let calls = 0;
  const fetchImpl = async () => {
    calls++; active++; peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active--; return response(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), { type: "video/mp4" });
  };
  const streams = [{ url: "https://cdn.example/a.mp4" }, { url: "https://cdn.example/b.mp4" }, { url: "https://cdn.example/c.mp4" }, { url: "https://cdn.example/a.mp4" }];
  const healthy = await filterHealthyStreams(streams, { fetchImpl, concurrency: 2 });
  assert.equal(healthy.length, 4); assert.equal(calls, 3); assert.equal(peak, 2);
});

test("cancela o corpo depois de ler o prefixo necessário", async () => {
  let cancelled = false;
  const body = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024).fill(0x47)); }, cancel() { cancelled = true; } });
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/stream.bin" }, { fetchImpl: async () => new Response(body, { headers: { "content-type": "video/mp2t" } }) }), true);
  assert.equal(cancelled, true);
});

test("remove opções indisponíveis sem apagar as confirmadas", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nuvio-health-"));
  try {
    const file = path.join(directory, "event.json");
    await fs.writeFile(file, JSON.stringify({ streams: [{ name: "OK", url: "https://cdn.example/ok.mp4" }, { name: "OFF", url: "https://cdn.example/off.mp4" }] }));
    const result = await curatePublishedStreamFiles(directory, { fetchImpl: async (url) => String(url).includes("off") ? response("offline", { status: 404 }) : response(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), { type: "video/mp4" }) });
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual(saved.streams.map((stream) => stream.name), ["OK"]);
    assert.deepEqual(result, { checkedFiles: 1, removedStreams: 1, healthyStreams: 1 });
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
