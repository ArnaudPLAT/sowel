/** The rules, on plain data. Pure. */
import type { Config } from "./config.js";
import { MINUTE } from "./readings.js";

export interface SunTimers {
  there: number | null;
  gone: number | null;
}

/** Between the two thresholds neither timer runs: the current state holds. */
export function nextTimers(
  t: SunTimers,
  percent: number | null,
  now: number,
  c: Config,
): SunTimers {
  return {
    there: percent !== null && percent >= c.sunOn ? (t.there ?? now) : null,
    gone: percent === null || percent < c.sunOff ? (t.gone ?? now) : null,
  };
}

export function sunState(was: boolean, t: SunTimers, now: number, c: Config): boolean {
  if (t.there !== null && now - t.there >= c.sunOnDelay * MINUTE) return true;
  if (t.gone !== null && now - t.gone >= c.sunOffDelay * MINUTE) return false;
  return was;
}

export interface Air {
  outdoor: number | null;
  indoor: number | null;
  daylight: boolean | null;
}

/** Is the sun's heat unwanted? An unknown temperature holds the current state. */
export function heatUnwanted(was: boolean, a: Air, c: Config): boolean {
  if (a.outdoor === null || a.indoor === null) return was;
  if (was) return a.indoor >= c.shadeIndoor - 1 && a.outdoor >= c.shadeOutdoor - 2;
  return a.indoor >= c.shadeIndoor && a.outdoor >= c.shadeOutdoor;
}

/** North: hot air outside, by day, hotter than inside. */
export function northHeat(was: boolean, a: Air, c: Config): boolean {
  if (a.daylight === false) return false;
  if (a.outdoor === null) return was;
  const indoor = a.indoor ?? -Infinity;
  return was
    ? a.outdoor >= c.northOutdoor - 2 && a.outdoor > indoor - 1
    : a.outdoor >= c.northOutdoor && a.outdoor > indoor;
}

/** Cool with the outside air? Never on an unknown temperature. */
export function cooling(was: boolean, a: Air, c: Config): boolean {
  if (a.outdoor === null || a.indoor === null) return false;
  if (was) {
    return a.indoor > c.coolStop && a.outdoor < a.indoor - 0.5 && a.outdoor >= c.coolOutdoorMin - 1;
  }
  return (
    a.indoor >= c.coolStart && a.outdoor <= a.indoor - c.coolGap && a.outdoor >= c.coolOutdoorMin
  );
}

export interface WindowCase {
  cooling: boolean;
  /** Today's airing is still to do, or under way. */
  owed: boolean;
  minuteOfDay: number;
  /** Someone took this window over today. */
  handsOff: boolean;
}

/** Why this window should be open, or null. The rain is the window's own business. */
export function windowWish(w: WindowCase, c: Config): "cool" | "vent" | null {
  if (w.cooling && !w.handsOff) return "cool";
  return w.owed && w.minuteOfDay >= c.ventTime ? "vent" : null;
}
