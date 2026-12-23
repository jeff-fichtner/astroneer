import { assetOf, itemsOf, objectOf, optionalValue, property } from "../save/properties.ts";
import { shortName, type Save } from "../save/save.ts";
import { planetAt, planetsOf } from "./player.ts";
import { researchRecord } from "./research.ts";

export interface Gateways {
  planet: string;
  engineOn: boolean;
  /** The planet's gateway chambers this save knows of: the game adds one when its surroundings are first loaded. */
  chambersKnown: number;
  chambersOn: number;
}

export function readGateways(save: Save): { planets: Gateways[]; satelliteOn: boolean } {
  const planets = planetsOf(save);
  const found = new Map(planets.map((planet) => [planet.name, { planet: planet.name, engineOn: false, chambersKnown: 0, chambersOn: 0 }]));
  for (const record of save.containerOf("GateObjectComponentContainer").records) {
    if (record.owner.index < 0) {
      continue;
    }
    const actor = objectOf(optionalValue(save.record(record.owner).properties, "ViewActor"));
    const line = save.actors.get(actor);
    if (line === undefined) {
      continue;
    }
    const gateways = found.get(planetAt(planets, line.transform.position).name)!;
    const on = property(record.properties, "bIsActivated").value === true;
    if (property(record.properties, "Type").value === "EGateObjectType::Engine") {
      gateways.engineOn = on;
    } else if (property(record.properties, "Type").value === "EGateObjectType::Chamber") {
      gateways.chambersKnown++;
      gateways.chambersOn += on ? 1 : 0;
    }
  }
  const state = save.objects.findIndex((record) => record.outer === -1 && record.type.endsWith("GameState_Instance_C"));
  const shared = property(save.properties(state), "ReplicationData").value;
  if (shared === null || typeof shared !== "object" || !("properties" in shared)) {
    throw new Error("the save's game state doesn't tell about the gateways");
  }
  return { planets: [...found.values()], satelliteOn: property(shared.properties, "bStationActivated").value === true };
}

/** Where the game keeps the classes of what players make and put down. Ore, plants, wrecks and research finds are elsewhere. */
const MADE_THINGS = /^\/Game\/(Components_(Small|Medium|Large|XL|Terrain)|Slots\/Pads|Vehicles|Items\/(DeployableLandingPad|Oxygenator|Canisters))\/|^\/Game\/Items\/Repackager\/Repackager\./;

/** Presents and pieces of holiday events, which the game keeps among the small components. */
const EVENT_THINGS = /^\/Game\/Components_Small\/HolidayLTE/;

function isMade(type: string): boolean {
  return MADE_THINGS.test(type) && !EVENT_THINGS.test(type);
}

export interface Machine {
  machine: string;
  kind: string;
  planet: string;
  position: number[];
  /** What it sits in or on, or null when it stands by itself. */
  on: string | null;
}

/** What has been made and stands in the world: everything of the game's catalog, by itself or on another such thing. */
export function readMachines(save: Save): Machine[] {
  const planets = planetsOf(save);
  const known = new Set(itemsOf(property(researchRecord(save).properties, "KnownItemTypes").value).map(assetOf));
  const holders = new Map<number, number>();
  save.objects.forEach((_, index) => {
    if (save.hasSlots(index)) {
      for (const item of save.slots(index).slots.flatMap((slot) => slot.items)) {
        holders.set(item.object, save.actorOf(index));
      }
    }
  });
  const machines: Machine[] = [];
  for (const actor of save.level.actors) {
    const holder = holders.get(actor.object);
    if (!isMade(save.object(actor.object).type) || (holder !== undefined && !isMade(save.object(holder).type))) {
      continue;
    }
    const item = save.parts(actor.object).filter((part) => save.hasProperties(part))
      .map((part) => assetOf(optionalValue(save.properties(part), "ItemType"))).find((path) => path !== null);
    if (item === undefined || !known.has(item)) {
      continue;
    }
    machines.push({
      machine: save.nameOf(actor.object),
      kind: shortName(item!),
      planet: planetAt(planets, actor.transform.position).name,
      position: actor.transform.position.map(Math.round),
      on: holder === undefined ? null : save.nameOf(holder),
    });
  }
  return machines;
}

