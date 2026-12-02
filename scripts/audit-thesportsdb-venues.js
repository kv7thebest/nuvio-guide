import fs from "node:fs/promises";

const API_KEY = process.env.THESPORTSDB_API_KEY || "123";
const API_BASE = `https://www.thesportsdb.com/api/v1/json/${API_KEY}`;

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/\\b(fc|sc|afc|cf)\\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\\s+/g, " ");
}

const aliases = new Map([
  ["athletico pr", "athletico paranaense"],
  ["atletico pr", "athletico paranaense"],
  ["sao paulo", "sao paulo"]
]);

function canonical(value) {
  const key = normalize(value);
  return aliases.get(key) ?? key;
}

function sameTeam(sourceName, apiName) {
  const a = canonical(sourceName);
  const b = canonical(apiName);
  return a === b || (a.length > 5 && b.includes(a)) || (b.length > 5 && a.includes(b));
}

function matches(event, candidate) {
  const home = event.strHomeTeam ?? "";
  const away = event.strAwayTeam ?? "";
  return (
    (sameTeam(candidate.homeTeam.name, home) && sameTeam(candidate.awayTeam.name, away)) ||
    (sameTeam(candidate.homeTeam.name, away) && sameTeam(candidate.awayTeam.name, home))
  );
}

async function main() {
  const feed = JSON.parse(await fs.readFile("data/events.json", "utf8"));
  const wanted = [
    "Athletico PR x São Paulo",
    "Bahia x Atlético-MG",
    "Real Sociedad x Real Madrid",
    "Liverpool x Sunderland"
  ];
  const samples = wanted.map((title) => feed.events.find((event) => event.title === title)).filter(Boolean);
  const dates = [...new Set(samples.map((event) => event.startTime.slice(0, 10)))];
  const byDate = new Map();

  for (const date of dates) {
    const url = new URL(`${API_BASE}/eventsday.php`);
    url.searchParams.set("d", date);
    url.searchParams.set("s", "Soccer");
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      byDate.set(date, Array.isArray(payload.events) ? payload.events : []);
    } catch (error) {
      console.log(JSON.stringify({ date, requestError: String(error) }));
      byDate.set(date, []);
    }
  }

  const report = samples.map((candidate) => {
    const events = byDate.get(candidate.startTime.slice(0, 10)) ?? [];
    const match = events.find((event) => matches(event, candidate));
    return {
      match: candidate.title,
      date: candidate.startTime.slice(0, 10),
      found: Boolean(match),
      sportsDbEvent: match?.strEvent ?? null,
      league: match?.strLeague ?? null,
      venue: match?.strVenue || null,
      venueId: match?.idVenue || null
    };
  });

  console.log("THESPORTSDB_VENUE_AUDIT");
  console.log(JSON.stringify({
    source: "TheSportsDB eventsday.php",
    requestedDates: dates,
    eventsReturned: Object.fromEntries([...byDate].map(([date, events]) => [date, events.length])),
    report
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
