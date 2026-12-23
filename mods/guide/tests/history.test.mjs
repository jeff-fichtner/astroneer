import assert from "node:assert/strict";
import { test } from "node:test";
import { historyFor } from "./lua.mjs";

const at = (planet, save = "SAVE_2") => ({ save, planet });
const task = (id, title) => ({ id, title });
const situation = (more = {}) => ({
  save: "SAVE_2", planet: "Terran", done: {}, rewards: [], unlocked: {}, active: [],
  missions: { m1: { title: "Mission One" }, m2: { title: "Mission Two" } }, ...more,
});
const objective = (progress, goal = 10) => ({ text: "Use samples", progress, goal });

test("a suggestions line is written when the top tasks change, and not while a number in one counts down", async () => {
  const { suggested } = await historyFor({ suggestions: [
    { state: at("Terran"), shows: "full", tasks: [task("m1", "Earn 1,204 more bytes"), task("m2", "Gather 1 Compound")] },
    { state: at("Terran"), shows: "full", tasks: [task("m1", "Earn 1,100 more bytes"), task("m2", "Gather 1 Compound")] },
    { state: at("Terran"), shows: "full", tasks: [task("m2", "Gather 1 Compound"), task("m1", "Earn 1,100 more bytes")] },
  ] });
  assert.deepEqual(suggested[0], ["SAVE_2", "Terran", "full", "m1|Earn 1,204 more bytes", "m2|Gather 1 Compound"]);
  assert.equal(suggested[1], null);
  assert.deepEqual(suggested[2].slice(3), ["m2|Gather 1 Compound", "m1|Earn 1,100 more bytes"]);
});

test("a new planet, save or panel setting starts a new suggestions line", async () => {
  const tasks = [task("m1", "Gather 1 Compound")];
  const { suggested } = await historyFor({ suggestions: [
    { state: at("Terran"), shows: "full", tasks }, { state: at("TerranMoon"), shows: "full", tasks },
    { state: at("TerranMoon"), shows: "hidden", tasks }, { state: at("TerranMoon", "SAVE_1"), shows: "hidden", tasks },
  ] });
  assert.ok(suggested.every((line) => line !== null));
});

test("the first look at a save writes no actions", async () => {
  const { did } = await historyFor({ situations: [situation({ done: { m1: true }, active: [{ id: "m2", objectives: [objective(3)] }] })] });
  assert.deepEqual(did, []);
});

test("progress, a finished mission, a claimed reward, an unlock and a new planet are each an action", async () => {
  const items = { "/Game/Shuttle": { name: "Small Shuttle" } };
  const { did } = await historyFor({ items, situations: [
    situation({ active: [{ id: "m2", objectives: [objective(3)] }], rewards: ["m1"], done: { m1: true } }),
    situation({ planet: "TerranMoon", active: [{ id: "m2", objectives: [objective(4)] }], done: { m1: true, m3: true }, unlocked: { "/Game/Shuttle": true } }),
  ] });
  assert.deepEqual(did, [
    ["arrived", "", "TerranMoon"],
    ["unlocked", "", "Small Shuttle"],
    ["progress", "m2", "Mission Two", "Use samples 4/10"],
    ["finished", "m3", "m3"],
    ["claimed", "m1", "Mission One"],
  ]);
});

test("switching saves writes no actions for the difference between them", async () => {
  const { did } = await historyFor({ situations: [
    situation({ active: [{ id: "m2", objectives: [objective(3)] }] }),
    situation({ save: "SAVE_1", active: [{ id: "m2", objectives: [objective(9)] }], done: { m1: true } }),
  ] });
  assert.deepEqual(did, []);
});
