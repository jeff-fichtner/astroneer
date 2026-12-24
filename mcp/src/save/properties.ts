import { ByteReader, ByteWriter } from "./binary.ts";
import { readFloats, writeFloats, type NameTable } from "./level.ts";

/** Unreal's tagged properties, as this game keeps them: names are numbers into the chunk's table. */

/** A reference to an object in the save. */
export interface ObjectReference {
  object: number;
}

/** A reference to a class or asset of the game, by its path. The mark is the negative number the save puts before it. */
export interface AssetReference {
  asset: string;
  mark: number;
}

/** A reference to a record in one of the entity containers. */
export interface RecordReference {
  index: number;
  serial: number;
  container: number;
}

/** Bytes that are carried over as they are. */
export interface RawValue {
  raw: Buffer;
}

export type Reference = ObjectReference | AssetReference | null;

export type Scalar = number | bigint | boolean | string | Reference;

export interface StructValue {
  properties: Property[];
}

export interface NumbersValue {
  numbers: number[];
}

export interface RecordValue {
  record: RecordReference;
}

/** What is attached to an actor: the actor, and how the camera and the exit work while it is. */
export interface AttachmentValue {
  attached: Reference;
  settings: Buffer;
}

export type Element = Scalar | StructValue | NumbersValue | RecordValue | AttachmentValue | RawValue;

export interface ListValue {
  items: Element[];
  /** The tag an array of structs keeps for what is in it. */
  itemTag?: ItemTag;
}

export interface MapValue {
  entries: [Element, Element][];
}

export type Value = Element | ListValue | MapValue;

export interface ItemTag {
  name: string;
  type: string;
  arrayIndex: number;
  struct: string;
  structId: Buffer;
}

export interface Property {
  name: string;
  type: string;
  arrayIndex: number;
  struct?: string;
  structId?: Buffer;
  /** The value of a BoolProperty, which sits in its tag. */
  flag?: number;
  enumName?: string;
  itemType?: string;
  valueType?: string;
  id?: Buffer;
  value: Value;
}

const FLOATS: Record<string, number> = { Vector: 3, Rotator: 3, Quat: 4, Vector2D: 2, Vector4: 4, LinearColor: 4 };

const ATTACHMENT_SETTINGS_SIZE = 18;

const FIXED_BYTES: Record<string, number> = { Color: 4, Guid: 16, IntPoint: 8, IntVector: 12 };

function readReference(reader: ByteReader, names: NameTable): Reference {
  const number = reader.i32();
  if (number >= 0) {
    return { object: number };
  }
  if (number === -1) {
    return null;
  }
  return { asset: names.name(reader.i32()), mark: number };
}

function writeReference(writer: ByteWriter, names: NameTable, value: Scalar): void {
  if (value === null) {
    writer.i32(-1);
    return;
  }
  if (typeof value !== "object") {
    throw new Error("a reference is needed here");
  }
  if ("object" in value) {
    writer.i32(value.object);
    return;
  }
  writer.i32(value.mark);
  writer.i32(names.number(value.asset));
}

export function readRecordReference(reader: ByteReader): RecordReference {
  return { index: reader.i32(), serial: reader.i32(), container: reader.i32() };
}

export function writeRecordReference(writer: ByteWriter, reference: RecordReference): void {
  writer.i32(reference.index);
  writer.i32(reference.serial);
  writer.i32(reference.container);
}

function readStruct(reader: ByteReader, names: NameTable, struct: string): Element {
  const floats = FLOATS[struct];
  if (floats !== undefined) {
    return { numbers: readFloats(reader, floats) };
  }
  const fixed = FIXED_BYTES[struct];
  if (fixed !== undefined) {
    return { raw: reader.take(fixed) };
  }
  if (struct === "AstroDatumRef") {
    return { record: readRecordReference(reader) };
  }
  if (struct === "AttachmentState") {
    return { attached: readReference(reader, names), settings: reader.take(ATTACHMENT_SETTINGS_SIZE) };
  }
  if (struct === "DateTime" || struct === "Timespan") {
    return reader.i64();
  }
  return { properties: readProperties(reader, names) };
}

function readElement(reader: ByteReader, names: NameTable, type: string): Element {
  switch (type) {
    case "IntProperty": return reader.i32();
    case "UInt32Property": return reader.u32();
    case "UInt16Property": return reader.u16();
    case "ByteProperty": return reader.u8();
    case "BoolProperty": return reader.u8() !== 0;
    case "Int64Property": return reader.i64();
    case "UInt64Property": return reader.u64();
    case "FloatProperty": return reader.f32();
    case "DoubleProperty": return reader.f64();
    case "NameProperty": case "EnumProperty": return names.name(reader.i32());
    case "StrProperty": return reader.text();
    case "ObjectProperty": case "WeakObjectProperty": case "InterfaceProperty": return readReference(reader, names);
    case "StructProperty": return { properties: readProperties(reader, names) };
    default: throw new Error(`values of the type ${type} are not read`);
  }
}

function writeElement(writer: ByteWriter, names: NameTable, type: string, value: Element): void {
  if (value !== null && typeof value === "object") {
    if ("raw" in value) {
      writer.put(value.raw);
      return;
    }
    if ("numbers" in value) {
      writeFloats(writer, value.numbers);
      return;
    }
    if ("record" in value) {
      writeRecordReference(writer, value.record);
      return;
    }
    if ("attached" in value) {
      writeReference(writer, names, value.attached);
      writer.put(value.settings);
      return;
    }
    if ("properties" in value) {
      writeProperties(writer, names, value.properties);
      return;
    }
    writeReference(writer, names, value);
    return;
  }
  switch (type) {
    case "IntProperty": writer.i32(value as number); return;
    case "UInt32Property": writer.u32(value as number); return;
    case "UInt16Property": writer.u16(value as number); return;
    case "ByteProperty": writer.u8(value as number); return;
    case "BoolProperty": writer.u8(value ? 1 : 0); return;
    case "Int64Property": case "StructProperty": writer.i64(value as bigint); return;
    case "UInt64Property": writer.u64(value as bigint); return;
    case "FloatProperty": writer.f32(value as number); return;
    case "DoubleProperty": writer.f64(value as number); return;
    case "NameProperty": case "EnumProperty": writer.i32(names.number(value as string)); return;
    case "StrProperty": writer.text(value as string); return;
    case "ObjectProperty": case "WeakObjectProperty": case "InterfaceProperty": writeReference(writer, names, value as Scalar); return;
    default: throw new Error(`values of the type ${type} are not written`);
  }
}

function readList(reader: ByteReader, names: NameTable, itemType: string): ListValue {
  const count = reader.count(0);
  if (itemType !== "StructProperty") {
    if (count > reader.left) {
      throw new RangeError(`${count} is not a possible count`);
    }
    return { items: Array.from({ length: count }, () => readElement(reader, names, itemType)) };
  }
  const name = names.name(reader.i32());
  const type = names.name(reader.i32());
  const size = reader.i32();
  const arrayIndex = reader.i32();
  const struct = names.name(reader.i32());
  const structId = reader.take(16);
  if (reader.u8() !== 0 || size !== reader.left) {
    throw new Error("the array's inner tag has a form that is not read");
  }
  const items = Array.from({ length: count }, () => readStruct(reader, names, struct));
  return { items, itemTag: { name, type, arrayIndex, struct, structId } };
}

function writeList(writer: ByteWriter, names: NameTable, itemType: string, list: ListValue): void {
  writer.i32(list.items.length);
  const tag = list.itemTag;
  let sizeAt = 0;
  if (tag !== undefined) {
    writer.i32(names.number(tag.name));
    writer.i32(names.number(tag.type));
    sizeAt = writer.length;
    writer.i32(0);
    writer.i32(tag.arrayIndex);
    writer.i32(names.number(tag.struct));
    writer.put(tag.structId);
    writer.u8(0);
  }
  const start = writer.length;
  for (const item of list.items) {
    writeElement(writer, names, itemType, item);
  }
  if (tag !== undefined) {
    writer.patchI32(sizeAt, writer.length - start);
  }
}

/** Sets and maps start with the number of keys to remove, which a save never has. */
function readNoRemovals(reader: ByteReader): void {
  if (reader.i32() !== 0) {
    throw new Error("a set or map that lists removals is not read");
  }
}

type Tag = Omit<Property, "value">;

function readValue(reader: ByteReader, names: NameTable, tag: Tag): Value {
  switch (tag.type) {
    case "BoolProperty":
      return tag.flag !== 0;
    case "StructProperty":
      return readStruct(reader, names, tag.struct!);
    case "ByteProperty":
      return tag.enumName === "None" ? reader.u8() : names.name(reader.i32());
    case "ArrayProperty":
      return readList(reader, names, tag.itemType!);
    case "SetProperty":
      readNoRemovals(reader);
      return { items: Array.from({ length: reader.count(1) }, () => readElement(reader, names, tag.itemType!)) };
    case "MapProperty":
      readNoRemovals(reader);
      return {
        entries: Array.from({ length: reader.count(2) }, () => {
          const key = readElement(reader, names, tag.itemType!);
          return [key, readElement(reader, names, tag.valueType!)] as [Element, Element];
        }),
      };
    default:
      return readElement(reader, names, tag.type);
  }
}

function writeValue(writer: ByteWriter, names: NameTable, tag: Tag, value: Value): void {
  if (tag.type === "BoolProperty") {
    return;
  }
  if (value !== null && typeof value === "object") {
    if ("raw" in value) {
      writer.put(value.raw);
      return;
    }
    if ("items" in value) {
      if (tag.type === "SetProperty") {
        writer.i32(0);
      }
      writeList(writer, names, tag.itemType!, value);
      return;
    }
    if ("entries" in value) {
      writer.i32(0);
      writer.i32(value.entries.length);
      for (const [key, entry] of value.entries) {
        writeElement(writer, names, tag.itemType!, key);
        writeElement(writer, names, tag.valueType!, entry);
      }
      return;
    }
  }
  if (tag.type === "ByteProperty" && tag.enumName !== "None") {
    writer.i32(names.number(value as string));
    return;
  }
  writeElement(writer, names, tag.type, value as Element);
}

/** Reads one property's value, and keeps its bytes as they are when they can't be read into the same bytes again. */
function readValueOrRaw(bytes: Buffer, names: NameTable, tag: Tag): Value {
  try {
    const reader = new ByteReader(bytes);
    const value = readValue(reader, names, tag);
    const writer = new ByteWriter(bytes.length + 16);
    writeValue(writer, names, tag, value);
    if (reader.left === 0 && writer.done().equals(bytes)) {
      return value;
    }
  } catch {
    // Not a form this reader knows: carried over below.
  }
  return { raw: bytes };
}

export function readProperties(reader: ByteReader, names: NameTable): Property[] {
  const properties: Property[] = [];
  for (;;) {
    const name = names.name(reader.i32());
    if (name === "None") {
      return properties;
    }
    const type = names.name(reader.i32());
    if (!type.endsWith("Property")) {
      throw new Error(`${name} has the type ${type}, which is not a property's`);
    }
    const size = reader.i32();
    const tag: Tag = { name, type, arrayIndex: reader.i32() };
    switch (type) {
      case "StructProperty":
        tag.struct = names.name(reader.i32());
        tag.structId = reader.take(16);
        break;
      case "BoolProperty":
        tag.flag = reader.u8();
        break;
      case "ByteProperty": case "EnumProperty":
        tag.enumName = names.name(reader.i32());
        break;
      case "ArrayProperty": case "SetProperty":
        tag.itemType = names.name(reader.i32());
        break;
      case "MapProperty":
        tag.itemType = names.name(reader.i32());
        tag.valueType = names.name(reader.i32());
        break;
    }
    if (reader.u8() !== 0) {
      tag.id = reader.take(16);
    }
    properties.push({ ...tag, value: readValueOrRaw(reader.take(size), names, tag) });
  }
}

export function writeProperties(writer: ByteWriter, names: NameTable, properties: Property[]): void {
  for (const property of properties) {
    writer.i32(names.number(property.name));
    writer.i32(names.number(property.type));
    const sizeAt = writer.length;
    writer.i32(0);
    writer.i32(property.arrayIndex);
    if (property.struct !== undefined) {
      writer.i32(names.number(property.struct));
      writer.put(property.structId!);
    }
    if (property.flag !== undefined) {
      writer.u8(property.flag);
    }
    if (property.enumName !== undefined) {
      writer.i32(names.number(property.enumName));
    }
    if (property.itemType !== undefined) {
      writer.i32(names.number(property.itemType));
    }
    if (property.valueType !== undefined) {
      writer.i32(names.number(property.valueType));
    }
    writer.u8(property.id === undefined ? 0 : 1);
    if (property.id !== undefined) {
      writer.put(property.id);
    }
    const start = writer.length;
    writeValue(writer, names, property, property.value);
    writer.patchI32(sizeAt, writer.length - start);
  }
  writer.i32(names.number("None"));
}

/** Visits a value and everything in it. The visitor may change the references it is given. */
export interface ValueVisitor {
  object?(reference: ObjectReference): void;
  record?(reference: RecordReference): void;
  raw?(value: RawValue, property: Property): void;
}

function visitValue(value: Value, property: Property, visitor: ValueVisitor): void {
  if (value === null || typeof value !== "object") {
    return;
  }
  if ("object" in value) {
    visitor.object?.(value);
  } else if ("record" in value) {
    visitor.record?.(value.record);
  } else if ("raw" in value) {
    visitor.raw?.(value, property);
  } else if ("attached" in value) {
    visitValue(value.attached, property, visitor);
  } else if ("properties" in value) {
    visitProperties(value.properties, visitor);
  } else if ("items" in value) {
    for (const item of value.items) {
      visitValue(item, property, visitor);
    }
  } else if ("entries" in value) {
    for (const [key, entry] of value.entries) {
      visitValue(key, property, visitor);
      visitValue(entry, property, visitor);
    }
  }
}

export function visitProperties(properties: Property[], visitor: ValueVisitor): void {
  for (const property of properties) {
    visitValue(property.value, property, visitor);
  }
}

/** The property of that name, which the caller needs to be there. */
export function property(properties: Property[], name: string): Property {
  const found = properties.find((candidate) => candidate.name === name);
  if (found === undefined) {
    throw new Error(`there is no property ${name} where one is needed`);
  }
  return found;
}

export function optionalValue(properties: Property[], name: string): Value | undefined {
  return properties.find((candidate) => candidate.name === name)?.value;
}

export function structOf(value: Value | undefined): Property[] {
  if (value !== null && typeof value === "object" && "properties" in value) {
    return value.properties;
  }
  throw new Error("a struct is needed here");
}

export function itemsOf(value: Value | undefined): Element[] {
  if (value !== null && typeof value === "object" && "items" in value) {
    return value.items;
  }
  throw new Error("a list is needed here");
}

export function assetOf(value: Value | undefined): string | null {
  return value !== null && typeof value === "object" && "asset" in value ? value.asset : null;
}

export function objectOf(value: Value | undefined): number {
  return value !== null && typeof value === "object" && "object" in value ? value.object : -1;
}

/** An object's properties and what follows them in its data. */
export interface ObjectData {
  properties: Property[];
  rest: Buffer;
}

export function readObjectData(data: Buffer, names: NameTable): ObjectData {
  const reader = new ByteReader(data);
  const properties = readProperties(reader, names);
  const rest = reader.take(reader.left);
  const read = { properties, rest };
  if (!writeObjectData(read, names).equals(data)) {
    throw new Error("the object's properties don't give its own bytes back");
  }
  return read;
}

export function writeObjectData(data: ObjectData, names: NameTable): Buffer {
  const writer = new ByteWriter(1024);
  writeProperties(writer, names, data.properties);
  writer.put(data.rest);
  return writer.done();
}
