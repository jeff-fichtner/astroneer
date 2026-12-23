import { readContent, writeContent, type ActorRecord, type Chunk, type ObjectRecord, type SaveContent } from "./level.ts";
import { pack, unpack } from "./packed.ts";
import { objectOf, optionalValue, property, readObjectData, writeObjectData, type ObjectData, type Property, type RecordReference } from "./properties.ts";
import { isRecordContainer, readContainer, writeContainer, type EntityRecord, type RecordContainer } from "./records.ts";
import { isSlotsComponent, readSlots, writeSlots, type SlotsData } from "./slots.ts";

/** The last part of a class or asset path, as people know it: "ResourceNugget8" for ".../ResourceNugget8.ResourceNugget8_C". */
export function shortName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("."), path.lastIndexOf("/"), path.lastIndexOf(":")) + 1).replace(/_C$/, "");
}

export function recordKey(reference: RecordReference): string {
  return `${reference.container}:${reference.index}:${reference.serial}`;
}

/**
 * A save opened for reading and changing. Parts are read into values when they are asked for, and each part proves then
 * that it gives its own bytes back. Everything else stays the bytes it was.
 */
export class Save {
  readonly content: SaveContent;
  private data = new Map<number, ObjectData>();
  private slotted = new Map<number, SlotsData>();
  private containers = new Map<number, RecordContainer>();
  private actorsByObject: Map<number, ActorRecord> | undefined;
  private childrenByObject: Map<number, number[]> | undefined;

  private constructor(content: SaveContent) {
    this.content = content;
  }

  /** Reads a packed save, and refuses one that this program wouldn't write back as it is. */
  static open(file: Buffer): Save {
    const { content } = unpack(file);
    const read = readContent(content);
    if (!writeContent(read).equals(content)) {
      throw new Error("the save, written back unchanged, isn't the same: it holds something this reader does not know");
    }
    return new Save(read);
  }

  get level(): Chunk {
    return this.content.level;
  }

  get objects(): ObjectRecord[] {
    return this.content.level.objects;
  }

  object(index: number): ObjectRecord {
    const record = this.objects[index];
    if (record === undefined) {
      throw new RangeError(`the save has no object number ${index}`);
    }
    return record;
  }

  /** An object's short class name. */
  kind(index: number): string {
    return shortName(this.object(index).type);
  }

  /** The object's own name, which is unique among the actors of a save. */
  nameOf(index: number): string {
    return this.level.names.name(this.object(index).name);
  }

  hasProperties(index: number): boolean {
    const record = this.object(index);
    return record.data.length > 0 && !isRecordContainer(record.type);
  }

  properties(index: number): Property[] {
    let read = this.data.get(index);
    if (read === undefined) {
      read = readObjectData(this.object(index).data, this.level.names);
      this.data.set(index, read);
    }
    return read.properties;
  }

  /** What follows an object's properties in its data. */
  rest(index: number): Buffer {
    this.properties(index);
    return this.data.get(index)!.rest;
  }

  setRest(index: number, rest: Buffer): void {
    this.properties(index);
    this.data.get(index)!.rest = rest;
  }

  hasSlots(index: number): boolean {
    const record = this.object(index);
    return isSlotsComponent(record.type) && record.custom.length > 0;
  }

  slots(index: number): SlotsData {
    let read = this.slotted.get(index);
    if (read === undefined) {
      read = readSlots(this.object(index).custom, this.level.names);
      this.slotted.set(index, read);
    }
    return read;
  }

  isContainer(index: number): boolean {
    return isRecordContainer(this.object(index).type);
  }

  container(index: number): RecordContainer {
    let read = this.containers.get(index);
    if (read === undefined) {
      const record = this.object(index);
      if (!isRecordContainer(record.type)) {
        throw new Error(`${shortName(record.type)} is not a container of records`);
      }
      read = readContainer(record.data, this.level.names, record.type);
      this.containers.set(index, read);
    }
    return read;
  }

  /** The container of that kind, by its short class name. */
  containerOf(kind: string): RecordContainer {
    return this.container(this.only(`/Script/Astro.${kind}`));
  }

  record(reference: RecordReference): EntityRecord {
    const container = this.container(reference.container);
    const place = container.places[reference.index];
    const record = place === undefined || place.marks === -1 ? undefined : container.records[recordAt(place.marks)];
    if (record === undefined || record.self.serial !== reference.serial) {
      throw new Error(`the save has no record ${recordKey(reference)}`);
    }
    return record;
  }

  /** The one object of that class. */
  only(type: string): number {
    const index = this.objects.findIndex((record) => record.type === type);
    if (index < 0) {
      throw new Error(`the save has no ${shortName(type)}`);
    }
    return index;
  }

  get actors(): Map<number, ActorRecord> {
    this.actorsByObject ??= new Map(this.level.actors.map((actor) => [actor.object, actor]));
    return this.actorsByObject;
  }

  /** The actor an object belongs to: itself, or the nearest one it is part of; -1 when there is none. */
  actorOf(index: number): number {
    let at = index;
    while (at >= 0 && !this.actors.has(at)) {
      at = this.object(at).outer;
    }
    return at;
  }

  /** The objects that belong directly to this one. */
  parts(index: number): number[] {
    if (this.childrenByObject === undefined) {
      this.childrenByObject = new Map();
      this.objects.forEach((record, part) => {
        const known = this.childrenByObject!.get(record.outer);
        if (known === undefined) {
          this.childrenByObject!.set(record.outer, [part]);
        } else {
          known.push(part);
        }
      });
    }
    return this.childrenByObject.get(index) ?? [];
  }

  /** The object and everything that is part of it. */
  withParts(index: number): number[] {
    return [index, ...this.parts(index).flatMap((part) => this.withParts(part))];
  }

  /** The entity behind an actor, when it has one. */
  entityOf(actor: number): RecordReference | undefined {
    const link = objectOf(optionalValue(this.properties(actor), "EntityLinkComponent"));
    const candidates = link >= 0 ? [link] : this.parts(actor).filter((part) => this.object(part).type.endsWith("EntityLinkComponent"));
    if (candidates.length === 0) {
      return undefined;
    }
    const reference = property(this.properties(candidates[0]!), "EntityRef").value;
    if (reference === null || typeof reference !== "object" || !("record" in reference) || reference.record.index < 0) {
      return undefined;
    }
    return reference.record;
  }

  /** Forgets what was worked out from the lists of objects and actors, after either has changed. */
  listsChanged(): void {
    this.actorsByObject = undefined;
    this.childrenByObject = undefined;
  }

  /** Drops the values read from the objects and reads them again from their bytes, after their numbers have changed. */
  store(): void {
    for (const [index, read] of this.data) {
      this.object(index).data = writeObjectData(read, this.level.names);
    }
    for (const [index, read] of this.slotted) {
      this.object(index).custom = writeSlots(read, this.level.names);
    }
    for (const [index, read] of this.containers) {
      this.object(index).data = writeContainer(read, this.level.names);
    }
    this.data.clear();
    this.slotted.clear();
    this.containers.clear();
    this.listsChanged();
  }

  toFile(): Buffer {
    this.store();
    return pack(writeContent(this.content));
  }
}

const RECORD_BITS = 0x0fffffff;

/** Where a place's record is in the list of records. The bits above are marks the game puts on entities. */
export function recordAt(marks: number): number {
  return marks & RECORD_BITS;
}

export function marksFor(at: number, like: number): number {
  return at | (like & ~RECORD_BITS);
}
