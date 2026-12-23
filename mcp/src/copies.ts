import { closeSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { Change, EditResult } from "./edit/change.ts";
import { Refusal } from "./refusal.ts";
import { setSlot } from "./edit/containers.ts";
import { setProgress } from "./edit/missions.ts";
import { movePlayer } from "./edit/player.ts";
import { setBytes, setUnlocked } from "./edit/research.ts";
import { problemsOf } from "./save/check.ts";
import { compareSaves } from "./save/compare.ts";
import { Save } from "./save/save.ts";

const EXTENSION = ".savegame";

export type Edit =
  | { edit: "bytes"; bytes: number }
  | { edit: "unlocked"; item: string; unlocked: boolean }
  | { edit: "slot"; holder: string; slot: string; item?: string | null | undefined; amount?: number | undefined; contents?: string | null | undefined }
  | { edit: "mission"; mission: string; objective: number; progress: number }
  | { edit: "player"; tetherPost: string };

export interface SaveFile {
  file: string;
  modified: string;
  bytesOnDisk: number;
}

export function listSaves(folder: string): SaveFile[] {
  return readdirSync(folder)
    .filter((file) => file.endsWith(EXTENSION))
    .map((file) => ({ file, status: statSync(join(folder, file)) }))
    .sort((a, b) => b.status.mtimeMs - a.status.mtimeMs)
    .map(({ file, status }) => ({ file, modified: status.mtime.toISOString(), bytesOnDisk: status.size }));
}

export function readSaveFile(folder: string, file: string): Buffer {
  if (!listSaves(folder).some((save) => save.file === file)) {
    throw new Refusal(`there is no save ${file} in ${folder}`);
  }
  return readFileSync(join(folder, file));
}

export function applyEdit(save: Save, edit: Edit): EditResult {
  switch (edit.edit) {
    case "bytes":
      return setBytes(save, edit.bytes);
    case "unlocked":
      return setUnlocked(save, edit.item, edit.unlocked);
    case "slot":
      return setSlot(save, edit);
    case "mission":
      return setProgress(save, edit.mission, edit.objective, edit.progress);
    case "player":
      return movePlayer(save, edit.tetherPost);
  }
}

export interface EditedSave {
  file: Buffer;
  changes: Change[];
  /** How many parts of the save (objects and records) are as they were, and what became of the others. */
  unchanged: number;
  changed: string[];
  added: string[];
  removed: string[];
}

/** The problems the second save has and the first one doesn't, counting those that say the same. */
function newProblems(first: string[], second: string[]): string[] {
  const known = [...first];
  return second.filter((problem) => {
    const at = known.indexOf(problem);
    if (at >= 0) {
      known.splice(at, 1);
    }
    return at < 0;
  });
}

/**
 * Makes the changed save, reads it back, and lets it go only when it agrees with itself as far as the first one did, and
 * nothing differs outside what the edits said they touched.
 */
export function editSave(original: Buffer, edits: Edit[]): EditedSave {
  const save = Save.open(original);
  const changes: Change[] = [];
  const touched = new Set<string>();
  for (const edit of edits) {
    const result = applyEdit(save, edit);
    changes.push(...result.changes);
    result.touched.forEach((label) => touched.add(label));
  }
  if (changes.length === 0) {
    throw new Refusal("the save already is that way, so there is nothing to write");
  }
  const file = save.toFile();
  const before = Save.open(original);
  const after = Save.open(file);
  const problems = newProblems(problemsOf(before), problemsOf(after));
  if (problems.length > 0) {
    throw new Error(`the changed save doesn't agree with itself, so it is not written: ${problems.slice(0, 5).join("; ")}`);
  }
  const { parts, added, removed, changed } = compareSaves(before, after);
  if (added.length + removed.length + changed.length === 0) {
    throw new Refusal("together the edits leave the save as it is, so there is nothing to write");
  }
  const isTouched = (label: string) => [...touched].some((part) => label === part || label.startsWith(`${part}/`));
  const strays = [...added, ...removed, ...changed].filter((label) => !isTouched(label));
  if (strays.length > 0) {
    throw new Error(`the edit changed more than it should, so the save is not written: ${strays.slice(0, 5).join("; ")}`);
  }
  return { file, changes, unchanged: parts - removed.length - changed.length, changed, added, removed };
}

/** The game's own form of a file name: the save's name and the time, in this machine's time. */
function copyName(original: string, now: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join(".");
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join(".");
  return `${original.slice(0, -EXTENSION.length).split("$")[0]}$${date}-${time}${EXTENSION}`;
}

/** Writes a changed copy into the folder for copies, and never over a file that is there. */
export function writeCopy(config: Config, original: string, edits: Edit[], now: Date): Omit<EditedSave, "file"> & { copy: string } {
  const { file, ...answer } = editSave(readSaveFile(config.saves, original), edits);
  const copy = join(config.copies, copyName(original, now));
  const written = openSync(copy, "wx");
  try {
    writeFileSync(written, file);
    if (!readFileSync(copy).equals(file)) {
      throw new Error(`${copy} doesn't hold what was written to it`);
    }
  } catch (error) {
    closeSync(written);
    rmSync(copy);
    throw error;
  }
  closeSync(written);
  return { copy, ...answer };
}
