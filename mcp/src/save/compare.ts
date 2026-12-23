import { createHash } from "node:crypto";
import type { EntityRecord } from "./records.ts";
import type { Property, RecordReference } from "./properties.ts";
import { playerStateOf } from "./references.ts";
import { recordKey, shortName, type Save } from "./save.ts";

/**
 * Compares two saves by what is in them. Objects are matched by name and by what they are part of, and references are
 * compared by what they refer to, so objects that only have another number count as the same.
 */

export interface Difference {
  /** How many parts the first save has. */
  parts: number;
  added: string[];
  removed: string[];
  changed: string[];
}

type Described = Map<string, string>;

/** A number so that the text of it tells all numbers apart: JSON has no -0, NaN or infinity. */
function exact(number: number): number | string {
  return Number.isFinite(number) && !Object.is(number, -0) ? number : `number ${Object.is(number, -0) ? "-0" : number}`;
}

function labelsOf(save: Save): string[] {
  const labels: string[] = [];
  const seen = new Map<string, number>();
  const label = (index: number): string => {
    const known = labels[index];
    if (known !== undefined) {
      return known;
    }
    const record = save.object(index);
    const path = `${record.outer < 0 ? "" : `${label(record.outer)}/`}${save.nameOf(index)} (${shortName(record.type)})`;
    const times = seen.get(path) ?? 0;
    seen.set(path, times + 1);
    labels[index] = times === 0 ? path : `${path} #${times + 1}`;
    return labels[index];
  };
  save.objects.forEach((_, index) => label(index));
  return labels;
}

export function recordLabel(save: Save, reference: RecordReference): string {
  return `${save.kind(reference.container)} ${reference.index}:${reference.serial}`;
}

function describe(save: Save): Described {
  const labels = labelsOf(save);
  const described: Described = new Map();
  const add = (label: string, parts: unknown) => described.set(label, createHash("sha1").update(JSON.stringify(parts)).digest("base64"));
  const objectLabel = (index: number) => index < 0 ? String(index) : labels[index] ?? `missing ${index}`;
  const reference = (value: RecordReference) => value.container < 0 ? recordKey(value) : recordLabel(save, value);
  const readable = (value: unknown): unknown => {
    if (typeof value === "bigint") {
      return String(value);
    }
    if (typeof value === "number") {
      return exact(value);
    }
    if (value === null || typeof value !== "object") {
      return value;
    }
    if (Buffer.isBuffer(value)) {
      return value.toString("base64");
    }
    if (Array.isArray(value)) {
      return value.map(readable);
    }
    if ("object" in value) {
      return { ...value, object: objectLabel(value.object as number) };
    }
    if ("record" in value) {
      return reference(value.record as RecordReference);
    }
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, readable(entry)]));
  };
  const { level, content } = save;
  const { names } = level;
  const rooted = new Set(level.roots);
  const lines = new Map<number, unknown>(level.actors.map((actor, at) => [actor.object, {
    root: rooted.has(at),
    transform: Object.values(actor.transform).map((numbers: number[]) => numbers.map(exact)),
    children: actor.children.map((child) => [names.name(child.name), objectLabel(level.actors[child.index]?.object ?? -2)]),
    components: actor.components.map((component) => [names.name(component.name), objectLabel(component.index)]),
  }]));
  save.objects.forEach((record, index) => {
    const own = [record.type, record.flags, record.saveFlags, lines.get(index), index < level.firstImport];
    if (save.isContainer(index)) {
      add(labels[index]!, own);
      for (const entry of save.container(index).records) {
        add(recordLabel(save, entry.self), describeRecord(entry, readable, reference));
      }
      return;
    }
    const slots = save.hasSlots(index) ? save.slots(index) : undefined;
    const state = playerStateOf(save, index);
    add(labels[index]!, [
      ...own,
      record.data.length > 0 ? readable(save.properties(index) satisfies Property[]) : null,
      state === undefined ? record.data.length > 0 && save.rest(index).toString("base64") : objectLabel(state),
      slots === undefined ? record.custom.toString("base64") : [readable(slots.slots), objectLabel(slots.attachedTo)],
    ]);
  });
  add("the players", content.players.map((player) => [objectLabel(level.actors[player.controller]?.object ?? -2), objectLabel(player.pawn), String(player.networkId)]));
  add("the start of the file", [content.preamble.toString("base64"), level.version]);
  return described;
}

function describeRecord(entry: EntityRecord, readable: (value: unknown) => unknown, reference: (value: RecordReference) => string): unknown {
  return [readable(entry.properties), reference(entry.owner), entry.components?.map(reference), entry.root && reference(entry.root), entry.children?.map(reference)];
}

export function compareSaves(before: Save, after: Save): Difference {
  const first = describe(before);
  const second = describe(after);
  const difference: Difference = { parts: first.size, added: [], removed: [], changed: [] };
  for (const [label, parts] of first) {
    const other = second.get(label);
    if (other === undefined) {
      difference.removed.push(label);
    } else if (other !== parts) {
      difference.changed.push(label);
    }
  }
  for (const label of second.keys()) {
    if (!first.has(label)) {
      difference.added.push(label);
    }
  }
  return difference;
}
