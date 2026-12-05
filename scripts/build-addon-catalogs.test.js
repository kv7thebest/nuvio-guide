import { translateNamesWithCache } from "./ai-name-translator.js";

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
  ["belem", "Belém"], ["braganza", "Bragança"],
  ["cairo", "Cairo"], ["istanbul", "Istambul"], ["ankara", "Ancara"],
  ["tokyo", "Tóquio"], ["seoul", "Seul"], ["beijing", "Pequim"],
  ["zurich", "Zurique"], ["geneva", "Genebra"], ["bucharest", "Bucareste"],
  ["budapest", "Budapeste"], ["sofia", "Sófia"], ["kiev", "Kiev"], ["kyiv", "Kiev"]
]);

function cityKey(value) {
  return String(value ?? "").trim().normalize("NFC").toLocaleLowerCase("pt-BR");
}

export function localizeStadium(stadium) {
  const value = String(stadium ?? "").trim().replace(/\s+/g, " ");
  if (!value) return null;
  const parts = value.split(",").map((part) => part.trim());
  if (parts.length < 2) return value;
  return [
    parts[0],
    ...parts.slice(1).map((place) => {
      const mapped = CITY_NAMES_PT_BR.get(cityKey(place));
      return mapped ?? place;
    })
  ].join(", ");
}

const COUNTRIES_PT_BR = [
  { pt: "Afeganistão", aliases: ["afghanistan", "afeganistao"] },
  { pt: "África do Sul", aliases: ["south africa", "africa do sul"] },
  { pt: "Albânia", aliases: ["albania"] },
  { pt: "Alemanha", aliases: ["germany", "deutschland"] },
  { pt: "Andorra", aliases: ["andorra"] },
  { pt: "Angola", aliases: ["angola"] },
  { pt: "Arábia Saudita", aliases: ["saudi arabia", "arabia saudita"] },
  { pt: "Argélia", aliases: ["algeria", "argelia"] },
  { pt: "Argentina", aliases: ["argentina"] },
  { pt: "Armênia", aliases: ["armenia"] },
  { pt: "Austrália", aliases: ["australia"] },
  { pt: "Áustria", aliases: ["austria", "osterreich", "österreich"] },
  { pt: "Azerbaijão", aliases: ["azerbaijan", "azerbaijao"] },
  { pt: "Bangladesh", aliases: ["bangladesh", "bangladexe"] },
  { pt: "Bélgica", aliases: ["belgium", "belgica", "belgie", "belgique"] },
  { pt: "Bolívia", aliases: ["bolivia"] },
  { pt: "Bósnia e Herzegovina", aliases: ["bosnia and herzegovina", "bosnia", "bosnia herzegovina"] },
  { pt: "Brasil", aliases: ["brazil", "brasil"] },
  { pt: "Bulgária", aliases: ["bulgaria"] },
  { pt: "Burkina Faso", aliases: ["burkina faso"] },
  { pt: "Cabo Verde", aliases: ["cape verde", "cabo verde"] },
  { pt: "Camarões", aliases: ["cameroon", "camaroes", "cameroun"] },
  { pt: "Canadá", aliases: ["canada"] },
  { pt: "Catar", aliases: ["qatar", "catar"] },
  { pt: "Cazaquistão", aliases: ["kazakhstan", "cazaquistao"] },
  { pt: "Chile", aliases: ["chile"] },
  { pt: "China", aliases: ["china"] },
  { pt: "Chipre", aliases: ["cyprus", "chipre"] },
  { pt: "Colômbia", aliases: ["colombia"] },
  { pt: "Congo", aliases: ["congo", "republic of the congo"] },
  { pt: "Coreia do Norte", aliases: ["north korea", "korea dpr", "dpr korea", "coreia do norte"] },
  { pt: "Coreia do Sul", aliases: ["south korea", "korea republic", "republic of korea", "coreia do sul"] },
  { pt: "Costa do Marfim", aliases: ["ivory coast", "cote d ivoire", "cote divoire", "costa do marfim"] },
  { pt: "Costa Rica", aliases: ["costa rica"] },
  { pt: "Croácia", aliases: ["croatia", "croacia", "hrvatska"] },
  { pt: "Cuba", aliases: ["cuba"] },
  { pt: "Dinamarca", aliases: ["denmark", "danmark", "dinamarca"] },
  { pt: "Egito", aliases: ["egypt", "egito"] },
  { pt: "El Salvador", aliases: ["el salvador"] },
  { pt: "Emirados Árabes Unidos", aliases: ["united arab emirates", "uae", "emirados arabes unidos"] },
  { pt: "Equador", aliases: ["ecuador", "equador"] },
  { pt: "Escócia", aliases: ["scotland", "escocia"] },
  { pt: "Eslováquia", aliases: ["slovakia", "eslovaquia"] },
  { pt: "Eslovênia", aliases: ["slovenia", "eslovenia"] },
  { pt: "Espanha", aliases: ["spain", "espana", "espanha"] },
  { pt: "Estados Unidos", aliases: ["united states", "usa", "estados unidos", "eua"] },
  { pt: "Estônia", aliases: ["estonia"] },
  { pt: "Etiópia", aliases: ["ethiopia", "etiopia"] },
  { pt: "Finlândia", aliases: ["finland", "suomi", "finlandia"] },
  { pt: "França", aliases: ["france", "franca"] },
  { pt: "País de Gales", aliases: ["wales", "pais de gales", "gales"] },
  { pt: "Geórgia", aliases: ["georgia"] },
  { pt: "Gana", aliases: ["ghana"] },
  { pt: "Grécia", aliases: ["greece", "grecia", "hellas"] },
  { pt: "Guatemala", aliases: ["guatemala"] },
  { pt: "Guiné", aliases: ["guinea", "guine"] },
  { pt: "Guiné Equatorial", aliases: ["equatorial guinea", "guine equatorial"] },
  { pt: "Haiti", aliases: ["haiti"] },
  { pt: "Honduras", aliases: ["honduras"] },
  { pt: "Hungria", aliases: ["hungary", "magyarorszag", "hungria"] },
  { pt: "Índia", aliases: ["india"] },
  { pt: "Indonésia", aliases: ["indonesia"] },
  { pt: "Inglaterra", aliases: ["england", "inglaterra"] },
  { pt: "Irã", aliases: ["iran", "islamic republic of iran", "ira"] },
  { pt: "Iraque", aliases: ["iraq", "iraque"] },
  { pt: "Irlanda", aliases: ["ireland", "republic of ireland", "irlanda"] },
  { pt: "Irlanda do Norte", aliases: ["northern ireland", "irlanda do norte"] },
  { pt: "Islândia", aliases: ["iceland", "islandia"] },
  { pt: "Israel", aliases: ["israel"] },
  { pt: "Itália", aliases: ["italy", "italia"] },
  { pt: "Jamaica", aliases: ["jamaica"] },
  { pt: "Japão", aliases: ["japan", "nihon", "nippon", "japao"] },
  { pt: "Jordânia", aliases: ["jordan", "jordania"] },
  { pt: "Kuwait", aliases: ["kuwait"] },
  { pt: "Letônia", aliases: ["latvia", "letonia"] },
  { pt: "Líbano", aliases: ["lebanon", "libano"] },
  { pt: "Líbia", aliases: ["libya", "libia"] },
  { pt: "Lituânia", aliases: ["lithuania", "lituania"] },
  { pt: "Luxemburgo", aliases: ["luxembourg", "luxemburgo"] },
  { pt: "Macedônia do Norte", aliases: ["north macedonia", "macedonia"] },
  { pt: "Malásia", aliases: ["malaysia", "malasia"] },
  { pt: "Mali", aliases: ["mali"] },
  { pt: "Malta", aliases: ["malta"] },
  { pt: "Marrocos", aliases: ["morocco", "marrocos"] },
  { pt: "México", aliases: ["mexico"] },
  { pt: "Moçambique", aliases: ["mozambique", "mocambique"] },
  { pt: "Moldávia", aliases: ["moldova", "moldavia"] },
  { pt: "Montenegro", aliases: ["montenegro"] },
  { pt: "Nigéria", aliases: ["nigeria"] },
  { pt: "Noruega", aliases: ["norway", "norge", "noruega"] },
  { pt: "Nova Zelândia", aliases: ["new zealand", "nova zelandia"] },
  { pt: "Omã", aliases: ["oman", "oma"] },
  { pt: "Países Baixos", aliases: ["netherlands", "holland", "the netherlands", "holanda", "paises baixos"] },
  { pt: "Panamá", aliases: ["panama"] },
  { pt: "Paraguai", aliases: ["paraguay", "paraguai"] },
  { pt: "Peru", aliases: ["peru"] },
  { pt: "Polônia", aliases: ["poland", "polska", "polonia"] },
  { pt: "Portugal", aliases: ["portugal"] },
  { pt: "Quênia", aliases: ["kenya", "quenia"] },
  { pt: "Quirguistão", aliases: ["kyrgyzstan", "quirguistao"] },
  { pt: "RD Congo", aliases: ["dr congo", "congo dr", "democratic republic of the congo", "rd congo"] },
  { pt: "República Dominicana", aliases: ["dominican republic", "republica dominicana"] },
  { pt: "República Tcheca", aliases: ["czech republic", "czechia", "republica tcheca", "tchequia"] },
  { pt: "Romênia", aliases: ["romania", "romenia"] },
  { pt: "Rússia", aliases: ["russia", "russia federation", "russian federation"] },
  { pt: "Sérvia", aliases: ["serbia", "servia"] },
  { pt: "Singapura", aliases: ["singapore", "singapura"] },
  { pt: "Síria", aliases: ["syria", "siria"] },
  { pt: "Suécia", aliases: ["sweden", "sverige", "suecia"] },
  { pt: "Suíça", aliases: ["switzerland", "schweiz", "suisse", "svizzera", "suica"] },
  { pt: "Suriname", aliases: ["suriname"] },
  { pt: "Tailândia", aliases: ["thailand", "tailandia"] },
  { pt: "Tunísia", aliases: ["tunisia", "tunisie", "tunisia"] },
  { pt: "Turquia", aliases: ["turkey", "turkiye", "türkiye", "turquia"] },
  { pt: "Ucrânia", aliases: ["ukraine", "ucrania"] },
  { pt: "Uruguai", aliases: ["uruguay", "uruguai"] },
  { pt: "Uzbequistão", aliases: ["uzbekistan", "uzbequistao"] },
  { pt: "Venezuela", aliases: ["venezuela"] },
  { pt: "Vietnã", aliases: ["vietnam", "viet nam", "vietna"] },
  { pt: "Zâmbia", aliases: ["zambia"] },
  { pt: "Zimbábue", aliases: ["zimbabwe", "zimbabue"] }
];

const COMPETITION_NAMES_PT_BR = new Map([
  ["international friendlies", "Amistoso Internacional"],
  ["international friendly", "Amistoso Internacional"],
  ["women's international friendlies", "Amistoso Feminino"],
  ["womens international friendlies", "Amistoso Feminino"],
  ["friendly", "Amistoso"],
  ["friendlies", "Amistosos"],
  ["world cup", "Copa do Mundo"],
  ["women's world cup", "Copa do Mundo Feminina"],
  ["caribbean cup", "Copa do Caribe"]
]);

function normalizeLookup(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const COUNTRY_ALIAS_MAP = new Map();
for (const entry of COUNTRIES_PT_BR) {
  COUNTRY_ALIAS_MAP.set(normalizeLookup(entry.pt), entry);
  for (const alias of entry.aliases) {
    COUNTRY_ALIAS_MAP.set(normalizeLookup(alias), entry);
  }
}

function parseTeamCategory(rawName) {
  let text = String(rawName ?? "").trim().replace(/\s+/g, " ");
  let isFemale = false;
  let ageGroup = null;

  text = text
    .replace(/\s*\(\s*[fw]\s*\)\s*$/i, () => {
      isFemale = true;
      return " ";
    })
    .replace(/\b(?:women'?s?|feminino|femininas?)\b/gi, () => {
      isFemale = true;
      return " ";
    });

  text = text.replace(/\b(?:sub[-\s]?|u[-\s]?)(\d{1,2})\b/gi, (_, num) => {
    ageGroup = `Sub-${num}`;
    return " ";
  });

  text = text.replace(/\b(?:national\s+team|sele[cç][aã]o(?:\s+(?:de|da|do))?)\b/gi, " ");

  const baseName = text.replace(/\s+/g, " ").trim();
  return { baseName, isFemale, ageGroup };
}

function matchCountry(baseName) {
  const key = normalizeLookup(baseName);
  if (!key) return null;
  if (COUNTRY_ALIAS_MAP.has(key)) return COUNTRY_ALIAS_MAP.get(key);

  const stripped = key.replace(/^(?:selecao\s+(?:de|da|do)\s+|team\s+)/, "").trim();
  return COUNTRY_ALIAS_MAP.get(stripped) ?? null;
}

export function localizeTeamName(name) {
  const raw = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!raw) return "";

  const { baseName, isFemale, ageGroup } = parseTeamCategory(raw);
  const candidate = baseName || raw;
  const country = matchCountry(candidate);

  let coreName = candidate;
  if (country) {
    coreName = candidate === country.pt ? candidate : country.pt;
  }

  const suffixes = [];
  if (ageGroup) suffixes.push(ageGroup);
  if (isFemale) suffixes.push("(F)");

  return suffixes.length ? `${coreName} ${suffixes.join(" ")}` : coreName;
}

export function localizeCompetition(competition) {
  if (!competition) return { name: "Futebol", stage: null, round: null };
  const rawName = String(competition.name ?? "").trim().replace(/\s+/g, " ");
  const mappedName = COMPETITION_NAMES_PT_BR.get(normalizeLookup(rawName)) ?? rawName;
  return {
    ...competition,
    name: mappedName || "Futebol"
  };
}

// Tradução obrigatória dos canais do site Futebol na TV para o formato final.
const CHANNEL_NAMES_PT_BR = new Map([
  ["BAND", "Band"],
  ["BANDSPORTS", "BandSports"],
  ["CAZÉTV", "CazéTV"],
  ["CAZETV", "CazéTV"],
  ["CULTURA (PA)", "Cultura (PA)"],
  ["ESPORTE INTERATIVO", "Esporte Interativo"],
  ["PAULISTÃO PLAY", "Paulistão Play"],
  ["RECORD", "Record"],
  ["RECORD NEWS", "Record News"],
  ["REDE FAMÍLIA", "Rede Família"],
  ["REDE VIDA", "Rede Vida"],
  ["REDETV!", "RedeTV!"],
  ["SBT", "SBT"],
  ["TBC", "TBC"],
  ["TIKTOK LIVE", "TikTok Live"],
  ["TV A CRÍTICA", "TV A Crítica"],
  ["TV ASSEMBLEIA", "TV Assembleia"],
  ["TV BRASIL", "TV Brasil"],
  ["TV CEARÁ", "TV Ceará"],
  ["TV CULTURA", "TV Cultura"],
  ["TV DISTRITAL", "TV Distrital"],
  ["TV DIÁRIO", "TV Diário"],
  ["TV GAZETA", "TV Gazeta"],
  ["TV MEIO", "TV Meio"],
  ["TVE", "TVE"],
  ["TVE BAHIA", "TVE Bahia"],
  ["UEFA.TV", "UEFA.tv"],
  ["XSPORTS", "Xsports"],
  ["CONMEBOL TV", "CONMEBOL TV"],
  ["ESPN 5", "ESPN 5"],
  ["ESPN 6", "ESPN 6"],
  ["PARAMOUNT NETWORK", "Paramount Network"],
  ["PREMIERE", "Premiere"],
  ["PREMIERE 2", "Premiere 2"],
  ["PREMIERE 3", "Premiere 3"],
  ["PREMIERE 4", "Premiere 4"],
  ["PREMIERE 5", "Premiere 5"],
  ["PREMIERE 6", "Premiere 6"],
  ["PREMIERE 7", "Premiere 7"],
  ["PREMIERE 8", "Premiere 8"],
  ["PREMIERE FC", "Premiere FC"],
  ["RAI INTERNACIONAL", "Rai Internacional"],
  ["RTP INTERNACIONAL", "RTP Internacional"],
  ["SPACE", "Space"],
  ["SPORTV", "sportv"],
  ["SPORTV 2", "sportv 2"],
  ["SPORTV 3", "sportv 3"],
  ["SPORTV 4", "sportv 4"],
  ["SPORTV+", "sportv+"],
  ["SPORTYNET", "SportyNet"],
  ["SPORTYNET+", "SportyNet+"],
  ["TNT", "TNT"],
  ["TV MAR", "TV Mar"],
  ["TV5 MONDE", "TV5Monde"],
  ["BAND PLAY", "Bandplay"],
  ["BET365", "Bet365"],
  ["CANAL DO BENJA", "Canal do Benja"],
  ["CBF.COM.BR", "CBF.com.br"],
  ["DAZN", "DAZN"],
  ["DIRECTVGO.COM", "DirecTV Go"],
  ["ESTÁDIO.COM", "Estádio.com"],
  ["FACEBOOK", "Facebook"],
  ["FACEBOOK PPV", "Facebook PPV"],
  ["FANATIZ", "Fanatiz"],
  ["FIFA+", "FIFA+"],
  ["FLATV+", "FlaTV+"],
  ["FSPORTS.TV", "FSports.tv"],
  ["FUTEBOL NA TV", "Futebol na TV"],
  ["FUTEBOLPAULISTA.COM.BR", "Futebol Paulista"],
  ["GE", "ge"],
  ["GLOBO PLAY", "Globoplay"],
  ["GLOBO PLAY +", "Globoplay+"],
  ["KWAI", "Kwai"],
  ["LIVE", "Live"],
  ["NSPORTS", "NSports"],
  ["OLYMPICS.COM", "Olympics.com"],
  ["ONEFOOTBALL", "OneFootball"],
  ["PARAMOUNT+", "Paramount+"],
  ["PLUTO.TV", "Pluto TV"],
  ["PPV", "PPV"],
  ["PPV ONEFOOTBALL", "PPV OneFootball"],
  ["PPV TWITCH", "PPV Twitch"],
  ["PPV YOUTUBE", "PPV YouTube"],
  ["PRIME VIDEO", "Prime Video"],
  ["R7.COM", "R7.com"],
  ["REDE FURACÃO", "Rede Furacão"],
  ["REDEON APP", "RedeOn App"],
  ["TV DO ZÉ - YOUTUBE", "TV do Zé (YouTube)"],
  ["TV ITNET", "TV Itnet"],
  ["TWITCH", "Twitch"],
  ["TWITTER", "Twitter"],
  ["YOUTUBE", "YouTube"],
  ["ZAPPING TV", "Zapping"]
]);

const CHANNEL_ACRONYMS = new Map([
  ["espn", "ESPN"], ["tnt", "TNT"], ["dazn", "DAZN"], ["hbo", "HBO"],
  ["sbt", "SBT"], ["nba", "NBA"], ["nfl", "NFL"], ["ufc", "UFC"],
  ["fifa", "FIFA"], ["fox", "Fox"], ["tv", "TV"], ["ge", "GE"],
  ["bbc", "BBC"], ["cnn", "CNN"], ["f1", "F1"], ["hd", "HD"], ["max", "Max"],
  ["goat", "GOAT"]
]);

export function hasMandatoryChannelMapping(name) {
  const cleaned = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return false;
  return CHANNEL_NAMES_PT_BR.has(cleaned.toLocaleUpperCase("pt-BR"));
}

function titleCaseChannel(value) {
  return value.split(/(\s+)/).map((part) => {
    if (!part.trim()) return part;
    return part.split(/([+&./-])/).map((piece) => {
      if (!piece || /^[+&./-]$/.test(piece)) return piece;
      const key = piece.toLocaleLowerCase("pt-BR");
      if (CHANNEL_ACRONYMS.has(key)) {
        return CHANNEL_ACRONYMS.get(key);
      }
      const tvSuffix = key.match(/^(.+?)(tv)$/);
      if (tvSuffix && tvSuffix[1].length >= 2) {
        return tvSuffix[1].charAt(0).toLocaleUpperCase("pt-BR") + tvSuffix[1].slice(1) + "TV";
      }
      return key.charAt(0).toLocaleUpperCase("pt-BR") + key.slice(1);
    }).join("");
  }).join("");
}

export function formatYouTubeChannel(channelName) {
  const cleanChannel = String(channelName ?? "")
    .replace(/\s*[-–—|•]?\s*\byoutube\b\s*$/i, "")
    .replace(/^\s*\byoutube\b\s*[:•\-–—]?\s*/i, "")
    .replace(/^\(|\)$/g, "")
    .trim()
    .replace(/\s+/g, " ");
  if (!cleanChannel) return "YouTube";
  const mapped = CHANNEL_NAMES_PT_BR.get(cleanChannel.toLocaleUpperCase("pt-BR"));
  const formatted = mapped ?? titleCaseChannel(cleanChannel);
  return `YouTube • ${formatted}`;
}

export function normalizeChannelName(name) {
  const value = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!value) return "";
  const exact = CHANNEL_NAMES_PT_BR.get(value.toLocaleUpperCase("pt-BR"));
  if (exact) return exact;

  const hyphenYoutube = value.match(/^(.+?)\s*[-–—]\s*YOUTUBE\s*$/i);
  if (hyphenYoutube) {
    return formatYouTubeChannel(hyphenYoutube[1]);
  }

  const parenYoutube = value.match(/^(.+?)\s*\(\s*YOUTUBE\s*\)\s*$/i);
  if (parenYoutube) {
    return formatYouTubeChannel(parenYoutube[1]);
  }

  const youtube = value.match(/^YOUTUBE\s*(?:\((.+)\)|[•:\-–—]?\s*(.+))$/i);
  if (youtube) {
    return formatYouTubeChannel(youtube[1] ?? youtube[2]);
  }

  const gluedYoutube = value.match(/^YOUTUBE(?=[A-ZÀ-Ú])/i);
  if (gluedYoutube) {
    return formatYouTubeChannel(value.slice(7));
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

export async function resolveChannelNamesWithCache(channels) {
  const rawList = (channels ?? []).map((channel) =>
    String(typeof channel === "string" ? channel : channel?.name ?? "").trim().replace(/\s+/g, " ")
  ).filter(Boolean);

  if (rawList.length === 0) return [];

  const unknownEntries = [];
  for (const raw of rawList) {
    if (!hasMandatoryChannelMapping(raw)) {
      unknownEntries.push({ category: "channel", value: raw });
    }
  }

  const aiMap = unknownEntries.length > 0
    ? await translateNamesWithCache(unknownEntries)
    : new Map();

  return rawList.map((raw) => {
    if (hasMandatoryChannelMapping(raw)) {
      return normalizeChannelName(raw);
    }
    const key = `channel:${raw.toLowerCase()}`;
    const aiName = aiMap.get(key);
    if (aiName && aiName.trim()) {
      const cleanedAi = aiName.trim().replace(/\s+/g, " ");
      if (/^youtube\s*\(/i.test(cleanedAi)) {
        return cleanedAi;
      }
      if (/^youtube\b/i.test(cleanedAi) || /\byoutube\b/i.test(raw)) {
        return formatYouTubeChannel(cleanedAi);
      }
      return cleanedAi;
    }
    return normalizeChannelName(raw);
  });
}
