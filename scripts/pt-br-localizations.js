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
  { pt: "Espanha", aliases:
