import { assetOf, itemsOf, optionalValue, property, type Property } from "../save/properties.ts";
import type { EntityRecord } from "../save/records.ts";
import { recordKey, shortName, type Save } from "../save/save.ts";
import { recordLabel } from "../save/compare.ts";
import type { Change, EditResult } from "./change.ts";
import { Refusal } from "../refusal.ts";
import { matchUnlockMissions } from "./missions.ts";

const PROGRESSION = "ResearchProgressionComponentContainer";

export interface Research {
  bytes: number;
  /** All bytes earned so far. */
  bytesEarned: number;
  unlocked: string[];
  locked: string[];
}

/** The world's research: the record of the entity behind the game's state. Each player's own record in a save is unused. */
export function researchRecord(save: Save): EntityRecord {
  const state = save.objects.findIndex((record) => record.outer === -1 && record.type.endsWith("GameState_Instance_C"));
  if (state < 0) {
    throw new Error("the save has no game state");
  }
  const entity = save.entityOf(state);
  if (entity === undefined) {
    throw new Error("the save's game state has no entity");
  }
  const key = recordKey(entity);
  const found = save.containerOf(PROGRESSION).records.find((record) => recordKey(record.owner) === key);
  if (found === undefined) {
    throw new Error("the save keeps no research for its world");
  }
  return found;
}

function balance(record: EntityRecord): Property {
  const found = property(record.properties, "CurrentPointBalance");
  if (typeof found.value !== "number") {
    throw new Error("the bytes are not kept as a number");
  }
  return found;
}

function paths(record: EntityRecord, name: string): string[] {
  return itemsOf(property(record.properties, name).value).map((item) => {
    const path = assetOf(item);
    if (path === null) {
      throw new Error(`${name} holds something that isn't an item`);
    }
    return path;
  });
}

export function readResearch(save: Save): Research {
  const record = researchRecord(save);
  const unlocked = paths(record, "UnlockedItemTypes");
  const held = new Set(unlocked);
  const total = property(record.properties, "TotalResearch").value;
  const earned = total !== null && typeof total === "object" && "properties" in total ? optionalValue(total.properties, "Points") : undefined;
  if (typeof earned !== "number") {
    throw new Error("the bytes earned are not kept as a number");
  }
  return {
    bytes: balance(record).value as number,
    bytesEarned: earned,
    unlocked: unlocked.map(shortName),
    locked: paths(record, "KnownItemTypes").filter((path) => !held.has(path)).map(shortName),
  };
}

export function setBytes(save: Save, amount: number): EditResult {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Refusal(`bytes can't be ${amount}: they are zero or more`);
  }
  const record = researchRecord(save);
  const held = balance(record);
  const from = held.value as number;
  if (from === amount) {
    return { changes: [], touched: [] };
  }
  held.value = amount;
  return { changes: [{ what: "bytes", from, to: amount }], touched: [recordLabel(save, record.self)] };
}

/** Unlocks or locks one item, and keeps the missions that count unlocked items in step, as the game does. */
export function setUnlocked(save: Save, item: string, unlocked: boolean): EditResult {
  const record = researchRecord(save);
  const matches = paths(record, "KnownItemTypes").filter((path) => shortName(path) === item || path === item);
  if (matches.length === 0) {
    throw new Refusal(`the save's catalog has no item ${item}`);
  }
  if (matches.length > 1) {
    throw new Refusal(`${item} is the name of ${matches.length} items; give the whole path of one: ${matches.join(", ")}`);
  }
  const path = matches[0]!;
  const list = itemsOf(property(record.properties, "UnlockedItemTypes").value);
  const at = list.findIndex((entry) => assetOf(entry) === path);
  if (at >= 0 === unlocked) {
    return { changes: [], touched: [] };
  }
  if (unlocked) {
    const like = itemsOf(property(record.properties, "KnownItemTypes").value).find((entry) => assetOf(entry) === path)!;
    list.push({ ...(like as { asset: string; mark: number }) });
  } else {
    list.splice(at, 1);
  }
  const changes: Change[] = [{ what: `${shortName(path)} is unlocked`, from: !unlocked, to: unlocked }];
  const missions = matchUnlockMissions(save, path, new Set(paths(record, "UnlockedItemTypes")));
  return {
    changes: [...changes, ...missions.changes],
    touched: [recordLabel(save, record.self), ...missions.touched],
  };
}

