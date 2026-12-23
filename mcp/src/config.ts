import { realpathSync, statSync } from "node:fs";
import { relative, isAbsolute } from "node:path";

/** Where the saves are read and where changed copies go. Both are required: neither has a default. */
export interface Config {
  /** The folder the saves are read from. Nothing is written there. */
  saves: string;
  /** The folder changed copies are written to. */
  copies: string;
}

/** The game's own data folder on any machine: whatever is written in it, the game or Steam Cloud picks up. */
const GAME_DATA = /[\\/]Astro[\\/]Saved([\\/]|$)/i;

function requiredFolder(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set`);
  }
  const folder = value.trim();
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`${name} is not a folder: ${folder}`);
  }
  return realpathSync.native(folder);
}

function isInside(folder: string, outer: string): boolean {
  const path = relative(outer, folder);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

/** Reads the configuration from the environment and fails on the first value missing or wrong. */
export function loadConfig(): Config {
  const saves = requiredFolder("ASTRONEER_SAVES");
  const copies = requiredFolder("ASTRONEER_SAVE_COPIES");
  if (isInside(copies, saves)) {
    throw new Error(`ASTRONEER_SAVE_COPIES is in the folder the saves are read from: ${copies}`);
  }
  if (GAME_DATA.test(copies)) {
    throw new Error(`ASTRONEER_SAVE_COPIES is in the game's own data folder: ${copies}`);
  }
  return { saves, copies };
}
