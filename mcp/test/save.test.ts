import assert from "node:assert/strict";
import { test } from "node:test";
import { addCopy, partsOf, removeActor, tiesOf } from "../src/save/actors.ts";
import { problemsOf } from "../src/save/check.ts";
import { compareSaves } from "../src/save/compare.ts";
import { readContent, writeContent } from "../src/save/level.ts";
import { pack, unpack } from "../src/save/packed.ts";
import { property } from "../src/save/properties.ts";
import { Save } from "../src/save/save.ts";
import { madeUpSave } from "./made-up.ts";

const actorOf = (save: Save, kind: string) => [...save.actors.keys()].find((actor) => save.kind(actor) === kind)!;

test("a save written back unchanged unpacks to the same bytes", () => {
  const { content } = unpack(madeUpSave());
  assert.ok(writeContent(readContent(content)).equals(content));
  assert.ok(unpack(pack(content)).content.equals(content));
  assert.ok(unpack(Save.open(madeUpSave()).toFile()).content.equals(content));
});

test("reading every part and storing it changes nothing", () => {
  const file = madeUpSave();
  const save = Save.open(file);
  assert.deepEqual(problemsOf(save), []);
  save.store();
  assert.ok(writeContent(save.content).equals(unpack(file).content));
});

test("a packed file has the game's window size and its unpacked size in the header", () => {
  const file = madeUpSave();
  assert.equal(file.subarray(16, 18).toString("hex"), "4889");
  assert.equal(file.readUInt32LE(12), unpack(file).content.length);
});

test("a file that is not a whole save is refused", () => {
  const file = madeUpSave();
  assert.throws(() => unpack(Buffer.from("something else entirely")), /not a packed Astroneer save/);
  assert.throws(() => unpack(file.subarray(0, file.length - 40)), /does not unpack/);
  assert.throws(() => unpack(Buffer.concat([file, Buffer.from([0])])), /after its packed part/);
  const { content } = unpack(file);
  assert.throws(() => Save.open(pack(Buffer.concat([content, Buffer.from([0])]))), /after its last part/);
  assert.throws(() => Save.open(pack(content.subarray(0, content.length - 3))));
});

test("a value of a type the reader doesn't know is carried over, and stops adding and removing", () => {
  const file = madeUpSave({ unknownValue: true });
  const save = Save.open(file);
  const odd = save.only("/Script/Astro.MadeUp");
  assert.deepEqual(property(save.properties(odd), "Unread").value, { raw: Buffer.from([1, 2, 3, 4]) });
  assert.ok(unpack(save.toFile()).content.equals(unpack(file).content));
  const ore = partsOf(save, actorOf(save, "Made_Ore"));
  assert.throws(() => addCopy(save, ore, save.actors.get(ore.actor)!.transform), /can't read a value of MadeUp \(Unread\)/);
});

test("a copied item agrees with the save, and removing it again leaves the save as it was", () => {
  const file = madeUpSave();
  const before = Save.open(file);
  const save = Save.open(file);
  const ore = partsOf(save, actorOf(save, "Made_Ore"));
  assert.deepEqual(tiesOf(save, ore), []);
  const copy = addCopy(save, ore, { rotation: [0, 0, 0, 1], position: [1, 2, 3], scale: [1, 1, 1] });
  const name = save.nameOf(copy);
  assert.deepEqual(problemsOf(save), []);
  const added = compareSaves(before, save);
  assert.deepEqual([added.changed, added.removed], [[], []]);
  assert.equal(added.added.length, ore.objects.length + ore.records.length);

  const again = Save.open(save.toFile());
  assert.deepEqual(problemsOf(again), []);
  removeActor(again, partsOf(again, [...again.actors.keys()].find((actor) => again.nameOf(actor) === name)!));
  assert.deepEqual(problemsOf(again), []);
  const { added: left, removed, changed } = compareSaves(before, again);
  assert.deepEqual([left, removed, changed], [[], [], []]);
});

test("a freed record place is used by the next copy", () => {
  const save = Save.open(madeUpSave());
  const canister = partsOf(save, actorOf(save, "ResourceCanister_Reusable"));
  const slots = save.parts(actorOf(save, "Storage_Medium")).find((part) => save.hasSlots(part))!;
  save.slots(slots).slots[2]!.items = [];
  const places = save.containerOf("AstroEntityContainer").places.length;
  removeActor(save, canister);
  const ore = partsOf(save, actorOf(save, "Made_Ore"));
  addCopy(save, ore, save.actors.get(ore.actor)!.transform);
  assert.equal(save.containerOf("AstroEntityContainer").places.length, places);
  assert.deepEqual(problemsOf(save), []);
});

test("a save that disagrees with itself is reported", () => {
  const save = Save.open(madeUpSave());
  const entities = save.containerOf("AstroEntityContainer");
  entities.places[2]!.serial = 5;
  save.level.roots.pop();
  const problems = problemsOf(save).join("\n");
  assert.match(problems, /place 2 doesn't lead to its record/);
  assert.match(problems, /listed 0 times/);
});

test("a player's link that leads elsewhere is reported, and seen by comparing", () => {
  const before = Save.open(madeUpSave());
  const save = Save.open(madeUpSave());
  save.content.players[0]!.controller--;
  assert.match(problemsOf(save).join(), /controller isn't where the save says/);
  assert.deepEqual(compareSaves(before, save).changed, ["the players"]);
  save.content.players[0]!.controller++;
  const controller = save.level.actors[save.content.players[0]!.controller]!.object;
  const rest = Buffer.from(save.rest(controller));
  rest.writeInt32LE(1, 4);
  save.setRest(controller, rest);
  assert.match(problemsOf(save).join(), /doesn't lead to the player's state/);
  assert.equal(compareSaves(before, save).changed.length, 1);
});

test("comparing tells a changed value apart from a changed number of an object", () => {
  const before = Save.open(madeUpSave());
  const after = Save.open(madeUpSave({ bytes: 251 }));
  const { added, removed, changed } = compareSaves(before, after);
  assert.deepEqual([added, removed], [[], []]);
  assert.equal(changed.length, 1);
  assert.match(changed[0]!, /^ResearchProgressionComponentContainer/);
});
