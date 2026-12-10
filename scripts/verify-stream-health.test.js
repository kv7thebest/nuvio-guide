import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { filterHealthyStreams, verifyStreamHealth, inspectStreamHealth, curatePublishedStreamFiles } from "./verify-stream-health.js";

function response(body, { status = 200, type = "application/octet-stream" } = {}) {
  return new Response(body, { status, headers: { "content-type": type } });
}

const tsSegment = () => response(Uint8Array.from([0x47, ...new Array(187).fill(0), 0x47]), { type: "video/mp2t" });
const mp4Segment = () => response(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), { type: "video/mp4" });

test("confirma HLS e solicita playlist com faixa maior que a mídia", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), range: options.headers.get("range") });
    return String(url).endsWith(".m3u8")
      ? response("#EXTM3U\n#EXTINF:6,\nsegment.ts\n", { type: "application/vnd.apple.mpegurl" })
      : tsSegment();
  };
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, { fetchImpl }), true);
  assert.deepEqual(calls, [
    { url: "https://cdn.example/live.m3u8", range: "bytes=0-65535" },
    { url: "https://cdn.example/segment.ts", range: "bytes=0-4095" }
  ]);
});

test("segue playlist master HLS até a playlist de mídia e o primeiro segmento", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("/master.m3u8")) return response("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n1080/index.m3u8\n", { type: "application/vnd.apple.mpegurl" });
    if (String(url).endsWith("/1080/index.m3u8")) return response("#EXTM3U\n#EXTINF:5,\nseg-1.ts\n", { type: "application/vnd.apple.mpegurl" });
    return tsSegment();
  };
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/master.m3u8" }, { fetchImpl }), true);
  assert.deepEqual(calls, [
    "https://cdn.example/master.m3u8",
    "https://cdn.example/1080/index.m3u8",
    "https://cdn.example/1080/seg-1.ts"
  ]);
});

test("mantém HLS válido com segmentos LL-HLS e aceita playlists master adaptativas", async () => {
  const fetchImpl = async (url) => String(url).endsWith(".m3u8")
    ? response("#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-PART:DURATION=0.5,URI=\"part0.m4s\"\n")
    : mp4Segment();
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, { fetchImpl }), true);
});

test("rejeita 404/410, HTML de erro, playlist malformada e payload não multimídia", async () => {
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.mp4" }, { fetchImpl: async () => response("gone", { status: 404 }) }), false);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.mp4" }, { fetchImpl: async () => response("gone", { status: 410 }) }), false);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.mp4" }, { fetchImpl: async () => response("<html>bloqueado</html>", { type: "text/html" }) }), false);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.m3u8" }, { fetchImpl: async () => response("#EXTM3U\n#EXT-X-ENDLIST\n") }), false);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.mp4" }, { fetchImpl: async () => response('{"error":"stream offline"}', { type: "application/json" }) }), false);
});

test("trata bloqueios de CDN e rate limit como inconclusivos, sem remover stream", async () => {
  for (const status of [401, 403, 408, 425, 429]) {
    const checked = await inspectStreamHealth({ url: "https://cdn.example/live.mp4" }, {
      fetchImpl: async () => response("blocked", { status })
    });
    assert.equal(checked.status, "unknown", "HTTP " + status);
    assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.mp4" }, {
      fetchImpl: async () => response("blocked", { status })
    }), true);
  }
});

test("remove página HTML de bloqueio mesmo quando o status é 403", async () => {
  const checked = await inspectStreamHealth({ url: "https://cdn.example/live.mp4" }, {
    fetchImpl: async () => response("<html><title>Access denied</title></html>", { status: 403, type: "text/html" })
  });
  assert.deepEqual(checked, { status: "invalid", reason: "html-error-or-block-page" });
});

test("encaminha headers do provedor para playlist e segmento", async () => {
  const seen = [];
  const stream = {
    url: "https://cdn.example/live.m3u8",
    behaviorHints: { proxyHeaders: { referer: "https://provider.example/", authorization: "Bearer token" } }
  };
  const fetchImpl = async (url, options) => {
    seen.push({ url: String(url), referer: options.headers.get("referer"), authorization: options.headers.get("authorization") });
    return String(url).endsWith(".m3u8")
      ? response("#EXTM3U\n#EXTINF:5,\nseg.ts\n", { type: "application/vnd.apple.mpegurl" })
      : tsSegment();
  };
  assert.equal(await verifyStreamHealth(stream, { fetchImpl }), true);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((item) => item.referer === "https://provider.example/" && item.authorization === "Bearer token"));
});

test("repete 5xx transitório e só classifica como inválido quando persiste", async () => {
  let calls = 0;
  const recovers = await inspectStreamHealth({ url: "https://cdn.example/live.mp4" }, {
    fetchImpl: async () => (++calls === 1 ? response("temporarily unavailable", { status: 503 }) : mp4Segment())
  });
  assert.equal(calls, 2);
  assert.equal(recovers.status, "valid");

  calls = 0;
  const persistent = await inspectStreamHealth({ url: "https://cdn.example/live.mp4" }, {
    fetchImpl: async () => { calls += 1; return response("upstream error", { status: 503 }); }
  });
  assert.equal(calls, 2);
  assert.deepEqual(persistent, { status: "invalid", reason: "repeated-server-error" });
});

test("preserva stream quando há timeout ou erro de rede transitório", async () => {
  const checked = await inspectStreamHealth({ url: "https://cdn.example/live.mp4" }, {
    fetchImpl: async () => { throw new TypeError("network unavailable"); }
  });
  assert.equal(checked.status, "unknown");
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.mp4" }, {
    fetchImpl: async () => { throw new TypeError("network unavailable"); }
  }), true);
});

test("confirma DASH com BaseURL e com SegmentTemplate sem BaseURL", async () => {
  const dashFetch = async (url) => String(url).endsWith(".mpd")
    ? response('<?xml version="1.0"?><MPD><Period><BaseURL>chunk.m4s</BaseURL></Period></MPD>', { type: "application/dash+xml" })
    : mp4Segment();
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/live.mpd" }, { fetchImpl: dashFetch }), true);
  const templateOnly = await inspectStreamHealth({ url: "https://cdn.example/live.mpd" }, {
    fetchImpl: async () => response('<MPD><Period><AdaptationSet><Representation><SegmentTemplate media="$Number$.m4s"/></Representation></AdaptationSet></Period></MPD>', { type: "application/dash+xml" })
  });
  assert.equal(templateOnly.status, "unknown");
});

test("confirma mídia direta binária e rejeita payload JSON de erro", async () => {
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.bin" }, { fetchImpl: async () => mp4Segment() }), true);
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/file.bin" }, { fetchImpl: async () => response('{"status":"offline"}', { type: "application/octet-stream" }) }), false);
});

test("filtra somente fontes definitivamente inválidas e permite recuperação", async () => {
  let recovered = false;
  const streams = [
    { name: "A", url: "https://cdn.example/a.mp4" },
    { name: "B", url: "https://cdn.example/b.mp4" },
    { name: "C", url: "https://cdn.example/c.mp4" }
  ];
  const fetchImpl = async (url) => {
    if (String(url).includes("/a.mp4")) return mp4Segment();
    if (String(url).includes("/b.mp4")) return recovered ? mp4Segment() : response("temporarily blocked", { status: 403 });
    return response("gone", { status: 404 });
  };
  assert.deepEqual((await filterHealthyStreams(streams, { fetchImpl })).map((x) => x.name), ["A", "B"]);
  recovered = true;
  assert.deepEqual((await filterHealthyStreams(streams, { fetchImpl })).map((x) => x.name), ["A", "B"]);
});

test("limita concorrência e deduplica URL", async () => {
  let active = 0;
  let peak = 0;
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active--;
    return mp4Segment();
  };
  const streams = [
    { url: "https://cdn.example/a.mp4" },
    { url: "https://cdn.example/b.mp4" },
    { url: "https://cdn.example/c.mp4" },
    { url: "https://cdn.example/a.mp4" }
  ];
  const healthy = await filterHealthyStreams(streams, { fetchImpl, concurrency: 2 });
  assert.equal(healthy.length, 4);
  assert.equal(calls, 3);
  assert.equal(peak, 2);
});

test("cancela o corpo depois de ler o prefixo necessário", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024).fill(0x47)); },
    cancel() { cancelled = true; }
  });
  assert.equal(await verifyStreamHealth({ url: "https://cdn.example/stream.bin" }, {
    fetchImpl: async () => new Response(body, { headers: { "content-type": "video/mp2t" } })
  }), true);
  assert.equal(cancelled, true);
});

test("remove opções definitivamente indisponíveis sem apagar fontes inconclusivas", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nuvio-health-"));
  try {
    const file = path.join(directory, "event.json");
    await fs.writeFile(file, JSON.stringify({ streams: [
      { name: "OK", url: "https://cdn.example/ok.mp4" },
      { name: "OFF", url: "https://cdn.example/off.mp4" },
      { name: "BLOCKED", url: "https://cdn.example/blocked.mp4" }
    ] }));
    const result = await curatePublishedStreamFiles(directory, {
      fetchImpl: async (url) => {
        if (String(url).includes("off")) return response("offline", { status: 404 });
        if (String(url).includes("blocked")) return response("blocked", { status: 403 });
        return mp4Segment();
      }
    });
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual(saved.streams.map((x) => x.name), ["OK", "BLOCKED"]);
    assert.deepEqual(result, { checkedFiles: 1, removedStreams: 1, healthyStreams: 1, uncertainStreams: 1 });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
