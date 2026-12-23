import { visitProperties, type Property, type RecordReference, type ValueVisitor } from "./properties.ts";
import type { Save } from "./save.ts";

/** Kinds of value that are kept as bytes and are known to refer to nothing in the save. */
const PLAIN_STRUCTS = new Set(["Guid", "Color", "IntPoint", "IntVector", "GameplayTagContainer"]);

/** Kinds of object whose own bytes, after their properties, hold a name or plain numbers. */
const PLAIN_CUSTOM_DATA = new Set(["Astro_Gates_GameState_Instance", "StagingSkybox"]);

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
}

/**
 * Visits every reference to an object that the level holds, and lets the visitor change it. An unread value that could hold
 * a reference stops the visit: renumbering around it would break the save.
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
          throw new Error(`${save.kind(index)} has a value this program can't read (${property.name}), so nothing can be added to or taken from this save`);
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
      throw new Error(`${save.kind(index)} has data of its own that this program can't read, so nothing can be added to or taken from this save`);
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
    visitNumber(player.controller, { from: -1, how: "player" }, (value) => { player.controller = value; });
    visitNumber(player.pawn, { from: -1, how: "player" }, (value) => { player.pawn = value; });
  }
}

/** Gives every object its new number, wherever the save refers to it. */
export function renumberObjects(save: Save, numberOf: (object: number) => number): void {
  visitReferences(save, {
    object: (reference) => {
      reference.object = numberOf(reference.object);
    },
  });
}
