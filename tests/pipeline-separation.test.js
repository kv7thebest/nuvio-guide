import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (file) => fs.readFileSync(path.resolve(file), "utf8");

test("workflows desacoplados não executam responsabilidades lentas no job de eventos", () => {
  const events = read(".github/workflows/update-events.yml");
  const providers = read(".github/workflows/sync-providers.yml");
  const streams = read(".github/workflows/resolve-streams.yml");
  assert.match(events, /NUVIO_CATALOG_ONLY: "1"/);
  assert.match(events, /npm run collect:events/);
  assert.match(events, /npm run enrich:team-logos/);
  assert.doesNotMatch(events, /collect:providers|build:event-sources|resolve:event-streams|verify-stream-health/);
  assert.match(providers, /npm run collect:providers/);
  assert.match(providers, /npm run build:event-sources/);
  assert.match(streams, /npm run resolve:event-streams/);
  assert.match(streams, /publish-resolved-streams\.js/);
});

test("modo catalog-only não resolve URLs remotas nem faz sondagem de saúde", () => {
  const source = read("scripts/build-addon-catalogs.js");
  assert.match(source, /catalogOnly = process\.env\.NUVIO_CATALOG_ONLY === "1"/);
  assert.match(source, /catalogOnly \? new Map\(\) : await buildRemoteStreamsMapForEvents/);
  assert.match(source, /catalogOnly \? \{ skipped: true/);
});
