import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FR } from "./form.js";
import { createRecipe } from "./index.js";
import type {
  DataBindingLike,
  OrderExecutedEvent,
  OrderSource,
  ProfileChangedEvent,
  RecipeContext,
  RecipeInstanceHandle,
} from "./sowel-types.js";

const recipe = createRecipe();
const ORDERS = [
  { alias: "position", category: "set_shutter_position" },
  { alias: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
];

class Home {
  eq = new Map<string, { name: string; type: string; data: DataBindingLike[] }>();
  state = new Map<string, unknown>();
  logs: string[] = [];
  orders: { id: string; value: unknown }[] = [];
  handlers = new Set<(e: OrderExecutedEvent) => void>();
  profileHandlers = new Set<(e: ProfileChangedEvent) => void>();
  daylight = true;
  obeys = true;
  dead = new Set<string>();
  constructor() {
    for (const id of ["s1", "s2", "n1"]) this.add(id, "shutter", { shutter_position: 100 });
    for (const id of ["v1", "v2"]) this.add(id, "window", { shutter_position: 0 });
    this.add("out", "weather", { temperature_outdoor: 15 });
    this.add("in", "sensor", { temperature: 20 });
    this.add("pv", "energy_production_meter", { power: 0 });
  }
  add(id: string, type: string, values: Record<string, number>) {
    const data = Object.entries(values).map(([category, value]) => ({
      alias: category,
      category,
      value,
    }));
    this.eq.set(id, { name: id, type, data });
  }
  set(id: string, category: string, value: number) {
    this.eq.get(id)!.data.find((d) => d.category === category)!.value = value;
  }
  pos(id: string) {
    return this.eq.get(id)!.data.find((d) => d.category === "shutter_position")!.value;
  }
  weather(outdoor: number, indoor: number, sun = 0) {
    this.set("out", "temperature_outdoor", outdoor);
    this.set("in", "temperature", indoor);
    this.set("pv", "power", sun);
  }
  emit(id: string, source: OrderSource, value: unknown) {
    for (const h of this.handlers)
      h({ type: "equipment.order.executed", equipmentId: id, source, value });
  }
  profile(profileName: string) {
    for (const h of this.profileHandlers)
      h({ type: "calendar.profile.changed", profileId: "p", profileName });
  }
  user(id: string, position: number) {
    this.set(id, "shutter_position", position);
    this.emit(id, { kind: "user" }, position);
  }
  ctx(): RecipeContext {
    return {
      equipmentManager: {
        getById: (id) => (this.eq.has(id) ? { id, zoneId: "z", ...this.eq.get(id)! } : null),
        getOrderBindingsWithDetails: () => ORDERS,
        getDataBindingsWithValues: (id) => this.eq.get(id)?.data ?? [],
      },
      zoneManager: { getById: () => null },
      eventBus: {
        onType: (type: string, h: unknown) => {
          const set = (
            type === "calendar.profile.changed" ? this.profileHandlers : this.handlers
          ) as Set<unknown>;
          set.add(h);
          return () => void set.delete(h);
        },
      },
      helpers: { getSunlight: () => ({ isDaylight: this.daylight }) },
      state: {
        get: (k) => structuredClone(this.state.get(k) ?? null),
        set: (k, v) => void this.state.set(k, structuredClone(v)),
        delete: (k) => void this.state.delete(k),
      },
      log: (m) => void this.logs.push(m),
      dispatchOrder: async (id, _alias, value) => {
        this.orders.push({ id, value });
        if (this.obeys) {
          this.set(
            id,
            "shutter_position",
            value === "OPEN" ? 100 : value === "CLOSE" ? 0 : Number(value),
          );
        }
        this.emit(id, { kind: "recipe", recipeId: "summer-comfort" }, value);
        return { success: true };
      },
    };
  }
  touch() {
    for (const [id, e] of this.eq) {
      if (this.dead.has(id)) continue;
      for (const d of e.data) d.lastUpdated = new Date().toISOString().replace("T", " ");
    }
  }
  async pass(minutes: number) {
    for (let i = 0; i < minutes; i++) {
      this.touch();
      await vi.advanceTimersByTimeAsync(60_000);
    }
  }
}

const params = (extra = {}) => ({
  zone: "z",
  south: ["s1", "s2"],
  north: ["n1"],
  windows: ["v1", "v2"],
  outdoorSensor: "out",
  indoorSensor: "in",
  solarMeter: "pv",
  fullSunPower: 1000,
  ...extra,
});

let home: Home;
let run: RecipeInstanceHandle | null = null;
function start(at: string, extra = {}) {
  vi.setSystemTime(new Date(`2027-07-10T${at}:00`));
  home.touch();
  recipe.validate(params(extra), home.ctx());
  run = recipe.createInstance(params(extra), home.ctx());
}
beforeEach(() => {
  vi.useFakeTimers();
  home = new Home();
});
afterEach(() => {
  run?.stop();
  run = null;
  vi.useRealTimers();
});
const noVent = { windows: [] };

describe("south façade", () => {
  it("lowers after 10 minutes of sun, ignores a cloud, then gives the position back", async () => {
    home.set("s2", "shutter_position", 70);
    home.weather(26, 24, 900);
    start("12:00", noVent);
    await home.pass(8);
    expect(home.pos("s1")).toBe(100);
    await home.pass(5);
    expect([home.pos("s1"), home.pos("s2"), home.pos("n1")]).toEqual([20, 20, 100]);
    home.weather(26, 24, 50);
    await home.pass(15);
    home.weather(26, 24, 900);
    await home.pass(20);
    expect(home.pos("s1")).toBe(20);
    home.weather(26, 24, 50);
    await home.pass(35);
    expect([home.pos("s1"), home.pos("s2")]).toEqual([100, 70]);
  });
  it("ignores the solar production outside the hours of the façade", async () => {
    home.weather(26, 24, 900);
    start("08:00", noVent);
    await home.pass(110);
    expect(home.orders).toEqual([]);
    await home.pass(30);
    expect(home.pos("s1")).toBe(20);
  });
  it("lets the winter sun in", async () => {
    home.weather(5, 21, 900);
    start("12:00", noVent);
    await home.pass(60);
    expect(home.orders).toEqual([]);
  });
  it("never opens a shutter it did not lower", async () => {
    home.set("s1", "shutter_position", 0);
    home.weather(26, 24, 900);
    start("12:00", noVent);
    await home.pass(20);
    home.weather(26, 24, 0);
    await home.pass(40);
    expect(home.pos("s1")).toBe(0);
  });
  it("uses each shutter's own light when it reports one", async () => {
    home.add("s1", "shutter", { shutter_position: 100, luminosity: 40_000 });
    home.add("s2", "shutter", { shutter_position: 100, luminosity: 2_000 });
    home.weather(26, 24, 0);
    start("08:00", noVent);
    await home.pass(15);
    expect([home.pos("s1"), home.pos("s2")]).toEqual([20, 100]);
  });
  it("leaves a shutter someone raised until tomorrow", async () => {
    home.weather(26, 24, 900);
    start("12:00", noVent);
    await home.pass(15);
    home.user("s1", 100);
    await home.pass(60);
    expect([home.pos("s1"), home.pos("s2")]).toEqual([100, 20]);
    await home.pass(24 * 60);
    expect(home.pos("s1")).toBe(20);
  });
  it("sees a move made outside Sowel", async () => {
    home.weather(26, 24, 900);
    start("12:00", noVent);
    await home.pass(20);
    home.set("s1", "shutter_position", 100);
    await home.pass(30);
    expect(home.pos("s1")).toBe(100);
  });
  it("gives the position back after a restart", async () => {
    home.weather(26, 24, 900);
    start("12:00", noVent);
    await home.pass(15);
    run!.stop("restart");
    home.weather(26, 24, 0);
    run = recipe.createInstance(params(noVent), home.ctx());
    await home.pass(35);
    expect(home.pos("s1")).toBe(100);
  });
});

it("lowers the north façade by heat, not by the solar meter", async () => {
  home.weather(31, 25, 0);
  start("15:00", noVent);
  await home.pass(3);
  expect([home.pos("n1"), home.pos("s1")]).toEqual([50, 100]);
  home.weather(27, 25, 0);
  await home.pass(3);
  expect(home.pos("n1")).toBe(100);
});

describe("roof windows", () => {
  it("airs about 15 minutes a day, once, even in winter", async () => {
    home.weather(0, 20);
    start("08:55");
    await home.pass(3);
    expect(home.pos("v1")).toBe(0);
    await home.pass(10);
    expect(home.pos("v1")).toBe(100);
    await home.pass(15);
    expect(home.pos("v1")).toBe(0);
    await home.pass(11 * 60);
    expect(home.orders.filter((o) => o.id === "v1")).toHaveLength(2);
    await home.pass(13 * 60);
    expect(home.orders.filter((o) => o.id === "v1")).toHaveLength(4);
    expect(home.logs.join()).not.toContain("Moins de");
  });
  it("cools at night while it is cooler outside, without a second airing", async () => {
    home.weather(20, 26);
    start("22:00");
    await home.pass(5);
    expect(home.pos("v1")).toBe(100);
    home.weather(17, 22);
    await home.pass(300);
    expect(home.pos("v1")).toBe(100);
    home.weather(17, 21);
    await home.pass(3);
    expect(home.pos("v1")).toBe(0);
    await home.pass(8 * 60);
    expect(home.orders.filter((o) => o.id === "v1")).toHaveLength(2);
  });
  it("closes when the outside gets as warm as the inside", async () => {
    home.weather(22, 26);
    start("08:00");
    await home.pass(30);
    home.weather(26, 26);
    await home.pass(3);
    expect(home.pos("v1")).toBe(0);
  });
  it("resumes an hour after a window closed by itself in the rain, until it insists", async () => {
    home.weather(20, 26);
    start("09:00");
    await home.pass(30);
    for (let i = 0; i < 3; i++) {
      home.set("v1", "shutter_position", 0);
      await home.pass(50);
      expect(home.pos("v1")).toBe(0);
      await home.pass(20);
      expect(home.pos("v1")).toBe(100);
    }
    home.set("v1", "shutter_position", 0);
    await home.pass(180);
    expect(home.pos("v1")).toBe(0);
    expect(home.pos("v2")).toBe(100);
  });
  it("takes the ventilation mode for the rain, and its time for airing", async () => {
    start("08:59");
    await home.pass(8);
    home.set("v1", "shutter_position", 10);
    await home.pass(20);
    expect(home.logs.join()).toContain("v1 s'est refermé seul");
    await home.pass(120);
    expect(home.orders.filter((o) => o.id === "v1")).toHaveLength(1);
  });
  it("counts the ventilation mode even when it reads 0", async () => {
    start("08:59");
    await home.pass(8);
    home.set("v1", "shutter_position", 0);
    await home.pass(180);
    expect(home.orders.filter((o) => o.id === "v1")).toHaveLength(1);
  });
  it("never airs twice a day when closed by hand", async () => {
    start("08:59");
    await home.pass(5);
    home.user("v1", 0);
    await home.pass(12 * 60);
    expect(home.orders.filter((o) => o.id === "v1")).toHaveLength(1);
    await home.pass(13 * 60);
    expect(home.orders.filter((o) => o.id === "v1")).toHaveLength(3);
  });
  it("leaves the airing to a window held by the rain", async () => {
    home.obeys = false;
    start("08:59");
    await home.pass(30);
    expect(home.logs.join()).toContain("v1 ne s'ouvre pas");
    const sent = home.orders.length;
    await home.pass(15 * 60);
    expect(home.orders).toHaveLength(sent);
    expect(home.logs.join()).not.toContain("Pas d'aération");
  });
  it("still airs after a cooling stopped by hand earlier", async () => {
    home.weather(20, 26);
    start("08:00");
    await home.pass(5);
    home.user("v1", 0);
    home.weather(20, 20);
    await home.pass(50);
    expect(home.pos("v1")).toBe(0);
    await home.pass(10);
    expect(home.pos("v1")).toBe(100);
  });
  it("leaves a window somebody opened, and counts its time", async () => {
    home.set("v1", "shutter_position", 40);
    start("08:00");
    await home.pass(120);
    expect(home.orders.some((o) => o.id === "v1")).toBe(false);
  });
  it("closes when a temperature stops answering, and keeps asking a window that refuses", async () => {
    home.weather(20, 26);
    start("22:00");
    await home.pass(20);
    home.obeys = false;
    home.dead.add("out");
    await home.pass(150);
    expect(home.logs.join()).toContain("n'a pas atteint 0 %");
    home.obeys = true;
    await home.pass(61);
    expect(home.pos("v1")).toBe(0);
  });
});

describe("calendar profile", () => {
  it("puts everything back on Vacances, stays still, and resumes on Travail", async () => {
    home.weather(20, 26, 900);
    start("12:00");
    await home.pass(20);
    expect([home.pos("s1"), home.pos("v1")]).toEqual([20, 100]);
    home.profile("Vacances");
    await home.pass(5);
    expect([home.pos("s1"), home.pos("v1")]).toEqual([100, 0]);
    const sent = home.orders.length;
    await home.pass(3 * 24 * 60);
    expect(home.orders).toHaveLength(sent);
    expect(home.logs.join()).not.toContain("Pas d'aération");
    home.profile("Travail");
    await home.pass(15);
    expect([home.pos("s1"), home.pos("v1")]).toEqual([20, 100]);
  });
  it("remembers the hold across a restart", async () => {
    home.weather(20, 26, 900);
    start("12:00");
    home.profile("Vacances");
    await home.pass(5);
    run!.stop("restart");
    const sent = home.orders.length;
    run = recipe.createInstance(params(), home.ctx());
    await home.pass(60);
    expect(home.orders).toHaveLength(sent);
  });
  it("puts everything back when it is switched off, not when Sowel restarts", async () => {
    home.weather(20, 26, 900);
    start("12:00");
    await home.pass(20);
    run!.stop("shutdown");
    await home.pass(1);
    expect(home.pos("v1")).toBe(100);
    run = recipe.createInstance(params(), home.ctx());
    await home.pass(2);
    run.stop("disable");
    await home.pass(1);
    expect([home.pos("s1"), home.pos("v1")]).toEqual([100, 0]);
  });
});

describe("form", () => {
  it.each([
    [{ south: ["s1"], north: ["s1"] }, "two lists"],
    [{ windows: ["s1"], south: [], north: [] }, "not a window"],
    [{ solarMeter: "" }, "No south shutter reports"],
    [{ coolStop: 30 }, "coolStop"],
    [{ indoorSensor: "pv" }, "indoor temperature"],
    [{ ventTime: "23:40" }, "too late"],
  ])("refuses %j", (extra, message) => {
    expect(() => recipe.validate(params(extra), home.ctx())).toThrow(message);
  });
  it("is fully translated", () => {
    for (const s of recipe.slots) {
      expect(FR.slots?.[s.id]?.name).toBeTruthy();
      if (s.group) expect(FR.groups?.[s.group]).toBeTruthy();
    }
  });
});
