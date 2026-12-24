import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { madeUpSave } from "./made-up.ts";

const root = mkdtempSync(join(tmpdir(), "save-tools-"));
const saves = join(root, "saves");
const copies = join(root, "copies");
const save = "MINE$2026.01.02-03.04.05.savegame";
const entry = join(import.meta.dirname, "..", "src", "server.ts");
const client = new Client({ name: "test", version: "0" });

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const answer = await client.callTool({ name, arguments: args });
  const [first] = answer.content as { text: string }[];
  return { failed: answer.isError === true, text: first!.text };
};

before(async () => {
  [saves, copies].forEach((folder) => mkdirSync(folder));
  writeFileSync(join(saves, save), madeUpSave());
  const env = { ...process.env as Record<string, string>, ASTRONEER_SAVES: saves, ASTRONEER_SAVE_COPIES: copies };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env }));
});
after(async () => {
  await client.close();
  rmSync(root, { recursive: true });
});

test("every reading tool answers from a save", async () => {
  const { tools } = await client.listTools();
  const reading = tools.map((tool) => tool.name).filter((name) => name !== "edit_save" && name !== "list_saves");
  for (const name of reading) {
    const { failed, text } = await call(name, { save });
    assert.ok(!failed, `${name}: ${text}`);
    JSON.parse(text);
  }
  assert.equal(JSON.parse((await call("list_saves")).text)[0].file, save);
  assert.equal(JSON.parse((await call("overview", { save })).text).bytes, 250.5);
});

test("containers are narrowed by what they are and hold", async () => {
  const count = async (args: Record<string, unknown>) => JSON.parse((await call("containers", { save, ...args })).text).length;
  assert.equal(await count({}), 4);
  assert.equal(await count({ empty: true, kind: "storage" }), 4);
  assert.equal(await count({ backpack: true }), 1);
  assert.equal(await count({ holding: "canister" }), 2);
});

test("an edit answers with old and new values and writes one copy; a refusal says why and writes none", async () => {
  const done = await call("edit_save", { save, edits: [{ edit: "bytes", bytes: 77 }] });
  assert.ok(!done.failed, done.text);
  assert.deepEqual(JSON.parse(done.text).changes, [{ what: "bytes", from: 250.5, to: 77 }]);
  const refused = await call("edit_save", { save, edits: [{ edit: "mission", mission: "Fly", objective: 1, progress: 1 }] });
  assert.ok(refused.failed);
  assert.match(refused.text, /the mission Fly is not active/);
  assert.equal(readdirSync(copies).length, 1);
});
