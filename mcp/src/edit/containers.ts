import { addCopy, findInbound, hasOwnIdentity, partsOf, removeActor, tiesOf } from "../save/actors.ts";
import { recordLabel } from "../save/compare.ts";
import type { ObjectRecord } from "../save/level.ts";
import { assetOf, optionalValue, property, type Property } from "../save/properties.ts";
import { shortName, type Save } from "../save/save.ts";
import type { SlottedItem } from "../save/slots.ts";
import { actorLabel, type Change, type EditResult } from "./change.ts";
import { Refusal } from "../refusal.ts";
import { isSameTurn, placedIn, turned, within, type Placement } from "./turn.ts";

/** One whole item, as the save counts amounts. */
export const WHOLE_ITEM = 138600;

const BACKPACK = "BackpackRail";

/**
 * The backpack's eight slots: a save has one backpack, so an empty slot there has no other to go by. The game puts what is in
 * a closed backpack within a few centimetres of this place.
 */
const BACKPACK_SLOT = /^Item Slot [1-8]$/;
const BACKPACK_PART = "Item Slots";
const BACKPACK_PLACE: Placement = { rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], position: [-1, 0, -68] };

export interface HeldItem {
  item: string;
  /** How many whole items it is worth: 11 for a full bundle of tethers, 0.5 for half a piece of ore. */
  amount: number;
  capacity: number;
  contents: string | null;
}

export interface Holder {
  holder: string;
  kind: string;
  isBackpack: boolean;
  slots: { slot: string; held: HeldItem[] }[];
}

interface Sitting {
  item: SlottedItem;
  holder: number;
  slot: string;
}

function itemComponent(save: Save, actor: number): Property[] | undefined {
  const part = save.parts(actor).find((object) => save.object(object).type.endsWith("ItemComponent") && save.hasProperties(object)
    && optionalValue(save.properties(object), "ItemType") !== undefined);
  return part === undefined ? undefined : save.properties(part);
}

function numberOf(item: Property[], name: string): number {
  const { value } = property(item, name);
  if (typeof value !== "number") {
    throw new Error(`${name} is not a number`);
  }
  return value;
}

function itemPath(save: Save, actor: number): string | null {
  const item = itemComponent(save, actor);
  return item === undefined ? null : assetOf(optionalValue(item, "ItemType"));
}

function readItem(save: Save, actor: number): HeldItem {
  const item = itemComponent(save, actor);
  if (item === undefined) {
    return { item: save.kind(actor), amount: 1, capacity: 1, contents: null };
  }
  const contents = assetOf(optionalValue(item, "storedSubItemType"));
  return {
    item: shortName(assetOf(optionalValue(item, "ItemType")) ?? save.kind(actor)),
    amount: numberOf(item, "Amount") / WHOLE_ITEM,
    capacity: numberOf(item, "Capacity"),
    contents: contents === null ? null : shortName(contents),
  };
}

function slotsPart(save: Save, actor: number): number | undefined {
  return save.parts(actor).find((part) => save.hasSlots(part));
}

export function readHolders(save: Save): Holder[] {
  const holders: Holder[] = [];
  for (const actor of save.level.actors) {
    const part = slotsPart(save, actor.object);
    if (part === undefined || save.slots(part).slots.length === 0) {
      continue;
    }
    holders.push({
      holder: save.nameOf(actor.object),
      kind: save.kind(actor.object),
      isBackpack: save.kind(actor.object) === BACKPACK,
      slots: save.slots(part).slots.map((slot) => ({ slot: slot.name, held: slot.items.map((item) => readItem(save, item.object)) })),
    });
  }
  return holders;
}

function everythingHeld(save: Save): Sitting[] {
  return save.level.actors.flatMap((actor) => {
    const part = slotsPart(save, actor.object);
    return part === undefined ? [] : save.slots(part).slots.flatMap((slot) => slot.items.map((item) => ({ item, holder: actor.object, slot: slot.name })));
  });
}

/** Whether a storage is unfolded, and whether it is in a slot itself, both of which move its slots. */
function stateOf(save: Save, holder: number, held: Set<number>): string {
  return `${String(optionalValue(save.properties(holder), "REP_ShouldExpand"))} ${held.has(holder)}`;
}

interface Seat {
  /** The name of the holder's part that things in this slot are attached to. */
  part: string;
  place: Placement;
}

/** Where a thing sits as seen from its holder. */
function placeOf(save: Save, one: Sitting): Placement {
  return within(save.actors.get(one.holder)!.transform, save.actors.get(one.item.object)!.transform);
}

/**
 * How a thing sits in this slot, taken from what sits in the same slot of another such holder in the same state. One with the
 * same kind of item says it exactly; another kind says it once the step between the two kinds is known.
 */
function seatFor(save: Save, holder: number, slot: string, item: string, sitting: Sitting[]): Seat | undefined {
  const kind = save.kind(holder);
  const held = new Set(sitting.map((one) => one.item.object));
  const state = stateOf(save, holder, held);
  const whole = sitting.filter((one) => one.item.turn === 0 && one.item.part === 0
    && attachedPart(save, one.item.object) >= 0 && save.object(attachedPart(save, one.item.object)).outer === one.holder);
  const alike = whole.filter((one) => save.kind(one.holder) === kind && one.slot === slot && stateOf(save, one.holder, held) === state);
  const exact = alike.find((one) => itemPath(save, one.item.object) === item);
  if (exact !== undefined) {
    return seatLike(save, exact, [0, 0, 0]);
  }
  const steps = new Map<string | null, number[] | undefined>();
  for (const one of alike) {
    const from = itemPath(save, one.item.object);
    if (!steps.has(from)) {
      steps.set(from, stepBetween(save, from, item, held, whole));
    }
    const step = steps.get(from);
    if (step !== undefined) {
      return seatLike(save, one, step);
    }
  }
  if (kind === BACKPACK && BACKPACK_SLOT.test(slot)) {
    return { part: BACKPACK_PART, place: BACKPACK_PLACE };
  }
  return undefined;
}

function seatLike(save: Save, one: Sitting, step: number[]): Seat {
  const place = placeOf(save, one);
  const position = turned(place.rotation, step).map((value, axis) => value + place.position[axis]!);
  return { part: save.nameOf(attachedPart(save, one.item.object)), place: { rotation: place.rotation, position } };
}

/**
 * How far one kind of item sits from where another does in the same slot, as seen from the item: kinds have their middle at
 * different heights. It is measured where both sit in the same slot of holders of one kind and state.
 */
function stepBetween(save: Save, from: string | null, to: string, held: Set<number>, sitting: Sitting[]): number[] | undefined {
  const slotOf = (one: Sitting) => `${save.kind(one.holder)} ${one.slot} ${stateOf(save, one.holder, held)}`;
  const places = new Map<string, Placement>();
  for (const one of sitting.filter((candidate) => itemPath(save, candidate.item.object) === from)) {
    places.set(slotOf(one), placeOf(save, one));
  }
  for (const one of sitting.filter((candidate) => itemPath(save, candidate.item.object) === to)) {
    const first = places.get(slotOf(one));
    if (first !== undefined) {
      const second = placeOf(save, one);
      if (isSameTurn(first.rotation, second.rotation)) {
        return within(first, second).position;
      }
    }
  }
  return undefined;
}

function attachedPart(save: Save, actor: number): number {
  const part = slotsPart(save, actor);
  return part === undefined ? -1 : save.slots(part).attachedTo;
}

/** Whether things as small as a piece of ore go in this slot: one is in such a slot somewhere, or it is the backpack's. */
function takesSmallThings(save: Save, holderKind: string, slot: string, sitting: Sitting[]): boolean {
  if (holderKind === BACKPACK && BACKPACK_SLOT.test(slot)) {
    return true;
  }
  return sitting.some((one) => save.kind(one.holder) === holderKind && one.slot === slot && one.item.part === 0 && isOre(save, one.item.object));
}

function isOre(save: Save, actor: number): boolean {
  return save.object(actor).type.startsWith("/Game/Items/Nuggets/");
}

function checkFits(save: Save, holder: number, slot: string, item: string, sitting: Sitting[]): void {
  const kind = save.kind(holder);
  const alike = sitting.filter((one) => itemPath(save, one.item.object) === item);
  if (alike.some((one) => save.kind(one.holder) === kind && one.slot === slot && one.item.part === 0)) {
    return;
  }
  const small = alike.some((one) => isOre(save, one.item.object) || takesSmallThings(save, save.kind(one.holder), one.slot, sitting));
  if (!small || !takesSmallThings(save, kind, slot, sitting)) {
    throw new Refusal(`nothing in this save shows that ${shortName(item)} fits the slot ${slot} of a ${kind}`);
  }
}

/** The holder's part of that name, which is added when the save leaves it out for lack of anything attached to it. */
function partOf(save: Save, holder: number, name: string): number {
  const known = save.parts(holder).find((part) => save.nameOf(part) === name);
  if (known !== undefined) {
    return known;
  }
  const like = likeIn(save, name, holder) ?? { type: "/Script/Engine.SceneComponent", flags: 0x200000, saveFlags: 0x10 };
  const part = save.objects.length;
  save.objects.push({
    type: like.type, flags: like.flags, saveFlags: like.saveFlags, name: save.level.names.number(name), outer: holder,
    data: Buffer.alloc(0), custom: Buffer.alloc(0),
  });
  save.listsChanged();
  return part;
}

export interface SlotEdit {
  holder: string;
  slot: string;
  /** What the slot holds, or null to empty it. Left out, what is there stays. */
  item?: string | null | undefined;
  amount?: number | undefined;
  /** What a canister or another store holds, or null for nothing. */
  contents?: string | null | undefined;
}

function findSlot(save: Save, edit: SlotEdit): { holder: number; part: number; items: SlottedItem[] } {
  const holder = save.level.actors.find((actor) => save.nameOf(actor.object) === edit.holder)?.object;
  if (holder === undefined) {
    throw new Refusal(`the save has no ${edit.holder}`);
  }
  const part = slotsPart(save, holder);
  const slot = part === undefined ? undefined : save.slots(part).slots.find((candidate) => candidate.name === edit.slot);
  if (part === undefined || slot === undefined) {
    throw new Refusal(`${edit.holder} has no slot ${edit.slot}`);
  }
  if (slot.items.length > 1) {
    throw new Refusal(`the slot ${edit.slot} of ${edit.holder} holds ${slot.items.length} things side by side, which this edit doesn't change`);
  }
  return { holder, part, items: slot.items };
}

function describeItem(held: HeldItem | undefined): string | null {
  if (held === undefined) {
    return null;
  }
  const amount = `${Math.round(held.amount * 1e6) / 1e6} ${held.item}`;
  return held.contents === null ? amount : `${amount} (${held.contents})`;
}

function empty(save: Save, edit: SlotEdit): string[] {
  const { holder, items } = findSlot(save, edit);
  const actor = items[0]!.object;
  const parts = partsOf(save, actor);
  const ties = tiesOf(save, parts);
  if (ties.length > 0) {
    throw new Refusal(`${save.nameOf(actor)} can't be taken out of ${edit.holder}: it ${ties.join(", and ")}`);
  }
  const touched = [actorLabel(save, actor), actorLabel(save, holder), ...parts.records.map((reference) => recordLabel(save, reference))];
  items.splice(0, 1);
  removeActor(save, parts);
  return touched;
}

interface Filling {
  path: string;
  seat: Seat;
}

/** Decides what goes in the slot and how it sits there, from the save as it is before the slot is emptied. */
function planFilling(save: Save, edit: SlotEdit, item: string): Filling {
  const { holder } = findSlot(save, edit);
  const sitting = everythingHeld(save);
  const paths = [...new Set(sitting.map((one) => itemPath(save, one.item.object)))].filter((path) => path !== null && (path === item || shortName(path) === item));
  if (paths.length === 0) {
    throw new Refusal(`no slot in this save holds ${item}, and a new one is made by copying one that is there`);
  }
  if (paths.length > 1) {
    throw new Refusal(`${item} is the name of ${paths.length} kinds of item; give the whole path of one: ${paths.join(", ")}`);
  }
  const path = paths[0]!;
  checkFits(save, holder, edit.slot, path, sitting);
  const seat = seatFor(save, holder, edit.slot, path, sitting);
  if (seat === undefined) {
    throw new Refusal(`nothing in this save shows how ${shortName(path)} sits in the slot ${edit.slot} of a ${save.kind(holder)} that is folded or placed like this one`);
  }
  return { path, seat };
}

function fill(save: Save, edit: SlotEdit, { path, seat }: Filling): string[] {
  const { holder } = findSlot(save, edit);
  const named = everythingHeld(save).filter((one) => itemPath(save, one.item.object) === path);
  const inbound = findInbound(save);
  let ties: string[] = [];
  for (const one of named.filter((candidate) => candidate.item.part === 0)) {
    const parts = partsOf(save, one.item.object);
    ties = tiesOf(save, parts, inbound);
    if (hasOwnIdentity(save, parts)) {
      ties.push("has an identity of its own that a copy can't share");
    }
    if (ties.length > 0) {
      continue;
    }
    const scale = save.actors.get(one.item.object)!.transform.scale;
    const actor = addCopy(save, parts, placedIn(save.actors.get(holder)!.transform, seat.place, scale));
    const place = findSlot(save, edit);
    place.items.push({ object: actor, turn: 0, part: 0 });
    save.slots(slotsPart(save, actor)!).attachedTo = partOf(save, place.holder, seat.part);
    setWhole(save, actor);
    return [actorLabel(save, actor), actorLabel(save, place.holder), ...partsOf(save, actor).records.map((reference) => recordLabel(save, reference))];
  }
  throw new Refusal(`no ${shortName(path)} in this save can be copied: ${ties.length === 0 ? "none is in a slot by itself" : `it ${ties.join(", and ")}`}`);
}

/** An object like the part of that name on another holder of the same kind. */
function likeIn(save: Save, part: string, holder: number): ObjectRecord | undefined {
  const { type } = save.object(holder);
  return save.objects.find((record, index) => record.outer >= 0 && save.nameOf(index) === part && save.object(record.outer).type === type);
}

/** Makes a copied item a whole one, or a copied store an empty one, whatever the item it was copied from had left. */
function setWhole(save: Save, actor: number): void {
  const item = itemComponent(save, actor)!;
  if (isStore(item)) {
    property(item, "storedSubItemType").value = null;
    property(item, "Amount").value = 0;
  } else {
    property(item, "Amount").value = Math.round(numberOf(item, "Capacity") * WHOLE_ITEM);
  }
}

/** The path of something this store can hold: what is in another of its class somewhere in the save. */
function contentsPath(save: Save, store: number, contents: string): string {
  const paths = new Set<string>();
  for (const actor of save.level.actors.filter((line) => save.object(line.object).type === save.object(store).type)) {
    const inside = assetOf(optionalValue(itemComponent(save, actor.object) ?? [], "storedSubItemType"));
    if (inside !== null) {
      paths.add(inside);
    }
  }
  const found = [...paths].filter((path) => path === contents || shortName(path) === contents);
  if (found.length !== 1) {
    const seen = paths.size === 0 ? "none here holds anything" : `those here hold ${[...paths].map(shortName).sort().join(", ")}`;
    throw new Refusal(`nothing in this save shows that a ${save.kind(store)} can hold ${contents}: ${seen}`);
  }
  return found[0]!;
}

/** Whether the item is one that stores another, such as a canister or a tank: its amount is that of what is in it. */
function isStore(item: Property[]): boolean {
  return property(item, "Discrete").value !== true && (assetOf(optionalValue(item, "storedSubItemType")) !== null || numberOf(item, "Amount") === 0);
}

function setAmount(save: Save, edit: SlotEdit): void {
  const { items } = findSlot(save, edit);
  const actor = items[0]?.object;
  const item = actor === undefined ? undefined : itemComponent(save, actor);
  if (actor === undefined || item === undefined) {
    throw new Refusal(`the slot ${edit.slot} of ${edit.holder} holds nothing with an amount`);
  }
  const name = readItem(save, actor).item;
  const store = isStore(item);
  if (edit.contents !== undefined) {
    if (!store) {
      throw new Refusal(`${name} doesn't store anything, so it has no contents to set`);
    }
    const held = property(item, "storedSubItemType");
    if (edit.contents === null) {
      if (edit.amount !== undefined && edit.amount !== 0) {
        throw new Refusal("a store with nothing in it has the amount 0");
      }
      held.value = null;
      property(item, "Amount").value = 0;
      return;
    }
    const like = property(item, "ItemType").value as { asset: string; mark: number };
    held.value = { asset: contentsPath(save, actor, edit.contents), mark: like.mark };
  }
  if (edit.amount === undefined) {
    if (edit.contents !== undefined && numberOf(item, "Amount") === 0) {
      throw new Refusal(`give an amount of ${edit.contents} for ${name}, up to ${numberOf(item, "Capacity")}`);
    }
    return;
  }
  if (property(item, "Discrete").value === true) {
    if (Math.round(edit.amount * WHOLE_ITEM) !== numberOf(item, "Amount")) {
      throw new Refusal(`${name} is one thing, whose amount doesn't change`);
    }
    return;
  }
  const capacity = numberOf(item, "Capacity");
  const amount = Math.round(edit.amount * WHOLE_ITEM);
  if (!(amount > 0) || amount > Math.round(capacity * WHOLE_ITEM)) {
    throw new Refusal(`the amount of ${name} is more than 0 and at most ${capacity}${store ? "; to empty it, set its contents to null" : ""}`);
  }
  if (store && assetOf(property(item, "storedSubItemType").value) === null) {
    throw new Refusal(`${name} is empty: say what the ${edit.amount} is of, in contents`);
  }
  property(item, "Amount").value = amount;
}

export function setSlot(save: Save, edit: SlotEdit): EditResult {
  if (edit.item === undefined && edit.amount === undefined && edit.contents === undefined) {
    throw new Refusal("say what the slot holds, how much of it, or what is stored in it");
  }
  const first = findSlot(save, edit).items[0]?.object;
  const before = first === undefined ? undefined : readItem(save, first);
  const touched: string[] = [];
  const path = first === undefined ? null : itemPath(save, first);
  const same = first !== undefined && typeof edit.item === "string" && (before!.item === edit.item || path === edit.item);
  if (edit.item !== undefined && !same) {
    if (edit.item === null && (edit.amount !== undefined || edit.contents !== undefined)) {
      throw new Refusal("an empty slot has no amount and no contents");
    }
    const filling = edit.item === null ? undefined : planFilling(save, edit, edit.item);
    if (first !== undefined) {
      touched.push(...empty(save, edit));
    }
    if (filling !== undefined) {
      touched.push(...fill(save, edit, filling));
    }
  }
  if (edit.amount !== undefined || edit.contents !== undefined) {
    setAmount(save, edit);
  }
  const last = findSlot(save, edit).items[0]?.object;
  if (last !== undefined) {
    touched.push(actorLabel(save, last));
  }
  const change: Change = {
    what: `the slot ${edit.slot} of ${edit.holder}`,
    from: describeItem(before),
    to: describeItem(last === undefined ? undefined : readItem(save, last)),
  };
  return change.from === change.to ? { changes: [], touched: [] } : { changes: [change], touched };
}

