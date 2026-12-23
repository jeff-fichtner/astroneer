import { deflateSync, inflateSync } from "node:zlib";

/** The packed file: 16 bytes of header, the last four holding the unpacked size, then one zlib stream. */
const HEADER_SIZE = 16;
const SIZE_AT = 12;
const MARK = Buffer.from("be40374aee0b74a301000000", "hex");

export interface PackedSave {
  header: Buffer;
  content: Buffer;
}

export function unpack(file: Buffer): PackedSave {
  if (file.length <= HEADER_SIZE || !file.subarray(0, SIZE_AT).equals(MARK)) {
    throw new Error("this is not a packed Astroneer save: it does not start with the game's mark");
  }
  const header = file.subarray(0, HEADER_SIZE);
  let inflated: { buffer: Buffer; engine: { bytesWritten: number } };
  try {
    inflated = inflateSync(file.subarray(HEADER_SIZE), { info: true }) as unknown as typeof inflated;
  } catch (error) {
    throw new Error(`the save does not unpack: ${(error as Error).message}`);
  }
  const content = inflated.buffer;
  const expected = header.readUInt32LE(SIZE_AT);
  if (content.length !== expected) {
    throw new Error(`the save unpacks to ${content.length} bytes, but its header says ${expected}`);
  }
  if (inflated.engine.bytesWritten !== file.length - HEADER_SIZE) {
    throw new Error("the save has bytes after its packed part, which this reader does not know");
  }
  return { header, content };
}

export function pack(content: Buffer): Buffer {
  const header = Buffer.concat([MARK, Buffer.alloc(4)]);
  header.writeUInt32LE(content.length, SIZE_AT);
  // The game packs with a 4 KB window at zlib's usual level, and the stream says so in its first two bytes. Packing the
  // same way asks nothing of the game's unpacker that its own saves don't.
  return Buffer.concat([header, deflateSync(content, { windowBits: 12, level: 6 })]);
}
