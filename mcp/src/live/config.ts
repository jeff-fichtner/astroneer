import { existsSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { gameFolders, isInside } from "../config.ts";

/** The game's program inside its install folder. */
export const PROGRAM = join("Astro", "Binaries", "Win64", "Astro-Win64-Shipping.exe");

/**
 * Which running game a server serves. With `own` it is the AI's own, which the server starts and stops with everything
 * it writes kept in that folder. Without it, it is a game a person starts, which the server only connects to.
 */
export interface Config {
  /** The game's install folder. */
  install: string;
  /** The folder the AI's own game keeps its saves, settings and mods in. */
  own?: string;
  /** The Live Link mod's folder in the running game's mods. */
  mod: string;
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set`);
  }
  return value.trim();
}

function folder(name: string): string {
  const path = resolve(required(name));
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`${name} is not a folder: ${path}`);
  }
  return realpathSync.native(path);
}

/** Reads the configuration from the environment and fails on the first value missing or wrong. */
export function loadConfig(): Config {
  const install = folder("ASTRONEER_INSTALL");
  if (!existsSync(join(install, PROGRAM))) {
    throw new Error(`ASTRONEER_INSTALL has no ${PROGRAM}: ${install}`);
  }
  const ownSet = process.env["ASTRONEER_OWN_GAME"] !== undefined;
  const modSet = process.env["ASTRONEER_LIVE_MOD"] !== undefined;
  if (ownSet === modSet) {
    throw new Error("set ASTRONEER_OWN_GAME for a game of the server's own, or ASTRONEER_LIVE_MOD for one a person starts, and not both");
  }
  if (!ownSet) {
    const mod = folder("ASTRONEER_LIVE_MOD");
    if (!existsSync(join(mod, "Scripts", "main.lua"))) {
      throw new Error(`ASTRONEER_LIVE_MOD has no Scripts/main.lua: ${mod}`);
    }
    return { install, mod };
  }
  const own = folder("ASTRONEER_OWN_GAME");
  for (const kept of [install, ...gameFolders()]) {
    if (isInside(own, kept) || isInside(kept, own)) {
      throw new Error(`ASTRONEER_OWN_GAME overlaps a folder of the game a person plays: ${own} and ${kept}`);
    }
  }
  return { install, own, mod: join(own, "loader", "Mods", "live-link") };
}
