/** Reads little-endian values in order, and fails rather than read past its end. */
export class ByteReader {
  readonly bytes: Buffer;
  position: number;
  readonly end: number;

  constructor(bytes: Buffer, position = 0, end = bytes.length) {
    this.bytes = bytes;
    this.position = position;
    this.end = end;
  }

  get left(): number {
    return this.end - this.position;
  }

  private advance(count: number): number {
    if (count < 0 || this.position + count > this.end) {
      throw new RangeError(`the data ends at ${this.end}, but ${count} bytes are needed at ${this.position}`);
    }
    const start = this.position;
    this.position += count;
    return start;
  }

  u8(): number {
    return this.bytes.readUInt8(this.advance(1));
  }

  u16(): number {
    return this.bytes.readUInt16LE(this.advance(2));
  }

  i32(): number {
    return this.bytes.readInt32LE(this.advance(4));
  }

  u32(): number {
    return this.bytes.readUInt32LE(this.advance(4));
  }

  i64(): bigint {
    return this.bytes.readBigInt64LE(this.advance(8));
  }

  u64(): bigint {
    return this.bytes.readBigUInt64LE(this.advance(8));
  }

  f32(): number {
    return this.bytes.readFloatLE(this.advance(4));
  }

  f64(): number {
    return this.bytes.readDoubleLE(this.advance(8));
  }

  take(count: number): Buffer {
    const start = this.advance(count);
    return this.bytes.subarray(start, start + count);
  }

  /** A count that is followed by at least minimumSize bytes for each item. */
  count(minimumSize: number): number {
    const value = this.i32();
    if (value < 0 || value * minimumSize > this.left) {
      throw new RangeError(`${value} is not a possible count at ${this.position - 4}`);
    }
    return value;
  }

  /** Unreal's string: a length with its closing zero, negative when the text is UTF-16. */
  text(): string {
    const length = this.i32();
    if (length === 0) {
      return "";
    }
    if (length < 0) {
      return this.take(-length * 2).toString("utf16le").slice(0, -1);
    }
    return this.take(length).toString("latin1").slice(0, -1);
  }
}

/** Collects little-endian values into one buffer that grows as needed. */
export class ByteWriter {
  private bytes: Buffer;
  length = 0;

  constructor(capacity = 256) {
    this.bytes = Buffer.allocUnsafe(capacity);
  }

  private reserve(count: number): number {
    const start = this.length;
    const needed = start + count;
    if (needed > this.bytes.length) {
      const grown = Buffer.allocUnsafe(Math.max(needed, this.bytes.length * 2));
      this.bytes.copy(grown, 0, 0, start);
      this.bytes = grown;
    }
    this.length = needed;
    return start;
  }

  u8(value: number): void {
    const at = this.reserve(1);
    this.bytes.writeUInt8(value, at);
  }

  u16(value: number): void {
    const at = this.reserve(2);
    this.bytes.writeUInt16LE(value, at);
  }

  i32(value: number): void {
    const at = this.reserve(4);
    this.bytes.writeInt32LE(value, at);
  }

  u32(value: number): void {
    const at = this.reserve(4);
    this.bytes.writeUInt32LE(value, at);
  }

  i64(value: bigint): void {
    const at = this.reserve(8);
    this.bytes.writeBigInt64LE(value, at);
  }

  u64(value: bigint): void {
    const at = this.reserve(8);
    this.bytes.writeBigUInt64LE(value, at);
  }

  f32(value: number): void {
    const at = this.reserve(4);
    this.bytes.writeFloatLE(value, at);
  }

  f64(value: number): void {
    const at = this.reserve(8);
    this.bytes.writeDoubleLE(value, at);
  }

  put(value: Buffer): void {
    const at = this.reserve(value.length);
    value.copy(this.bytes, at);
  }

  text(value: string): void {
    if (value === "") {
      this.i32(0);
      return;
    }
    // Unreal keeps plain ASCII in one byte a character and everything else in UTF-16.
    if (/^[\x00-\x7f]*$/.test(value)) {
      this.i32(value.length + 1);
      this.put(Buffer.from(`${value}\0`, "latin1"));
      return;
    }
    this.i32(-(value.length + 1));
    this.put(Buffer.from(`${value}\0`, "utf16le"));
  }

  /** Writes a size at a place kept for it earlier. */
  patchI32(at: number, value: number): void {
    this.bytes.writeInt32LE(value, at);
  }

  done(): Buffer {
    return Buffer.from(this.bytes.subarray(0, this.length));
  }
}
