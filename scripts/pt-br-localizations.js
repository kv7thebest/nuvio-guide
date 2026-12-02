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
