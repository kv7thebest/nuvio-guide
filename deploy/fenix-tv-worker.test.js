import test from "node:test";
import assert from "node:assert/strict";
import worker from "./fenix-tv-worker.js";

test("resolve /stream/channel com catálogo Fenix em cache e retorna somente URLs HTTP(S)", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async input => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/addon/meta/channel/nuvio-guide-match.json")) return Response.json({ meta: { links: [{ name: "ESPN", category: "channel" }] } });
    if (url.endsWith("/addon/meta/channel/legacy.json")) return Response.json({ meta: { description: "⚽ Futebol\\n📡 NTC TV: ESPN HD", links: [{ name: "ESPN", category: "channel" }, { name: "ESPN HD (NTC TV)", category: "addon-channel" }], availableChannelsByAddon: [{ addonId: "ntctv" }] } });
    if (url.endsWith("/config/tv-addon-mappings.json")) return Response.json({ addons: [{ id: "fenixtv", channels: { ESPN: ["ESPN"] } }] });
    if (url === "https://fenix.test/manifest.json") return Response.json({ resources: ["catalog", "stream"], catalogs: [{ type: "tv", id: "channels" }] });
    if (url === "https://fenix.test/catalog/tv/channels.json") return Response.json({ metas: [{ id: "espn-1", type: "tv", name: "ESPN" }] });
    if (url === "https://fenix.test/stream/tv/espn-1.json") return Response.json({ streams: [{ name: "ESPN HD", url: "https://cdn.example/live.m3u8" }, { url: "javascript:alert(1)" }, { name: "no-url" }] });
    throw new Error("URL inesperada: " + url);
  };
  try {
    const response = await worker.fetch(new Request("https://guide.test/stream/channel/nuvio-guide-match.json"), { FENIXTV_BASE_URL: "https://fenix.test" });
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(payload.streams.map(x => x.url), ["https://cdn.example/live.m3u8"]);
    assert.ok(calls.includes("https://fenix.test/stream/tv/espn-1.json"));
    const legacyResponse = await worker.fetch(new Request("https://guide.test/meta/channel/legacy.json"), {});
    const legacyMeta = (await legacyResponse.json()).meta;
    assert.doesNotMatch(legacyMeta.description, /📡|NTC TV/);
    assert.deepEqual(legacyMeta.links.map(x => x.category), ["channel"]);
    assert.equal(Object.hasOwn(legacyMeta, "availableChannelsByAddon"), false);
  } finally { globalThis.fetch = originalFetch; }
});
