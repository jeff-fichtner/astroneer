import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { startMod } from "./game.mjs";

let mod;
beforeEach(async () => { mod = await startMod(); });
afterEach(() => mod.close());

test("a request is answered in the frame that finds it, with its id", () => {
  const answer = mod.answer("ping");
  assert.equal(answer.id, "t");
  assert.equal(answer.ok, true);
  assert.equal(answer.result.live_link, 1);
});

test("what can't be answered is answered with why", () => {
  assert.match(mod.answer("fly").error, /no operation fly/);
  assert.match(mod.raw("{nonsense").error, /not JSON/);
  assert.equal(mod.answer("ping").ok, true);
});

test("text keeps its letters, quotes and line ends both ways", () => {
  const text = "é \"quoted\"\n\\ tab\t 🚀";
  assert.equal(mod.ask("lua", { code: `return ${JSON.stringify(text)}` }), text);
  assert.equal(mod.raw(`{"id":"t","op":"lua","code":"return '\\ud83d\\ude80 \\u00e9'"}`).result, "🚀 é");
});

test("numbers, lists, objects and nothing come out as they are", () => {
  assert.deepEqual(mod.ask("lua", { code: "{ 1, 2.5, -3 }" }), [1, 2.5, -3]);
  assert.deepEqual(mod.ask("lua", { code: "{ a = {}, b = json.list(), c = json.null }" }), { a: {}, b: [], c: null });
  assert.equal(mod.ask("lua", { code: "nil" }), null);
  assert.equal(mod.ask("lua", { code: "1/0" }), "inf");
});

test("properties are read by path", () => {
  assert.equal(mod.ask("get", { target: "character", path: ["Health"] }), 1.5);
  assert.deepEqual(mod.ask("get", { target: "character", path: ["Tags"] }), ["one", "two"]);
  assert.equal(mod.ask("get", { target: "character", path: ["Tags", 2] }), "two");
  assert.deepEqual(mod.ask("get", { target: "character", path: ["Home"] }), { X: 4, Y: 5, Z: 6 });
  assert.equal(mod.ask("get", { target: "character", path: ["Home", "Y"] }), 5);
  assert.equal(mod.ask("get", { target: "character", path: ["Scores", "b"] }), 2);
  assert.deepEqual(mod.ask("get", { target: "player", path: ["Pawn"] }), { object: "/Game/Map.Level.Astronaut", class: "AstroCharacter" });
  assert.equal(mod.ask("get", { target: { object: "/Game/Map.Level.Astronaut" }, path: ["Title"] }), "Hi");
  assert.equal(mod.ask("get", { target: "character", path: ["HeldItem"] }), null);
});

test("a wrong step of a path says what is there", () => {
  assert.match(mod.answer("get", { target: "character", path: ["heal"] }).error, /no property heal: close to it are Health/);
  assert.match(mod.answer("get", { target: "character", path: ["Tags", 3] }).error, /has 2 entries/);
  assert.match(mod.answer("get", { target: "character", path: ["Health", "x"] }).error, /plain value/);
  assert.match(mod.answer("get", { target: "/Game/None" }).error, /nothing in the game is at \/Game\/None/);
  assert.match(mod.answer("get", { target: "nobody" }).error, /nobody is none of/);
});

test("an object that is gone is refused, not used", () => {
  mod.lua("engine.character.destroy()");
  assert.match(mod.answer("get", { target: { object: "/Game/Map.Level.Astronaut" }, path: ["Health"] }).error, /nothing in the game/);
  assert.match(mod.answer("get", { target: "character" }).error, /no astronaut/);
});

test("properties are set, and the answer tells before and now", () => {
  assert.deepEqual(mod.ask("set", { target: "character", path: ["Health"], value: 3 }), { before: 1.5, now: 3 });
  assert.deepEqual(mod.ask("set", { target: "character", path: ["Home", "X"], value: 9 }), { before: 4, now: 9 });
  assert.deepEqual(mod.ask("set", { target: "character", path: ["Colour"], value: "Red" }), { before: 1, now: 0 });
  assert.match(mod.answer("set", { target: "character", path: ["Colour"], value: "Blue" }).error, /has no Blue: it has Red, Green/);
  assert.deepEqual(mod.ask("set", { target: "character", path: ["Title"], value: "Yo" }), { before: "Hi", now: "Yo" });
});

test("a function is called with its arguments in order or by name", () => {
  const signatures = { "/Script/Astro.PlayController:Add": [{ name: "a" }, { name: "b" }] };
  assert.equal(mod.ask("call", { target: "player", function: "Add", arguments: [2, 3], signatures }).returned, 5);
  assert.equal(mod.ask("call", { target: "player", function: "Add", arguments: { b: 3, a: 4 }, signatures }).returned, 7);
  assert.equal(mod.ask("call", { target: "player", function: "Add", arguments: [2, 3] }).returned, 5);
  assert.match(mod.answer("call", { target: "player", function: "Add", arguments: [2], signatures }).error, /argument b is missing/);
  assert.match(mod.answer("call", { target: "player", function: "Add", arguments: { a: 1, b: 2, c: 3 }, signatures }).error, /no parameter c/);
  assert.match(mod.answer("call", { target: "player", function: "Ad", arguments: [] }).error, /no function Ad: close to it are Add/);
});

test("what a function writes to its parameters comes back by name", () => {
  const signatures = { "/Script/Astro.PlayController:Measure": [{ name: "Name" }, { name: "Colour" }, { name: "Size", out: true }, { name: "Place", out: true }] };
  const wanted = { returned: true, written: { Size: 5, Place: { X: 1, Y: 2, Z: 3 } } };
  assert.deepEqual(mod.ask("call", { target: "player", function: "Measure", arguments: { Name: "four", Colour: "Green" }, signatures }), wanted);
  assert.deepEqual(mod.ask("call", { target: "player", function: "Measure", arguments: ["four", 1, { out: true }, { out: true }] }), wanted);
});

test("the world a function works in is filled in", () => {
  const answer = mod.ask("call", { target: "player", function: "WorldName", signatures: { "/Script/Astro.PlayController:WorldName": [{ name: "WorldContextObject" }] } });
  assert.equal(answer.returned, "/Game/Map.Level.Controller");
});

test("objects are found by class, and a class says what it has", () => {
  assert.deepEqual(mod.ask("find", { class: "AstroCharacter" }), { total: 1, found: [{ object: "/Game/Map.Level.Astronaut", class: "AstroCharacter" }] });
  assert.deepEqual(mod.ask("find", { class: "Nothing" }), { total: 0, found: [] });
  const described = mod.ask("describe", { target: "character", name: "h" });
  assert.ok(described.properties.includes("Health: Float (AstroCharacter)"));
  assert.ok(described.functions.length === 0 || described.functions.every((f) => /h/i.test(f.name)));
});

test("reload takes the files as they stand, and keeps the old ones when the new ones fail", () => {
  const values = readFileSync(new URL("../Scripts/look.lua", import.meta.url), "utf8");
  mod.write("look.lua", `${values}\nmod.ops.fresh = function() return "new" end`);
  assert.match(mod.answer("fresh").error, /no operation/);
  mod.ask("reload");
  assert.equal(mod.ask("fresh"), "new");
  mod.write("look.lua", "this is not Lua");
  assert.equal(mod.answer("reload").ok, false);
  assert.equal(mod.ask("fresh"), "new");
});

test("the game's state is starting, loading, title or playing", () => {
  assert.equal(mod.ask("status").phase, "playing");
  assert.equal(mod.ask("status").save, "Test");
  mod.lua("engine.loading = true");
  assert.equal(mod.ask("status").phase, "loading");
  mod.lua("engine.loading, engine.playing = false, false");
  assert.deepEqual(mod.ask("status"), { phase: "title", menu: "title" });
  assert.match(mod.answer("player").error, /no game is being played/);
});

test("a new game begins at the title only, creative when asked, and takes a name", () => {
  assert.match(mod.answer("new_game").error, /the game is playing: leave_game first/);
  mod.lua("engine.playing = false");
  mod.ask("new_game", { creative: true });
  assert.equal(mod.lua("return engine.creative"), true);
  assert.equal(mod.ask("name_game", { name: "Mine" }).save, "Mine");
  assert.equal(mod.ask("status").phase, "playing");
});

test("walking goes to the place, as a task that says how far is left", () => {
  const { task } = mod.ask("walk", { to: { X: 1000, Y: 0, Z: 500 }, within: 1 });
  mod.frames(5);
  assert.equal(mod.ask("task", { task }).state, "running");
  assert.match(mod.answer("walk", { to: { X: 0, Y: 0, Z: 0 } }).error, /busy with walking/);
  mod.frames(100);
  const done = mod.ask("task", { task });
  assert.equal(done.state, "done");
  assert.ok(done.result.metres_left <= 1);
});

test("walking goes round what is in the way", () => {
  mod.lua("engine.wall = function(x, y) return x > 300 and x < 400 and math.abs(y) < 150 end");
  const { task } = mod.ask("walk", { to: { X: 1000, Y: 0, Z: 0 }, within: 1 });
  mod.frames(900);
  assert.equal(mod.ask("task", { task }).state, "done");
});

test("walking gives up where there is no way, and says how far short", () => {
  mod.lua("engine.wall = function(x, y) return x > 300 end");
  const { task } = mod.ask("walk", { to: { X: 1000, Y: 0, Z: 0 }, within: 1 });
  mod.frames(3000);
  const failed = mod.ask("task", { task });
  assert.equal(failed.state, "failed");
  assert.match(failed.error, /blocked .* m short/);
});

test("a task can be cancelled, and another begins", () => {
  const { task } = mod.ask("walk", { to: { X: 1e6, Y: 0, Z: 0 } });
  mod.frames(5);
  assert.equal(mod.ask("cancel", { task }).state, "cancelled");
  assert.ok(mod.ask("walk", { to: { X: 0, Y: 0, Z: 0 } }).task > task);
});

test("what changes between two looks is an event, told once to who asks after it", () => {
  mod.frames(20);
  mod.lua("engine.bytes = 150");
  mod.frames(20);
  const { last, events } = mod.ask("events", { after: 0 });
  assert.equal(events.length, 1);
  assert.equal(events[0].what, "bytes");
  assert.deepEqual([events[0].before, events[0].now], [100, 150]);
  assert.deepEqual(mod.ask("events", { after: last }).events, []);
});

test("a watched function is an event with its arguments at each call", () => {
  mod.ask("watch", { function: "/Script/Astro.PlayController:Add" });
  mod.lua("engine.hook.callback(engine.param(engine.controller), engine.param(2), engine.param(3))");
  const { events } = mod.ask("events", {});
  assert.deepEqual(events.at(-1).arguments, [2, 3]);
  mod.ask("unwatch", { function: "/Script/Astro.PlayController:Add" });
  assert.equal(mod.lua("return engine.hook == nil"), true);
});
