import type { ActorRecord, ObjectRecord, Transform } from "./level.ts";
import { visitProperties, type Property, type RecordReference, type ValueVisitor } from "./properties.ts";
import type { EntityRecord } from "./records.ts";
import { renumberObjects, visitReferences, type ReferenceVisitor, type Site } from "./references.ts";
import { marksFor, recordAt, recordKey, type Save } from "./save.ts";

/**
 * Adding and removing actors. An actor in a save is a set of objects (itself, its components), a line in the list of actors,
 * and the records of its entity. The objects with data come before the others that the save only names, so adding or removing
 * some moves the numbers of those after them.
 */

export interface ActorParts {
  actor: number;
  objects: number[];
  records: RecordReference[];
}

export function partsOf(save: Save, actor: number): ActorParts {
  const objects = save.withParts(actor).sort((a, b) => a - b);
  const entity = save.entityOf(actor);
  if (entity === undefined) {
    return { actor, objects, records: [] };
  }
  const record = save.record(entity);
  return { actor, objects, records: [entity, ...record.components!].map((reference) => ({ ...reference })) };
}

/** Where the save refers to each object and each record. */
export interface Inbound {
  objects: Map<number, Site[]>;
  records: Map<string, Site[]>;
}

export function findInbound(save: Save): Inbound {
  const inbound: Inbound = { objects: new Map(), records: new Map() };
  const add = <K>(sites: Map<K, Site[]>, key: K, site: Site) => {
    const known = sites.get(key);
    if (known === undefined) {
      sites.set(key, [site]);
    } else {
      known.push(site);
    }
  };
  const visitor: ReferenceVisitor = {
    object: ({ object }, site) => add(inbound.objects, object, site),
    record: (reference, site) => add(inbound.records, recordKey(reference), site),
    // Adding and removing stop at something unread by themselves.
    unread: () => {},
  };
  visitReferences(save, visitor);
  return inbound;
}

const NO_PLACEMENT = 4294967295n;
const OWN_IDENTITY = /SuppressionID$|NetLookupID$|OwnerPlayerID$/i;

/** Whether the actor carries an identity that no other may have, such as that of a thing the world was made with. */
export function hasOwnIdentity(save: Save, parts: ActorParts): boolean {
  return parts.objects.filter((object) => save.hasProperties(object)).some((object) => save.properties(object).some(({ name, struct, value }) => {
    if (name === "ProceduralPlacementSaveID") {
      return value !== NO_PLACEMENT;
    }
    if (struct === "Guid") {
      return value !== null && typeof value === "object" && "raw" in value && value.raw.some((byte) => byte !== 0);
    }
    return OWN_IDENTITY.test(name) && value !== 0 && value !== "" && value !== "None";
  }));
}

/**
 * What ties the actor to the rest of the save, besides the slot it sits in and the component it is attached to: anything
 * else that refers to it, and anything of the world that it refers to. An actor without ties can be copied and removed.
 */
export function tiesOf(save: Save, parts: ActorParts, inbound = findInbound(save)): string[] {
  const own = new Set(parts.objects);
  const ownRecords = new Set(parts.records.map(recordKey));
  const ties = new Set<string>();
  const line = save.actors.get(parts.actor)!;
  if (line.children.length > 0) {
    ties.add("has other actors built into it");
  }
  const outward: ValueVisitor = {
    object: ({ object }) => {
      if (!own.has(object) && save.actorOf(object) >= 0) {
        ties.add(`is connected to ${save.nameOf(save.actorOf(object))}`);
      }
    },
    record: (reference) => {
      if (reference.index >= 0 && !ownRecords.has(recordKey(reference))) {
        ties.add("is part of a network, such as power");
      }
    },
  };
  for (const object of parts.objects) {
    if (save.hasProperties(object)) {
      visitProperties(save.properties(object), outward);
    }
    if (save.hasSlots(object) && save.slots(object).slots.some((slot) => slot.items.length > 0)) {
      ties.add("holds something itself");
    }
  }
  for (const reference of parts.records) {
    const record = save.record(reference);
    visitProperties(record.properties, outward);
    if ((record.children?.length ?? 0) > 0) {
      ties.add("has other actors attached to it");
    }
  }
  const inside = (site: Site) => own.has(site.from) || (site.record !== undefined && ownRecords.has(recordKey(site.record)));
  for (const object of parts.objects) {
    for (const site of inbound.objects.get(object) ?? []) {
      if (!inside(site) && site.how !== "slot") {
        ties.add(site.from < 0 ? "is the player" : `is referred to by ${save.kind(site.from)}`);
      }
    }
  }
  for (const site of parts.records.flatMap((reference) => inbound.records.get(recordKey(reference)) ?? [])) {
    if (!inside(site)) {
      ties.add(`is referred to by ${save.kind(site.from)}`);
    }
  }
  return [...ties];
}

function copyReference(reference: RecordReference): RecordReference {
  return { ...reference };
}

/** Takes the next free place in a container and puts the record there, the way the container hands out places itself. */
function addRecord(save: Save, like: RecordReference, record: EntityRecord): RecordReference {
  const container = save.container(like.container);
  const marks = marksFor(container.records.length, container.places[like.index]!.marks);
  const serial = container.nextSerial;
  let index = container.firstFree;
  if (index === -1) {
    index = container.places.length;
    container.places.push({ marks, serial });
  } else {
    const place = container.places[index]!;
    container.firstFree = place.serial;
    place.marks = marks;
    place.serial = serial;
  }
  container.nextSerial = serial - 1;
  record.self = { index, serial, container: like.container };
  container.records.push(record);
  return record.self;
}

function removeRecord(save: Save, reference: RecordReference): void {
  const container = save.container(reference.container);
  const place = container.places[reference.index]!;
  const at = recordAt(place.marks);
  const last = container.records.pop()!;
  if (last.self.index !== reference.index) {
    container.records[at] = last;
    const moved = container.places[last.self.index]!;
    moved.marks = marksFor(at, moved.marks);
  }
  place.marks = -1;
  place.serial = container.firstFree;
  container.firstFree = reference.index;
}

/** Copies properties so that changing a reference in the copy leaves the first one alone. */
function structuredCloneOfProperties(properties: Property[]): Property[] {
  const clone = <T>(value: T): T => {
    if (value === null || typeof value !== "object" || Buffer.isBuffer(value)) {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(clone) as T;
    }
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, clone(entry)])) as T;
  };
  return clone(properties);
}

/** A name no actor of the save has. The game counts these numbers down, so the next is one below the lowest in use. */
function unusedName(save: Save, like: string): string {
  let lowest = 2147483647;
  for (const name of save.level.names.names) {
    const number = /_(2\d{9})$/.exec(name);
    if (number !== null) {
      lowest = Math.min(lowest, Number(number[1]));
    }
  }
  return `${like.replace(/_\d+$/, "")}_${lowest - 1}`;
}

/** Adds a copy of an actor that has no ties and no identity of its own, at another place. The copy is in no slot yet. */
export function addCopy(save: Save, parts: ActorParts, transform: Transform): number {
  const { level } = save;
  const line = save.actors.get(parts.actor)!;
  const place = level.actors.indexOf(line);
  if (!level.roots.includes(place)) {
    throw new Error(`${save.nameOf(parts.actor)} is built into another actor`);
  }
  const kept = parts.objects.filter((object) => object < level.firstImport);
  const named = parts.objects.filter((object) => object >= level.firstImport);
  const firstImport = level.firstImport;
  renumberObjects(save, (object) => object >= firstImport ? object + kept.length : object);
  save.store();

  const oldNumber = (object: number) => object >= firstImport ? object + kept.length : object;
  const newNumbers = new Map<number, number>();
  kept.forEach((object, at) => newNumbers.set(object, firstImport + at));
  named.forEach((object, at) => newNumbers.set(oldNumber(object), level.objects.length + kept.length + at));
  const numberFor = (object: number) => newNumbers.get(object) ?? object;
  const copyObject = (record: ObjectRecord): ObjectRecord => ({ ...record, outer: numberFor(record.outer) });
  const keptCopies = kept.map((object) => copyObject(level.objects[object]!));
  // The named objects have moved up by as many places as the copies will take, but only once those are in.
  const namedCopies = named.map((object) => copyObject(level.objects[object]!));
  level.objects.splice(firstImport, 0, ...keptCopies);
  level.objects.push(...namedCopies);
  level.firstImport = firstImport + kept.length;
  save.listsChanged();

  const actor = numberFor(parts.actor);
  level.objects[actor]!.name = level.names.number(unusedName(save, level.names.name(level.objects[actor]!.name)));

  const oldRecords = parts.records.map((reference) => ({ ...reference, container: oldNumber(reference.container) }));
  const newRecords = new Map<string, RecordReference>();
  const copies = oldRecords.map((reference) => {
    const record = save.record(reference);
    const copy: EntityRecord = { ...record, properties: structuredCloneOfProperties(record.properties) };
    newRecords.set(recordKey(reference), addRecord(save, reference, copy));
    return copy;
  });
  const swap = (reference: RecordReference) => {
    const found = newRecords.get(recordKey(reference));
    if (found !== undefined) {
      Object.assign(reference, found);
    }
  };
  const swapAll: ValueVisitor = {
    object: (reference) => { reference.object = numberFor(reference.object); },
    record: swap,
  };
  for (const copy of copies) {
    visitProperties(copy.properties, swapAll);
    copy.owner = copyReference(copy.owner);
    swap(copy.owner);
    if (copy.components !== undefined) {
      copy.components = copy.components.map(copyReference);
      copy.components.forEach(swap);
      copy.root = copyReference(copy.root!);
      swap(copy.root);
      copy.children = copy.children!.map(copyReference);
      copy.children.forEach(swap);
    }
  }
  for (const object of [...newNumbers.values()]) {
    if (save.hasProperties(object)) {
      visitProperties(save.properties(object), swapAll);
    }
    if (save.hasSlots(object)) {
      save.slots(object).attachedTo = -1;
    }
  }
  const copiedLine: ActorRecord = {
    object: actor,
    children: [],
    components: line.components.map((component) => ({ name: component.name, index: numberFor(component.index) })),
    transform,
  };
  level.actors.push(copiedLine);
  level.roots.push(level.actors.length - 1);
  save.listsChanged();
  placeEntity(save, actor, transform);
  return actor;
}

/** Writes the actor's place into its entity's own copy of it. */
export function placeEntity(save: Save, actor: number, transform: Transform): void {
  const entity = save.entityOf(actor);
  if (entity === undefined) {
    return;
  }
  const record = save.record(entity);
  if (record.owner.index < 0) {
    return;
  }
  const world = save.record(record.owner).properties.find((candidate) => candidate.name === "WorldTransform")?.value;
  if (world === undefined || world === null || typeof world !== "object" || !("properties" in world)) {
    throw new Error(`the entity of ${save.nameOf(actor)} keeps its place in a form this program doesn't know`);
  }
  for (const property of world.properties) {
    if (property.value === null || typeof property.value !== "object" || !("numbers" in property.value)) {
      throw new Error(`the entity of ${save.nameOf(actor)} keeps its place in a form this program doesn't know`);
    }
    if (property.name === "Rotation") {
      property.value.numbers = [...transform.rotation];
    } else if (property.name === "TranslationAndScale") {
      property.value.numbers = [...transform.position, property.value.numbers[3]!];
    }
  }
}

/** Removes an actor that has no ties and is in no slot any more. */
export function removeActor(save: Save, parts: ActorParts): void {
  const { level } = save;
  for (const reference of parts.records) {
    removeRecord(save, reference);
  }
  const line = save.actors.get(parts.actor)!;
  const place = level.actors.indexOf(line);
  level.actors.splice(place, 1);
  const moved = (at: number) => at > place ? at - 1 : at;
  level.roots = level.roots.filter((root) => root !== place).map(moved);
  for (const actor of level.actors) {
    for (const child of actor.children) {
      child.index = moved(child.index);
    }
  }
  for (const player of save.content.players) {
    player.controller = moved(player.controller);
  }
  const gone = parts.objects;
  const numberAfter = new Map<number, number>();
  let below = 0;
  for (let object = 0; object < level.objects.length; object++) {
    if (gone[below] === object) {
      below++;
    } else {
      numberAfter.set(object, object - below);
    }
  }
  // The removed objects still refer to one another here, and go in the same step.
  const removed = new Set(gone);
  renumberObjects(save, (object) => removed.has(object) ? object : numberAfter.get(object)!);
  save.store();
  level.firstImport -= gone.filter((object) => object < level.firstImport).length;
  level.objects = level.objects.filter((_, object) => !removed.has(object));
  save.listsChanged();
}
