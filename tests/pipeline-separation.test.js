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
  assert.match(streams, /npm run --silent resolve:event-streams/);
  assert.match(streams, /publish-resolved-streams\.js/);
});

test("modo catalog-only não resolve URLs remotas nem faz sondagem de saúde", () => {
  const source = read("scripts/build-addon-catalogs.js");
  assert.match(source, /catalogOnly = process\.env\.NUVIO_CATALOG_ONLY === "1"/);
  assert.match(source, /catalogOnly \? new Map\(\) : await buildRemoteStreamsMapForEvents/);
  assert.match(source, /refreshedStreams\.filter\(isStructurallyPlayableStream\)/);
  assert.doesNotMatch(source, /curatePublishedStreamFiles|inspectStreamHealth/);
});

test("dispatch compartilhado e dedicado acionam os workflows de provedores e streams", () => {
  const providers = read(".github/workflows/sync-providers.yml");
  const streams = read(".github/workflows/resolve-streams.yml");
  assert.match(providers, /repository_dispatch:\s*\n\s*types:\s*\[sync-provider-catalogs, update-events\]/);
  assert.match(streams, /repository_dispatch:\s*\n\s*types:\s*\[resolve-streams, update-events\]/);
  assert.match(providers, /DISPATCH_ACTION.*sync-provider-catalogs/);
  assert.match(streams, /DISPATCH_ACTION.*resolve-streams/);
  assert.match(providers, /DISPATCH_ACTION.*update-events/);
  assert.match(streams, /DISPATCH_ACTION.*update-events/);
});

test("dispatch compartilhado respeita cadência mínima e considera última execução sem mudanças", () => {
  const providers = read(".github/workflows/sync-providers.yml");
  const streams = read(".github/workflows/resolve-streams.yml");
  assert.match(providers, /MIN_INTERVAL_SECONDS: "540"/);
  assert.match(streams, /MIN_INTERVAL_SECONDS: "360"/);
  assert.match(providers, /git log -1 --format=%ct -- data\/provider-catalogs\.json data\/event-sources\.json/);
  assert.match(streams, /git log -1 --format=%ct -- addon\/stream/);
  assert.match(providers, /actions\/workflows\/sync-providers\.yml\/runs\?per_page=20/);
  assert.match(streams, /actions\/workflows\/resolve-streams\.yml\/runs\?per_page=20/);
  assert.match(providers, /last_run_epoch > last_activity/);
  assert.match(streams, /last_run_epoch > last_activity/);
  assert.match(providers, /steps\.cadence\.outputs\.run == 'true'/);
  assert.match(streams, /steps\.cadence\.outputs\.run == 'true'/);
});

test("workflows mantêm schedule, workflow_dispatch e concorrência independente sem cancelar execuções ativas", () => {
  const providers = read(".github/workflows/sync-providers.yml");
  const streams = read(".github/workflows/resolve-streams.yml");
  assert.match(providers, /schedule:\s*\n\s*- cron:/);
  assert.match(streams, /schedule:\s*\n\s*- cron:/);
  assert.match(providers, /workflow_dispatch:/);
  assert.match(streams, /workflow_dispatch:/);
  assert.match(providers, /group: sync-providers/);
  assert.match(streams, /group: resolve-streams/);
  assert.match(providers, /cancel-in-progress: false/);
  assert.match(streams, /cancel-in-progress: false/);
  assert.match(providers, /timeout-minutes: 8/);
  assert.match(streams, /timeout-minutes: 8/);
  assert.match(providers, /git fetch origin main[\s\S]*git rebase origin\/main[\s\S]*git push origin HEAD:main/);
  assert.match(streams, /git fetch origin main[\s\S]*git rebase origin\/main[\s\S]*git push origin HEAD:main/);
});
