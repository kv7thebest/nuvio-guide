// Localização editorial de cidades para exibição em português do Brasil.
// A tradução é aplicada somente às partes de localização após a vírgula;
// nomes oficiais de estádios permanecem intactos.
const CITY_NAMES_PT_BR = new Map([
  ["london", "Londres"],
  ["munich", "Munique"], ["münchen", "Munique"],
  ["cologne", "Colônia"], ["köln", "Colônia"],
  ["seville", "Sevilha"], ["sevilla", "Sevilha"],
  ["naples", "Nápoles"], ["napoli", "Nápoles"],
  ["turin", "Turim"], ["torino", "Turim"],
  ["rome", "Roma"],
  ["lisbon", "Lisboa"],
  ["milan", "Milão"], ["milano", "Milão"],
  ["florence", "Florença"], ["firenze", "Florença"],
  ["vienna", "Viena"], ["wien", "Viena"],
  ["prague", "Praga"], ["praha", "Praga"],
  ["warsaw", "Varsóvia"], ["athens", "Atenas"], ["athína", "Atenas"],
  ["copenhagen", "Copenhague"], ["brussels", "Bruxelas"],
  ["the hague", "Haia"], ["marseille", "Marselha"],
  ["moscow", "Moscou"], ["belgrade", "Belgrado"],
  ["saint petersburg", "São Petersburgo"],
  ["san jose", "San José"], ["sao paulo", "São Paulo"],
  ["belem", "Belém"], ["braganza", "Bragança"]
]);

function cityKey(value) {
  return String(value ?? "").trim().normalize("NFC").toLocaleLowerCase("pt-BR");
}

export function localizeStadium(stadium) {
  const value = String(stadium ?? "").trim().replace(/\\s+/g, " ");
  if (!value) return null;
  const parts = value.split(",").map((part) => part.trim());
  if (parts.length < 2) return value;
  return [parts[0], ...parts.slice(1).map((place) => CITY_NAMES_PT_BR.get(cityKey(place)) ?? place)].join(", ");
}


// Grafia editorial dos canais, preservando a identidade de cada marca.
// Os nomes de origem podem vir em caixa alta ou concatenados com YOUTUBE.
const CHANNEL_NAMES_PT_BR = new Map([
  ["APPLE TV", "Apple TV"], ["BANDSPORTS", "BandSports"],
  ["CANAL GOAT", "Canal GOAT"], ["CAZÉTV", "CazéTV"],
  ["DISNEY+", "Disney+"], ["ESPN", "ESPN"], ["ESPN 2", "ESPN 2"],
  ["ESPN 4", "ESPN 4"], ["GE TV", "GE TV"], ["GLOBO", "Globo"],
  ["PREMIERE", "Premiere"], ["PREMIERE FC", "Premiere FC"],
  ["PREMIERE 2", "Premiere 2"], ["PREMIERE 3", "Premiere 3"],
  ["PREMIERE 4", "Premiere 4"], ["PREMIERE 5", "Premiere 5"],
  ["PREMIERE 6", "Premiere 6"], ["PREMIERE 7", "Premiere 7"],
  ["PRIME VIDEO", "Prime Video"], ["RECORD", "Record"],
  ["SPORTV", "sportv"], ["SPORTYNET", "SportyNet"], ["XSPORTS", "Xsports"],
  ["YOUTUBECANAL GOL BR", "YouTube • Canal Gol BR"],
  ["YOUTUBEESPN BRASIL", "YouTube • ESPN Brasil"],
  ["YOUTUBEFOOTBALL AUSTRALIA", "YouTube • Football Australia"],
  ["YOUTUBESPORTYNET", "YouTube • SportyNet"],
  ["YOUTUBEXSPORTS", "YouTube • Xsports"]
]);

export function normalizeChannelName(name) {
  const value = String(name ?? "").trim().replace(/\\s+/g, " ");
  if (!value) return "";
  return CHANNEL_NAMES_PT_BR.get(value.toLocaleUpperCase("pt-BR")) ?? value;
}

export function formatChannelList(channels) {
  const names = (channels ?? []).map((channel) =>
    normalizeChannelName(typeof channel === "string" ? channel : channel?.name)
  ).filter(Boolean);
  if (names.length < 2) return names[0] ?? "";
  if (names.length === 2) return names.join(" e ");
  return `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`;
}
