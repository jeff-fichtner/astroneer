import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, utimesSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { keepNew } from "../tools/keep-saves.mjs";

function within(body) {
  const root = mkdtempSync(join(tmpdir(), "keep-saves-"));
  const from = join(root, "game");
  mkdirSync(from);
  try {
    body(from, join(root, "copies"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function save(folder, name, body, secondsAgo) {
  writeFileSync(join(folder, name), body);
  const at = new Date(Date.now() - secondsAgo * 1000);
  utimesSync(join(folder, name), at, at);
}

test("copies each save once, under its own name, and leaves the game's folder as it was", () => within((from, to) => {
  save(from, "SAVE_2$2026.12.20-23.42.00.savegame", "first", 60);
  save(from, "PersistentLocalPlayerData.savecfg", "settings", 60);

  assert.deepEqual(keepNew(from, to), ["SAVE_2$2026.12.20-23.42.00.savegame"]);
  assert.deepEqual(keepNew(from, to), []);

  rmSync(join(from, "SAVE_2$2026.12.20-23.42.00.savegame"));
  save(from, "SAVE_2$2026.12.21-00.10.00.savegame", "second", 60);
  assert.deepEqual(keepNew(from, to), ["SAVE_2$2026.12.21-00.10.00.savegame"]);

  assert.deepEqual(readdirSync(to).sort(), ["SAVE_2$2026.12.20-23.42.00.savegame", "SAVE_2$2026.12.21-00.10.00.savegame"]);
  assert.equal(readFileSync(join(to, "SAVE_2$2026.12.20-23.42.00.savegame"), "utf8"), "first");
  assert.deepEqual(readdirSync(from).sort(), ["PersistentLocalPlayerData.savecfg", "SAVE_2$2026.12.21-00.10.00.savegame"]);
}));

test("waits for a save that changed in the last few seconds", () => within((from, to) => {
  save(from, "SAVE_2$2026.12.21-00.20.00.savegame", "being written", 1);
  assert.deepEqual(keepNew(from, to), []);
  assert.deepEqual(keepNew(from, to, Date.now() + 10_000), ["SAVE_2$2026.12.21-00.20.00.savegame"]);
}));
