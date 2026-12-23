import { placeEntity } from "../save/actors.ts";
import { itemsOf, property, visitProperties } from "../save/properties.ts";
import type { Save } from "../save/save.ts";
import { actorLabel, type EditResult } from "./change.ts";
import { Refusal } from "../refusal.ts";
import { recordLabel } from "../save/compare.ts";
import { distance, placedIn, size, turnBetween, turnedFurther, within } from "./turn.ts";

/** The game's class names for the planets, and the names players know them by. */
const PLANETS: Record<string, string> = {
  T2_Planet_Terran: "Sylva",
  T2_Planet_TerranMoon: "Desolo",
  T2_Planet_Arid: "Calidor",
  T2_Planet_Exotic: "Vesania",
  T2_Planet_ExoticMoon: "Novus",
  T2_Planet_Tundra: "Glacio",
  T2_Planet_Radiated: "Atrox",
};

const TETHER_POST = "TetherPost";
const HOSE = "SedimentHose";

/** How far above the post the player is put, in centimetres: clear of it, and a fall that does no harm. */
const ABOVE_POST = 250;

export interface Planet {
  name: string;
  center: number[];
}

export function planetsOf(save: Save): Planet[] {
  const planets: Planet[] = [];
  for (const actor of save.level.actors) {
    const name = PLANETS[save.kind(actor.object)];
    if (name !== undefined) {
      planets.push({ name, center: actor.transform.position });
    }
  }
  if (planets.length === 0) {
    throw new Error("the save has none of the planets this program knows");
  }
  return planets;
}

export function planetAt(planets: Planet[], position: number[]): Planet {
  return planets.reduce((near, planet) => distance(planet.center, position) < distance(near.center, position) ? planet : near);
}

export function pawnOf(save: Save): number {
  const [player] = save.content.players;
  if (player === undefined || !save.actors.has(player.pawn)) {
    throw new Error("the save has no player with a place in the world");
  }
  return player.pawn;
}

/** What the player sits in, if anything. */
export function seatOf(save: Save): string | undefined {
  const pawn = pawnOf(save);
  const attachedTo = save.parts(pawn).filter((part) => save.hasSlots(part)).map((part) => save.slots(part).attachedTo).find((object) => object >= 0);
  return attachedTo === undefined ? undefined : save.nameOf(save.actorOf(attachedTo));
}

function onTether(save: Save): boolean {
  const tether = save.parts(pawnOf(save)).find((part) => save.object(part).type.endsWith("TetherAttachComponent"));
  if (tether === undefined) {
    return false;
  }
  const properties = save.properties(tether);
  return ["VampireAttachments", "ConnectedTetherPosts"].some((name) => itemsOf(property(properties, name).value).length > 0);
}

/** The actor and everything it carries: what is built into it, and what sits in its slots. */
export function carriedBy(save: Save, actor: number, found = new Set<number>()): Set<number> {
  if (found.has(actor)) {
    return found;
  }
  found.add(actor);
  for (const child of save.actors.get(actor)!.children) {
    carriedBy(save, save.level.actors[child.index]!.object, found);
  }
  for (const part of save.parts(actor).filter((object) => save.hasSlots(object))) {
    for (const item of save.slots(part).slots.flatMap((slot) => slot.items)) {
      carriedBy(save, item.object, found);
    }
  }
  return found;
}

/**
 * What goes where the player goes: all they carry, their controller, which the game keeps at their place, and the hose
 * between the backpack and the terrain tool, which is in no slot.
 */
function movesWithPlayer(save: Save): Set<number> {
  const moving = carriedBy(save, pawnOf(save));
  const carried = new Set([...moving].flatMap((actor) => save.withParts(actor)));
  for (const { object: actor } of save.level.actors.filter((line) => save.kind(line.object) === HOSE)) {
    let isTheirs = false;
    for (const part of save.withParts(actor).filter((object) => save.hasProperties(object))) {
      visitProperties(save.properties(part), { object: ({ object }) => { isTheirs ||= carried.has(object); } });
    }
    if (isTheirs) {
      moving.add(actor);
    }
  }
  moving.add(save.level.actors[save.content.players[0]!.controller]!.object);
  return moving;
}

export interface TetherPost {
  post: string;
  planet: string;
  metersAway: number;
}

export function tetherPosts(save: Save): TetherPost[] {
  const planets = planetsOf(save);
  const from = save.actors.get(pawnOf(save))!.transform.position;
  return save.level.actors
    .filter((actor) => save.kind(actor.object) === TETHER_POST)
    .map((actor) => ({
      post: save.nameOf(actor.object),
      planet: planetAt(planets, actor.transform.position).name,
      metersAway: Math.round(distance(actor.transform.position, from) / 100),
    }))
    .sort((a, b) => a.metersAway - b.metersAway);
}

export interface PlayerPlace {
  planet: string;
  position: number[];
  metersFromCenter: number;
  seat: string | null;
  onTether: boolean;
}

export function readPlayer(save: Save): PlayerPlace {
  const { position } = save.actors.get(pawnOf(save))!.transform;
  const planet = planetAt(planetsOf(save), position);
  return {
    planet: planet.name,
    position,
    metersFromCenter: Math.round(distance(position, planet.center) / 100),
    seat: seatOf(save) ?? null,
    onTether: onTether(save),
  };
}

/** Puts the player, with all they carry, above one of the tether posts of the planet they are on. */
export function movePlayer(save: Save, post: string): EditResult {
  const target = save.level.actors.find((actor) => save.nameOf(actor.object) === post && save.kind(actor.object) === TETHER_POST);
  if (target === undefined) {
    throw new Refusal(`the save has no tether post ${post}`);
  }
  const seat = seatOf(save);
  if (seat !== undefined) {
    throw new Refusal(`the player sits in ${seat}: get up in the game and save first`);
  }
  if (onTether(save)) {
    throw new Refusal("the player is on a tether, which ties them into the oxygen and power around it: walk off it in the game and save first");
  }
  const pawn = pawnOf(save);
  const planets = planetsOf(save);
  const before = structuredClone(save.actors.get(pawn)!.transform);
  const planet = planetAt(planets, before.position);
  const there = planetAt(planets, target.transform.position);
  if (planet.name !== there.name) {
    throw new Refusal(`${post} is on ${there.name} and the player is on ${planet.name}: the save ties a player to their planet in more places than their position`);
  }
  const out = target.transform.position.map((value, axis) => value - planet.center[axis]!);
  const up = before.position.map((value, axis) => value - planet.center[axis]!);
  const after = {
    rotation: turnedFurther(before.rotation, turnBetween(up, out)),
    position: out.map((value, axis) => planet.center[axis]! + value * (1 + ABOVE_POST / size(out))),
  };
  const touched: string[] = [];
  for (const actor of movesWithPlayer(save)) {
    const line = save.actors.get(actor)!;
    line.transform = placedIn(after, within(before, line.transform), line.transform.scale);
    placeEntity(save, actor, line.transform);
    touched.push(actorLabel(save, actor));
    const entity = save.entityOf(actor);
    if (entity !== undefined && save.record(entity).owner.index >= 0) {
      touched.push(recordLabel(save, save.record(entity).owner));
    }
  }
  const place = (position: number[]) => position.map((value) => Math.round(value)).join(", ");
  return { changes: [{ what: `the player's place on ${planet.name}`, from: place(before.position), to: place(after.position) }], touched };
}

