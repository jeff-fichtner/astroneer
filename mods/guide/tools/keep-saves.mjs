// Keeps a copy of every save the game writes. The game names each save after the moment it was saved and removes the
// one before, so its own folder only ever holds the latest. This reads that folder and never writes to it.
//
//   node tools/keep-saves.mjs <the game's save folder> <folder for the copies> [--watch]
//
// With --watch it looks again every 30 seconds until stopped.
import { readdirSync, statSync, existsSync, mkdirSync, copyFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const EVERY_MS = 30 * 1000;
// A save changed this recently may still be being written.
const SETTLED_MS = 5 * 1000;

export function keepNew(from, to, now = Date.now()) {
  mkdirSync(to, { recursive: true });
  const kept = [];
  for (const name of readdirSync(from).filter((n) => n.endsWith(".savegame")).sort()) {
    const copy = join(to, name);
    if (existsSync(copy)) continue;
    if (now - statSync(join(from, name)).mtimeMs < SETTLED_MS) continue;
    copyFileSync(join(from, name), copy + ".part");
    renameSync(copy + ".part", copy);
    kept.push(name);
  }
  return kept;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [from, to] = process.argv.slice(2).filter((a) => a !== "--watch");
  if (!from || !to) {
    console.error("Give the game's save folder and a folder for the copies, e.g. %LOCALAPPDATA%\\Astro\\Saved\\SaveGames out\\saves.");
    process.exit(2);
  }
  if (!existsSync(from)) {
    console.error(`${from} does not exist: give the game's save folder.`);
    process.exit(2);
  }
  const look = () => {
    for (const name of keepNew(from, to)) console.log(`${new Date().toLocaleString()}  kept ${name}`);
  };
  look();
  if (process.argv.includes("--watch")) setInterval(look, EVERY_MS);
}
