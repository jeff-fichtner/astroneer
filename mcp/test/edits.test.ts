import assert from "node:assert/strict";
import { test } from "node:test";
import { editSave, type Edit } from "../src/copies.ts";
import { Refusal } from "../src/refusal.ts";
import { readHolders, type HeldItem } from "../src/edit/containers.ts";
import { readMissions } from "../src/edit/missions.ts";
import { readPlayer, tetherPosts } from "../src/edit/player.ts";
import { readResearch } from "../src/edit/research.ts";
import { readGateways, readMachines } from "../src/edit/world.ts";
import { unpack } from "../src/save/packed.ts";
import { Save } from "../src/save/save.ts";
import { playerStateOf } from "../src/save/references.ts";
import { madeUpSave, usual as usualWorld } from "./made-up.ts";

const usual = madeUpSave();
const holders = readHolders(Save.open(usual));
const [box, otherBox, mixedBox, foldedBox] = holders.filter((holder) => holder.kind === "Storage_Medium").map((holder) => holder.holder) as [string, string, string, string];
const backpack = holders.find((holder) => holder.isBackpack)!.holder;

const edited = (file: Buffer, ...edits: Edit[]) => Save.open(editSave(file, edits).file);
const refuses = (file: Buffer, edit: Edit, reason: RegExp) => assert.throws(() => editSave(file, [edit]), (error) => error instanceof Refusal && reason.test(error.message));
const slot = (save: Save, holder: string, name: string): HeldItem | undefined => readHolders(save).find((one) => one.holder === holder)!.slots.find((one) => one.slot === name)!.held[0];
const missionOf = (save: Save, id: string) => readMissions(save).active.find((mission) => mission.mission === id)!;
const positionOf = (save: Save, name: string) => save.level.actors.find((actor) => save.nameOf(actor.object) === name)!.transform.position;

test("bytes change and nothing else does", () => {
  const { changes, changed, added, removed } = editSave(usual, [{ edit: "bytes", bytes: 5000 }]);
  assert.deepEqual(changes, [{ what: "bytes", from: 250.5, to: 5000 }]);
  assert.deepEqual([changed.length, added, removed], [1, [], []]);
  assert.equal(readResearch(edited(usual, { edit: "bytes", bytes: 5000 })).bytes, 5000);
  refuses(usual, { edit: "bytes", bytes: -1 }, /zero or more/);
});

test("an edit undone gives the first save's bytes back", () => {
  const there: Edit[] = [
    { edit: "bytes", bytes: 1 },
    { edit: "unlocked", item: "Beta", unlocked: true },
    { edit: "mission", mission: "Dig", objective: 1, progress: 4 },
    { edit: "slot", holder: box, slot: "ChildSlot1", amount: 1 },
  ];
  const back: Edit[] = [
    { edit: "bytes", bytes: 250.5 },
    { edit: "unlocked", item: "Beta", unlocked: false },
    { edit: "mission", mission: "Dig", objective: 1, progress: 1 },
    { edit: "slot", holder: box, slot: "ChildSlot1", amount: 0.5 },
  ];
  const { file } = editSave(usual, there);
  assert.ok(!unpack(file).content.equals(unpack(usual).content));
  assert.ok(unpack(editSave(file, back).file).content.equals(unpack(usual).content));
});

test("unlocking keeps the objectives about unlocking in step", () => {
  const save = edited(usual, { edit: "unlocked", item: "Beta", unlocked: true });
  assert.deepEqual(readResearch(save).unlocked, ["Alpha", "Beta"]);
  assert.equal(missionOf(save, "UnlockMany").objectives[0]!.progress, 2);
  assert.equal(missionOf(save, "UnlockBeta").objectives[0]!.progress, 1);
  const locked = edited(usual, { edit: "unlocked", item: "Alpha", unlocked: false });
  assert.deepEqual(readResearch(locked).unlocked, []);
  assert.equal(missionOf(locked, "UnlockMany").objectives[0]!.progress, 0);
});

test("unlocking that would finish a mission is refused, as is an item the catalog doesn't have", () => {
  const { file } = editSave(usual, [{ edit: "unlocked", item: "Beta", unlocked: true }]);
  refuses(file, { edit: "unlocked", item: "Gamma", unlocked: true }, /would finish the mission UnlockMany/);
  refuses(usual, { edit: "unlocked", item: "Delta", unlocked: true }, /no item Delta/);
  refuses(usual, { edit: "unlocked", item: "Alpha", unlocked: true }, /already is that way/);
});

test("an objective's progress changes, up to where the game finishes the mission", () => {
  assert.equal(missionOf(edited(usual, { edit: "mission", mission: "Dig", objective: 1, progress: 5 }), "Dig").objectives[0]!.progress, 5);
  const { file } = editSave(usual, [{ edit: "mission", mission: "Dig", objective: 1, progress: 5 }]);
  refuses(file, { edit: "mission", mission: "Dig", objective: 2, progress: 1 }, /would finish the mission Dig/);
  refuses(usual, { edit: "mission", mission: "Dig", objective: 1, progress: 6 }, /to the goal, 5/);
  refuses(usual, { edit: "mission", mission: "Dig", objective: 3, progress: 1 }, /no number 3/);
  refuses(usual, { edit: "mission", mission: "Land", objective: 1, progress: 1 }, /already completed/);
  refuses(usual, { edit: "mission", mission: "Fly", objective: 1, progress: 1 }, /not active/);
  refuses(usual, { edit: "mission", mission: "UnlockMany", objective: 1, progress: 2 }, /follows from what is unlocked/);
});

test("a new item goes into an empty slot whole, where its kind sits in that slot elsewhere", () => {
  const save = edited(usual, { edit: "slot", holder: box, slot: "ChildSlot4", item: "Made_Ore_IT" });
  assert.deepEqual(slot(save, box, "ChildSlot4"), { item: "Made_Ore_IT", amount: 1, capacity: 1, contents: null });
  const newest = save.level.actors.at(-1)!;
  assert.deepEqual(newest.transform.position.map(Math.round), [1025, 100, 120003]);
  const scene = save.record(save.record(save.entityOf(newest.object)!).owner);
  const world = scene.properties[0]!.value as { properties: { value: { numbers: number[] } }[] };
  assert.deepEqual(world.properties[1]!.value.numbers.slice(0, 3), newest.transform.position);
});

test("another kind of item in the slot says where a new one sits, once both are seen in one slot", () => {
  const save = edited(usual, { edit: "slot", holder: box, slot: "ChildSlot4", item: "Made_Clay_IT" });
  assert.deepEqual(save.level.actors.at(-1)!.transform.position.map(Math.round), [1025, 100, 120007]);
});

test("a slot is emptied, and one item is replaced by another", () => {
  const save = edited(usual, { edit: "slot", holder: box, slot: "ChildSlot1", item: null });
  assert.equal(slot(save, box, "ChildSlot1"), undefined);
  const { changes, file } = editSave(usual, [{ edit: "slot", holder: box, slot: "ChildSlot1", item: "Made_Clay_IT", amount: 0.25 }]);
  assert.deepEqual(changes, [{ what: `the slot ChildSlot1 of ${box}`, from: "0.5 Made_Ore_IT", to: "0.25 Made_Clay_IT" }]);
  assert.equal(slot(Save.open(file), box, "ChildSlot1")!.amount, 0.25);
});

test("a canister is filled and emptied", () => {
  const { file } = editSave(usual, [{ edit: "slot", holder: box, slot: "ChildSlot3", contents: "Made_Clay_IT", amount: 0.5 }]);
  assert.deepEqual(slot(Save.open(file), box, "ChildSlot3"), { item: "ResourceCanister_Reusable_IT", amount: 0.5, capacity: 1, contents: "Made_Clay_IT" });
  assert.equal(slot(edited(file, { edit: "slot", holder: box, slot: "ChildSlot3", contents: null }), box, "ChildSlot3")!.amount, 0);
  refuses(usual, { edit: "slot", holder: box, slot: "ChildSlot3", amount: 1 }, /ResourceCanister_Reusable_IT is empty/);
  refuses(usual, { edit: "slot", holder: box, slot: "ChildSlot3", contents: "Made_Clay_IT" }, /give an amount/);
  refuses(usual, { edit: "slot", holder: box, slot: "ChildSlot3", contents: "Water", amount: 1 }, /can hold Water: those here hold Made_Clay_IT/);
  refuses(usual, { edit: "slot", holder: box, slot: "ChildSlot1", contents: "Made_Ore_IT", amount: 1 }, /doesn't store anything/);
});

test("the backpack's empty item slot takes an item, close to the pack", () => {
  const save = edited(usual, { edit: "slot", holder: backpack, slot: "Item Slot 2", item: "Made_Ore_IT" });
  assert.equal(slot(save, backpack, "Item Slot 2")!.amount, 1);
  const added = save.level.actors.at(-1)!.transform.position;
  assert.ok(Math.hypot(...added.map((value, axis) => value - positionOf(save, backpack)[axis]!)) < 100);
});

test("a slot edit without grounds in the save is refused", () => {
  refuses(usual, { edit: "slot", holder: foldedBox, slot: "ChildSlot1", item: "Made_Ore_IT" }, /nothing in this save shows how Made_Ore_IT sits/);
  refuses(usual, { edit: "slot", holder: backpack, slot: "Aux Slot Left", item: "Made_Ore_IT" }, /fits the slot Aux Slot Left/);
  refuses(usual, { edit: "slot", holder: box, slot: "ChildSlot4", item: "Gold" }, /no slot in this save holds Gold/);
  refuses(usual, { edit: "slot", holder: otherBox, slot: "ChildSlot9", item: null }, /no slot ChildSlot9/);
  refuses(usual, { edit: "slot", holder: "Nothing", slot: "ChildSlot1", item: null }, /no Nothing/);
  refuses(usual, { edit: "slot", holder: box, slot: "ChildSlot1", amount: 2 }, /at most 1/);
  refuses(usual, { edit: "slot", holder: box, slot: "ChildSlot4", item: null }, /already is that way/);
});

test("the player moves above a tether post with all they carry", () => {
  const post = tetherPosts(Save.open(usual)).find((one) => one.planet === "Sylva")!.post;
  const before = Save.open(usual);
  const save = edited(usual, { edit: "player", tetherPost: post });
  const { position } = readPlayer(save);
  assert.deepEqual(position.map(Math.round), [0, 120250, 0]);
  const pack = positionOf(save, backpack);
  const apart = (one: number[], other: number[]) => Math.hypot(...one.map((value, axis) => value - other[axis]!));
  assert.ok(Math.abs(apart(position, pack) - apart(readPlayer(before).position, positionOf(before, backpack))) < 0.1);
});

test("the player stays when they sit, are on a tether, or the post is on another planet", () => {
  const posts = tetherPosts(Save.open(usual));
  const near = posts.find((one) => one.planet === "Sylva")!.post;
  const far = posts.find((one) => one.planet === "Glacio")!.post;
  refuses(usual, { edit: "player", tetherPost: far }, /is on Glacio and the player is on Sylva/);
  refuses(usual, { edit: "player", tetherPost: "Nowhere" }, /no tether post Nowhere/);
  refuses(madeUpSave({ seated: true }), { edit: "player", tetherPost: near }, /sits in Made_Seat/);
  refuses(madeUpSave({ tethered: true }), { edit: "player", tetherPost: near }, /on a tether/);
});

test("gateways and machines are read by planet", () => {
  const save = Save.open(usual);
  assert.deepEqual(readGateways(save).planets[0], { planet: "Sylva", engineOn: false, chambersKnown: 2, chambersOn: 1 });
  assert.deepEqual(readMachines(save).map((machine) => machine.machine), [box, otherBox, mixedBox, foldedBox]);
});

test("taking out an item leaves the player's controller, state and character theirs", () => {
  const kindsOf = (save: Save) => {
    const [player] = save.content.players;
    const controller = save.level.actors[player!.controller]!.object;
    return [save.nameOf(controller), save.nameOf(playerStateOf(save, controller)!), save.nameOf(player!.pawn)];
  };
  const first = kindsOf(Save.open(usual));
  assert.deepEqual(first.slice(0, 2), ["PlayControllerInstance_C_2147470000", "PlayerState"]);
  assert.deepEqual(kindsOf(edited(usual, { edit: "slot", holder: box, slot: "ChildSlot1", item: null })), first);
  assert.deepEqual(kindsOf(edited(usual, { edit: "slot", holder: box, slot: "ChildSlot1", item: "Made_Clay_IT" })), first);
  assert.deepEqual(kindsOf(edited(usual, { edit: "slot", holder: box, slot: "ChildSlot4", item: "Made_Ore_IT" })), first);
});

test("a thing with an identity of its own can be taken out and not copied", () => {
  refuses(usual, { edit: "slot", holder: backpack, slot: "Item Slot 2", item: "Made_Piece_IT" }, /identity of its own/);
  assert.equal(slot(edited(usual, { edit: "slot", holder: mixedBox, slot: "ChildSlot1", item: null }), mixedBox, "ChildSlot1"), undefined);
});

test("a tank is a store like a canister, and takes what others of its class hold", () => {
  refuses(usual, { edit: "slot", holder: mixedBox, slot: "ChildSlot2", amount: 1 }, /Oxygen_Tank_Small_IT is empty/);
  refuses(usual, { edit: "slot", holder: mixedBox, slot: "ChildSlot2", contents: "Made_Clay_IT", amount: 1 }, /none here holds anything/);
});

test("a new canister is empty, whatever the copied one held", () => {
  const save = edited(usual, { edit: "slot", holder: box, slot: "ChildSlot3", item: null }, { edit: "slot", holder: otherBox, slot: "ChildSlot3", item: "ResourceCanister_Reusable_IT" });
  assert.deepEqual([slot(save, otherBox, "ChildSlot3")!.amount, slot(save, otherBox, "ChildSlot3")!.contents], [0, null]);
});

test("a small change of an amount counts and is told", () => {
  const { changes } = editSave(usual, [{ edit: "bytes", bytes: 1 }, { edit: "slot", holder: box, slot: "ChildSlot1", amount: 0.5001 }]);
  assert.equal(changes[1]!.to, "0.500101 Made_Ore_IT");
});

test("an objective that names several items counts those that are unlocked", () => {
  const [alpha, beta, gamma] = usualWorld.known as [string, string, string];
  const world = madeUpSave({ missions: [{ id: "Three", goals: [{ kind: "CatalogUnlock", targets: [alpha, beta, gamma], progress: 1, goal: 3 }] }] });
  const two = editSave(world, [{ edit: "unlocked", item: "Beta", unlocked: true }]).file;
  assert.equal(missionOf(Save.open(two), "Three").objectives[0]!.progress, 2);
  assert.equal(missionOf(edited(two, { edit: "unlocked", item: "Alpha", unlocked: false }), "Three").objectives[0]!.progress, 1);
  refuses(two, { edit: "unlocked", item: "Gamma", unlocked: true }, /would finish the mission Three/);
});

test("something unread stops only the edits that add or remove", () => {
  for (const world of [madeUpSave({ unknownValue: true }), madeUpSave({ unknownData: true })]) {
    assert.equal(readResearch(edited(world, { edit: "bytes", bytes: 3 })).bytes, 3);
    refuses(world, { edit: "slot", holder: box, slot: "ChildSlot1", item: null }, /can't read .*MadeUp/);
  }
});

test("a disagreement the save came with doesn't stop an edit that adds or removes", () => {
  const world = madeUpSave({ dangling: true });
  assert.equal(slot(edited(world, { edit: "slot", holder: box, slot: "ChildSlot1", item: null }), box, "ChildSlot1"), undefined);
  assert.equal(slot(edited(world, { edit: "slot", holder: box, slot: "ChildSlot4", item: "Made_Ore_IT" }), box, "ChildSlot4")!.amount, 1);
});

test("edits that undo one another, or set what is there, write nothing", () => {
  refuses(usual, { edit: "bytes", bytes: 250.5 }, /already is that way/);
  assert.throws(() => editSave(usual, [{ edit: "unlocked", item: "Beta", unlocked: true }, { edit: "unlocked", item: "Beta", unlocked: false }]), /leave the save as it is/);
});

test("the hose and the controller go where the player goes", () => {
  const post = tetherPosts(Save.open(usual)).find((one) => one.planet === "Sylva")!.post;
  const save = edited(usual, { edit: "player", tetherPost: post });
  const { position } = readPlayer(save);
  for (const kind of ["SedimentHose", "PlayControllerInstance"]) {
    const line = save.level.actors.find((actor) => save.kind(actor.object) === kind)!;
    assert.ok(Math.hypot(...line.transform.position.map((value, axis) => value - position[axis]!)) < 100, kind);
  }
});
