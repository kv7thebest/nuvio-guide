import test from "node:test";
import assert from "node:assert/strict";
import worker from "../deploy/guirepo-relay-worker.js";

test("GuiRepo relay reports upstream and returned stream counts without changing the body", async () => {
  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  const calls = [];
  const logs = [];
  const streams = Array.from({ length: 7 }, (_, index) => ({
    name: "HLS (Proxy)",
    title: "TNT FHD - Fonte " + (index + 1),
    url: "https://proxy.example/tnt-" + index + ".m3u8"
  }));
  globalThis.fetch = async (request) => {
    calls.push(String(request.url));
    return new Response(JSON.stringify({ streams }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  console.log = (...args) => logs.push(args.join(" "));
  try {
    const response = await worker.fetch(new Request(
      "https://relay.example/stream/channel/grtv%3Ach%3Atnt.json?probe=1"
    ));
    const payload = await response.json();
    assert.equal(calls[0], "https://guirepo-tv-addon.guirepo.workers.dev/stream/channel/grtv%3Ach%3Atnt.json?probe=1");
    assert.equal(response.headers.get("x-guirepo-relay-diagnostic"), "v1");
    assert.equal(response.headers.get("x-guirepo-upstream-status"), "200");
    assert.equal(response.headers.get("x-guirepo-upstream-streams"), "7");
    assert.equal(response.headers.get("x-guirepo-returned-streams"), "7");
    assert.equal(payload.streams.length, 7);
    assert.match(logs.join("\n"), /"upstreamStreams":7/);
    assert.match(logs.join("\n"), /"returnedStreams":7/);
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
  }
});
