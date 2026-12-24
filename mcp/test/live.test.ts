import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { loadConfig } from "../src/live/config.ts";
import { GameError, Link, NoAnswer } from "../src/live/link.ts";

/** The mod's own Lua in a stand-in for the game (mods/live-link/tests), which `npm ci` there makes ready. */
const standIn = new URL("../../mods/live-link/tests/game.mjs", import.meta.url).href;
const { startMod } = await import(standIn) as { startMod: () => Promise<{ raw: (text: string) => unknown; lua: (code: string) => unknown; frames: (count: number) => void; close: () => void }> };

const root = mkdtempSync(join(tmpdir(), "live-"));
const install = join(root, "game");
const modFolder = join(root, "Mods", "live-link");
const mailbox = join(modFolder, "mailbox");
const entry = join(import.meta.dirname, "..", "src", "live", "server.ts");
const client = new Client({ name: "test", version: "0" });
const mod = await startMod();
let answering = true;

/** Carries files between the mailbox on disk and the mod, as the game's frames do. */
const frames = setInterval(() => {
  const request = join(mailbox, "request.json");
  if (!answering || !existsSync(request)) {
    mod.frames(1);
    return;
  }
  const text = readFileSync(request, "utf8");
  rmSync(request);
  writeFileSync(join(mailbox, "answer.tmp"), JSON.stringify(mod.raw(text)));
  renameSync(join(mailbox, "answer.tmp"), join(mailbox, "answer.json"));
}, 5);

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const answer = await client.callTool({ name, arguments: args });
  const [first] = answer.content as { text: string }[];
  return { failed: answer.isError === true, text: first!.text };
};

function withEnv<T>(env: Record<string, string>, run: () => T): T {
  const names = ["ASTRONEER_INSTALL", "ASTRONEER_OWN_GAME", "ASTRONEER_LIVE_MOD"];
  const kept = names.map((name) => [name, process.env[name]] as const);
  names.forEach((name) => delete process.env[name]);
  Object.assign(process.env, env);
  try {
    return run();
  } finally {
    for (const [name, value] of kept) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

before(async () => {
  mkdirSync(join(install, "Astro", "Binaries", "Win64"), { recursive: true });
  writeFileSync(join(install, "Astro", "Binaries", "Win64", "Astro-Win64-Shipping.exe"), "");
  mkdirSync(join(modFolder, "Scripts"), { recursive: true });
  mkdirSync(mailbox);
  writeFileSync(join(modFolder, "Scripts", "main.lua"), "");
  const env: Record<string, string> = { ...process.env as Record<string, string>, ASTRONEER_INSTALL: install, ASTRONEER_LIVE_MOD: modFolder };
  delete env["ASTRONEER_OWN_GAME"];
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env }));
});
after(async () => {
  clearInterval(frames);
  await client.close();
  mod.close();
  rmSync(root, { recursive: true });
});

test("a tool reads the running game through the mod", async () => {
  assert.equal(JSON.parse((await call("game_status")).text).phase, "playing");
  assert.equal(JSON.parse((await call("get", { target: "character", path: ["Health"] })).text), 1.5);
});

test("what the mod refuses is the tool's answer", async () => {
  const { failed, text } = await call("get", { target: "character", path: ["Helth"] });
  assert.ok(failed);
  assert.match(text, /no property Helth/);
});

test("a tool that acts answers when the player is done", async () => {
  const { failed, text } = await call("walk", { to: { X: 500, Y: 0, Z: 0 }, within: 1 });
  assert.ok(!failed, text);
  assert.equal(JSON.parse(text).state, "done");
});

test("a wait that runs out leaves the player going, and cancel stops them", async () => {
  mod.lua("engine.at.X, engine.at.Y = 0, 0");
  const running = JSON.parse((await call("walk", { to: { X: 1e7, Y: 0, Z: 0 }, wait_seconds: 0 })).text);
  assert.equal(running.state, "running");
  assert.equal(JSON.parse((await call("cancel", { task: running.task })).text).state, "cancelled");
});

test("without a game of its own the server starts and stops none", async () => {
  for (const name of ["start_game", "stop_game", "saves", "picture"]) {
    const { failed, text } = await call(name);
    assert.ok(failed && /ASTRONEER_OWN_GAME is not set/.test(text), `${name}: ${text}`);
  }
});

test("a request nobody takes ends with why, and leaves no request behind", async () => {
  answering = false;
  try {
    await assert.rejects(new Link(modFolder).request("ping", {}, 100), (error) => error instanceof NoAnswer && /did not take the request/.test(error.message));
    assert.ok(!existsSync(join(mailbox, "request.json")));
  } finally {
    answering = true;
  }
});

test("requests made at once are answered each with its own", async () => {
  const link = new Link(modFolder);
  const answers = await Promise.all([1, 2, 3, 4].map((n) => link.request("lua", { code: `${n} * 10` })));
  assert.deepEqual(answers, [10, 20, 30, 40]);
  await assert.rejects(link.request("lua", { code: "error('no')" }), GameError);
});

test("the settings name what is missing or wrong", () => {
  const program = { ASTRONEER_INSTALL: install };
  assert.throws(() => withEnv({}, loadConfig), /ASTRONEER_INSTALL is not set/);
  assert.throws(() => withEnv({ ASTRONEER_INSTALL: root }, loadConfig), /has no Astro/);
  assert.throws(() => withEnv(program, loadConfig), /set ASTRONEER_OWN_GAME .* or ASTRONEER_LIVE_MOD/);
  assert.throws(() => withEnv({ ...program, ASTRONEER_OWN_GAME: root, ASTRONEER_LIVE_MOD: modFolder }, loadConfig), /not both/);
  assert.throws(() => withEnv({ ...program, ASTRONEER_LIVE_MOD: root }, loadConfig), /no Scripts/);
  assert.throws(() => withEnv({ ...program, ASTRONEER_OWN_GAME: join(root, "none") }, loadConfig), /not a folder/);
  assert.throws(() => withEnv({ ...program, ASTRONEER_OWN_GAME: root }, loadConfig), /overlaps/);
  const own = join(root, "own");
  mkdirSync(own);
  assert.match(withEnv({ ...program, ASTRONEER_OWN_GAME: own }, loadConfig).mod, /live-link$/);
});

test("reload brings in the mod's files and the tools as they stand, in the same session", async () => {
  const { failed, text } = await call("reload");
  assert.ok(!failed, text);
  assert.equal(JSON.parse(text).tools.reloaded, true);
  assert.equal(JSON.parse((await call("game_status")).text).phase, "playing");
});
