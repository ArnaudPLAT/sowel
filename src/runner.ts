/** The running instance: readings, ownership of what it moved, orders, gestures, log. */
import type { Config } from "./config.js";
import {
  cooling,
  heatUnwanted,
  nextTimers,
  northHeat,
  sunState,
  windowWish,
  type Air,
  type SunTimers,
} from "./decide.js";
import {
  CLOSED,
  fresh,
  indoorBinding,
  lightBinding,
  MINUTE,
  orderFor,
  outdoorBinding,
  powerBinding,
  readPosition,
  TOLERANCE,
} from "./readings.js";
import type {
  DispatchResult,
  OrderExecutedEvent,
  ProfileChangedEvent,
  RecipeContext,
  RecipeInstanceHandle,
  RecipeStopReason,
} from "./sowel-types.js";

export const RECIPE_ID = "summer-comfort";
export const TICK = MINUTE;
const DISPATCH_TIMEOUT = 20_000;
/** After an order, a moving position is that order's travel. */
const TRAVEL = 3 * MINUTE;
/** A settled position that changes by more than this was moved by someone. */
const HAND_MOVE = 15;
const FAST_TRIES = 4;
const SUN_AGE = 60 * MINUTE;
const TEMPERATURE_AGE = 120 * MINUTE;
/** A window that closed by itself, most likely on its own rain sensor, is tried again after this. */
const SELF_CLOSED_PAUSE = 60 * MINUTE;
/** From this many times in a day, it is taken for somebody's will. */
const SELF_CLOSED_MAX = 4;

type Why = "sun" | "heat" | "cool" | "vent";
/** What the recipe moved: why, where to, and the position to give back. */
interface Owned {
  why: Why;
  target: number;
  before: number;
}
interface Job {
  target: number;
  tries: number;
  /** Orders the device accepted. */
  accepted: number;
  nextAt: number;
}
interface Day {
  day: string;
  handsOff: string[];
  /** Milliseconds open today, per window. */
  open: Record<string, number>;
  /** Windows whose airing was started today, or left to their ventilation mode: never twice. */
  aired: string[];
  /** Times each window closed by itself today. */
  selfClosed: Record<string, number>;
  /** Until when such a window is left alone. */
  pausedUntil: Record<string, number>;
  /** The calendar profile put the recipe on hold at some time of the day. */
  onHold?: boolean;
}

const WHY_TEXT: Record<Why, string> = {
  sun: "soleil sur la façade",
  heat: "forte chaleur dehors",
  cool: "rafraîchissement, il fait plus frais dehors",
  vent: "aération quotidienne",
};

const two = (n: number) => String(n).padStart(2, "0");
function dayOf(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
const degrees = (v: number | null) => (v === null ? "?" : `${v.toFixed(1).replace(".", ",")} °C`);

export function startRunner(ctx: RecipeContext, c: Config): RecipeInstanceHandle {
  const { equipmentManager: em, state } = ctx;
  const shutters = [...c.south, ...c.north];
  const known = new Set([...shutters, ...c.windows]);
  let stopped = false;
  let busy = false;

  const owned = new Map(
    Object.entries((state.get("owned") as Record<string, Owned> | null) ?? {}).filter(([id]) =>
      known.has(id),
    ),
  );
  /** Positions to give back, kept so that a restart does not lose them. */
  const returning = new Map(
    Object.entries((state.get("returning") as Record<string, number> | null) ?? {}).filter(([id]) =>
      known.has(id),
    ),
  );
  const jobs = new Map<string, Job>();
  for (const [id, o] of owned) jobs.set(id, { target: o.target, tries: 0, accepted: 0, nextAt: 0 });
  for (const [id, target] of returning) jobs.set(id, { target, tries: 0, accepted: 0, nextAt: 0 });

  const ownsFor = (why: Why) => [...owned.values()].some((o) => o.why === why);
  const timers = new Map<string, SunTimers>();
  const sunny = new Map(shutters.map((id) => [id, owned.get(id)?.why === "sun"]));
  let unwanted = ownsFor("sun");
  let hot = ownsFor("heat");
  let cool = ownsFor("cool");
  let lastTick: number | null = null;
  const settled = new Set<string>();
  const lastOrderAt = new Map<string, number>();
  const said = new Set<string>();

  let today = (state.get("day") as Day | null) ?? newDay(Date.now());

  function newDay(now: number): Day {
    return {
      day: dayOf(now),
      handsOff: [],
      open: {},
      aired: [],
      selfClosed: {},
      pausedUntil: {},
    };
  }
  function save(): void {
    state.set("owned", Object.fromEntries(owned));
    state.set("returning", Object.fromEntries(returning));
    state.set("day", today);
  }
  function sayOnce(key: string, message: string, level: "info" | "warn" = "warn"): void {
    if (said.has(key)) return;
    said.add(key);
    ctx.log(message, level);
  }
  const nameOf = (id: string) => em.getById(id)?.name ?? id;
  const names = (ids: string[]) =>
    ids.length > 4 ? `${ids.length} équipements` : ids.map(nameOf).join(", ");
  const data = (id: string) => em.getDataBindingsWithValues(id);
  const positionOf = (id: string) =>
    em.getById(id) ? readPosition(data(id), em.getById(id)?.invertDirection === true) : null;

  function rollDay(now: number): void {
    if (today.day === dayOf(now)) return;
    const short = c.windows.filter(
      (id) => (today.open[id] ?? 0) < c.ventMinutes * MINUTE && !today.aired.includes(id),
    );
    // A day the recipe did not see to its end says nothing.
    if (short.length > 0 && lastTick !== null && !today.onHold) {
      ctx.log(`Pas d'aération hier : ${names(short)}`, "warn");
    }
    // A shower does not end at midnight.
    today = { ...newDay(now), pausedUntil: today.pausedUntil };
    said.clear();
    save();
  }

  const isPaused = (id: string, now: number) => now < (today.pausedUntil[id] ?? 0);

  /** Counts every open minute, whoever opened the window. */
  function countAiring(now: number): void {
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

  /** Percent of full sun per shutter: its own light, else its façade's, else the solar meter (south). */
  function readSun(now: number, minute: number): void {
    const power = c.solarMeter ? fresh(powerBinding(data(c.solarMeter)), now, SUN_AGE) : null;
    const inHours = minute >= c.southStart && minute < c.southEnd;
    for (const facade of [c.south, c.north]) {
      const own = new Map<string, number>();
      for (const id of facade) {
        const light = fresh(lightBinding(data(id)), now, SUN_AGE);
        if (light !== null) own.set(id, (light / c.fullSunLight) * 100);
      }
      let shared: number | null = null;
      if (own.size > 0) shared = [...own.values()].reduce((a, b) => a + b, 0) / own.size;
      else if (facade === c.south && power !== null) {
        shared = inHours ? (Math.abs(power) / c.fullSunPower) * 100 : 0;
      }
      if (facade === c.south && facade.length > 0 && shared === null) {
        sayOnce("no-sun", "Ensoleillement inconnu au sud : volets non baissés");
      }
      for (const id of facade) {
        const t = nextTimers(
          timers.get(id) ?? { there: null, gone: null },
          own.get(id) ?? shared,
          now,
          c,
        );
        timers.set(id, t);
        sunny.set(id, sunState(sunny.get(id) === true, t, now, c));
      }
    }
  }

  function indoorOf(sensor: string, now: number): number | null {
    const value = fresh(indoorBinding(data(sensor)), now, TEMPERATURE_AGE);
    if (value === null) sayOnce(`no-${sensor}`, `Température inconnue : ${nameOf(sensor)}`);
    return value;
  }

  function take(id: string, why: Why, target: number, before: number): void {
    owned.set(id, { why, target, before });
    returning.delete(id);
    settled.delete(id);
    jobs.set(id, { target, tries: 0, accepted: 0, nextAt: 0 });
  }
  function giveBack(id: string): void {
    const o = owned.get(id);
    if (!o) return;
    owned.delete(id);
    settled.delete(id);
    returning.set(id, o.before);
    jobs.set(id, { target: o.before, tries: 0, accepted: 0, nextAt: 0 });
  }
  function drop(id: string): void {
    owned.delete(id);
    returning.delete(id);
    jobs.delete(id);
    settled.delete(id);
  }

  function gesture(id: string, how: string): void {
    drop(id);
    if (!today.handsOff.includes(id)) today.handsOff.push(id);
    save();
    ctx.log(`${nameOf(id)} ${how} : laissé jusqu'à demain`);
  }

  function onOrder(event: OrderExecutedEvent): void {
    const id = event.equipmentId;
    if (stopped || !known.has(id)) return;
    lastOrderAt.set(id, Date.now());
    const source = event.source;
    if (source?.kind === "recipe" && source.recipeId === RECIPE_ID) return;
    if (source?.kind === "external" && source.channel === "delivery-retry") return;
    if (owned.has(id) || returning.has(id)) gesture(id, "commandé par ailleurs");
  }

  /**
   * Held closed or in ventilation mode by something else than Sowel: a Velux does it
   * by itself in the rain, so this is not the end of the day.
   */
  function rained(id: string, now: number, wasOpen: boolean): void {
    // Its ventilation mode does the airing of the day.
    if (!today.aired.includes(id)) today.aired.push(id);
    const times = (today.selfClosed[id] ?? 0) + 1;
    today.selfClosed[id] = times;
    if (times >= SELF_CLOSED_MAX)
      return gesture(id, `refermé ou retenu ${times} fois hors de Sowel`);
    drop(id);
    today.pausedUntil[id] = now + SELF_CLOSED_PAUSE;
    save();
    ctx.log(
      wasOpen
        ? `${nameOf(id)} s'est refermé seul, sans doute la pluie`
        : `${nameOf(id)} ne s'ouvre pas, sans doute la pluie`,
    );
  }

  /** The wall switch, the TaHoma app, or a window's own rain sensor. */
  function watchHands(now: number): void {
    for (const [id, o] of [...owned]) {
      if (jobs.has(id)) continue;
      const position = positionOf(id);
      if (position === null) continue;
      const gap = Math.abs(position - o.target);
      if (gap <= TOLERANCE) settled.add(id);
      else if (gap > HAND_MOVE || (c.windows.includes(id) && position <= c.ventModeMax)) {
        if (settled.has(id) && now - (lastOrderAt.get(id) ?? -Infinity) > TRAVEL) {
          if (c.windows.includes(id) && position <= c.ventModeMax) rained(id, now, true);
          else gesture(id, "déplacé hors de Sowel");
        }
      }
    }
  }

  function decideShutters(air: Air): void {
    const lowered: Record<"sun" | "heat", string[]> = { sun: [], heat: [] };
    const raised: string[] = [];
    for (const id of shutters) {
      const north = c.north.includes(id);
      const why: Why | null =
        sunny.get(id) && unwanted && air.daylight !== false ? "sun" : north && hot ? "heat" : null;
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
      // While it goes back up, its reported position is not the one to give back.
      const position = returning.get(id) ?? positionOf(id);
      if (position === null || position <= target + TOLERANCE) continue;
      take(id, why, target, position);
      lowered[why].push(id);
    }
    for (const why of ["sun", "heat"] as const) {
      if (lowered[why].length === 0) continue;
      ctx.log(
        `Volets baissés (${WHY_TEXT[why]}, ${degrees(air.outdoor)} dehors, ${degrees(air.indoor)} dedans) : ${names(lowered[why])}`,
      );
    }
    if (raised.length > 0) ctx.log(`Volets remis comme avant : ${names(raised)}`);
  }

  function decideWindows(air: Air, minute: number): void {
    const opened: Record<"cool" | "vent", string[]> = { cool: [], vent: [] };
    const closed: string[] = [];
    for (const id of c.windows) {
      const current = owned.get(id);
      let wish = windowWish(
        {
          cooling: cool,
          owed:
            (today.open[id] ?? 0) < c.ventMinutes * MINUTE &&
            (current?.why === "vent" || !today.aired.includes(id)),
          minuteOfDay: minute,
          handsOff: today.handsOff.includes(id),
        },
        c,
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
      // Only a closed or ventilating window is opened: one somebody opened stays theirs.
      const position = returning.has(id) ? 0 : positionOf(id);
      if (position === null || position > c.ventModeMax) continue;
      // After a shower the ventilation mode is not the position to give back.
      take(id, wish, c.windowPosition, today.selfClosed[id] ? 0 : position);
      if (wish === "vent") today.aired.push(id);
      opened[wish].push(id);
    }
    for (const why of ["cool", "vent"] as const) {
      if (opened[why].length === 0) continue;
      ctx.log(
        `Velux ouverts (${WHY_TEXT[why]}, ${degrees(air.outdoor)} dehors, ${degrees(air.indoor)} dedans) : ${names(opened[why])}`,
      );
    }
    if (closed.length > 0) ctx.log(`Velux refermés : ${names(closed)}`);
  }

  async function send(id: string, target: number): Promise<DispatchResult> {
    const order = orderFor(em.getOrderBindingsWithDetails(id), target);
    if (!order) return { success: false, error: "aucun ordre pour le déplacer" };
    lastOrderAt.set(id, Date.now());
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        ctx.dispatchOrder(id, order.alias, order.value),
        new Promise<DispatchResult>((resolve) => {
          timeout = setTimeout(
            () => resolve({ success: false, error: "pas de réponse" }),
            DISPATCH_TIMEOUT,
          );
        }),
      ]);
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function drive(): Promise<void> {
    for (const [id, job] of [...jobs]) {
      if (stopped) return;
      // A gesture may have dropped or replaced the job during an earlier order.
      if (jobs.get(id) !== job) continue;
      if (!em.getById(id)) {
        drop(id);
        save();
        continue;
      }
      const position = positionOf(id);
      // A window asked to close must be closed, or ventilating if the rain holds it there.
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
      // Two accepted orders and still not open: the rain sensor holds it.
      if (
        isWindow &&
        owned.has(id) &&
        job.accepted >= 2 &&
        position !== null &&
        position <= c.ventModeMax
      ) {
        rained(id, Date.now(), false);
        continue;
      }
      job.tries++;
      const result = await send(id, job.target);
      if (stopped) return;
      if (jobs.get(id) !== job) continue;
      if (result.success) job.accepted++;
      // Never given up: a roof window left open is worth an order an hour.
      job.nextAt = Date.now() + (job.tries >= FAST_TRIES ? 60 * MINUTE : TRAVEL);
      if (job.tries === FAST_TRIES) {
        ctx.log(
          `${nameOf(id)} n'a pas atteint ${job.target} % après ${FAST_TRIES} essais (${result.error ?? `position ${position ?? "?"} %`})`,
          "error",
        );
      }
    }
  }

  function minuteOf(now: number): number {
    const d = new Date(now);
    return d.getHours() * 60 + d.getMinutes();
  }

  /** Sowel tells a recipe when the profile changes, not which one is active: it is remembered. */
  function onHold(): boolean {
    const profile = state.get("profile");
    if (c.profiles.length === 0 || typeof profile !== "string") return false;
    return !c.profiles.includes(profile.trim().toLowerCase());
  }

  function onProfile(event: ProfileChangedEvent): void {
    if (stopped) return;
    const was = onHold();
    state.set("profile", event.profileName);
    if (onHold() !== was) {
      ctx.log(
        was
          ? `Profil « ${event.profileName} » : reprise`
          : `Profil « ${event.profileName} » : en pause, volets et Velux remis comme avant`,
      );
    }
    void tick();
  }

  function holdEverything(): void {
    today.onHold = true;
    for (const id of [...owned.keys()]) giveBack(id);
    for (const id of shutters) sunny.set(id, false);
    timers.clear();
    unwanted = hot = cool = false;
  }

  function publishSummary(): void {
    const count = (ids: string[]) => ids.filter((id) => owned.has(id)).length;
    const low = count(shutters);
    const open = count(c.windows);
    const parts = [
      ...(low > 0 ? [`${low} volet(s) baissé(s)`] : []),
      ...(open > 0 ? [`${open} Velux ouvert(s)${cool ? " pour rafraîchir" : ""}`] : []),
    ];
    const summary =
      parts.join(", ") ||
      (onHold() ? `en pause, profil « ${state.get("profile")} »` : "rien à faire");
    if (state.get("summary") !== summary) state.set("summary", summary);
  }

  function decide(now: number, minute: number): void {
    readSun(now, minute);
    const outdoor = fresh(
      outdoorBinding(data(c.outdoorSensor), em.getById(c.outdoorSensor)?.type ?? ""),
      now,
      TEMPERATURE_AGE,
    );
    if (outdoor === null) sayOnce("no-outdoor", "Température extérieure inconnue");
    const daylight = ctx.helpers.getSunlight().isDaylight;
    const air: Air = { outdoor, indoor: indoorOf(c.indoorSensor, now), daylight };
    const roofAir: Air = { outdoor, indoor: indoorOf(c.windowSensor, now), daylight };
    unwanted = heatUnwanted(unwanted, air, c);
    hot = northHeat(hot, air, c);
    cool = cooling(cool, roofAir, c);

    decideShutters(air);
    decideWindows(roofAir, minute);
  }

  async function tick(): Promise<void> {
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
        sayOnce(`error:${message}`, `Évaluation impossible : ${message}`);
      }
    } finally {
      busy = false;
    }
  }

  const unsubscribe = [
    ctx.eventBus.onType("equipment.order.executed", onOrder),
    ctx.eventBus.onType("calendar.profile.changed", onProfile),
  ];
  const interval = setInterval(() => void tick(), TICK);
  ctx.log(
    c.profiles.length > 0 && typeof state.get("profile") !== "string"
      ? "Recette démarrée. Profil du calendrier supposé bon jusqu'à son prochain changement"
      : "Recette démarrée",
  );
  void tick();

  return {
    stop(reason?: RecipeStopReason) {
      if (stopped) return;
      stopped = true;
      clearInterval(interval);
      for (const off of unsubscribe) off();
      if (reason !== "disable" && reason !== "delete") return;
      // Switched off: nothing it moved stays behind, least of all an open roof window.
      const back = new Map([...returning, ...[...owned].map(([id, o]) => [id, o.before] as const)]);
      if (back.size > 0) ctx.log(`Recette arrêtée, remis comme avant : ${names([...back.keys()])}`);
      for (const [id, position] of back) void send(id, position);
      for (const key of ["owned", "returning", "summary", "profile"]) state.delete(key);
    },
  };
}
