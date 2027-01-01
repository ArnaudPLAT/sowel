/** The recipe form. Each line: English name and description, French name and description. */
import { DEFAULT_PROFILE, NUMBERS, TIMES, type NumberId, type TimeId } from "./config.js";
import type { RecipeLangPack, RecipeSlotDef } from "./sowel-types.js";

export const SLOTS: RecipeSlotDef[] = [];
const frSlots: NonNullable<RecipeLangPack["slots"]> = {};
type Text = [en: string, enHelp: string, fr: string, frHelp: string];

function add(slot: Omit<RecipeSlotDef, "name" | "description">, t: Text): void {
  SLOTS.push({ ...slot, name: t[0], description: t[1] });
  frSlots[slot.id] = { name: t[2], description: t[3] };
}
function equipment(
  id: string,
  group: string,
  type: string | string[],
  required: boolean,
  list: boolean,
  t: Text,
): void {
  const constraints = { equipmentType: type, crossZone: true, includeDescendants: true };
  add({ id, type: "equipment", required, list, constraints, group }, t);
}
function number(id: NumberId, group: string, unit: string, advanced: boolean, t: Text): void {
  const [defaultValue, min, max] = NUMBERS[id];
  add(
    {
      id,
      type: "number",
      required: false,
      defaultValue,
      unit,
      constraints: { min, max },
      group,
      advanced,
    },
    t,
  );
}
function time(id: TimeId, group: string, advanced: boolean, t: Text): void {
  add({ id, type: "time", required: false, defaultValue: TIMES[id], group, advanced }, t);
}
const TEMPERATURE = ["weather", "sensor", "thermostat"];

add({ id: "zone", type: "zone", required: true }, [
  "Zone",
  "The home, or a floor",
  "Zone",
  "La maison, ou un étage",
]);

add({ id: "profiles", type: "text", required: false, defaultValue: DEFAULT_PROFILE }, [
  "Calendar profile",
  "Works only while this calendar profile is active. Several: separate with commas. Empty: always",
  "Profil du calendrier",
  "Ne fonctionne que si ce profil est actif. Plusieurs : séparez par des virgules. Vide : toujours",
]);

equipment("outdoorSensor", "measures", TEMPERATURE, true, false, [
  "Outdoor temperature",
  "Out of the sun",
  "Température extérieure",
  "Une sonde à l'ombre",
]);
equipment("indoorSensor", "measures", TEMPERATURE, true, false, [
  "Indoor temperature",
  "For the shutters",
  "Température intérieure",
  "Celle qui commande les volets",
]);
equipment("windowSensor", "measures", TEMPERATURE, false, false, [
  "Temperature by the roof windows",
  "Optional. Else the indoor temperature",
  "Température près des Velux",
  "Facultatif, par exemple l'étage. Sinon, la température intérieure",
]);
equipment("solarMeter", "measures", ["energy_production_meter", "solar_panel"], false, false, [
  "Solar production",
  "Measures the sun when the south shutters do not report their light",
  "Production solaire",
  "Mesure le soleil quand aucun volet sud ne remonte sa luminosité",
]);
number("fullSunPower", "measures", "W", false, [
  "Production in full sun",
  "At midday on a clear day",
  "Production en plein soleil",
  "Ce que produisent les panneaux à midi par ciel clair",
]);
number("fullSunLight", "measures", "lx", true, [
  "Light in full sun",
  "What a shutter reports in full sun",
  "Luminosité en plein soleil",
  "Ce que remonte un volet en plein soleil",
]);

equipment("south", "south", "shutter", false, true, [
  "South shutters",
  "Lowered when the sun heats the house",
  "Volets sud",
  "Baissés quand le soleil chauffe la maison",
]);
number("southPosition", "south", "%", false, [
  "Shade position",
  "0 closed, 100 open",
  "Position ombre",
  "0 fermé, 100 ouvert",
]);
number("shadeIndoor", "south", "°C", false, [
  "From this indoor temperature",
  "Below it the sun is welcome",
  "À partir de, dedans",
  "En dessous, le soleil est bienvenu : les volets restent ouverts",
]);
number("shadeOutdoor", "south", "°C", false, [
  "From this outdoor temperature",
  "Below it the sun is welcome",
  "À partir de, dehors",
  "En dessous, le soleil est bienvenu",
]);
time("southStart", "south", true, [
  "Sun on the façade from",
  "Only with the solar production",
  "Soleil sur la façade dès",
  "Sert seulement avec la production solaire",
]);
time("southEnd", "south", true, [
  "Sun on the façade until",
  "Only with the solar production",
  "Soleil sur la façade jusqu'à",
  "Sert seulement avec la production solaire",
]);

equipment("north", "north", "shutter", false, true, [
  "North and sheltered shutters",
  "Lowered in great heat",
  "Volets nord ou abrités",
  "Jamais de soleil direct : baissés par forte chaleur, ou si leur propre capteur voit le soleil",
]);
number("northPosition", "north", "%", false, [
  "Heat position",
  "0 closed, 100 open",
  "Position chaleur",
  "0 fermé, 100 ouvert",
]);
number("northOutdoor", "north", "°C", false, [
  "From this outdoor temperature",
  "And hotter than inside",
  "À partir de, dehors",
  "Et s'il fait plus chaud dehors que dedans",
]);

equipment("windows", "windows", "window", false, true, [
  "Roof windows",
  "Motorised windows",
  "Velux",
  "Équipements de type Fenêtre",
]);
number("ventMinutes", "windows", "min", false, [
  "Daily airing",
  "Open time every day, at least",
  "Aération par jour",
  "Durée d'ouverture minimale, chaque jour",
]);
time("ventTime", "windows", false, [
  "Airing from",
  "Once a day, unless already aired",
  "Aérer à partir de",
  "Une seule fois par jour, sauf si le temps d'ouverture est déjà atteint",
]);
number("coolStart", "windows", "°C", false, [
  "Cool from",
  "Indoor temperature",
  "Rafraîchir à partir de",
  "Température intérieure",
]);
number("coolStop", "windows", "°C", false, [
  "Cool down to",
  "Indoor temperature",
  "Rafraîchir jusqu'à",
  "Température intérieure",
]);
number("windowPosition", "windows", "%", true, [
  "Opening",
  "Airing and cooling",
  "Ouverture",
  "Pour aérer et rafraîchir",
]);
number("ventModeMax", "windows", "%", true, [
  "Ventilation mode up to",
  "Position a window reports when it only ventilates, closed by the rain",
  "Mode aération jusqu'à",
  "Position affichée par un Velux en mode aération, quand la pluie l'a refermé",
]);
number("coolGap", "windows", "°C", true, [
  "Cooler outside by",
  "To start cooling",
  "Écart avec l'extérieur",
  "Il doit faire plus frais dehors d'au moins cet écart",
]);
number("coolOutdoorMin", "windows", "°C", true, [
  "No cooling below",
  "Outdoor temperature",
  "Pas de rafraîchissement sous",
  "Température extérieure",
]);

number("sunOn", "delays", "%", true, [
  "Sun is there from",
  "Share of full sun",
  "Soleil présent dès",
  "Part du plein soleil",
]);
number("sunOff", "delays", "%", true, [
  "Sun is gone below",
  "Share of full sun",
  "Soleil parti sous",
  "Part du plein soleil",
]);
number("sunOnDelay", "delays", "min", true, [
  "Lower after",
  "Of sun",
  "Baisser après",
  "De soleil continu",
]);
number("sunOffDelay", "delays", "min", true, [
  "Raise after",
  "Without sun",
  "Relever après",
  "Sans soleil, pour ignorer les nuages",
]);

export const FR: RecipeLangPack = {
  name: "Volets et Velux",
  description:
    "Protège chaque façade du soleil et de la chaleur, aère la maison chaque jour et la rafraîchit en été avec les Velux",
  slots: frSlots,
  groups: {
    measures: "Mesures",
    south: "Façade sud",
    north: "Façade nord et volets abrités",
    windows: "Velux",
    delays: "Seuils de soleil",
  },
};
