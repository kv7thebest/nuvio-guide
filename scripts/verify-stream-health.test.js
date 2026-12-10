import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { filterHealthyStreams, verifyStreamHealth, curatePublishedStreamFiles } from "./verify-stream-health.js";

function response(body, { status = 200, type = "application/octet-stream" } = {}) {
  return new Response(body, { status, headers: { "content-type": type } });
}

test("confirma HLS somente quando playlist e primeiro segmento são válidos", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith(".m3u8")) {
      return response("#EXTM3U\n#EXTINF:6,\nsegment.ts\n", { type: "application/vnd.apple.mpegurl" });
    }
    return response(Uint8Array.from([0x47, 0x00, 0x00, 0x00]), { type: "video/mp2t" });
  };
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, { fetchImpl }), true);
  assert.deepEqual(calls, ["https://cdn.example/live.m3u8", "https://cdn.example/segment.ts"]);
});

test("rejeita HTTP com erro, HTML disfarçado e playlist sem segmentos", async () => {
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, {
    fetchImpl: async () => response("#EXTM3U\n#EXTINF:5,\nseg.ts", { status: 503 })
  }), false);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/video.mp4" }, {
    fetchImpl: async () => response("<html>bloqueado</html>", { type: "text/html" })
  }), false);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, {
    fetchImpl: async () => response("#EXTM3U\n#EXT-X-ENDLIST\n", { type: "application/vnd.apple.mpegurl" })
  }), false);
});

test("confirma DASH válido e mídia direta com assinatura compatível", async () => {
  const dashFetch = async (url) => String(url).endsWith(".mpd")
    ? response('<?xml version="1.0"?><MPD><Period><BaseURL>chunk.m4s</BaseURL></Period></MPD>', { type: "application/dash+xml" })
    : response(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), { type: "video/mp4" });
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.mpd" }, { fetchImpl: dashFetch }), true);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.bin" }, {
    fetchImpl: async () => response(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))
  }), true);
});

test("filtra fontes não confirmadas e reabilita a mesma fonte após nova verificação positiva", async () => {
  const streams = [
    { name: "Canal A", url: "https://cdn.example/a.m3u8" },
    { name: "Canal B", url: "https://cdn.example/b.m3u8" }
  ];
  let recovered = false;
  const fetchImpl = async (url) => {
    if (String(url).includes("/a.m3u8")) {
      return response("#EXTM3U\n#EXTINF:5,\na.ts\n", { type: "application/vnd.apple.mpegurl" });
    }
    if (!recovered) return response("offline", { status: 503 });
    return response("#EXTM3U\n#EXTINF:5,\nb.ts\n", { type: "application/vnd.apple.mpegurl" });
  };
  const segmentFetch = async (url) => {
    if (String(url).endsWith(".ts")) return response(Uint8Array.from([0x47, 0, 0, 0]), { type: "video/mp2t" });
    return fetchImpl(url);
  };
  const first = await filterHealthyStreams(streams, { fetchImpl: segmentFetch });
  assert.deepEqual(first.map((stream) => stream.name), ["Canal A"]);
  recovered = true;
  const second = await filterHealthyStreams(streams, { fetchImpl: segmentFetch });
  assert.deepEqual(second.map((stream) => stream.name), ["Canal A", "Canal B"]);
});

test("remove do JSON publicado as opções que falham e mantém as confirmadas", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nuvio-health-"));
  try {
    const file = path.join(directory, "event.json");
    await fs.writeFile(file, JSON.stringify({ streams: [
      { name: "OK", url: "https://cdn.example/ok.mp4" },
      { name: "OFF", url: "https://cdn.example/off.mp4" }
    ] }));
    const result = await curatePublishedStreamFiles(directory, {
      fetchImpl: async (url) => String(url).includes("off")
        ? response("offline", { status: 404 })
        : response(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), { type: "video/mp4" })
    });
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual(saved.streams.map((stream) => stream.name), ["OK"]);
    assert.deepEqual(result, { checkedFiles: 1, removedStreams: 1, healthyStreams: 1 });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
