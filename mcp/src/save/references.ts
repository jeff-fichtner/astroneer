import { visitProperties, type Property, type RecordReference, type ValueVisitor } from "./properties.ts";
import type { Save } from "./save.ts";
import { Refusal } from "../refusal.ts";

/** Kinds of value that are kept as bytes and are known to refer to nothing in the save. */
const PLAIN_STRUCTS = new Set(["Guid", "Color", "IntPoint", "IntVector", "GameplayTagContainer"]);

/** Kinds of object whose own bytes, after their properties, hold a name or plain numbers. */
const PLAIN_CUSTOM_DATA = new Set(["Astro_Gates_GameState_Instance", "StagingSkybox"]);

/** Holds the shape of the ground after its properties. Those bytes stay the same when objects get other numbers. */
const TERRAIN = "VoxelVolumeComponent";

const CONTROLLER = "PlayControllerInstance";
const PLAYER_STATE_AT = 4;

/** The player state that a player's controller refers to after its properties, or undefined for any other object. */
export function playerStateOf(save: Save, index: number): number | undefined {
  if (save.kind(index) !== CONTROLLER) {
    return undefined;
  }
  const rest = save.rest(index);
  if (rest.length !== PLAYER_STATE_AT + 4 || rest.readInt32LE(0) !== 0) {
    throw new Error("the player's controller has data of a form this program doesn't know");
  }
  return rest.readInt32LE(PLAYER_STATE_AT);
}

function setPlayerState(save: Save, index: number, state: number): void {
  const rest = Buffer.from(save.rest(index));
  rest.writeInt32LE(state, PLAYER_STATE_AT);
  save.setRest(index, rest);
}

function refersToNothing(property: Property): boolean {
  return property.type === "TextProperty" || (property.struct !== undefined && PLAIN_STRUCTS.has(property.struct));
}

/** Where a reference is: the object that holds it, what it is there, and the record it is in when the object is a container. */
export interface Site {
  from: number;
  how: string;
  record?: RecordReference;
}

export interface ReferenceVisitor {
  object(reference: { object: number }, site: Site): void;
  record?(reference: RecordReference, site: Site): void;
  /** Something that could hold a reference and can't be read. */
  unread(what: string): void;
}

/**
 * Visits every reference to an object that the save holds, and lets the visitor change it. What can't be read and could hold
 * a reference is told to the visitor too.
 */
export function visitReferences(save: Save, visitor: ReferenceVisitor): void {
  const { level } = save;
  const visitNumber = (value: number, site: Site, set: (value: number) => void) => {
    if (value < 0) {
      return;
    }
    const reference = { object: value };
    visitor.object(reference, site);
    if (reference.object !== value) {
      set(reference.object);
    }
  };
  const visitRecord = (reference: RecordReference, site: Site) => {
    if (reference.container < 0) {
      return;
    }
    visitor.record?.(reference, site);
    visitNumber(reference.container, { ...site, how: "container" }, (value) => { reference.container = value; });
  };
  save.objects.forEach((record, index) => {
    const valuesOf = (site: Site): ValueVisitor => ({
      object: (reference) => visitor.object(reference, site),
      record: (reference) => visitRecord(reference, site),
      raw: (_, property) => {
        if (!refersToNothing(property)) {
          visitor.unread(`a value of ${save.kind(index)} (${property.name})`);
        }
      },
    });
    visitNumber(record.outer, { from: index, how: "part of" }, (value) => { record.outer = value; });
    if (save.isContainer(index)) {
      for (const entry of save.container(index).records) {
        const site = (how: string): Site => ({ from: index, how, record: entry.self });
        visitRecord(entry.self, site("self"));
        visitProperties(entry.properties, valuesOf(site("property")));
        visitRecord(entry.owner, site("owner"));
        entry.components?.forEach((reference) => visitRecord(reference, site("component")));
        if (entry.root !== undefined) {
          visitRecord(entry.root, site("root"));
        }
        entry.children?.forEach((reference) => visitRecord(reference, site("child")));
      }
      return;
    }
    if (record.data.length > 0) {
      visitProperties(save.properties(index), valuesOf({ from: index, how: "property" }));
      const state = playerStateOf(save, index);
      if (state !== undefined) {
        visitNumber(state, { from: index, how: "property" }, (value) => setPlayerState(save, index, value));
      } else if (save.kind(index) !== TERRAIN && save.rest(index).some((byte) => byte !== 0)) {
        visitor.unread(`the data of ${save.kind(index)}`);
      }
    }
    if (save.hasSlots(index)) {
      const slots = save.slots(index);
      for (const slot of slots.slots) {
        for (const item of slot.items) {
          visitor.object(item, { from: index, how: "slot" });
        }
      }
      visitNumber(slots.attachedTo, { from: index, how: "attached to" }, (value) => { slots.attachedTo = value; });
    } else if (record.custom.length > 0 && !PLAIN_CUSTOM_DATA.has(save.kind(index))) {
      visitor.unread(`the data of ${save.kind(index)}`);
    }
  });
  for (const actor of level.actors) {
    const line = { from: actor.object, how: "actor" };
    visitNumber(actor.object, line, (value) => { actor.object = value; });
    for (const component of actor.components) {
      visitNumber(component.index, line, (value) => { component.index = value; });
    }
  }
  for (const player of save.content.players) {
    visitNumber(player.pawn, { from: -1, how: "player" }, (value) => { player.pawn = value; });
  }
}

/** Gives every object its new number, wherever the save refers to it. Something unread could refer to one, so it stops this. */
export function renumberObjects(save: Save, numberOf: (object: number) => number): void {
  visitReferences(save, {
    object: (reference) => {
      reference.object = numberOf(reference.object);
    },
    unread: (what) => {
      throw new Refusal(`this program can't read ${what}, so nothing can be added to or taken from this save`);
    },
  });
}
