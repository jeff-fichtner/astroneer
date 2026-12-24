import { ByteReader, ByteWriter } from "./binary.ts";

/** The names a chunk uses. The rest of the chunk refers to them by number, counted from 1. */
export class NameTable {
  readonly names: string[];
  private readonly numbers = new Map<string, number>();

  constructor(names: string[]) {
    this.names = names;
    names.forEach((name, index) => {
      if (!this.numbers.has(name)) {
        this.numbers.set(name, index + 1);
      }
    });
  }

  name(number: number): string {
    const name = this.names[number - 1];
    if (name === undefined) {
      throw new RangeError(`the save has no name number ${number}`);
    }
    return name;
  }

  has(name: string): boolean {
    return this.numbers.has(name);
  }

  /** The number of a name, which is put at the end of the table when the save doesn't use it yet. */
  number(name: string): number {
    const known = this.numbers.get(name);
    if (known !== undefined) {
      return known;
    }
    this.names.push(name);
    this.numbers.set(name, this.names.length);
    return this.names.length;
  }
}

export interface ObjectRecord {
  type: string;
  name: number;
  flags: number;
  saveFlags: number;
  /** The object this one belongs to, or -1. */
  outer: number;
  /** Tagged properties. */
  data: Buffer;
  /** What the object's own code wrote after its properties. */
  custom: Buffer;
}

export interface Transform {
  /** A quaternion: x, y, z, w. */
  rotation: number[];
  position: number[];
  scale: number[];
}

export interface NamedIndex {
  name: number;
  index: number;
}

export interface ActorRecord {
  object: number;
  /** By slot name, the actors attached to this one, as places in the list of actors. */
  children: NamedIndex[];
  components: NamedIndex[];
  transform: Transform;
}

export interface Chunk {
  version: number;
  names: NameTable;
  objects: ObjectRecord[];
  actors: ActorRecord[];
  roots: number[];
  firstImport: number;
}

export interface PlayerRecord {
  /** The player's controller, as a place in the list of actors. */
  controller: number;
  /** The player's character, as an object. */
  pawn: number;
  networkId: bigint;
}

export interface RemotePlayer {
  chunk: Chunk;
  networkId: bigint;
}

export interface SaveContent {
  /** Everything before the level: engine and format versions, and the save class. Carried over as it is. */
  preamble: Buffer;
  engine: string;
  version: number;
  mapName: string;
  level: Chunk;
  players: PlayerRecord[];
  remotePlayers: RemotePlayer[];
}

const HAS_CUSTOM_DATA = 4;

function readObject(reader: ByteReader): ObjectRecord {
  const type = reader.text();
  const name = reader.i32();
  const flags = reader.u32();
  const saveFlags = reader.u8();
  const outer = reader.i32();
  const dataSize = reader.u32();
  const size = (saveFlags & HAS_CUSTOM_DATA) !== 0 ? reader.u32() : dataSize;
  if (size < dataSize) {
    throw new Error(`${type} says it is ${size} bytes in all and ${dataSize} in its properties alone`);
  }
  const data = reader.take(dataSize);
  const custom = reader.take(size - dataSize);
  return { type, name, flags, saveFlags, outer, data, custom };
}

function writeObject(writer: ByteWriter, record: ObjectRecord): void {
  writer.text(record.type);
  writer.i32(record.name);
  writer.u32(record.flags);
  writer.u8(record.saveFlags);
  writer.i32(record.outer);
  writer.u32(record.data.length);
  if ((record.saveFlags & HAS_CUSTOM_DATA) !== 0) {
    writer.u32(record.data.length + record.custom.length);
  }
  writer.put(record.data);
  writer.put(record.custom);
}

function readNamedIndexes(reader: ByteReader): NamedIndex[] {
  return Array.from({ length: reader.count(8) }, () => ({ name: reader.i32(), index: reader.i32() }));
}

function writeNamedIndexes(writer: ByteWriter, items: NamedIndex[]): void {
  writer.i32(items.length);
  for (const item of items) {
    writer.i32(item.name);
    writer.i32(item.index);
  }
}

export function readFloats(reader: ByteReader, count: number): number[] {
  return Array.from({ length: count }, () => reader.f32());
}

export function writeFloats(writer: ByteWriter, values: number[]): void {
  for (const value of values) {
    writer.f32(value);
  }
}

function readActor(reader: ByteReader): ActorRecord {
  return {
    object: reader.i32(),
    children: readNamedIndexes(reader),
    components: readNamedIndexes(reader),
    transform: { rotation: readFloats(reader, 4), position: readFloats(reader, 3), scale: readFloats(reader, 3) },
  };
}

function writeActor(writer: ByteWriter, actor: ActorRecord): void {
  writer.i32(actor.object);
  writeNamedIndexes(writer, actor.children);
  writeNamedIndexes(writer, actor.components);
  writeFloats(writer, actor.transform.rotation);
  writeFloats(writer, actor.transform.position);
  writeFloats(writer, actor.transform.scale);
}

function readChunk(reader: ByteReader): Chunk {
  const version = reader.u32();
  const nameCount = Number(reader.i64()) - 1;
  if (nameCount < 0 || nameCount * 4 > reader.left) {
    throw new RangeError(`${nameCount} is not a possible number of names`);
  }
  const names = new NameTable(Array.from({ length: nameCount }, () => reader.text()));
  const objects = Array.from({ length: reader.count(21) }, () => readObject(reader));
  const actors = Array.from({ length: reader.count(52) }, () => readActor(reader));
  const roots = Array.from({ length: reader.count(4) }, () => reader.i32());
  const firstImport = reader.u32();
  return { version, names, objects, actors, roots, firstImport };
}

function writeChunk(writer: ByteWriter, chunk: Chunk): void {
  writer.u32(chunk.version);
  writer.i64(BigInt(chunk.names.names.length + 1));
  for (const name of chunk.names.names) {
    writer.text(name);
  }
  writer.i32(chunk.objects.length);
  for (const record of chunk.objects) {
    writeObject(writer, record);
  }
  writer.i32(chunk.actors.length);
  for (const actor of chunk.actors) {
    writeActor(writer, actor);
  }
  writer.i32(chunk.roots.length);
  for (const root of chunk.roots) {
    writer.i32(root);
  }
  writer.u32(chunk.firstImport);
}

export function readContent(content: Buffer): SaveContent {
  const reader = new ByteReader(content);
  if (reader.take(4).toString("latin1") !== "GVAS") {
    throw new Error("the unpacked save is not an Unreal save: it does not start with GVAS");
  }
  reader.i32();
  reader.i32();
  const engine = `${reader.u16()}.${reader.u16()}.${reader.u16()}`;
  reader.u32();
  reader.text();
  reader.i32();
  reader.take(reader.count(20) * 20);
  const saveClass = reader.text();
  if (saveClass !== "AstroSave") {
    throw new Error(`the save is of the class ${saveClass}, not AstroSave`);
  }
  const lists = reader.text();
  if (lists !== "None") {
    throw new Error(`the save has the property ${lists} before its level, which this reader does not know`);
  }
  reader.i32();
  const version = reader.u32();
  reader.u8();
  const mapName = reader.text();
  reader.u32();
  const preamble = content.subarray(0, reader.position);
  const level = readChunk(reader);
  const players = Array.from({ length: reader.count(16) }, () => ({ controller: reader.i32(), pawn: reader.i32(), networkId: reader.u64() }));
  const remotePlayers = Array.from({ length: reader.count(8) }, () => ({ chunk: readChunk(reader), networkId: reader.u64() }));
  if (reader.left !== 0) {
    throw new Error(`the save has ${reader.left} bytes after its last part, which this reader does not know`);
  }
  return { preamble, engine, version, mapName, level, players, remotePlayers };
}

export function writeContent(save: SaveContent): Buffer {
  const writer = new ByteWriter(24 * 1024 * 1024);
  writer.put(save.preamble);
  writeChunk(writer, save.level);
  writer.i32(save.players.length);
  for (const player of save.players) {
    writer.i32(player.controller);
    writer.i32(player.pawn);
    writer.u64(player.networkId);
  }
  writer.i32(save.remotePlayers.length);
  for (const remote of save.remotePlayers) {
    writeChunk(writer, remote.chunk);
    writer.u64(remote.networkId);
  }
  return writer.done();
}
