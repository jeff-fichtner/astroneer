// Lines up the guide's two lists: for each thing the player got done, where the guide had it at that moment (#1, #2, #3
// or not shown), and how often its #1 changed.
//
//   node tools/compare.mjs <folder holding suggestions.tsv and actions.tsv>
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// Longer than this between two lines counts as not playing.
const PAUSE_MS = 10 * 60 * 1000;

const folder = process.argv[2];
if (!folder) {
  console.error("Give the folder that holds suggestions.tsv and actions.tsv (the installed guide's folder).");
  process.exit(2);
}

function rows(name) {
  const file = join(folder, name);
  if (!existsSync(file)) {
    console.error(`${file} is missing: the guide writes it while a save is being played.`);
    process.exit(2);
  }
  return readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((line) => line.split("\t"));
}

const time = (text) => Date.parse(text.replace(" ", "T"));
const suggestions = rows("suggestions.tsv").map(([at, save, planet, shows, ...tasks]) => ({
  at: time(at), save, planet, shows,
  tasks: tasks.map((t) => ({ id: t.slice(0, t.indexOf("|")), title: t.slice(t.indexOf("|") + 1) })),
}));
const actions = rows("actions.tsv").map(([at, kind, id, what, detail]) => ({ at: time(at), kind, id, what, detail }));

// Actions first when the times are equal: a suggestions line written in the same look already reflects the action.
const events = [...actions.map((a) => ({ ...a, action: true })), ...suggestions].sort((a, b) => a.at - b.at || (b.action ? 1 : 0) - (a.action ? 1 : 0));

function rankOf(action, shown) {
  const i = shown.tasks.findIndex((t) =>
    action.kind === "unlocked" ? t.title === `Unlock the ${action.what}` : action.kind === "claimed" ? t.id === `reward:${action.id}` : t.id === action.id);
  return i < 0 ? "not shown" : `#${i + 1}`;
}

const tally = {};
const lines = [];
let shown = null, changes = 0, played = 0, last = null;
for (const event of events) {
  if (last !== null && event.at - last < PAUSE_MS) played += event.at - last;
  last = event.at;
  if (!event.action) {
    if (shown && shown.save === event.save && shown.tasks[0]?.id !== event.tasks[0]?.id) changes++;
    shown = event;
    continue;
  }
  if (event.kind === "arrived") {
    lines.push(`${new Date(event.at).toLocaleString()}  arrived on ${event.what}`);
    continue;
  }
  const rank = shown ? rankOf(event, shown) : "before any suggestion";
  const key = shown?.shows === "hidden" ? `${rank} (panel hidden)` : rank;
  tally[key] = (tally[key] ?? 0) + 1;
  lines.push(`${new Date(event.at).toLocaleString()}  ${key.padEnd(22)} ${event.kind} ${event.what}${event.detail ? ": " + event.detail : ""}`);
}

console.log(lines.join("\n"));
console.log("\nWhere the guide had what got done:");
for (const [key, count] of Object.entries(tally).sort()) console.log(`  ${key}: ${count}`);
const hours = played / 3600000;
console.log(`\n#1 changed ${changes} times in ${hours.toFixed(1)} hours played${hours > 0 ? ` (${(changes / hours).toFixed(1)} an hour)` : ""}.`);
