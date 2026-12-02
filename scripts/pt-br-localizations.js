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
  const value = String(stadium ?? "").trim().replace(/\s+/g, " ");
  if (!value) return null;
  const parts = value.split(",").map((part) => part.trim());
  if (parts.length < 2) return value;
  return [parts[0], ...parts.slice(1).map((place) => CITY_NAMES_PT_BR.get(cityKey(place)) ?? place)].join(", ");
}


// Padronização editorial de nomes de canais.
// Marcas conhecidas preservam a grafia oficial; nomes novos recebem capitalização PT-BR.
const CHANNEL_NAMES_PT_BR = new Map([
  ["APPLE TV", "Apple TV"], ["BANDSPORTS", "BandSports"],
  ["CANAL GOAT", "Canal GOAT"], ["CAZÉTV", "CazéTV"], ["CAZETV", "CazéTV"],
  ["DISNEY+", "Disney+"], ["ESPN", "ESPN"], ["ESPN 2", "ESPN 2"],
  ["ESPN 3", "ESPN 3"], ["ESPN 4", "ESPN 4"], ["ESPN 5", "ESPN 5"],
  ["GE TV", "GE TV"], ["GLOBO", "Globo"], ["GLOBO ESPORTE", "Globo Esporte"],
  ["PREMIERE", "Premiere"], ["PREMIERE FC", "Premiere FC"],
  ["PREMIERE 2", "Premiere 2"], ["PREMIERE 3", "Premiere 3"],
  ["PREMIERE 4", "Premiere 4"], ["PREMIERE 5", "Premiere 5"],
  ["PREMIERE 6", "Premiere 6"], ["PREMIERE 7", "Premiere 7"],
  ["PRIME VIDEO", "Prime Video"], ["PARAMOUNT+", "Paramount+"],
  ["RECORD", "Record"], ["RECORD NEWS", "Record News"], ["SBT", "SBT"],
  ["SPORTV", "sportv"], ["SPORTV 2", "sportv 2"], ["SPORTV 3", "sportv 3"],
  ["SPORTYNET", "SportyNet"], ["XSPORTS", "Xsports"],
  ["MAX", "Max"], ["HBO", "HBO"], ["HBO 2", "HBO 2"],
  ["TNT", "TNT"], ["TNT SPORTS", "TNT Sports"], ["DAZN", "DAZN"],
  ["FIFA+", "FIFA+"], ["UFC FIGHT PASS", "UFC Fight Pass"],
  ["TV CULTURA", "TV Cultura"], ["TV BRASIL", "TV Brasil"],
  ["BAND", "Band"], ["BAND NEWS", "BandNews"], ["FOX SPORTS", "Fox Sports"],
  ["NBA TV", "NBA TV"], ["NFL NETWORK", "NFL Network"],
  ["YOUTUBECANAL GOL BR", "YouTube • Canal Gol BR"],
  ["YOUTUBEESPN BRASIL", "YouTube • ESPN Brasil"],
  ["YOUTUBEFOOTBALL AUSTRALIA", "YouTube • Football Australia"],
  ["YOUTUBESPORTYNET", "YouTube • SportyNet"],
  ["YOUTUBEXSPORTS", "YouTube • Xsports"]
]);

const CHANNEL_ACRONYMS = new Map([
  ["espn", "ESPN"], ["tnt", "TNT"], ["dazn", "DAZN"], ["hbo", "HBO"],
  ["sbt", "SBT"], ["nba", "NBA"], ["nfl", "NFL"], ["ufc", "UFC"],
  ["fifa", "FIFA"], ["fox", "Fox"], ["tv", "TV"], ["ge", "GE"],
  ["bbc", "BBC"], ["cnn", "CNN"], ["f1", "F1"], ["hd", "HD"], ["max", "Max"]
]);

function titleCaseChannel(value) {
  return value.split(/(\s+)/).map((part) => {
    if (!part.trim()) return part;
    return part.split(/([+&./-])/).map((piece) => {
      if (!piece || /^[+&./-]$/.test(piece)) return piece;
      const key = piece.toLocaleLowerCase("pt-BR");
      return CHANNEL_ACRONYMS.get(key) ??
        key.charAt(0).toLocaleUpperCase("pt-BR") + key.slice(1);
    }).join("");
  }).join("");
}

export function normalizeChannelName(name) {
  const value = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!value) return "";
  const exact = CHANNEL_NAMES_PT_BR.get(value.toLocaleUpperCase("pt-BR"));
  if (exact) return exact;

  const youtube = value.match(/^YOUTUBE\s*(?:\((.+)\)|(.+))$/i);
  if (youtube) {
    const channel = normalizeChannelName(youtube[1] ?? youtube[2]);
    return channel ? "YouTube • " + channel : "YouTube";
  }

  return titleCaseChannel(value);
}

export function formatChannelList(channels) {
  const names = (channels ?? []).map((channel) =>
    normalizeChannelName(typeof channel === "string" ? channel : channel?.name)
  ).filter(Boolean);
  if (names.length < 2) return names[0] ?? "";
  if (names.length === 2) return names.join(" e ");
  return names.slice(0, -1).join(", ") + " e " + names.at(-1);
}
