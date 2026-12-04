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
