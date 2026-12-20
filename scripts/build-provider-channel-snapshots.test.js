import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildProviderChannelSnapshots } from "./build-provider-channel-snapshots.js";

async function fixture() {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "nuvio-provider-snapshot-"));
  await fs.mkdir(path.join(rootDir, "config"), { recursive: true });
  await fs.mkdir(path.join(rootDir, "data"), { recursive: true });
  await fs.writeFile(path.join(rootDir, "config/addon-providers.json"), JSON.stringify({
    providers: [{
      id: "froststream",
      enabled: true,
      baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL",
      streamType: "tv",
      catalogTypes: ["tv"],
      channelMap: { ESPN: ["ESPN"] }
    }]
  }));
  await fs.writeFile(path.join(rootDir, "config/channel-mappings.json"), JSON.stringify({ mappings: {} }));
  await fs.writeFile(path.join(rootDir, "data/provider-channel-mappings.json"), JSON.stringify({
    version: 1,
    providers: {
      "froststream": {
        source: "provider_catalog",
        channels: { ESPN: [{ id: "old:espn", streamType: "tv" }] }
      }
    }
  }));
  return rootDir;
}

test("FrostStream 403 usa fallback controlado e preserva snapshot anterior como forbidden", async () => {
  const rootDir = await fixture();
  const calls = [];
  try {
    const result = await buildProviderChannelSnapshots({
      rootDir,
      env: { FROSTSTREAM_ADDON_BASE_URL: "https://frost.example" },
      fetchImpl: async (url, options) => {
        calls.push({ path: new URL(url).pathname, userAgent: options.headers["user-agent"] });
        return new Response("Forbidden", { status: 403 });
      }
    });
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0].userAgent, calls[1].userAgent);
    assert.equal(result.refresh.froststream.status, "forbidden");
    assert.equal(result.refresh.froststream.retainedPreviousSnapshot, true);
    assert.deepEqual(result.providers.froststream.channels.ESPN, [
      { id: "old:espn", streamType: "tv" }
    ]);
    const saved = JSON.parse(await fs.readFile(path.join(rootDir, "data/provider-channel-mappings.json"), "utf8"));
    assert.equal(saved.refresh.froststream.status, "forbidden");
    assert.deepEqual(saved.providers.froststream.channels.ESPN, [
      { id: "old:espn", streamType: "tv" }
    ]);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("snapshot repete HTTP 5xx e atualiza catálogo somente após resposta válida", async () => {
  const rootDir = await fixture();
  let manifestAttempts = 0;
  try {
    const result = await buildProviderChannelSnapshots({
      rootDir,
      env: { FROSTSTREAM_ADDON_BASE_URL: "https://frost.example" },
      fetchImpl: async (url) => {
        const pathname = new URL(url).pathname;
        if (pathname === "/manifest.json") {
          manifestAttempts += 1;
          if (manifestAttempts < 3) return new Response("Unavailable", { status: 503 });
          return Response.json({ catalogs: [{ type: "tv", id: "live" }] });
        }
        if (pathname === "/catalog/tv/live.json") {
          return Response.json({ metas: [{ id: "new:espn", name: "ESPN" }] });
        }
        throw new Error("Unexpected snapshot URL: " + pathname);
      }
    });
    assert.equal(manifestAttempts, 3);
    assert.equal(result.refresh.froststream.status, "ok");
    assert.deepEqual(result.providers.froststream.channels.ESPN, [
      { id: "new:espn", streamType: "tv" }
    ]);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});
