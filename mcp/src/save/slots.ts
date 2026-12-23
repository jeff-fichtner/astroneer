import { ByteReader, ByteWriter } from "./binary.ts";
import type { NameTable } from "./level.ts";

/** What a SlotsComponent writes after its properties: its slots by name, and where the thing it belongs to is attached. */

export interface SlottedItem {
  /** The item's actor object. */
  object: number;
  /** How many steps it is turned. */
  turn: number;
  /** Which part of the slot it takes, when several small things share a large one. */
  part: number;
}

export interface Slot {
  name: string;
  items: SlottedItem[];
}

export interface SlotsData {
  slots: Slot[];
  /** The component of the holder that this one's owner is attached to, or -1 when it is in no slot. */
  attachedTo: number;
}

export function isSlotsComponent(type: string): boolean {
  return type === "/Script/Astro.SlotsComponent";
}

export function readSlots(custom: Buffer, names: NameTable): SlotsData {
  const reader = new ByteReader(custom);
  const slots = Array.from({ length: reader.count(16) }, () => {
    const name = names.name(reader.i32());
    const objects = Array.from({ length: reader.count(4) }, () => reader.i32());
    const turns = Array.from({ length: reader.count(1) }, () => reader.u8());
    const parts = Array.from({ length: reader.count(4) }, () => reader.i32());
    if (turns.length !== objects.length || parts.length !== objects.length) {
      throw new Error(`the slot ${name} doesn't give a turn and a part for each thing in it`);
    }
    return { name, items: objects.map((object, index) => ({ object, turn: turns[index]!, part: parts[index]! })) };
  });
  const slotsData = { slots, attachedTo: reader.i32() };
  if (reader.left !== 0 || !writeSlots(slotsData, names).equals(custom)) {
    throw new Error("the slots don't give their own bytes back");
  }
  return slotsData;
}

export function writeSlots(data: SlotsData, names: NameTable): Buffer {
  const writer = new ByteWriter(512);
  writer.i32(data.slots.length);
  for (const slot of data.slots) {
    writer.i32(names.number(slot.name));
    writer.i32(slot.items.length);
    slot.items.forEach((item) => writer.i32(item.object));
    writer.i32(slot.items.length);
    slot.items.forEach((item) => writer.u8(item.turn));
    writer.i32(slot.items.length);
    slot.items.forEach((item) => writer.i32(item.part));
  }
  writer.i32(data.attachedTo);
  return writer.done();
}
