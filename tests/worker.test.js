import test from "node:test";
import assert from "node:assert/strict";
import { normalizeChannelName, getChannelNamesFromMeta } from "../worker/utils/normalize-channel.js";
import { validateAndDedupeStreams } from "../worker/utils/validate-stream.js";
import { fetchProviderStreams } from "../worker/providers/provider-adapter.js";
import { handleStreamRequest } from "../worker/router.js";

test("normaliza acentos, caixa e espaços preservando + e !", () => {
  assert.equal(normalizeChannelName("  cazétv  "), "CAZETV");
  assert.equal(normalizeChannelName("RedeTV!"), "REDETV!");
  assert.equal(normalizeChannelName("SPORTV+"), "SPORTV+");
});

test("extrai nomes somente dos links de canais da partida", () => {
  assert.deepEqual(getChannelNamesFromMeta({ links: [
    { category: "channel", name: "ESPN" },
    { category: "addon-channel", name: "TNT (Provedor legado)" },
    { category: "website", name: "site" }
  ] }), ["ESPN", "TNT"]);
});

test("valida streams HTTP(S) e deduplica URLs", () => {
  const streams = validateAndDedupeStreams([
    { url: "https://cdn.example/live.m3u8", name: "A" },
    { url: "https://cdn.example/live.m3u8", name: "duplicado" },
    { url: "javascript:alert(1)" },
    { url: "https://user:pass@cdn.example/live.m3u8" },
    { url: "http://cdn.example/other.m3u8", title: "B" }
  ]);
  assert.equal(streams.length, 2);
  assert.deepEqual(streams.map((item) => item.url), [
    "https://cdn.example/live.m3u8", "http://cdn.example/other.m3u8"
  ]);
});

test("adaptador retorna vazio quando provedor falha ou excede timeout", async () => {
  const provider = {
    id: "mock", name: "Mock", enabled: true, baseUrlEnv: "MOCK_BASE",
    timeoutMs: 15, channelMap: { ESPN: ["channel-1"] }
  };
  const failing = await fetchProviderStreams(provider, ["ESPN"], { MOCK_BASE: "https://provider.example" }, {
    fetchImpl: async () => { throw new Error("offline"); }
  });
  assert.deepEqual(failing, []);

  const expired = await fetchProviderStreams(provider, ["ESPN"], { MOCK_BASE: "https://provider.example" }, {
    fetchImpl: (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    })
  });
  assert.deepEqual(expired, []);
});

test("uma falha de provedor não impede os streams de outro provedor", async () => {
  const meta = { links: [{ category: "channel", name: "ESPN" }] };
  const env = { ASSETS: { fetch: async () => Response.json({ meta }) } };
  const config = { providers: [
    { id: "bad", name: "Bad", enabled: true, baseUrlEnv: "BAD", channelMap: { ESPN: ["x"] } },
    { id: "good", name: "Good", enabled: true, baseUrlEnv: "GOOD", channelMap: { ESPN: ["y"] } }
  ] };
  env.BAD = "https://bad.example";
  env.GOOD = "https://good.example";
  const response = await handleStreamRequest(new Request("https://worker.example/stream/channel/nuvio-guide-match-1.json"), env, {
    config,
    cache: null,
    fetchImpl: async (url) => {
      if (String(url).startsWith("https://bad.example")) throw new Error("offline");
      return Response.json({ streams: [{ url: "https://cdn.example/match.m3u8", name: "Good" }] });
    }
  });
  assert.deepEqual(await response.json(), {
    streams: [{ url: "https://cdn.example/match.m3u8", name: "Good", title: "Good" }]
  });
});
