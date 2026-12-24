import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { editSave, type Edit, type EditedSave } from "../../src/copies.ts";
import { Refusal } from "../../src/refusal.ts";
import { readHolders, type Holder } from "../../src/edit/containers.ts";
import { readMissions } from "../../src/edit/missions.ts";
import { readPlayer, tetherPosts } from "../../src/edit/player.ts";
import { readResearch } from "../../src/edit/research.ts";
import { unpack } from "../../src/save/packed.ts";
import { Save } from "../../src/save/save.ts";
import { realSaves } from "./saves.ts";

/** Each kind of edit on the largest and the smallest save, and the player's place on one where they stand free. */

const saves = realSaves().sort((a, b) => readFileSync(b.path).length - readFileSync(a.path).length);
const largest = readFileSync(saves[0]!.path);
const smallest = readFileSync(saves.at(-1)!.path);

function note(context: TestContext, { unchanged, changed, added, removed }: EditedSave): void {
  context.diagnostic(`${unchanged} parts unchanged, ${changed.length} changed, ${added.length} added, ${removed.length} removed`);
}

const sameContent = (one: Buffer, other: Buffer) => unpack(one).content.equals(unpack(other).content);

for (const [which, file] of [["largest", largest], ["smallest", smallest]] as const) {
  test(`bytes, an unlock and a mission's progress change in the ${which} save, and changing them back gives its first bytes`, (context) => {
    const save = Save.open(file);
    const research = readResearch(save);
    const objective = readMissions(save).active
      .flatMap(({ mission, objectives }) => objectives.map((one) => ({ mission, ...one })))
      .find((one) => one.kind !== "CatalogUnlock" && one.progress + 1 < one.goal && Number.isInteger(one.progress));
    const tries = research.locked.values();
    const there: Edit[] = [{ edit: "bytes", bytes: 5000 }];
    const back: Edit[] = [{ edit: "bytes", bytes: research.bytes }];
    if (objective !== undefined) {
      const { mission, number, progress } = objective;
      there.push({ edit: "mission", mission, objective: number, progress: progress + 1 });
      back.push({ edit: "mission", mission, objective: number, progress });
    }
    let result: EditedSave | undefined;
    let item = "";
    while (result === undefined) {
      item = tries.next().value!;
      try {
        result = editSave(file, [...there, { edit: "unlocked", item, unlocked: true }]);
      } catch (error) {
        assert.ok(error instanceof Refusal, String(error));
      }
    }
    const after = Save.open(result.file);
    assert.equal(readResearch(after).bytes, 5000);
    assert.deepEqual(readResearch(after).unlocked, [...research.unlocked, item]);
    assert.ok(!sameContent(result.file, file));
    const undone = editSave(result.file, [...back, { edit: "unlocked", item, unlocked: false }]);
    assert.ok(sameContent(undone.file, file));
    note(context, result);
  });
}

function findSlot(holders: Holder[], wanted: (holder: Holder, held: Holder["slots"][number]["held"]) => boolean): { holder: string; slot: string } {
  for (const holder of holders) {
    const slot = holder.slots.find((one) => wanted(holder, one.held));
    if (slot !== undefined) {
      return { holder: holder.holder, slot: slot.slot };
    }
  }
  throw new Error("the save has no such slot to try");
}

test("a backpack slot is filled, an ore's amount halved and a canister filled in one copy", (context) => {
  const holders = readHolders(Save.open(largest));
  const empty = findSlot(holders.map((holder) => ({ ...holder, slots: holder.slots.filter((slot) => /^Item Slot/.test(slot.slot)) })), (holder, held) => holder.isBackpack && held.length === 0);
  const ore = findSlot(holders, (holder, held) => holder.kind === "Storage_Medium" && held[0]?.item === "Resin");
  const canister = findSlot(holders, (_, held) => held[0]?.item === "LiquidCanister" && held[0].contents === null);
  const result = editSave(largest, [
    { edit: "slot", ...empty, item: "Resin" },
    { edit: "slot", ...ore, amount: 0.5 },
    { edit: "slot", ...canister, contents: "Sediment", amount: 1 },
  ]);
  const after = readHolders(Save.open(result.file));
  const held = ({ holder, slot }: { holder: string; slot: string }) => after.find((one) => one.holder === holder)!.slots.find((one) => one.slot === slot)!.held[0];
  assert.deepEqual([held(empty)?.item, held(empty)?.amount], ["Resin", 1]);
  assert.equal(held(ore)?.amount, 0.5);
  assert.deepEqual([held(canister)?.contents, held(canister)?.amount], ["Sediment", 1]);
  note(context, result);
});

test("an ore taken out of a storage and put back sits where it was, to a centimetre", () => {
  const save = Save.open(largest);
  const places = readHolders(save).filter((holder) => holder.kind === "Storage_Medium")
    .flatMap((holder) => holder.slots.filter((slot) => slot.held[0]?.item === "Resin").map((slot) => ({ holder: holder.holder, slot: slot.slot })));
  // The slot the most storages keep it in comes first: there it is the likeliest to have its like.
  const count = (slot: string) => places.filter((place) => place.slot === slot).length;
  places.sort((a, b) => count(b.slot) - count(a.slot));
  const positionIn = (one: Save, place: { holder: string; slot: string }) => {
    const holder = one.level.actors.find((actor) => one.nameOf(actor.object) === place.holder)!.object;
    const slots = one.slots(one.parts(holder).find((part) => one.hasSlots(part))!);
    return one.actors.get(slots.slots.find((slot) => slot.name === place.slot)!.items[0]!.object)!.transform.position;
  };
  for (const place of places) {
    const { file: without } = editSave(largest, [{ edit: "slot", ...place, item: null }]);
    let again: Save;
    try {
      again = Save.open(editSave(without, [{ edit: "slot", ...place, item: "Resin" }]).file);
    } catch (error) {
      // An ore no other storage holds in the same way is refused: the next one may have its like.
      if (error instanceof Refusal) {
        continue;
      }
      throw error;
    }
    assert.ok(Math.hypot(...positionIn(save, place).map((value, axis) => value - positionIn(again, place)[axis]!)) < 1);
    return;
  }
  throw new Error("no ore in a storage of this save has its like in another");
});

test("the player moves to a tether post in a save where they stand free", (context) => {
  for (const { path } of saves) {
    const file = readFileSync(path);
    const save = Save.open(file);
    const { seat, onTether, planet } = readPlayer(save);
    const post = tetherPosts(save).find((one) => one.planet === planet);
    if (seat === null && !onTether && post !== undefined) {
      const result = editSave(file, [{ edit: "player", tetherPost: post.post }]);
      assert.ok(tetherPosts(Save.open(result.file)).find((one) => one.post === post.post)!.metersAway <= 3);
      note(context, result);
      return;
    }
  }
  throw new Error("the player stands free in none of the saves");
});
