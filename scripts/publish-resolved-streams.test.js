import test from "node:test";
import assert from "node:assert/strict";
import { publishResolvedStreams } from "./publish-resolved-streams.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("publica todas as opções estruturalmente válidas sem sondar hosts de mídia", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nuvio-publish-"));
  try {
    await fs.writeFile(path.join(directory, "nuvio-guide-old.json"), JSON.stringify({
      streams: [{ name: "Anterior", url: "https://cdn.example/old.m3u8", behaviorHints: { bingeGroup: "addon:ESPN" } }]
    }));
    let calls = 0;
    const result = await publishResolvedStreams({ events: [
      { eventId: "new", channels: [{ matches: [{
        addonId: "addon", addonName: "Addon", channelName: "ESPN", streams: [
          { name: "Bloqueada no datacenter 1", title: "Bloqueada no datacenter 1", url: "https://cdn.example/blocked-1.m3u8" },
          { name: "Bloqueada no datacenter 2", title: "Bloqueada no datacenter 2", url: "https://cdn.example/blocked-2.mp4" },
          { name: "YouTube", title: "YouTube", ytId: "abcdefghijk" },
          { name: "HTTP", title: "HTTP", url: "http://cdn.example/live.ts" },
          { name: "Placeholder", url: "" },
          { name: "URL inválida", url: "javascript:alert(1)" }
        ]
      }] }] },
      { eventId: "old", channels: [{ matches: [{ addonId: "addon", addonName: "Addon", channelName: "ESPN", streams: [] }] }] }
    ] }, { directory });

    const fresh = JSON.parse(await fs.readFile(path.join(directory, "nuvio-guide-new.json"), "utf8")).streams;
    const retained = JSON.parse(await fs.readFile(path.join(directory, "nuvio-guide-old.json"), "utf8")).streams;
    assert.equal(fresh.length, 4);
    assert.ok(fresh.some((stream) => stream.ytId === "abcdefghijk"));
    assert.ok(fresh.some((stream) => stream.url === "https://cdn.example/blocked-1.m3u8"));
    assert.ok(fresh.some((stream) => stream.url === "https://cdn.example/blocked-2.mp4"));
    assert.ok(fresh.some((stream) => stream.url === "http://cdn.example/live.ts"));
    assert.equal(retained[0].name, "Anterior");
    assert.equal(calls, 0);
    assert.deepEqual(result, { processedEvents: 2, writtenFiles: 2, removedInvalidStreams: 2 });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
