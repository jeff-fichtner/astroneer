import { readFileSync } from "node:fs";

/**
 * Reads what the game's own code declares to the engine, from the tables in its exe: every native class with its parent,
 * properties and functions, every struct and every enum. The tables are those Unreal 4.27's header tool generates
 * (UE4CodeGen_Private in UObjectGlobals.h). Nothing is run.
 */

export interface Property {
  name: string;
  /** As in the header: "int32", "FVector", "TArray<UObject*>", "EPlanetIdentifier". */
  type: string;
  /** Where the value lies in its class, struct or parameter block. */
  offset: number;
  flags: string[];
}

export interface Parameter extends Property {
  /** Filled in by the function. A caller from the mod loader has to pass a table for it. */
  out: boolean;
}

export interface FunctionInfo {
  name: string;
  flags: string[];
  parameters: Parameter[];
  returns?: string;
}

export interface ClassInfo { name: string; package: string; parent?: string; properties: Property[]; functions: FunctionInfo[] }
export interface StructInfo { name: string; package: string; parent?: string; properties: Property[] }
export interface EnumInfo { name: string; package: string; values: Record<string, number> }
export interface Api { classes: ClassInfo[]; structs: StructInfo[]; enums: EnumInfo[] }

const PROPERTY_FLAGS: [bigint, string][] = [
  [0x4n, "BlueprintVisible"], [0x10n, "BlueprintReadOnly"], [0x20n, "Net"], [0x2000n, "Transient"], [0x4000n, "Config"], [0x1000000n, "SaveGame"],
];
const FUNCTION_FLAGS: [number, string][] = [
  [0x1, "Final"], [0x40, "Net"], [0x80, "NetReliable"], [0x200, "Exec"], [0x400, "Native"], [0x800, "Event"], [0x2000, "Static"], [0x4000, "NetMulticast"],
  [0x10000, "MulticastDelegate"], [0x20000, "Public"], [0x40000, "Private"], [0x80000, "Protected"], [0x100000, "Delegate"], [0x200000, "NetServer"],
  [0x400000, "HasOut"], [0x1000000, "NetClient"], [0x4000000, "BlueprintCallable"], [0x8000000, "BlueprintEvent"], [0x10000000, "BlueprintPure"], [0x40000000, "Const"],
];
const CONST_PARM = 0x2n;
const PARM = 0x80n;
const OUT_PARM = 0x100n;
const RETURN_PARM = 0x400n;

/** The kinds of property, by the number the tables use. */
const PLAIN: Record<number, string> = {
  0x00: "uint8", 0x01: "int8", 0x02: "int16", 0x03: "int32", 0x04: "int64", 0x05: "uint16", 0x06: "uint32", 0x07: "uint64", 0x08: "int32", 0x09: "uint32",
  0x0a: "float", 0x0b: "double", 0x0c: "bool", 0x14: "FName", 0x15: "FString", 0x1d: "FText", 0x1f: "FFieldPath",
};
const KIND = { byte: 0x00, softClass: 0x0d, weak: 0x0e, lazy: 0x0f, soft: 0x10, class: 0x11, object: 0x12, interface: 0x13, array: 0x16, map: 0x17, set: 0x18, struct: 0x19, delegate: 0x1a, multicast: 0x1b, sparse: 0x1c, enum: 0x1e } as const;

/** The start of every function that hands out one of these definitions: sub rsp,28h; mov rax,[made]; test rax,rax; jne +1Ah; lea rdx,[definition]. */
const GETTER = Buffer.from([0x48, 0x83, 0xec, 0x28, 0x48, 0x8b, 0x05]);
const GETTER_MIDDLE = Buffer.from([0x48, 0x85, 0xc0, 0x75, 0x1a, 0x48, 0x8d, 0x15]);

interface ClassName { package: string; name: string }
interface Section { name: string; address: number; size: number; at: number }

class Exe {
  readonly #data: Buffer;
  readonly #sections: Section[];

  constructor(data: Buffer) {
    this.#data = data;
    if (data.toString("latin1", 0, 2) !== "MZ") {
      throw new Error("not a Windows program");
    }
    const pe = data.readUInt32LE(0x3c);
    const optional = pe + 24;
    const image = Number(data.readBigUInt64LE(optional + 24));
    const table = optional + data.readUInt16LE(pe + 20);
    this.#sections = Array.from({ length: data.readUInt16LE(pe + 6) }, (_, i) => {
      const at = table + i * 40;
      return {
        name: data.toString("latin1", at, at + 8).replace(/\0+$/, ""),
        address: image + data.readUInt32LE(at + 12),
        size: Math.min(data.readUInt32LE(at + 8), data.readUInt32LE(at + 16)),
        at: data.readUInt32LE(at + 20),
      };
    });
  }

  /** Where an address of the running program lies in the file, or -1. */
  at(address: number): number {
    const section = this.#sections.find((s) => address >= s.address && address < s.address + s.size);
    return section === undefined ? -1 : address - section.address + section.at;
  }

  pointer(address: number): number {
    const at = this.at(address);
    return at < 0 ? 0 : Number(this.#data.readBigUInt64LE(at));
  }

  int(address: number): number { return this.#data.readInt32LE(this.at(address)); }
  uint(address: number): number { return this.#data.readUInt32LE(this.at(address)); }
  long(address: number): bigint { return this.#data.readBigUInt64LE(this.at(address)); }
  bytes(address: number, count: number): Buffer { return this.#data.subarray(this.at(address), this.at(address) + count); }

  text(address: number): string | undefined {
    const at = this.at(address);
    if (at < 0) {
      return undefined;
    }
    const end = this.#data.indexOf(0, at);
    const text = this.#data.toString("latin1", at, end);
    return /^[\x20-\x7e]{1,300}$/.test(text) ? text : undefined;
  }

  wide(address: number): string | undefined {
    const at = this.at(address);
    if (at < 0) {
      return undefined;
    }
    let text = "";
    for (let i = at; text.length < 200 && i + 1 < this.#data.length; i += 2) {
      const unit = this.#data.readUInt16LE(i);
      if (unit === 0) {
        break;
      }
      if (unit < 0x20 || unit > 0x7e) {
        return undefined;
      }
      text += String.fromCharCode(unit);
    }
    return text === "" ? undefined : text;
  }

  /** The definitions handed out by getters, by the getter's address. */
  getters(): Map<number, number> {
    const code = this.#sections.find((s) => s.name === ".text");
    if (code === undefined) {
      throw new Error("the program has no code section");
    }
    const found = new Map<number, number>();
    const end = code.at + code.size;
    for (let at = this.#data.indexOf(GETTER, code.at); at >= 0 && at + 23 < end; at = this.#data.indexOf(GETTER, at + 1)) {
      if (this.#data.compare(GETTER_MIDDLE, 0, 8, at + 11, at + 19) === 0) {
        const address = at - code.at + code.address;
        found.set(address, address + 23 + this.#data.readInt32LE(at + 19));
      }
    }
    return found;
  }

  /**
   * Every native class by the variable its code keeps it in. The code that makes a class passes its package, its name and that
   * variable, in this order of registers: lea rcx, lea rdx, lea r8, close together.
   */
  classVariables(): Map<number, ClassName> {
    const code = this.#sections.find((s) => s.name === ".text")!;
    const found = new Map<number, ClassName>();
    const target = (at: number) => at - code.at + code.address + 7 + this.#data.readInt32LE(at + 3);
    const nearest = (at: number, opcode: number[], fits: (address: number) => boolean) => {
      for (let away = 1; away < 0x60; away += 1) {
        for (const here of [at - away, at + away]) {
          if (this.#data[here] === opcode[0] && this.#data[here + 1] === opcode[1] && this.#data[here + 2] === opcode[2] && fits(target(here))) {
            return target(here);
          }
        }
      }
      return undefined;
    };
    const packageLea = Buffer.from([0x48, 0x8d, 0x0d]);
    const end = code.at + code.size - 7;
    for (let at = this.#data.indexOf(packageLea, code.at); at >= 0 && at < end; at = this.#data.indexOf(packageLea, at + 1)) {
      const from = this.at(target(at));
      if (from < 0 || this.#data.readUInt16LE(from) !== 0x2f || this.wide(target(at))?.startsWith("/Script/") !== true) {
        continue;
      }
      const name = nearest(at, [0x48, 0x8d, 0x15], (a) => /^\w+$/.test(this.wide(a) ?? ""));
      const variable = nearest(at, [0x4c, 0x8d, 0x05], (a) => this.#sections.some((s) => s.name === ".data" && a >= s.address));
      if (name !== undefined && variable !== undefined) {
        found.set(variable, { package: this.wide(target(at))!, name: this.wide(name)! });
      }
    }
    return found;
  }

  /** The variable that the code at an address loads first, following jumps: mov rax,[variable]. */
  loads(address: number): number | undefined {
    let from = address;
    for (let jumps = 0; jumps < 4 && this.at(from) >= 0; jumps += 1) {
      const code = this.bytes(from, 32);
      if (code[0] === 0xe9) {
        from = from + 5 + code.readInt32LE(1);
        continue;
      }
      const at = code.indexOf(Buffer.from([0x48, 0x8b, 0x05]));
      return at < 0 || at > 16 ? undefined : from + at + 7 + code.readInt32LE(at + 3);
    }
    return undefined;
  }
}

/** Class names come as the engine has them, without the U or A the source puts before them. */
class Reader {
  readonly #exe: Exe;
  readonly #getters: Map<number, number>;
  readonly #classes: Map<number, ClassName>;

  constructor(exe: Exe) {
    this.#exe = exe;
    this.#getters = exe.getters();
    this.#classes = exe.classVariables();
  }

  /** The class a function hands out: either the one that registers its functions, or the one that only makes it. */
  #class(getter: number): ClassName | undefined {
    const definition = this.#getters.get(getter);
    const variable = this.#exe.loads(definition === undefined ? getter : this.#exe.pointer(definition));
    return variable === undefined ? undefined : this.#classes.get(variable);
  }

  #className(getter: number): string {
    return this.#class(getter)?.name ?? "?";
  }

  /** The name a struct, enum or signature carries in its definition, at a place that differs by kind. */
  #named(getter: number, at: number): string {
    const definition = this.#getters.get(getter);
    return (definition === undefined ? undefined : this.#exe.text(this.#exe.pointer(definition + at))) ?? "?";
  }

  #package(getter: number): string {
    const definition = this.#getters.get(getter);
    return (definition === undefined ? undefined : this.#exe.text(this.#exe.pointer(definition))) ?? "";
  }

  /** The type of the property that ends at `last` in a list: the parts of a container stand before it. */
  #type(list: number[], last: number): { type: string; first: number } {
    const property = list[last]!;
    const kind = this.#exe.uint(property + 24) & 0x1f;
    const more = this.#exe.pointer(property + 40);
    const plain = (type: string) => ({ type, first: last });
    switch (kind) {
      case KIND.byte: return plain(more === 0 ? "uint8" : this.#enumName(more));
      case KIND.softClass: return plain(`TSoftClassPtr<${this.#className(more)}>`);
      case KIND.weak: return plain(`TWeakObjectPtr<${this.#className(more)}>`);
      case KIND.lazy: return plain(`TLazyObjectPtr<${this.#className(more)}>`);
      case KIND.soft: return plain(`TSoftObjectPtr<${this.#className(more)}>`);
      case KIND.class: return plain(`TSubclassOf<${this.#className(more)}>`);
      case KIND.object: return plain(`${this.#className(more)}*`);
      case KIND.interface: return plain(`TScriptInterface<${this.#className(more)}>`);
      case KIND.struct: return plain(`F${this.#named(more, 24)}`);
      case KIND.delegate: return plain(`delegate ${this.#named(more, 16).replace(/__DelegateSignature$/, "")}`);
      case KIND.multicast:
      case KIND.sparse: return plain(`multicast ${this.#named(more, 16).replace(/__DelegateSignature$/, "")}`);
      case KIND.enum: return { type: this.#enumName(more), first: last - 1 };
      case KIND.array: {
        const inner = this.#type(list, last - 1);
        return { type: `TArray<${inner.type}>`, first: inner.first };
      }
      case KIND.set: {
        const inner = this.#type(list, last - 1);
        return { type: `TSet<${inner.type}>`, first: inner.first };
      }
      case KIND.map: {
        const key = this.#type(list, last - 1);
        const value = this.#type(list, key.first - 1);
        return { type: `TMap<${key.type}, ${value.type}>`, first: value.first };
      }
      default: return plain(PLAIN[kind] ?? `kind ${kind}`);
    }
  }

  #enumName(getter: number): string { return this.#named(getter, 16); }

  /** The properties of a list. The table holds the parts of a container before it, so the list is read from its end. */
  #properties(array: number, count: number): (Property & { bits: bigint })[] {
    const list = Array.from({ length: count }, (_, i) => this.#exe.pointer(array + i * 8));
    const found: (Property & { bits: bigint })[] = [];
    for (let last = count - 1; last >= 0;) {
      const { type, first } = this.#type(list, last);
      const property = list[last]!;
      const bits = this.#exe.long(property + 16);
      const isBool = (this.#exe.uint(property + 24) & 0x1f) === 0x0c;
      const size = this.#exe.int(property + 32);
      found.unshift({
        name: this.#exe.text(this.#exe.pointer(property)) ?? "?",
        type: size > 1 ? `${type}[${size}]` : type,
        offset: isBool ? -1 : this.#exe.int(property + 36),
        flags: PROPERTY_FLAGS.filter(([bit]) => (bits & bit) !== 0n).map(([, name]) => name),
        bits,
      });
      last = first - 1;
    }
    return found;
  }

  #function(definition: number): FunctionInfo {
    const flags = this.#exe.uint(definition + 64);
    const all = this.#properties(this.#exe.pointer(definition + 48), this.#exe.int(definition + 56));
    const returned = all.find((p) => (p.bits & RETURN_PARM) !== 0n);
    return {
      name: this.#exe.text(this.#exe.pointer(definition + 16))!,
      flags: FUNCTION_FLAGS.filter(([bit]) => (flags & bit) !== 0).map(([, name]) => name),
      parameters: all.filter((p) => p !== returned && (p.bits & PARM) !== 0n).map(({ bits, ...p }) => ({ ...p, out: (bits & OUT_PARM) !== 0n && (bits & CONST_PARM) === 0n })),
      ...(returned === undefined ? {} : { returns: returned.type }),
    };
  }

  read(): Api {
    const api: Api = { classes: [], structs: [], enums: [] };
    for (const [getter, definition] of this.#getters) {
      if (this.#exe.at(definition) < 0) {
        continue;
      }
      if (this.#isStruct(definition)) {
        const parent = this.#exe.pointer(definition + 8);
        api.structs.push({
          name: this.#named(getter, 24), package: this.#outer(definition),
          ...(parent === 0 ? {} : { parent: this.#named(parent, 24) }),
          properties: this.#properties(this.#exe.pointer(definition + 48), this.#exe.int(definition + 56)).map(({ bits: _, ...p }) => p),
        });
      } else if (this.#isEnum(definition)) {
        api.enums.push(this.#enum(definition));
      } else {
        const known = this.#isClass(definition) ? this.#class(getter) : undefined;
        if (known !== undefined) {
          api.classes.push(this.#readClass(definition, known));
        }
      }
    }
    return api;
  }

  #isStruct(definition: number): boolean {
    return this.#exe.text(this.#exe.pointer(definition + 24)) !== undefined && this.#exe.pointer(definition + 32) > 0 && this.#exe.pointer(definition + 32) < 0x100000
      && this.#exe.pointer(definition + 40) > 0 && this.#exe.pointer(definition + 40) <= 64;
  }

  #isEnum(definition: number): boolean {
    const count = this.#exe.int(definition + 40);
    return this.#exe.text(this.#exe.pointer(definition + 16)) !== undefined && this.#exe.text(this.#exe.pointer(definition + 24)) !== undefined
      && count > 0 && count < 5000 && this.#exe.text(this.#exe.pointer(this.#exe.pointer(definition + 32))) !== undefined;
  }

  #isClass(definition: number): boolean {
    const counts = [56, 60, 64, 68].map((at) => this.#exe.int(definition + at));
    return this.#exe.at(this.#exe.pointer(definition)) >= 0 && counts.every((n) => n >= 0 && n < 5000);
  }

  /** The package a definition says it is in, whose own getter names it. */
  #outer(definition: number): string {
    const getter = this.#exe.pointer(definition);
    return getter === 0 ? "" : this.#package(getter);
  }

  #enum(definition: number): EnumInfo {
    const list = this.#exe.pointer(definition + 32);
    const values: Record<string, number> = {};
    for (let i = 0; i < this.#exe.int(definition + 40); i += 1) {
      const name = this.#exe.text(this.#exe.pointer(list + i * 16)) ?? "?";
      values[name.replace(/^.*::/, "")] = Number(BigInt.asIntN(64, this.#exe.long(list + i * 16 + 8)));
    }
    return { name: this.#exe.text(this.#exe.pointer(definition + 16))!, package: this.#outer(definition), values };
  }

  #readClass(definition: number, known: { package: string; name: string }): ClassInfo {
    const parent = this.#exe.int(definition + 56) > 0 ? this.#class(this.#exe.pointer(this.#exe.pointer(definition + 24))) : undefined;
    const links = this.#exe.pointer(definition + 32);
    const functions = Array.from({ length: this.#exe.int(definition + 60) }, (_, i) => this.#getters.get(this.#exe.pointer(links + i * 16)))
      .filter((at) => at !== undefined).map((at) => this.#function(at));
    return {
      ...known,
      ...(parent === undefined || parent.name === known.name ? {} : { parent: parent.name }),
      properties: this.#properties(this.#exe.pointer(definition + 40), this.#exe.int(definition + 64)).map(({ bits: _, ...p }) => p),
      functions,
    };
  }
}

/** Reads the declarations of the game whose exe is given. */
export function readExeApi(file: string): Api {
  return new Reader(new Exe(readFileSync(file))).read();
}
