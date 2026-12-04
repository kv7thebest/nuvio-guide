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
  return [parts[0], ...parts.slice(1).map((place) => CITY_NAMES_PT_BR.get(cityKey(place)) ?? place)].join(", ");
}

// Dicionário de países/seleções: [nome em PT-BR, código ISO alpha-2 para bandeira]
const COUNTRIES_PT_BR = [
  { pt: "Afeganistão", code: "af", aliases: ["afghanistan", "afeganistao"] },
  { pt: "África do Sul", code: "za", aliases: ["south africa", "africa do sul"] },
  { pt: "Albânia", code: "al", aliases: ["albania"] },
  { pt: "Alemanha", code: "de", aliases: ["germany", "deutschland"] },
  { pt: "Andorra", code: "ad", aliases: ["andorra"] },
  { pt: "Angola", code: "ao", aliases: ["angola"] },
  { pt: "Arábia Saudita", code: "sa", aliases: ["saudi arabia", "arabia saudita"] },
  { pt: "Argélia", code: "dz", aliases: ["algeria", "argelia"] },
  { pt: "Argentina", code: "ar", aliases: ["argentina"] },
  { pt: "Armênia", code: "am", aliases: ["armenia"] },
  { pt: "Austrália", code: "au", aliases: ["australia"] },
  { pt: "Áustria", code: "at", aliases: ["austria", "osterreich", "österreich"] },
  { pt: "Azerbaijão", code: "az", aliases: ["azerbaijan", "azerbaijao"] },
  { pt: "Bélgica", code: "be", aliases: ["belgium", "belgica", "belgie", "belgique"] },
  { pt: "Bolívia", code: "bo", aliases: ["bolivia"] },
  { pt: "Bósnia e Herzegovina", code: "ba", aliases: ["bosnia and herzegovina", "bosnia", "bosnia herzegovina"] },
  { pt: "Brasil", code: "br", aliases: ["brazil", "brasil"] },
  { pt: "Bulgária", code: "bg", aliases: ["bulgaria"] },
  { pt: "Burkina Faso", code: "bf", aliases: ["burkina faso"] },
  { pt: "Cabo Verde", code: "cv", aliases: ["cape verde", "cabo verde"] },
  { pt: "Camarões", code: "cm", aliases: ["cameroon", "camaroes", "cameroun"] },
  { pt: "Canadá", code: "ca", aliases: ["canada"] },
  { pt: "Catar", code: "qa", aliases: ["qatar", "catar"] },
  { pt: "Cazaquistão", code: "kz", aliases: ["kazakhstan", "cazaquistao"] },
  { pt: "Chile", code: "cl", aliases: ["chile"] },
  { pt: "China", code: "cn", aliases: ["china"] },
  { pt: "Chipre", code: "cy", aliases: ["cyprus", "chipre"] },
  { pt: "Colômbia", code: "co", aliases: ["colombia"] },
  { pt: "Congo", code: "cg", aliases: ["congo", "republic of the congo"] },
  { pt: "Coreia do Norte", code: "kp", aliases: ["north korea", "korea dpr", "dpr korea", "coreia do norte"] },
  { pt: "Coreia do Sul", code: "kr", aliases: ["south korea", "korea republic", "republic of korea", "coreia do sul"] },
  { pt: "Costa do Marfim", code: "ci", aliases: ["ivory coast", "cote d ivoire", "cote divoire", "costa do marfim"] },
  { pt: "Costa Rica", code: "cr", aliases: ["costa rica"] },
  { pt: "Croácia", code: "hr", aliases: ["croatia", "croacia", "hrvatska"] },
  { pt: "Cuba", code: "cu", aliases: ["cuba"] },
  { pt: "Dinamarca", code: "dk", aliases: ["denmark", "danmark", "dinamarca"] },
  { pt: "Egito", code: "eg", aliases: ["egypt", "egito"] },
  { pt: "El Salvador", code: "sv", aliases: ["el salvador"] },
  { pt: "Emirados Árabes Unidos", code: "ae", aliases: ["united arab emirates", "uae", "emirados arabes unidos"] },
  { pt: "Equador", code: "ec", aliases: ["ecuador", "equador"] },
  { pt: "Escócia", code: "gb-sct", aliases: ["scotland", "escocia"] },
  { pt: "Eslováquia", code: "sk", aliases: ["slovakia", "eslovaquia"] },
  { pt: "Eslovênia", code: "si", aliases: ["slovenia", "eslovenia"] },
  { pt: "Espanha", code: "es", aliases: ["spain", "espana", "espanha"] },
  { pt: "Estados Unidos", code: "us", aliases: ["united states", "usa", "estados unidos", "eua"] },
  { pt: "Estônia", code: "ee", aliases: ["estonia"] },
  { pt: "Etiópia", code: "et", aliases: ["ethiopia", "etiopia"] },
  { pt: "Finlândia", code: "fi", aliases: ["finland", "suomi", "finlandia"] },
  { pt: "França", code: "fr", aliases: ["france", "franca"] },
  { pt: "País de Gales", code: "gb-wls", aliases: ["wales", "pais de gales", "gales"] },
  { pt: "Geórgia", code: "ge", aliases: ["georgia"] },
  { pt: "Gana", code: "gh", aliases: ["ghana"] },
  { pt: "Grécia", code: "gr", aliases: ["greece", "grecia", "hellas"] },
  { pt: "Guatemala", code: "gt", aliases: ["guatemala"] },
  { pt: "Guiné", code: "gn", aliases: ["guinea", "guine"] },
  { pt: "Guiné Equatorial", code: "gq", aliases: ["equatorial guinea", "guine equatorial"] },
  { pt: "Haiti", code: "ht", aliases: ["haiti"] },
  { pt: "Honduras", code: "hn", aliases: ["honduras"] },
  { pt: "Hungria", code: "hu", aliases: ["hungary", "magyarorszag", "hungria"] },
  { pt: "Índia", code: "in", aliases: ["india"] },
  { pt: "Indonésia", code: "id", aliases: ["indonesia"] },
  { pt: "Inglaterra", code: "gb-eng", aliases: ["england", "inglaterra"] },
  { pt: "Irã", code: "ir", aliases: ["iran", "islamic republic of iran", "ira"] },
  { pt: "Iraque", code: "iq", aliases: ["iraq", "iraque"] },
  { pt: "Irlanda", code: "ie", aliases: ["ireland", "republic of ireland", "irlanda"] },
  { pt: "Irlanda do Norte", code: "gb-nir", aliases: ["northern ireland", "irlanda do norte"] },
  { pt: "Islândia", code: "is", aliases: ["iceland", "islandia"] },
  { pt: "Israel", code: "il", aliases: ["israel"] },
  { pt: "Itália", code: "it", aliases: ["italy", "italia"] },
  { pt: "Jamaica", code: "jm", aliases: ["jamaica"] },
  { pt: "Japão", code: "jp", aliases: ["japan", "nihon", "nippon", "japao"] },
  { pt: "Jordânia", code: "jo", aliases: ["jordan", "jordania"] },
  { pt: "Kuwait", code: "kw", aliases: ["kuwait"] },
  { pt: "Letônia", code: "lv", aliases: ["latvia", "letonia"] },
  { pt: "Líbano", code: "lb", aliases: ["lebanon", "libano"] },
  { pt: "Líbia", code: "ly", aliases: ["libya", "libia"] },
  { pt: "Lituânia", code: "lt", aliases: ["lithuania", "lituania"] },
  { pt: "Luxemburgo", code: "lu", aliases: ["luxembourg", "luxemburgo"] },
  { pt: "Macedônia do Norte", code: "mk", aliases: ["north macedonia", "macedonia"] },
  { pt: "Malásia", code: "my", aliases: ["malaysia", "malasia"] },
  { pt: "Mali", code: "ml", aliases: ["mali"] },
  { pt: "Malta", code: "mt", aliases: ["malta"] },
  { pt: "Marrocos", code: "ma", aliases: ["morocco", "marrocos"] },
  { pt: "México", code: "mx", aliases: ["mexico"] },
  { pt: "Moçambique", code: "mz", aliases: ["mozambique", "mocambique"] },
  { pt: "Moldávia", code: "md", aliases: ["moldova", "moldavia"] },
  { pt: "Montenegro", code: "me", aliases: ["montenegro"] },
  { pt: "Nigéria", code: "ng", aliases: ["nigeria"] },
  { pt: "Noruega", code: "no", aliases: ["norway", "norge", "noruega"] },
  { pt: "Nova Zelândia", code: "nz", aliases: ["new zealand", "nova zelandia"] },
  { pt: "Omã", code: "om", aliases: ["oman", "oma"] },
  { pt: "Países Baixos", code: "nl", aliases: ["netherlands", "holland", "the netherlands", "holanda", "paises baixos"] },
  { pt: "Panamá", code: "pa", aliases: ["panama"] },
  { pt: "Paraguai", code: "py", aliases: ["paraguay", "paraguai"] },
  { pt: "Peru", code: "pe", aliases: ["peru"] },
  { pt: "Polônia", code: "pl", aliases: ["poland", "polska", "polonia"] },
  { pt: "Portugal", code: "pt", aliases: ["portugal"] },
  { pt: "Quênia", code: "ke", aliases: ["kenya", "quenia"] },
  { pt: "Quirguistão", code: "kg", aliases: ["kyrgyzstan", "quirguistao"] },
  { pt: "RD Congo", code: "cd", aliases: ["dr congo", "congo dr", "democratic republic of the congo", "rd congo"] },
  { pt: "República Dominicana", code: "do", aliases: ["dominican republic", "republica dominicana"] },
  { pt: "República Tcheca", code: "cz", aliases: ["czech republic", "czechia", "republica tcheca", "tchequia"] },
  { pt: "Romênia", code: "ro", aliases: ["romania", "romenia"] },
  { pt: "Rússia", code: "ru", aliases: ["russia", "russia federation", "russian federation"] },
  { pt: "Sérvia", code: "rs", aliases: ["serbia", "servia"] },
  { pt: "Síria", code: "sy", aliases: ["syria", "siria"] },
  { pt: "Suécia", code: "se", aliases: ["sweden", "sverige", "suecia"] },
  { pt: "Suíça", code: "ch", aliases: ["switzerland", "schweiz", "suisse", "svizzera", "suica"] },
  { pt: "Suriname", code: "sr", aliases: ["suriname"] },
  { pt: "Tailândia", code: "th", aliases: ["thailand", "tailandia"] },
  { pt: "Tunísia", code: "tn", aliases: ["tunisia", "tunisie", "tunisia"] },
  { pt: "Turquia", code: "tr", aliases: ["turkey", "turkiye", "türkiye", "turquia"] },
  { pt: "Ucrânia", code: "ua", aliases: ["ukraine", "ucrania"] },
  { pt: "Uruguai", code: "uy", aliases: ["uruguay", "uruguai"] },
  { pt: "Uzbequistão", code: "uz", aliases: ["uzbekistan", "uzbequistao"] },
  { pt: "Venezuela", code: "ve", aliases: ["venezuela"] },
  { pt: "Vietnã", code: "vn", aliases: ["vietnam", "viet nam", "vietna"] },
  { pt: "Zâmbia", code: "zm", aliases: ["zambia"] },
  { pt: "Zimbábue", code: "zw", aliases: ["zimbabwe", "zimbabue"] }
];

const TEAM_NAMES_PT_BR = new Map([
  ["sporting cp", "Sporting"],
  ["sporting lisbon", "Sporting"],
  ["fc porto", "Porto"],
  ["atletico madrid", "Atlético de Madrid"],
  ["atlético madrid", "Atlético de Madrid"],
  ["athletic bilbao", "Athletic Bilbao"],
  ["bayern munich", "Bayern de Munique"],
  ["bayern munchen", "Bayern de Munique"],
  ["borussia monchengladbach", "Borussia Mönchengladbach"],
  ["red star belgrade", "Estrela Vermelha"],
  ["fk red star", "Estrela Vermelha"],
  ["celtic fc", "Celtic"],
  ["rangers fc", "Rangers"],
  ["psv eindhoven", "PSV"],
  ["ajax amsterdam", "Ajax"]
]);

const COMPETITION_NAMES_PT_BR = new Map([
  ["international friendlies", "Amistoso Internacional"],
  ["international friendly", "Amistoso Internacional"],
  ["women's international friendlies", "Amistoso Feminino"],
  ["womens international friendlies", "Amistoso Feminino"],
  ["friendly", "Amistoso"],
  ["friendlies", "Amistosos"],
  ["uefa champions league", "Champions League"],
  ["uefa europa league", "Europa League"],
  ["uefa conference league", "Conference League"],
  ["premier league", "Premier League"],
  ["la liga", "La Liga"],
  ["serie a", "Serie A"],
  ["bundesliga", "Bundesliga"],
  ["ligue 1", "Ligue 1"],
  ["copa libertadores", "Libertadores"],
  ["copa sudamericana", "Sul-Americana"],
  ["world cup", "Copa do Mundo"],
  ["women's world cup", "Copa do Mundo Feminina"]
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

  // Extrai marcadores de categoria feminina: (F), (W), Women, Feminino
  text = text
    .replace(/\s*\(\s*[fw]\s*\)\s*$/i, () => {
      isFemale = true;
      return " ";
    })
    .replace(/\b(?:women'?s?|feminino|femininas?)\b/gi, () => {
      isFemale = true;
      return " ";
    });

  // Extrai categorias de base: Sub-20, U-20, U20, Sub 17
  text = text.replace(/\b(?:sub[-\s]?|u[-\s]?)(\d{1,2})\b/gi, (_, num) => {
    ageGroup = `Sub-${num}`;
    return " ";
  });

  // Remove palavras soltas como "national team" ou "selecao" quando vierem junto do país
  text = text.replace(/\b(?:national\s+team|sele[cç][aã]o(?:\s+(?:de|da|do))?)\b/gi, " ");

  const baseName = text.replace(/\s+/g, " ").trim();
  return { baseName, isFemale, ageGroup };
}

function matchCountry(baseName) {
  const key = normalizeLookup(baseName);
  if (!key) return null;
  if (COUNTRY_ALIAS_MAP.has(key)) return COUNTRY_ALIAS_MAP.get(key);

  // Tenta prefixos como "selecao do brasil" ou "brasil"
  const stripped = key.replace(/^(?:selecao\s+(?:de|da|do)\s+|team\s+)/, "").trim();
  return COUNTRY_ALIAS_MAP.get(stripped) ?? null;
}

export function detectNationalTeam(name) {
  const raw = String(name ?? "").trim();
  if (!raw) return false;
  const { baseName, isFemale, ageGroup } = parseTeamCategory(raw);
  const country = matchCountry(baseName);
  if (!country) return false;
  if (isFemale || ageGroup) return true;
  if (/\b(?:sele[cç][aã]o|national\s+team|\([fw]\)|sub[-\s]?\d{1,2}|u[-\s]?\d{1,2})\b/i.test(raw)) {
    return true;
  }
  return true;
}

export function resolveCountryFlagUrl(name) {
  const { baseName } = parseTeamCategory(name);
  const country = matchCountry(baseName);
  if (!country?.code) return null;
  return `https://flagcdn.com/w640/${country.code}.png`;
}

export function localizeTeamName(name) {
  const raw = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!raw) return "";

  const { baseName, isFemale, ageGroup } = parseTeamCategory(raw);
  const country = matchCountry(baseName || raw);
  const mappedClub = TEAM_NAMES_PT_BR.get(normalizeLookup(baseName || raw));
  const coreName = country?.pt ?? mappedClub ?? (baseName || raw);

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
