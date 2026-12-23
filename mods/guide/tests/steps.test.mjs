import assert from "node:assert/strict";
import { test } from "node:test";
import { tasksFor } from "./lua.mjs";

const at = "/Game/Items/ItemTypes/Components/";
const SMELTER = `${at}Smelter.Smelter_C`, LAB = `${at}ResourceCombiner_IT.ResourceCombiner_IT_C`;
const ROVER = `${at}Rover_XL.Rover_XL_C`;
const SHUTTLE = `${at}Shuttle_T2_ThrusterSlot.Shuttle_T2_ThrusterSlot_C`, THRUSTER = `${at}Thruster_Consumable.Thruster_Consumable_C`;
const item = (id, name, cost, unlocked, recipe = {}, printer) => ({ id, name, cost, unlocked, printer, recipe: Object.entries(recipe).map(([path, count]) => ({ path, count })) });
const raw = (id) => item(id, id, 0, true);
const items = {
  Compound: raw("Compound"), Resin: raw("Resin"), Laterite: raw("Laterite"), Ammonium: raw("Ammonium"), Clay: raw("Clay"),
  Quartz: raw("Quartz"), Lithium: raw("Lithium"), Wolframite: raw("Wolframite"),
  Aluminum: item("Aluminum", "Aluminum", 0, true, { Laterite: 1 }),
  Tungsten: item("Tungsten", "Tungsten", 0, true, { Wolframite: 1 }),
  [SMELTER]: item("Smelter", "Smelting Furnace", 250, true, { Compound: 1, Resin: 2 }, "Medium Printer"),
  [LAB]: item("ResourceCombiner_IT", "Chemistry Lab", 1600, false, { Tungsten: 1 }, "Medium Printer"),
  [ROVER]: item("Rover_XL", "Large Rover", 0, true, {}, "Large Printer"),
  [SHUTTLE]: { ...item("Shuttle_T2_ThrusterSlot", "Small Shuttle", 1500, false, { Aluminum: 2 }, "Large Printer"), row: ROVER },
  [THRUSTER]: item("Thruster_Consumable", "Solid-Fuel Thruster", 500, false, { Aluminum: 1, Ammonium: 1 }, "Small Printer"),
};
const objective = (kind, targets, more = {}) => ({ text: `${kind} text`, kind, targets, progress: 0, goal: 1, planet: "None", hidden: false, optional: false, elsewhere: false, ...more });
const mission = (title, next = [], more = {}) => ({ title, next, needs: [], event: false, ...more });
const one = (o, more = {}) => ({ items, missions: { a: mission("A") }, active: [{ id: "a", objectives: [o] }], ...more });
const first = async (situation) => (await tasksFor(situation))[0];

test("a machine to print starts with the ingredient that is short", async () => {
  const now = await first(one(objective("PrintItem", [SMELTER]), { held: { Compound: 1 } }));
  assert.equal(now.title, "Gather 2 Resin");
  assert.equal(now.detail, "For the Smelting Furnace: 1/1 Compound, 0/2 Resin.");
});

test("a machine whose ingredients are there is printed, and the printer is named", async () => {
  const now = await first(one(objective("PrintItem", [SMELTER]), { held: { Compound: 1, Resin: 2 } }));
  assert.equal(now.title, "Print the Smelting Furnace");
  assert.match(now.detail, /in the Medium Printer/);
});

test("printing one more is asked for when one already stands there", async () => {
  const now = await first(one(objective("PrintItem", [SMELTER]), { held: { [SMELTER]: 1, Compound: 1, Resin: 2 } }));
  assert.equal(now.title, "Print the Smelting Furnace");
});

test("a locked item asks for the bytes that are short, then for the unlock", async () => {
  const asks = (bytes) => first(one(objective("PrintItem", [SHUTTLE]), { bytes }));
  assert.equal((await asks(482)).title, "Earn 1,018 more bytes");
  assert.equal((await asks(1500)).title, "Unlock the Small Shuttle");
});

test("an unlock says which tab of the research catalog, and which card it is a variant on", async () => {
  const shuttle = await first(one(objective("CatalogUnlock", [SHUTTLE]), { bytes: 2045 }));
  assert.equal(shuttle.title, "Unlock the Small Shuttle");
  assert.equal(shuttle.detail, "For 1,500 bytes. You have 2,045.");
  assert.equal(shuttle.where, "Research catalog, Large Printer tab, a variant on the Large Rover's card.");
  const lab = await first(one(objective("CatalogUnlock", [LAB]), { bytes: 2045 }));
  assert.equal(lab.where, "Research catalog, Medium Printer tab.");
});

test("a refined resource needs its smelter before its ore", async () => {
  const asks = (held) => first(one(objective("CreateItem", ["Aluminum"]), { held }));
  assert.equal((await asks({})).title, "Gather 1 Compound");
  assert.equal((await asks({ [SMELTER]: 1 })).title, "Gather 1 Laterite");
  assert.equal((await asks({ [SMELTER]: 1, Laterite: 1 })).title, "Smelt 1 Aluminum");
});

test("an ore of another planet leads to the ship, then to the nearest planet that has it", async () => {
  const asks = (held, bytes = 0) => first(one(objective("HarvestResource", ["Wolframite"], { goal: 3 }), { held, bytes }));
  assert.equal((await asks({})).title, "Earn 1,500 more bytes");
  assert.equal((await asks({ [SHUTTLE]: 1 }, 500)).title, "Unlock the Solid-Fuel Thruster");
  assert.equal((await asks({ [SHUTTLE]: 1, [THRUSTER]: 1 })).title, "Fly to Desolo");
});

test("an ore of this planet is gathered, counting what the mission has counted", async () => {
  const now = await first(one(objective("HarvestResource", ["Wolframite"], { goal: 3, progress: 1 }), { planet: "TerranMoon" }));
  assert.equal(now.title, "Gather 2 Wolframite");
});

test("a thing to place elsewhere is flown there, and placed once there", async () => {
  const asks = (planet) => first(one(objective("ItemPlaced", [SMELTER], { planet: "Terran", elsewhere: true }), { planet, held: { [SMELTER]: 1, [SHUTTLE]: 1, [THRUSTER]: 1 } }));
  assert.equal((await asks("Terran")).title, "Fly to Desolo");
  assert.equal((await asks("TerranMoon")).title, "ItemPlaced text");
});

test("the finished, hidden and optional objectives are passed over", async () => {
  const objectives = [objective("Custom", [], { text: "done", progress: 1 }), objective("Custom", [], { text: "hidden", hidden: true }), objective("Custom", [], { text: "extra", optional: true }), objective("Custom", [], { text: "this one" })];
  const now = await first({ items, missions: { a: mission("A") }, active: [{ id: "a", objectives }] });
  assert.equal(now.title, "this one");
});

test("the mission that opens the most comes first, and events last", async () => {
  const missions = { small: mission("Small"), big: mission("Big", ["x"]), x: mission("X", ["y"]), y: mission("Y"), party: mission("Party", ["x"], { event: true }) };
  const active = ["party", "small", "big"].map((id) => ({ id, objectives: [objective("Custom", [], { text: id })] }));
  const tasks = await tasksFor({ items, missions, active });
  assert.deepEqual(tasks.map((t) => t.title), ["big", "small", "party"]);
  assert.equal(tasks[0].why, "Big. It opens 2 more missions.");
});

test("the panel shows the top few tasks, asking once for what two missions both wait on", async () => {
  const missions = { a: mission("A", ["x"]), b: mission("B"), c: mission("C"), d: mission("D"), x: mission("X") };
  const active = [
    { id: "a", objectives: [objective("PrintItem", [SMELTER])] },
    { id: "b", objectives: [objective("CreateItem", ["Aluminum"])] },
    ...["c", "d"].map((id) => ({ id, objectives: [objective("Custom", [], { text: id })] })),
  ];
  const tasks = await tasksFor({ items, missions, active, few: 3 });
  assert.deepEqual(tasks.map((t) => t.title), ["Gather 1 Compound", "c", "d"]);
  assert.equal(tasks[0].why, "A. It opens 1 more mission.");
});

test("a mission named with its own punctuation gets no full stop after it", async () => {
  const missions = { a: mission("Arm Yourself!", ["x"]), x: mission("X") };
  const now = await first({ items, missions, active: [{ id: "a", objectives: [objective("Custom", [], { text: "a" })] }] });
  assert.equal(now.why, "Arm Yourself! It opens 1 more mission.");
});

test("a mission waited for by another counts as opening it", async () => {
  const missions = { a: mission("A"), b: mission("B"), gated: mission("Gated", [], { needs: ["b"] }) };
  const active = ["a", "b"].map((id) => ({ id, objectives: [objective("Custom", [], { text: id })] }));
  assert.equal((await first({ items, missions, active })).title, "b");
});

test("what needs another planet waits until there is a shuttle", async () => {
  const missions = { far: mission("Far", ["x", "y"]), near: mission("Near"), x: mission("X"), y: mission("Y") };
  const active = [{ id: "far", objectives: [objective("HarvestResource", ["Wolframite"])] }, { id: "near", objectives: [objective("Custom", [], { text: "near" })] }];
  assert.equal((await first({ items, missions, active })).title, "near");
  assert.equal((await first({ items, missions, active, held: { [SHUTTLE]: 1, [THRUSTER]: 1 } })).title, "Fly to Desolo");
});

test("a reward comes first, then the player's goal, then missions", async () => {
  const missions = { a: mission("A"), won: mission("Won") };
  const tasks = await tasksFor({ items, missions, active: [{ id: "a", objectives: [objective("Custom", [], { text: "a" })] }], rewards: ["won"], goal: SMELTER });
  assert.deepEqual(tasks.map((t) => t.title), ["Claim your reward", "Gather 1 Compound", "a"]);
});

test("nothing open gives no task", async () => {
  assert.deepEqual(await tasksFor({ items }), []);
});

test("what to gather comes with where it lies on this planet, for every ingredient that is short", async () => {
  const on = (planet, held = {}) => first(one(objective("PrintItem", [SMELTER]), { planet, held }));
  assert.equal((await on("Terran")).where, "Compound: all over the surface (pale grey balls with a blue glow).\nResin: all over the surface (yellow-gold tubes).");
  assert.equal((await on("Arid", { Compound: 1 })).where, "Resin: in the desert (yellow-gold tubes).");
});

test("a resource with no known place on this planet is described by its look", async () => {
  const now = await first(one(objective("CreateItem", ["Ceramic"]), { planet: "Arid", held: { [SMELTER]: 1 }, items: { ...items, Ceramic: item("Ceramic", "Ceramic", 0, true, { Clay: 1 }) } }));
  assert.equal(now.where, "Clay: red-brown pyramids.");
});

test("an ore of another planet says where on that planet", async () => {
  const now = await first(one(objective("HarvestResource", ["Wolframite"]), { held: { [SHUTTLE]: 1, [THRUSTER]: 1 } }));
  assert.equal(now.detail, "Wolframite is there, in caves (green-yellow cubes).");
});

test("bytes and gateway chambers come with where to look", async () => {
  assert.match((await first(one(objective("BytesReached", [], { goal: 2000 })))).where, /^Samples: /);
  const now = await first({ items, missions: { "Mission_2-1": mission("Lights") }, active: [{ id: "Mission_2-1", objectives: [objective("FindGateChamber", [])] }] });
  assert.match(now.where, /purple marker on the compass/);
});

test("the bigger goal follows the stage the playthrough has reached", async () => {
  const trail = ["", ".2", ".2.1", ".2.2.1", ".2.2.1.1"].map((end) => `Trailhead01_1.1.1.1${end}`);
  const after = async (count) => (await first(one(objective("Custom", []), { done: Object.fromEntries(trail.slice(0, count).map((id) => [id, true])) }))).purpose;
  assert.match(await after(0), /first printer/);
  assert.match(await after(1), /livable base/);
  assert.match(await after(2), /off planet/);
  assert.match(await after(3), /Desolo/);
  assert.match(await after(4), /iron and gases/);
  assert.match(await after(5), /core/);
});

test("a line of missions with its own story has its own bigger goal", async () => {
  const under = async (id) => (await first({ items, missions: { [id]: mission("M") }, active: [{ id, objectives: [objective("Custom", [])] }] })).purpose;
  assert.equal(await under("Trailhead01_1.1.1.1.2.3"), "Getting wheels, to move around the planet");
  assert.equal(await under("Rails004a"), "Getting the railways running");
  assert.equal(await under("VehiclePortPrint"), "Building megastructures");
});

test("a common resource to harvest is counted and placed like an ore", async () => {
  const now = await first(one(objective("HarvestResource", ["Compound"], { goal: 4, progress: 1 })));
  assert.equal(now.title, "Gather 3 Compound");
  assert.match(now.where, /^Compound: all over the surface/);
});

test("a thing that can only be found is asked for in the game's words", async () => {
  const wreck = { ...items, Wreck: item("Wreck", "Lab Wreckage", 1000, false, { Compound: 1 }) };
  const now = await first(one(objective("FullyChargeItem", ["Wreck"]), { items: wreck }));
  assert.equal(now.title, "FullyChargeItem text");
});

test("what the lander brings is asked for in the game's words", async () => {
  const id = "Trailhead01_1.1.1";
  const now = await first({ items, missions: { [id]: mission("Basics") }, active: [{ id, objectives: [objective("SlotItem", [SMELTER], { text: "Install Oxygenator" })] }] });
  assert.equal(now.title, "Install Oxygenator");
});

test("what leads to the current bigger goal comes before a side story that opens more", async () => {
  const SMELT = "Trailhead01_1.1.1.1.2", PRINTER = "Trailhead01_1.1.1.1";
  const missions = { [PRINTER]: mission("Printing Up", ["before"]), before: mission("Before", [SMELT]), [SMELT]: mission("Hot"), Snails1: mission("Snail", ["s2"]), s2: mission("S2", ["s3"]), s3: mission("S3") };
  const active = ["Snails1", "before"].map((id) => ({ id, objectives: [objective("Custom", [], { text: id })] }));
  const tasks = await tasksFor({ items, missions, active, done: { [PRINTER]: true } });
  assert.deepEqual(tasks.map((t) => t.title), ["before", "Snails1"]);
});

test("once every planet is within reach, the mission that opens the most comes first again", async () => {
  const done = Object.fromEntries(["", ".2", ".2.1", ".2.2.1", ".2.2.1.1"].map((end) => [`Trailhead01_1.1.1.1${end}`, true]));
  const missions = { "Mission_2-5": mission("Cores", ["Mission_2-6"]), "Mission_2-6": mission("End"), Megatech_1: mission("Mega", ["m2"]), m2: mission("M2", ["m3"]), m3: mission("M3") };
  const active = ["Mission_2-5", "Megatech_1"].map((id) => ({ id, objectives: [objective("Custom", [], { text: id })] }));
  assert.equal((await first({ items, missions, active, done })).title, "Megatech_1");
});
