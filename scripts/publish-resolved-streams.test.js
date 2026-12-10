import test from "node:test";
import assert from "node:assert/strict";
import { publishResolvedStreams } from "./publish-resolved-streams.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("publica streams resolvidas e preserva arquivo anterior quando a consulta não traz streams", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nuvio-publish-"));
  try {
    await fs.writeFile(path.join(directory, "nuvio-guide-old.json"), JSON.stringify({ streams: [{ name: "Anterior", url: "https://cdn.example/old.m3u8", behaviorHints: { bingeGroup: "addon:ESPN" } }] }));
    const result = await publishResolvedStreams({ events: [
      { eventId: "new", channels: [{ matches: [{ addonId: "addon", addonName: "Addon", channelName: "ESPN", streams: [{ name: "ESPN", url: "https://cdn.example/live.m3u8" }] }] }] },
      { eventId: "old", channels: [{ matches: [{ addonId: "addon", addonName: "Addon", channelName: "ESPN", streams: [] }] }] }
    ] }, { directory, fetchImpl: async () => new Response("#EXTM3U\n#EXTINF:5,\nsegment.ts", { status: 200, headers: { "content-type": "application/vnd.apple.mpegurl" } }) });
    assert.equal(result.writtenFiles, 1);
    assert.equal(JSON.parse(await fs.readFile(path.join(directory, "nuvio-guide-new.json"), "utf8")).streams.length, 1);
    assert.equal(JSON.parse(await fs.readFile(path.join(directory, "nuvio-guide-old.json"), "utf8")).streams[0].name, "Anterior");
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
