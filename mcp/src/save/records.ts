import { ByteReader, ByteWriter } from "./binary.ts";
import type { NameTable } from "./level.ts";
import { readProperties, readRecordReference, writeProperties, writeRecordReference, type Property, type RecordReference } from "./properties.ts";

/**
 * The game's entity system keeps its data in container objects, one for the entities and one for each kind of component.
 * A container is a table of places, then the records that are in use. A record is referred to by its place and by the
 * serial it was given there, so a reference to a record that is gone doesn't match the one that took its place.
 */

export interface Place {
  /** Which record is here, with marks in its top bits; or -1 for a free place. */
  marks: number;
  /** The record's serial; or, in a free place, the next free one. */
  serial: number;
}

export interface EntityRecord {
  self: RecordReference;
  properties: Property[];
  /** For an entity, the entity it is attached to; for a component, the entity it belongs to. */
  owner: RecordReference;
  /** An entity's components. */
  components?: RecordReference[];
  /** What an entity has after its components. */
  root?: RecordReference;
  children?: RecordReference[];
}

export interface RecordContainer {
  nextSerial: number;
  firstFree: number;
  places: Place[];
  spare: number;
  records: EntityRecord[];
}

const REFERENCE_SIZE = 12;

export function isRecordContainer(type: string): boolean {
  return type.startsWith("/Script/Astro.") && type.endsWith("Container");
}

export function holdsEntities(type: string): boolean {
  return type === "/Script/Astro.AstroEntityContainer";
}

function readReferences(reader: ByteReader): RecordReference[] {
  return Array.from({ length: reader.count(REFERENCE_SIZE) }, () => readRecordReference(reader));
}

function writeReferences(writer: ByteWriter, references: RecordReference[]): void {
  writer.i32(references.length);
  for (const reference of references) {
    writeRecordReference(writer, reference);
  }
}

export function readContainer(data: Buffer, names: NameTable, type: string): RecordContainer {
  const reader = new ByteReader(data);
  const entities = holdsEntities(type);
  const nextSerial = reader.i32();
  const firstFree = reader.i32();
  const places = Array.from({ length: reader.count(8) }, () => ({ marks: reader.i32(), serial: reader.i32() }));
  const spare = reader.i32();
  const records = Array.from({ length: reader.count(REFERENCE_SIZE * 2) }, () => {
    const self = readRecordReference(reader);
    const properties = readProperties(reader, names);
    const owner = readRecordReference(reader);
    if (!entities) {
      return { self, properties, owner };
    }
    return { self, properties, owner, components: readReferences(reader), root: readRecordReference(reader), children: readReferences(reader) };
  });
  const container = { nextSerial, firstFree, places, spare, records };
  if (reader.left !== 0 || !writeContainer(container, names).equals(data)) {
    throw new Error(`the records of ${type} don't give its own bytes back`);
  }
  return container;
}

export function writeContainer(container: RecordContainer, names: NameTable): Buffer {
  const writer = new ByteWriter(64 * 1024);
  writer.i32(container.nextSerial);
  writer.i32(container.firstFree);
  writer.i32(container.places.length);
  for (const place of container.places) {
    writer.i32(place.marks);
    writer.i32(place.serial);
  }
  writer.i32(container.spare);
  writer.i32(container.records.length);
  for (const record of container.records) {
    writeRecordReference(writer, record.self);
    writeProperties(writer, names, record.properties);
    writeRecordReference(writer, record.owner);
    if (record.components !== undefined) {
      writeReferences(writer, record.components);
      writeRecordReference(writer, record.root!);
      writeReferences(writer, record.children!);
    }
  }
  return writer.done();
}
