import { readExeApi, type Api } from "./exe-api.ts";

type Class = Api["classes"][number];
type Function = Class["functions"][number];

const line = (f: Function) => `${f.name}(${f.parameters.map((p) => `${p.out ? "out " : ""}${p.type} ${p.name}`).join(", ")})${f.returns === undefined ? "" : `: ${f.returns}`}`;

/** The game's own classes, structs, enums and functions, as its program declares them. Blueprints are not among them. */
export class ApiReference {
  readonly #program: string;
  #read: Api | undefined;

  constructor(program: string) {
    this.#program = program;
  }

  get #api(): Api {
    this.#read ??= readExeApi(this.#program);
    return this.#read;
  }

  /** The parameters of every function of a name, by the path the game gives the function. */
  signatures(name: string): Record<string, { name: string; out?: true }[]> {
    const found: Record<string, { name: string; out?: true }[]> = {};
    for (const c of this.#api.classes) {
      for (const f of c.functions) {
        if (f.name === name) {
          found[`${c.package}.${c.name}:${f.name}`] = f.parameters.map((p) => ({ name: p.name, ...(p.out && { out: true as const }) }));
        }
      }
    }
    return found;
  }

  /** What a query names: Class, Class.member (also part of a member's name), a struct, an enum, or any word to list matches. */
  search(query: string, limit = 60): unknown {
    const [name, member] = query.split(".") as [string, string?];
    const like = (text: string, part: string) => text.toLowerCase().includes(part.toLowerCase());
    const same = (text: string) => text.toLowerCase() === name.toLowerCase();
    const found = this.#api.classes.find((c) => same(c.name));
    if (found !== undefined) {
      return this.#describe(found, member === undefined ? () => true : (text) => like(text, member), limit);
    }
    const struct = this.#api.structs.find((s) => same(s.name));
    if (struct !== undefined) {
      return { struct: struct.name, fields: struct.properties.map((p) => `${p.name}: ${p.type}`) };
    }
    const values = this.#api.enums.find((e) => same(e.name));
    if (values !== undefined) {
      return { enum: values.name, values: values.values };
    }
    const functions = this.#api.classes.flatMap((c) => c.functions.filter((f) => like(f.name, query)).map((f) => `${c.name}.${line(f)}`));
    const properties = this.#api.classes.flatMap((c) => c.properties.filter((p) => like(p.name, query)).map((p) => `${c.name}.${p.name}: ${p.type}`));
    const types = [...this.#api.classes, ...this.#api.structs, ...this.#api.enums].map((t) => t.name).filter((t) => like(t, query));
    const cut = (all: string[]) => (all.length > limit ? { count: all.length, first: all.slice(0, limit) } : all);
    return { types: cut(types), functions: cut(functions), properties: cut(properties) };
  }

  /** A class with what it inherits, own members first. */
  #describe(from: Class, wanted: (text: string) => boolean, limit: number): unknown {
    const properties: string[] = [];
    const functions: string[] = [];
    const parents: string[] = [];
    for (let c: Class | undefined = from; c !== undefined; c = this.#api.classes.find((other) => other.name === c!.parent)) {
      parents.push(c.name);
      properties.push(...c.properties.filter((p) => wanted(p.name)).map((p) => `${c!.name}.${p.name}: ${p.type}`));
      functions.push(...c.functions.filter((f) => wanted(f.name)).map((f) => `${c!.name}.${line(f)}`));
    }
    const cut = (all: string[]) => (all.length > limit ? { count: all.length, first: all.slice(0, limit), more: "name part of a member, as in Class.part, to narrow it" } : all);
    return { class: `${from.package}.${from.name}`, inherits: parents.slice(1), properties: cut(properties), functions: cut(functions) };
  }
}
