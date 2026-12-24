import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { listSaves, writeCopy, type Edit } from "../src/copies.ts";
import { madeUpSave } from "./made-up.ts";

const root = mkdtempSync(join(tmpdir(), "save-tools-"));
const saves = join(root, "saves");
const copies = join(root, "copies");
const game = join(root, "Astro", "Saved", "SaveGames");
[saves, copies, game, join(saves, "inner"), join(saves, "..inner")].forEach((folder) => mkdirSync(folder, { recursive: true }));
const name = "MINE$2026.01.02-03.04.05.savegame";
const original = madeUpSave();
writeFileSync(join(saves, name), original);
const edit: Edit[] = [{ edit: "bytes", bytes: 9 }];
const now = new Date(2026, 4, 6, 7, 8, 9);

beforeEach(() => {
  process.env.ASTRONEER_SAVES = saves;
  process.env.ASTRONEER_SAVE_COPIES = copies;
});
after(() => rmSync(root, { recursive: true }));

test("a setting that is missing or wrong is named", () => {
  delete process.env.ASTRONEER_SAVES;
  assert.throws(loadConfig, /ASTRONEER_SAVES is not set/);
  process.env.ASTRONEER_SAVES = saves;
  process.env.ASTRONEER_SAVE_COPIES = " ";
  assert.throws(loadConfig, /ASTRONEER_SAVE_COPIES is not set/);
  process.env.ASTRONEER_SAVE_COPIES = join(root, "missing");
  assert.throws(loadConfig, /ASTRONEER_SAVE_COPIES is not a folder/);
});

test("the folder for copies is never the saves' own, the game's, or a link to either", () => {
  const link = join(root, "link");
  symlinkSync(saves, link, "junction");
  for (const folder of [saves, join(saves, "inner"), link]) {
    process.env.ASTRONEER_SAVE_COPIES = folder;
    assert.throws(loadConfig, /in the folder the saves are read from/);
  }
  process.env.ASTRONEER_SAVE_COPIES = join(saves, "..inner");
  assert.throws(loadConfig, /in the folder the saves are read from/);
  process.env.ASTRONEER_SAVE_COPIES = game;
  assert.throws(loadConfig, /in the game's own data folder/);
});

test("the game's folder is known when it is kept elsewhere and linked, by either name", () => {
  const elsewhere = join(root, "elsewhere");
  mkdirSync(join(elsewhere, "SaveGames"), { recursive: true });
  const local = join(root, "local");
  mkdirSync(join(local, "Astro"), { recursive: true });
  symlinkSync(elsewhere, join(local, "Astro", "Saved"), "junction");
  const before = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  try {
    for (const folder of [join(local, "Astro", "Saved", "SaveGames"), join(elsewhere, "SaveGames")]) {
      process.env.ASTRONEER_SAVE_COPIES = folder;
      assert.throws(loadConfig, /in the game's own data folder/);
    }
  } finally {
    if (before === undefined) {
      delete process.env.LOCALAPPDATA;
    } else {
      process.env.LOCALAPPDATA = before;
    }
  }
});

test("a copy is written beside nothing it replaces, and the save stays as it was", () => {
  const config = loadConfig();
  const answer = writeCopy(config, name, edit, now);
  assert.equal(answer.copy, join(config.copies, "MINE$2026.05.06-07.08.09.savegame"));
  const written = readFileSync(answer.copy);
  assert.throws(() => writeCopy(config, name, [{ edit: "bytes", bytes: 10 }], now), /EEXIST/);
  assert.ok(readFileSync(answer.copy).equals(written));
  assert.ok(readFileSync(join(saves, name)).equals(original));
  assert.deepEqual(listSaves(saves).map((save) => save.file), [name]);
});

test("nothing is written when one of the edits is refused, or the save isn't in the folder", () => {
  const config = loadConfig();
  const before = readdirSync(copies);
  const later = new Date(2027, 0, 1);
  assert.throws(() => writeCopy(config, name, [...edit, { edit: "unlocked", item: "Delta", unlocked: true }], later), /no item Delta/);
  assert.throws(() => writeCopy(config, "../copies/other.savegame", edit, later), /there is no save/);
  assert.deepEqual(readdirSync(copies), before);
});
