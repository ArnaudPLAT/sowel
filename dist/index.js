// src/readings.ts
var MINUTE = 6e4;
var TOLERANCE = 8;
var CLOSED = 4;
function fresh(b, now, maxAge) {
  if (!b || b.stale || typeof b.value !== "number" || !Number.isFinite(b.value)) return null;
  const at = b.lastUpdated ? Date.parse(b.lastUpdated.replace(" ", "T")) : NaN;
  return Number.isNaN(at) || now - at > maxAge ? null : b.value;
}
var byCategory = (data, category) => data.find((d) => d.category === category);
var lightBinding = (d) => byCategory(d, "luminosity");
var powerBinding = (d) => byCategory(d, "power");
var indoorBinding = (d) => byCategory(d, "temperature");
function outdoorBinding(data, type) {
  return byCategory(data, "temperature_outdoor") ?? (type === "sensor" ? indoorBinding(data) : void 0);
}
function positionBinding(data) {
  return byCategory(data, "shutter_position") ?? data.find((d) => d.alias === "position");
}
function readPosition(data, inverted = false) {
  const value = positionBinding(data)?.value;
  if (typeof value !== "number") return null;
  return inverted ? 100 - value : value;
}
function positionOrder(orders) {
  return orders.find((o) => o.category === "set_shutter_position") ?? orders.find((o) => o.alias === "position");
}
function orderFor(orders, position) {
  const move = orders.find((o) => o.category === "shutter_move");
  const word = position >= 100 ? "OPEN" : position <= 0 ? "CLOSE" : null;
  const declared = word && move?.enumValues?.find((v) => v.toUpperCase() === word);
  if (move && declared) return { alias: move.alias, value: declared };
  const order = positionOrder(orders);
  return order ? { alias: order.alias, value: position } : null;
}

// src/config.ts
var NUMBERS = {
  fullSunLight: [5e4, 1, 2e5],
  fullSunPower: [3e3, 1, 1e6],
  sunOn: [40, 1, 100],
  sunOff: [15, 0, 99],
  sunOnDelay: [10, 0, 240],
  sunOffDelay: [30, 0, 240],
  shadeIndoor: [23, 10, 35],
  shadeOutdoor: [20, -20, 45],
  northOutdoor: [30, 10, 50],
  southPosition: [20, 0, 90],
  northPosition: [50, 0, 90],
  coolStart: [24, 15, 35],
  coolStop: [21, 10, 34],
  coolGap: [2, 0.5, 10],
  coolOutdoorMin: [12, -10, 30],
  windowPosition: [100, 30, 100],
  ventModeMax: [15, 1, 20],
  ventMinutes: [15, 1, 240]
};
var TIMES = {
  southStart: "10:00",
  southEnd: "19:00",
  ventTime: "09:00"
};
var DEFAULT_PROFILE = "Travail";
var empty = (v) => v === void 0 || v === null || v === "";
function ids(value) {
  return [
    ...new Set((Array.isArray(value) ? value : [value]).filter((v) => !empty(v)).map(String))
  ];
}
function parseConfig(params) {
  const config = {};
  for (const [id, [fallback, min, max]] of Object.entries(NUMBERS)) {
    const n = empty(params[id]) ? fallback : Number(params[id]);
    if (!Number.isFinite(n) || n < min || n > max) {
      throw new Error(`${id} must be between ${min} and ${max}`);
    }
    config[id] = n;
  }
  for (const [id, fallback] of Object.entries(TIMES)) {
    const m = /^(\d{1,2}):(\d{2})/.exec(empty(params[id]) ? fallback : String(params[id]));
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59)
      throw new Error(`${id} is not a time (HH:MM)`);
    config[id] = Number(m[1]) * 60 + Number(m[2]);
  }
  for (const id of ["outdoorSensor", "indoorSensor"]) {
    if (empty(params[id])) throw new Error(`${id} is required`);
    config[id] = String(params[id]);
  }
  config.windowSensor = empty(params.windowSensor) ? config.indoorSensor : String(params.windowSensor);
  config.solarMeter = empty(params.solarMeter) ? null : String(params.solarMeter);
  config.profiles = String(params.profiles ?? DEFAULT_PROFILE).split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "");
  config.south = ids(params.south);
  config.north = ids(params.north);
  config.windows = ids(params.windows);
  const c = config;
  const all = [...c.south, ...c.north, ...c.windows];
  if (all.length === 0) throw new Error("Choose at least one shutter or window");
  if (new Set(all).size < all.length) throw new Error("An equipment is in two lists");
  if (c.sunOff >= c.sunOn) throw new Error("sunOff must be below sunOn");
  if (c.coolStop >= c.coolStart) throw new Error("coolStop must be below coolStart");
  if (c.southEnd <= c.southStart) throw new Error("southEnd must be after southStart");
  if (c.ventTime + c.ventMinutes + 30 > 24 * 60) {
    throw new Error("ventTime is too late to air before midnight");
  }
  return c;
}
function validateParams(params, ctx) {
  const c = parseConfig(params);
  if (Object.keys(ctx.state.get("owned") ?? {}).length > 0) return;
  const em = ctx.equipmentManager;
  const get = (id) => {
    const equipment2 = em.getById(id);
    if (!equipment2) throw new Error(`Equipment ${id} not found`);
    return { ...equipment2, data: em.getDataBindingsWithValues(id) };
  };
  for (const id of [...c.south, ...c.north, ...c.windows]) {
    const e = get(id);
    const isWindow = c.windows.includes(id);
    if (e.type !== (isWindow ? "window" : "shutter")) {
      throw new Error(`"${e.name}" is not a ${isWindow ? "window" : "shutter"}`);
    }
    if (!positionBinding(e.data) || !positionOrder(em.getOrderBindingsWithDetails(id))) {
      throw new Error(`"${e.name}" must report a position and accept one`);
    }
  }
  const measures = (id, ok, what) => {
    const e = get(id);
    if (!ok(e)) throw new Error(`"${e.name}" does not measure ${what}`);
  };
  measures(c.outdoorSensor, (e) => outdoorBinding(e.data, e.type), "an outdoor temperature");
  measures(c.indoorSensor, (e) => indoorBinding(e.data), "an indoor temperature");
  measures(c.windowSensor, (e) => indoorBinding(e.data), "an indoor temperature");
  if (c.solarMeter) measures(c.solarMeter, (e) => powerBinding(e.data), "a power");
  else if (c.south.length > 0 && !c.south.some((id) => lightBinding(get(id).data))) {
    throw new Error("No south shutter reports its light: choose a solar production meter");
  }
}

// src/form.ts
var SLOTS = [];
var frSlots = {};
function add(slot, t) {
  SLOTS.push({ ...slot, name: t[0], description: t[1] });
  frSlots[slot.id] = { name: t[2], description: t[3] };
}
function equipment(id, group, type, required, list, t) {
  const constraints = { equipmentType: type, crossZone: true, includeDescendants: true };
  add({ id, type: "equipment", required, list, constraints, group }, t);
}
function number(id, group, unit, advanced, t) {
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
      advanced
    },
    t
  );
}
function time(id, group, advanced, t) {
  add({ id, type: "time", required: false, defaultValue: TIMES[id], group, advanced }, t);
}
var TEMPERATURE = ["weather", "sensor", "thermostat"];
add({ id: "zone", type: "zone", required: true }, [
  "Zone",
  "The home, or a floor",
  "Zone",
  "La maison, ou un \xE9tage"
]);
add({ id: "profiles", type: "text", required: false, defaultValue: DEFAULT_PROFILE }, [
  "Calendar profile",
  "Works only while this calendar profile is active. Several: separate with commas. Empty: always",
  "Profil du calendrier",
  "Ne fonctionne que si ce profil est actif. Plusieurs : s\xE9parez par des virgules. Vide : toujours"
]);
equipment("outdoorSensor", "measures", TEMPERATURE, true, false, [
  "Outdoor temperature",
  "Out of the sun",
  "Temp\xE9rature ext\xE9rieure",
  "Une sonde \xE0 l'ombre"
]);
equipment("indoorSensor", "measures", TEMPERATURE, true, false, [
  "Indoor temperature",
  "For the shutters",
  "Temp\xE9rature int\xE9rieure",
  "Celle qui commande les volets"
]);
equipment("windowSensor", "measures", TEMPERATURE, false, false, [
  "Temperature by the roof windows",
  "Optional. Else the indoor temperature",
  "Temp\xE9rature pr\xE8s des Velux",
  "Facultatif, par exemple l'\xE9tage. Sinon, la temp\xE9rature int\xE9rieure"
]);
equipment("solarMeter", "measures", ["energy_production_meter", "solar_panel"], false, false, [
  "Solar production",
  "Measures the sun when the south shutters do not report their light",
  "Production solaire",
  "Mesure le soleil quand aucun volet sud ne remonte sa luminosit\xE9"
]);
number("fullSunPower", "measures", "W", false, [
  "Production in full sun",
  "At midday on a clear day",
  "Production en plein soleil",
  "Ce que produisent les panneaux \xE0 midi par ciel clair"
]);
number("fullSunLight", "measures", "lx", true, [
  "Light in full sun",
  "What a shutter reports in full sun",
  "Luminosit\xE9 en plein soleil",
  "Ce que remonte un volet en plein soleil"
]);
equipment("south", "south", "shutter", false, true, [
  "South shutters",
  "Lowered when the sun heats the house",
  "Volets sud",
  "Baiss\xE9s quand le soleil chauffe la maison"
]);
number("southPosition", "south", "%", false, [
  "Shade position",
  "0 closed, 100 open",
  "Position ombre",
  "0 ferm\xE9, 100 ouvert"
]);
number("shadeIndoor", "south", "\xB0C", false, [
  "From this indoor temperature",
  "Below it the sun is welcome",
  "\xC0 partir de, dedans",
  "En dessous, le soleil est bienvenu : les volets restent ouverts"
]);
number("shadeOutdoor", "south", "\xB0C", false, [
  "From this outdoor temperature",
  "Below it the sun is welcome",
  "\xC0 partir de, dehors",
  "En dessous, le soleil est bienvenu"
]);
time("southStart", "south", true, [
  "Sun on the fa\xE7ade from",
  "Only with the solar production",
  "Soleil sur la fa\xE7ade d\xE8s",
  "Sert seulement avec la production solaire"
]);
time("southEnd", "south", true, [
  "Sun on the fa\xE7ade until",
  "Only with the solar production",
  "Soleil sur la fa\xE7ade jusqu'\xE0",
  "Sert seulement avec la production solaire"
]);
equipment("north", "north", "shutter", false, true, [
  "North and sheltered shutters",
  "Lowered in great heat",
  "Volets nord ou abrit\xE9s",
  "Jamais de soleil direct : baiss\xE9s par forte chaleur, ou si leur propre capteur voit le soleil"
]);
number("northPosition", "north", "%", false, [
  "Heat position",
  "0 closed, 100 open",
  "Position chaleur",
  "0 ferm\xE9, 100 ouvert"
]);
number("northOutdoor", "north", "\xB0C", false, [
  "From this outdoor temperature",
  "And hotter than inside",
  "\xC0 partir de, dehors",
  "Et s'il fait plus chaud dehors que dedans"
]);
equipment("windows", "windows", "window", false, true, [
  "Roof windows",
  "Motorised windows",
  "Velux",
  "\xC9quipements de type Fen\xEAtre"
]);
number("ventMinutes", "windows", "min", false, [
  "Daily airing",
  "Open time every day, at least",
  "A\xE9ration par jour",
  "Dur\xE9e d'ouverture minimale, chaque jour"
]);
time("ventTime", "windows", false, [
  "Airing from",
  "Once a day, unless already aired",
  "A\xE9rer \xE0 partir de",
  "Une seule fois par jour, sauf si le temps d'ouverture est d\xE9j\xE0 atteint"
]);
number("coolStart", "windows", "\xB0C", false, [
  "Cool from",
  "Indoor temperature",
  "Rafra\xEEchir \xE0 partir de",
  "Temp\xE9rature int\xE9rieure"
]);
number("coolStop", "windows", "\xB0C", false, [
  "Cool down to",
  "Indoor temperature",
  "Rafra\xEEchir jusqu'\xE0",
  "Temp\xE9rature int\xE9rieure"
]);
number("windowPosition", "windows", "%", true, [
  "Opening",
  "Airing and cooling",
  "Ouverture",
  "Pour a\xE9rer et rafra\xEEchir"
]);
number("ventModeMax", "windows", "%", true, [
  "Ventilation mode up to",
  "Position a window reports when it only ventilates, closed by the rain",
  "Mode a\xE9ration jusqu'\xE0",
  "Position affich\xE9e par un Velux en mode a\xE9ration, quand la pluie l'a referm\xE9"
]);
number("coolGap", "windows", "\xB0C", true, [
  "Cooler outside by",
  "To start cooling",
  "\xC9cart avec l'ext\xE9rieur",
  "Il doit faire plus frais dehors d'au moins cet \xE9cart"
]);
number("coolOutdoorMin", "windows", "\xB0C", true, [
  "No cooling below",
  "Outdoor temperature",
  "Pas de rafra\xEEchissement sous",
  "Temp\xE9rature ext\xE9rieure"
]);
number("sunOn", "delays", "%", true, [
  "Sun is there from",
  "Share of full sun",
  "Soleil pr\xE9sent d\xE8s",
  "Part du plein soleil"
]);
number("sunOff", "delays", "%", true, [
  "Sun is gone below",
  "Share of full sun",
  "Soleil parti sous",
  "Part du plein soleil"
]);
number("sunOnDelay", "delays", "min", true, [
  "Lower after",
  "Of sun",
  "Baisser apr\xE8s",
  "De soleil continu"
]);
number("sunOffDelay", "delays", "min", true, [
  "Raise after",
  "Without sun",
  "Relever apr\xE8s",
  "Sans soleil, pour ignorer les nuages"
]);
var FR = {
  name: "Volets et Velux",
  description: "Prot\xE8ge chaque fa\xE7ade du soleil et de la chaleur, a\xE8re la maison chaque jour et la rafra\xEEchit en \xE9t\xE9 avec les Velux",
  slots: frSlots,
  groups: {
    measures: "Mesures",
    south: "Fa\xE7ade sud",
    north: "Fa\xE7ade nord et volets abrit\xE9s",
    windows: "Velux",
    delays: "Seuils de soleil"
  }
};

// src/decide.ts
function nextTimers(t, percent, now, c) {
  return {
    there: percent !== null && percent >= c.sunOn ? t.there ?? now : null,
    gone: percent === null || percent < c.sunOff ? t.gone ?? now : null
  };
}
function sunState(was, t, now, c) {
  if (t.there !== null && now - t.there >= c.sunOnDelay * MINUTE) return true;
  if (t.gone !== null && now - t.gone >= c.sunOffDelay * MINUTE) return false;
  return was;
}
function heatUnwanted(was, a, c) {
  if (a.outdoor === null || a.indoor === null) return was;
  if (was) return a.indoor >= c.shadeIndoor - 1 && a.outdoor >= c.shadeOutdoor - 2;
  return a.indoor >= c.shadeIndoor && a.outdoor >= c.shadeOutdoor;
}
function northHeat(was, a, c) {
  if (a.daylight === false) return false;
  if (a.outdoor === null) return was;
  const indoor = a.indoor ?? -Infinity;
  return was ? a.outdoor >= c.northOutdoor - 2 && a.outdoor > indoor - 1 : a.outdoor >= c.northOutdoor && a.outdoor > indoor;
}
function cooling(was, a, c) {
  if (a.outdoor === null || a.indoor === null) return false;
  if (was) {
    return a.indoor > c.coolStop && a.outdoor < a.indoor - 0.5 && a.outdoor >= c.coolOutdoorMin - 1;
  }
  return a.indoor >= c.coolStart && a.outdoor <= a.indoor - c.coolGap && a.outdoor >= c.coolOutdoorMin;
}
function windowWish(w, c) {
  if (w.cooling && !w.handsOff) return "cool";
  return w.owed && w.minuteOfDay >= c.ventTime ? "vent" : null;
}

// src/runner.ts
var RECIPE_ID = "summer-comfort";
var TICK = MINUTE;
var DISPATCH_TIMEOUT = 2e4;
var TRAVEL = 3 * MINUTE;
var HAND_MOVE = 15;
var FAST_TRIES = 4;
var SUN_AGE = 60 * MINUTE;
var TEMPERATURE_AGE = 120 * MINUTE;
var SELF_CLOSED_PAUSE = 60 * MINUTE;
var SELF_CLOSED_MAX = 4;
var WHY_TEXT = {
  sun: "soleil sur la fa\xE7ade",
  heat: "forte chaleur dehors",
  cool: "rafra\xEEchissement, il fait plus frais dehors",
  vent: "a\xE9ration quotidienne"
};
var two = (n) => String(n).padStart(2, "0");
function dayOf(now) {
  const d = new Date(now);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
var degrees = (v) => v === null ? "?" : `${v.toFixed(1).replace(".", ",")} \xB0C`;
function startRunner(ctx, c) {
  const { equipmentManager: em, state } = ctx;
  const shutters = [...c.south, ...c.north];
  const known = /* @__PURE__ */ new Set([...shutters, ...c.windows]);
  let stopped = false;
  let busy = false;
  const owned = new Map(
    Object.entries(state.get("owned") ?? {}).filter(
      ([id]) => known.has(id)
    )
  );
  const returning = new Map(
    Object.entries(state.get("returning") ?? {}).filter(
      ([id]) => known.has(id)
    )
  );
  const jobs = /* @__PURE__ */ new Map();
  for (const [id, o] of owned) jobs.set(id, { target: o.target, tries: 0, accepted: 0, nextAt: 0 });
  for (const [id, target] of returning) jobs.set(id, { target, tries: 0, accepted: 0, nextAt: 0 });
  const ownsFor = (why) => [...owned.values()].some((o) => o.why === why);
  const timers = /* @__PURE__ */ new Map();
  const sunny = new Map(shutters.map((id) => [id, owned.get(id)?.why === "sun"]));
  let unwanted = ownsFor("sun");
  let hot = ownsFor("heat");
  let cool = ownsFor("cool");
  let lastTick = null;
  const settled = /* @__PURE__ */ new Set();
  const lastOrderAt = /* @__PURE__ */ new Map();
  const said = /* @__PURE__ */ new Set();
  let today = state.get("day") ?? newDay(Date.now());
  function newDay(now) {
    return {
      day: dayOf(now),
      handsOff: [],
      open: {},
      aired: [],
      selfClosed: {},
      pausedUntil: {}
    };
  }
  function save() {
    state.set("owned", Object.fromEntries(owned));
    state.set("returning", Object.fromEntries(returning));
    state.set("day", today);
  }
  function sayOnce(key, message, level = "warn") {
    if (said.has(key)) return;
    said.add(key);
    ctx.log(message, level);
  }
  const nameOf = (id) => em.getById(id)?.name ?? id;
  const names = (ids2) => ids2.length > 4 ? `${ids2.length} \xE9quipements` : ids2.map(nameOf).join(", ");
  const data = (id) => em.getDataBindingsWithValues(id);
  const positionOf = (id) => em.getById(id) ? readPosition(data(id), em.getById(id)?.invertDirection === true) : null;
  function rollDay(now) {
    if (today.day === dayOf(now)) return;
    const short = c.windows.filter(
      (id) => (today.open[id] ?? 0) < c.ventMinutes * MINUTE && !today.aired.includes(id)
    );
    if (short.length > 0 && lastTick !== null && !today.onHold) {
      ctx.log(`Pas d'a\xE9ration hier : ${names(short)}`, "warn");
    }
    today = { ...newDay(now), pausedUntil: today.pausedUntil };
    said.clear();
    save();
  }
  const isPaused = (id, now) => now < (today.pausedUntil[id] ?? 0);
  function countAiring(now) {
    const elapsed = lastTick === null ? 0 : Math.min(now - lastTick, 2 * TICK);
    lastTick = now;
    let changed = false;
    for (const id of c.windows) {
      const isOpen = (positionOf(id) ?? 0) > 0;
      if (!isOpen || (today.open[id] ?? 0) >= c.ventMinutes * MINUTE) continue;
      today.open[id] = (today.open[id] ?? 0) + elapsed;
      changed = true;
    }
    if (changed) state.set("day", today);
  }
  function readSun(now, minute) {
    const power = c.solarMeter ? fresh(powerBinding(data(c.solarMeter)), now, SUN_AGE) : null;
    const inHours = minute >= c.southStart && minute < c.southEnd;
    for (const facade of [c.south, c.north]) {
      const own = /* @__PURE__ */ new Map();
      for (const id of facade) {
        const light = fresh(lightBinding(data(id)), now, SUN_AGE);
        if (light !== null) own.set(id, light / c.fullSunLight * 100);
      }
      let shared = null;
      if (own.size > 0) shared = [...own.values()].reduce((a, b) => a + b, 0) / own.size;
      else if (facade === c.south && power !== null) {
        shared = inHours ? Math.abs(power) / c.fullSunPower * 100 : 0;
      }
      if (facade === c.south && facade.length > 0 && shared === null) {
        sayOnce("no-sun", "Ensoleillement inconnu au sud : volets non baiss\xE9s");
      }
      for (const id of facade) {
        const t = nextTimers(
          timers.get(id) ?? { there: null, gone: null },
          own.get(id) ?? shared,
          now,
          c
        );
        timers.set(id, t);
        sunny.set(id, sunState(sunny.get(id) === true, t, now, c));
      }
    }
  }
  function indoorOf(sensor, now) {
    const value = fresh(indoorBinding(data(sensor)), now, TEMPERATURE_AGE);
    if (value === null) sayOnce(`no-${sensor}`, `Temp\xE9rature inconnue : ${nameOf(sensor)}`);
    return value;
  }
  function take(id, why, target, before) {
    owned.set(id, { why, target, before });
    returning.delete(id);
    settled.delete(id);
    jobs.set(id, { target, tries: 0, accepted: 0, nextAt: 0 });
  }
  function giveBack(id) {
    const o = owned.get(id);
    if (!o) return;
    owned.delete(id);
    settled.delete(id);
    returning.set(id, o.before);
    jobs.set(id, { target: o.before, tries: 0, accepted: 0, nextAt: 0 });
  }
  function drop(id) {
    owned.delete(id);
    returning.delete(id);
    jobs.delete(id);
    settled.delete(id);
  }
  function gesture(id, how) {
    drop(id);
    if (!today.handsOff.includes(id)) today.handsOff.push(id);
    save();
    ctx.log(`${nameOf(id)} ${how} : laiss\xE9 jusqu'\xE0 demain`);
  }
  function onOrder(event) {
    const id = event.equipmentId;
    if (stopped || !known.has(id)) return;
    lastOrderAt.set(id, Date.now());
    const source = event.source;
    if (source?.kind === "recipe" && source.recipeId === RECIPE_ID) return;
    if (source?.kind === "external" && source.channel === "delivery-retry") return;
    if (owned.has(id) || returning.has(id)) gesture(id, "command\xE9 par ailleurs");
  }
  function rained(id, now, wasOpen) {
    if (!today.aired.includes(id)) today.aired.push(id);
    const times = (today.selfClosed[id] ?? 0) + 1;
    today.selfClosed[id] = times;
    if (times >= SELF_CLOSED_MAX)
      return gesture(id, `referm\xE9 ou retenu ${times} fois hors de Sowel`);
    drop(id);
    today.pausedUntil[id] = now + SELF_CLOSED_PAUSE;
    save();
    ctx.log(
      wasOpen ? `${nameOf(id)} s'est referm\xE9 seul, sans doute la pluie` : `${nameOf(id)} ne s'ouvre pas, sans doute la pluie`
    );
  }
  function watchHands(now) {
    for (const [id, o] of [...owned]) {
      if (jobs.has(id)) continue;
      const position = positionOf(id);
      if (position === null) continue;
      const gap = Math.abs(position - o.target);
      if (gap <= TOLERANCE) settled.add(id);
      else if (gap > HAND_MOVE || c.windows.includes(id) && position <= c.ventModeMax) {
        if (settled.has(id) && now - (lastOrderAt.get(id) ?? -Infinity) > TRAVEL) {
          if (c.windows.includes(id) && position <= c.ventModeMax) rained(id, now, true);
          else gesture(id, "d\xE9plac\xE9 hors de Sowel");
        }
      }
    }
  }
  function decideShutters(air) {
    const lowered = { sun: [], heat: [] };
    const raised = [];
    for (const id of shutters) {
      const north = c.north.includes(id);
      const why = sunny.get(id) && unwanted && air.daylight !== false ? "sun" : north && hot ? "heat" : null;
      const current = owned.get(id);
      if (current) {
        if (why === null) {
          giveBack(id);
          raised.push(id);
        } else current.why = why;
        continue;
      }
      if (why === null || today.handsOff.includes(id)) continue;
      const target = north ? c.northPosition : c.southPosition;
      const position = returning.get(id) ?? positionOf(id);
      if (position === null || position <= target + TOLERANCE) continue;
      take(id, why, target, position);
      lowered[why].push(id);
    }
    for (const why of ["sun", "heat"]) {
      if (lowered[why].length === 0) continue;
      ctx.log(
        `Volets baiss\xE9s (${WHY_TEXT[why]}, ${degrees(air.outdoor)} dehors, ${degrees(air.indoor)} dedans) : ${names(lowered[why])}`
      );
    }
    if (raised.length > 0) ctx.log(`Volets remis comme avant : ${names(raised)}`);
  }
  function decideWindows(air, minute) {
    const opened = { cool: [], vent: [] };
    const closed = [];
    for (const id of c.windows) {
      const current = owned.get(id);
      let wish = windowWish(
        {
          cooling: cool,
          owed: (today.open[id] ?? 0) < c.ventMinutes * MINUTE && (current?.why === "vent" || !today.aired.includes(id)),
          minuteOfDay: minute,
          handsOff: today.handsOff.includes(id)
        },
        c
      );
      if (wish && !current && isPaused(id, Date.now())) wish = null;
      if (!wish) {
        if (current) {
          giveBack(id);
          closed.push(id);
        }
        continue;
      }
      if (current) {
        current.why = wish;
        continue;
      }
      const position = returning.has(id) ? 0 : positionOf(id);
      if (position === null || position > c.ventModeMax) continue;
      take(id, wish, c.windowPosition, today.selfClosed[id] ? 0 : position);
      if (wish === "vent") today.aired.push(id);
      opened[wish].push(id);
    }
    for (const why of ["cool", "vent"]) {
      if (opened[why].length === 0) continue;
      ctx.log(
        `Velux ouverts (${WHY_TEXT[why]}, ${degrees(air.outdoor)} dehors, ${degrees(air.indoor)} dedans) : ${names(opened[why])}`
      );
    }
    if (closed.length > 0) ctx.log(`Velux referm\xE9s : ${names(closed)}`);
  }
  async function send(id, target) {
    const order = orderFor(em.getOrderBindingsWithDetails(id), target);
    if (!order) return { success: false, error: "aucun ordre pour le d\xE9placer" };
    lastOrderAt.set(id, Date.now());
    let timeout;
    try {
      return await Promise.race([
        ctx.dispatchOrder(id, order.alias, order.value),
        new Promise((resolve) => {
          timeout = setTimeout(
            () => resolve({ success: false, error: "pas de r\xE9ponse" }),
            DISPATCH_TIMEOUT
          );
        })
      ]);
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timeout);
    }
  }
  async function drive() {
    for (const [id, job] of [...jobs]) {
      if (stopped) return;
      if (jobs.get(id) !== job) continue;
      if (!em.getById(id)) {
        drop(id);
        save();
        continue;
      }
      const position = positionOf(id);
      const isWindow = c.windows.includes(id);
      const closes = isWindow && job.target === 0;
      const near = !closes ? TOLERANCE : job.tries >= 2 ? c.ventModeMax : CLOSED;
      if (job.tries > 0 && position !== null && Math.abs(position - job.target) <= near) {
        jobs.delete(id);
        if (owned.has(id)) settled.add(id);
        if (returning.delete(id)) save();
        continue;
      }
      if (Date.now() < job.nextAt) continue;
      if (isWindow && owned.has(id) && job.accepted >= 2 && position !== null && position <= c.ventModeMax) {
        rained(id, Date.now(), false);
        continue;
      }
      job.tries++;
      const result = await send(id, job.target);
      if (stopped) return;
      if (jobs.get(id) !== job) continue;
      if (result.success) job.accepted++;
      job.nextAt = Date.now() + (job.tries >= FAST_TRIES ? 60 * MINUTE : TRAVEL);
      if (job.tries === FAST_TRIES) {
        ctx.log(
          `${nameOf(id)} n'a pas atteint ${job.target} % apr\xE8s ${FAST_TRIES} essais (${result.error ?? `position ${position ?? "?"} %`})`,
          "error"
        );
      }
    }
  }
  function minuteOf(now) {
    const d = new Date(now);
    return d.getHours() * 60 + d.getMinutes();
  }
  function onHold() {
    const profile = state.get("profile");
    if (c.profiles.length === 0 || typeof profile !== "string") return false;
    return !c.profiles.includes(profile.trim().toLowerCase());
  }
  function onProfile(event) {
    if (stopped) return;
    const was = onHold();
    state.set("profile", event.profileName);
    if (onHold() !== was) {
      ctx.log(
        was ? `Profil \xAB ${event.profileName} \xBB : reprise` : `Profil \xAB ${event.profileName} \xBB : en pause, volets et Velux remis comme avant`
      );
    }
    void tick();
  }
  function holdEverything() {
    today.onHold = true;
    for (const id of [...owned.keys()]) giveBack(id);
    for (const id of shutters) sunny.set(id, false);
    timers.clear();
    unwanted = hot = cool = false;
  }
  function publishSummary() {
    const count = (ids2) => ids2.filter((id) => owned.has(id)).length;
    const low = count(shutters);
    const open = count(c.windows);
    const parts = [
      ...low > 0 ? [`${low} volet(s) baiss\xE9(s)`] : [],
      ...open > 0 ? [`${open} Velux ouvert(s)${cool ? " pour rafra\xEEchir" : ""}`] : []
    ];
    const summary = parts.join(", ") || (onHold() ? `en pause, profil \xAB ${state.get("profile")} \xBB` : "rien \xE0 faire");
    if (state.get("summary") !== summary) state.set("summary", summary);
  }
  function decide(now, minute) {
    readSun(now, minute);
    const outdoor = fresh(
      outdoorBinding(data(c.outdoorSensor), em.getById(c.outdoorSensor)?.type ?? ""),
      now,
      TEMPERATURE_AGE
    );
    if (outdoor === null) sayOnce("no-outdoor", "Temp\xE9rature ext\xE9rieure inconnue");
    const daylight = ctx.helpers.getSunlight().isDaylight;
    const air = { outdoor, indoor: indoorOf(c.indoorSensor, now), daylight };
    const roofAir = { outdoor, indoor: indoorOf(c.windowSensor, now), daylight };
    unwanted = heatUnwanted(unwanted, air, c);
    hot = northHeat(hot, air, c);
    cool = cooling(cool, roofAir, c);
    decideShutters(air);
    decideWindows(roofAir, minute);
  }
  async function tick() {
    if (stopped || busy) return;
    busy = true;
    try {
      const now = Date.now();
      const minute = minuteOf(now);
      rollDay(now);
      countAiring(now);
      watchHands(now);
      const before = JSON.stringify([...owned]);
      if (onHold()) holdEverything();
      else decide(now, minute);
      if (JSON.stringify([...owned]) !== before) save();
      publishSummary();
      await drive();
    } catch (err) {
      if (!stopped) {
        const message = err instanceof Error ? err.message : String(err);
        sayOnce(`error:${message}`, `\xC9valuation impossible : ${message}`);
      }
    } finally {
      busy = false;
    }
  }
  const unsubscribe = [
    ctx.eventBus.onType("equipment.order.executed", onOrder),
    ctx.eventBus.onType("calendar.profile.changed", onProfile)
  ];
  const interval = setInterval(() => void tick(), TICK);
  ctx.log(
    c.profiles.length > 0 && typeof state.get("profile") !== "string" ? "Recette d\xE9marr\xE9e. Profil du calendrier suppos\xE9 bon jusqu'\xE0 son prochain changement" : "Recette d\xE9marr\xE9e"
  );
  void tick();
  return {
    stop(reason) {
      if (stopped) return;
      stopped = true;
      clearInterval(interval);
      for (const off of unsubscribe) off();
      if (reason !== "disable" && reason !== "delete") return;
      const back = new Map([...returning, ...[...owned].map(([id, o]) => [id, o.before])]);
      if (back.size > 0) ctx.log(`Recette arr\xEAt\xE9e, remis comme avant : ${names([...back.keys()])}`);
      for (const [id, position] of back) void send(id, position);
      for (const key of ["owned", "returning", "summary", "profile"]) state.delete(key);
    }
  };
}

// src/index.ts
function createRecipe() {
  return {
    id: RECIPE_ID,
    name: "Shutters and roof windows",
    description: "Shades each fa\xE7ade from the sun and the heat, airs the house every day and cools it in summer with the motorised windows",
    slots: SLOTS,
    i18n: { fr: FR },
    validate: validateParams,
    createInstance: (params, ctx) => startRunner(ctx, parseConfig(params))
  };
}
export {
  createRecipe
};
