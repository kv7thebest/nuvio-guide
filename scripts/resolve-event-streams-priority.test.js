import test from "node:test";
import assert from "node:assert/strict";
import { prioritizeResolvableEvents } from "./resolve-event-streams.js";

test("prioriza partidas ao vivo e próximas, ignorando jogos distantes e encerrados", () => {
  const now = new Date("2026-12-10T18:00:00Z");
  const result = prioritizeResolvableEvents([
    { eventId: "far", status: "scheduled", startTime: "2026-12-14T18:00:00Z" },
    { eventId: "soon", status: "scheduled", startTime: "2026-12-10T19:00:00Z" },
    { eventId: "live", status: "live", startTime: "2026-12-10T16:00:00Z" },
    { eventId: "finished", status: "finished", startTime: "2026-12-10T15:00:00Z" }
  ], now);
  assert.deepEqual(result.map((event) => event.eventId), ["live", "soon"]);
});
