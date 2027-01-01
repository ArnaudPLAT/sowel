/**
 * From an equipment's bindings to values and orders. Pure.
 * Position and order handling adapted from mchacher/sowel-recipe-sunbath-shutters (AGPL-3.0).
 */
import type { DataBindingLike, OrderBindingLike } from "./sowel-types.js";

export const MINUTE = 60_000;
/** A real shutter may settle a few percent away from its target. */
export const TOLERANCE = 8;
/** At or below this a window counts as closed. */
export const CLOSED = 4;

/** The value of a binding, or null when it is missing, stale or too old. */
export function fresh(b: DataBindingLike | undefined, now: number, maxAge: number): number | null {
  if (!b || b.stale || typeof b.value !== "number" || !Number.isFinite(b.value)) return null;
  const at = b.lastUpdated ? Date.parse(b.lastUpdated.replace(" ", "T")) : NaN;
  return Number.isNaN(at) || now - at > maxAge ? null : b.value;
}

const byCategory = (data: readonly DataBindingLike[], category: string) =>
  data.find((d) => d.category === category);

export const lightBinding = (d: readonly DataBindingLike[]) => byCategory(d, "luminosity");
export const powerBinding = (d: readonly DataBindingLike[]) => byCategory(d, "power");
export const indoorBinding = (d: readonly DataBindingLike[]) => byCategory(d, "temperature");

/** A weather station carries both temperatures: the category tells them apart. */
export function outdoorBinding(data: readonly DataBindingLike[], type: string) {
  return (
    byCategory(data, "temperature_outdoor") ?? (type === "sensor" ? indoorBinding(data) : undefined)
  );
}

export function positionBinding(data: readonly DataBindingLike[]) {
  return byCategory(data, "shutter_position") ?? data.find((d) => d.alias === "position");
}

/** 0 closed to 100 open, or null when unknown. */
export function readPosition(data: readonly DataBindingLike[], inverted = false): number | null {
  const value = positionBinding(data)?.value;
  if (typeof value !== "number") return null;
  return inverted ? 100 - value : value;
}

export function positionOrder(orders: readonly OrderBindingLike[]) {
  return (
    orders.find((o) => o.category === "set_shutter_position") ??
    orders.find((o) => o.alias === "position")
  );
}

/** Fully open and fully closed go through OPEN and CLOSE, as the app's buttons do. */
export function orderFor(orders: readonly OrderBindingLike[], position: number) {
  const move = orders.find((o) => o.category === "shutter_move");
  const word = position >= 100 ? "OPEN" : position <= 0 ? "CLOSE" : null;
  const declared = word && move?.enumValues?.find((v) => v.toUpperCase() === word);
  if (move && declared) return { alias: move.alias, value: declared as string | number };
  const order = positionOrder(orders);
  return order ? { alias: order.alias, value: position as string | number } : null;
}
