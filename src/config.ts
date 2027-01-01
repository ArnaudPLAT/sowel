/** The instance parameters, read and checked. */
import {
  indoorBinding,
  lightBinding,
  MINUTE,
  outdoorBinding,
  positionBinding,
  positionOrder,
  powerBinding,
} from "./readings.js";
import type { RecipeContext } from "./sowel-types.js";

/** Every number of the form: default, minimum, maximum. */
export const NUMBERS = {
  fullSunLight: [50_000, 1, 200_000],
  fullSunPower: [3000, 1, 1_000_000],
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
  ventMinutes: [15, 1, 240],
} as const;
export type NumberId = keyof typeof NUMBERS;

export const TIMES = {
  southStart: "10:00",
  southEnd: "19:00",
  ventTime: "09:00",
} as const;
export type TimeId = keyof typeof TIMES;

/** Sowel's built-in profile, in French. */
export const DEFAULT_PROFILE = "Travail";

export type Config = Record<NumberId, number> &
  /** Minutes since local midnight. */
  Record<TimeId, number> & {
    south: string[];
    north: string[];
    windows: string[];
    outdoorSensor: string;
    indoorSensor: string;
    windowSensor: string;
    /** The calendar profiles the recipe works in, lower case. Empty: all of them. */
    profiles: string[];
    solarMeter: string | null;
  };

type Params = Record<string, unknown>;
const empty = (v: unknown) => v === undefined || v === null || v === "";

function ids(value: unknown): string[] {
  return [
    ...new Set((Array.isArray(value) ? value : [value]).filter((v) => !empty(v)).map(String)),
  ];
}

export function parseConfig(params: Params): Config {
  const config: Params = {};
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
  config.windowSensor = empty(params.windowSensor)
    ? config.indoorSensor
    : String(params.windowSensor);
  config.solarMeter = empty(params.solarMeter) ? null : String(params.solarMeter);
  config.profiles = String(params.profiles ?? DEFAULT_PROFILE)
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "");
  config.south = ids(params.south);
  config.north = ids(params.north);
  config.windows = ids(params.windows);

  const c = config as Config;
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

export function validateParams(params: Params, ctx: RecipeContext): void {
  const c = parseConfig(params);
  // The core validates at every start: what the recipe has moved must be put back
  // even if an equipment was deleted meanwhile.
  if (Object.keys((ctx.state.get("owned") as object | null) ?? {}).length > 0) return;

  const em = ctx.equipmentManager;
  const get = (id: string) => {
    const equipment = em.getById(id);
    if (!equipment) throw new Error(`Equipment ${id} not found`);
    return { ...equipment, data: em.getDataBindingsWithValues(id) };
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
  const measures = (id: string, ok: (e: ReturnType<typeof get>) => unknown, what: string) => {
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

export const minutes = (n: number) => n * MINUTE;
