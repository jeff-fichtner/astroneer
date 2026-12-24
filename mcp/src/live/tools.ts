import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ApiReference } from "./api.ts";
import { loadConfig, PROGRAM } from "./config.ts";
import { Link } from "./link.ts";
import { OwnGame } from "./own-game.ts";

const config = loadConfig();
const link = new Link(config.mod);
const own = config.own === undefined ? undefined : new OwnGame(config.install, config.own, link);
const api = new ApiReference(join(config.install, PROGRAM));
const server = new McpServer({ name: "astroneer-live", version: "0.1.0" });

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }] });

function ownGame(): OwnGame {
  if (own === undefined) {
    throw new Error("ASTRONEER_OWN_GAME is not set: this server only connects to a game a person starts");
  }
  return own;
}

const object = z.object({ object: z.string() }).describe('An object from an earlier answer: {"object": path}');
const target = z.union([z.string(), object]).describe('Where to start: player (the controller), character, instance, world, mode, state, first:Class, a path from /, a library of functions by name (AstroStatics, SlotsComponent, KismetSystemLibrary, ...), or an object from an earlier answer');
const path = z.array(z.union([z.string(), z.number().int()])).optional().describe("Properties to follow from the target, entries of lists by number from 1, entries of maps by key");
const depth = z.number().int().min(0).max(8).optional().describe("How deep lists and structs are shown");
const place = z.object({ X: z.number(), Y: z.number(), Z: z.number() }).describe("A place in the world, in centimetres as the game counts");
const item = z.string().describe("An item by the name the game shows, e.g. Resin, or by the path of its type");
const holder = z.union([z.string(), object]).optional().describe("What the slot belongs to; the backpack when left out");

/** Registers a tool that is one request to the mod. */
function pass(name: string, op: string, description: string, input: z.ZodRawShape = {}): void {
  server.registerTool(name, { description, inputSchema: input }, async (args) => text(await link.request(op, args)));
}

interface Task { task: number; name: string; state: "running" | "done" | "failed" | "cancelled"; error?: string }

/** Registers a tool that starts something the player does, and answers when it is over or the wait is. */
function act(name: string, op: string, description: string, input: z.ZodRawShape): void {
  const wait_seconds = z.number().min(0).max(600).optional().describe("How long to wait for the end (default 60); the player goes on after it, and task tells how it goes");
  server.registerTool(name, { description, inputSchema: { ...input, wait_seconds } }, async ({ wait_seconds: seconds, ...args }, { signal }) => {
    const { task } = await link.request<{ task: number }>(op, args);
    return text(await end(task, (seconds as number | undefined) ?? 60, signal));
  });
}

async function end(task: number, seconds: number, signal: AbortSignal): Promise<Task> {
  const until = Date.now() + seconds * 1000;
  while (true) {
    const now = await link.request<Task>("task", { task });
    if (now.state !== "running" || Date.now() >= until) {
      if (now.state === "failed") {
        throw new Error(now.error);
      }
      return now;
    }
    if (signal.aborted) {
      return link.request<Task>("cancel", { task });
    }
    await sleep(100);
  }
}

// The game itself ---------------------------------------------------------------------------------

server.registerTool("game_status", {
  description: "Whether the game runs and where it stands: starting, loading, title or playing; not answering, crashed, not running, or taken by a game these tools did not start. Names any other Astroneer on this computer, which is never touched.",
}, async () => text(own === undefined ? await link.request("status", {}, 3_000) : await own.status()));

server.registerTool("start_game", {
  description: "Starts the server's own game, in a small window behind the others and without sound, and answers when it stands at its title. It keeps its saves and settings in a folder of its own.",
}, async () => text(await ownGame().start()));

server.registerTool("stop_game", { description: "Stops the game these tools started. What is not saved is lost: save_game first." }, async () => text(await ownGame().stop()));

server.registerTool("saves", { description: "The saves in the own game's folder, newest first." }, async () => text(ownGame().saves()));

server.registerTool("copy_save", {
  description: "Copies a save file from anywhere on this computer into the own game's folder, such as a copy the save tools made. The original is only read.",
  inputSchema: { file: z.string().describe("The save's full path") },
}, async ({ file }) => text(ownGame().copyIn(file)));

server.registerTool("new_game", {
  description: "Begins a new game from the title and answers when it is played.",
  inputSchema: { name: z.string().describe("The name its saves get"), creative: z.boolean().optional().describe("Creative mode") },
}, async ({ name, creative }) => {
  await link.request("new_game", { creative });
  await reaches("playing", 180);
  return text(await link.request("name_game", { name }));
});

server.registerTool("load_game", {
  description: "Opens a save, by its name in saves, and answers when it is played. What is not saved of the game being played is lost.",
  inputSchema: { save: z.string() },
}, async ({ save }) => {
  own?.saveFile(save);
  await link.request("load", { save });
  return text(await reaches("playing", 180));
});

server.registerTool("save_game", {
  description: "Saves the game being played, and answers when the file is written.",
  inputSchema: { name: z.string().optional().describe("The save's name; its own when left out") },
}, async (args) => {
  const before = own?.saves()[0];
  await link.request("save", args);
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    const { saving } = await link.request<{ saving: boolean }>("status");
    const newest = own?.saves()[0];
    if (!saving && (own === undefined || newest?.save !== before?.save || newest?.written !== before?.written)) {
      return text({ saved: newest ?? true });
    }
    await sleep(100);
  }
  throw new Error("the game wrote no save within 60 s");
});

server.registerTool("leave_game", {
  description: "Leaves the game being played for the title.",
  inputSchema: { save: z.boolean().describe("Whether the game saves first") },
}, async (args) => {
  await link.request("leave", args);
  return text(await reaches("title", 120));
});

/** Waits until the game has gone through its loading and stands where it should. */
async function reaches(phase: string, seconds: number): Promise<unknown> {
  const until = Date.now() + seconds * 1000;
  let left = false;
  let last: { phase: string } | undefined;
  while (Date.now() < until) {
    try {
      last = await link.request<{ phase: string }>("status", {}, 5_000);
      left ||= last.phase !== "playing" || phase === "title";
      if (left && last.phase === phase) {
        return last;
      }
    } catch (error) {
      // A game that loads draws no frames for a while; one that is gone ends the wait.
      if (own !== undefined && !own.isUp()) {
        throw error;
      }
      left = true;
    }
    await sleep(200);
  }
  throw new Error(`the game did not come to ${phase} within ${seconds} s; it is at ${last?.phase ?? "no answer"}`);
}

server.registerTool("picture", { description: "A picture of the game's window as it is now, also when it is behind others." }, async () => ({
  content: [{ type: "image" as const, mimeType: "image/png", data: readFileSync(await ownGame().picture()).toString("base64") }],
}));

server.registerTool("reload", {
  description: "Loads the mod's files and these tools again as they stand on disk, with the game going on.",
}, async () => {
  own?.putMod();
  const mod = await link.request("reload");
  const tools = await new Promise((done) => {
    process.once("message", done);
    process.send!("reload");
  });
  return text({ mod, tools });
});

// Reaching anything ---------------------------------------------------------------------------------

server.registerTool("api", {
  description: "Looks up the game's own classes, structs, enums and functions, without the running game: Class (with what it inherits), Class.part of a member's name, or any word. Blueprints are not in it: describe shows them in the running game.",
  inputSchema: { query: z.string(), limit: z.number().int().min(1).max(500).optional() },
}, async ({ query, limit }) => text(api.search(query, limit)));

pass("get", "get", "Reads a property of anything in the running game.", { target, path, depth });
pass("set", "set", "Sets a property: the last step of the path is the one written. Objects are written as {\"object\": path}, enums by name.", {
  target, path: z.array(z.union([z.string(), z.number().int()])).min(1), value: z.unknown(), depth,
});

server.registerTool("call", {
  description: "Calls any function of an object or a library. Parameters the game writes to are left out and come back under written; the world a function works in is filled in. A Blueprint's function takes a list, with {\"out\": true} where it writes. The game's functions check little: null where an object is needed can end the game.",
  inputSchema: {
    target, path, function: z.string(), depth,
    arguments: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional().describe("By name, or as a list in order"),
  },
}, async (args) => text(await link.request("call", { ...args, signatures: api.signatures(args.function) })));

pass("find", "find", "Lists the objects of a class in the running game.", {
  class: z.string().describe("The class's short name, e.g. PrinterComponent or Printer_Breadboards_T2_C"),
  name: z.string().optional().describe("Part of the object's path"), limit: z.number().int().min(1).max(1000).optional(),
});
pass("describe", "describe", "Lists what an object, class or struct in the running game has: properties with their types, and functions. Shows Blueprints too.", {
  target, path, name: z.string().optional().describe("Part of a member's name"),
});
pass("lua", "lua", "Runs Lua in the running game, on its game thread, with everything a UE4SS mod has, player and character, and the mod's own parts (reach, look, values, act). A single expression is returned; otherwise use return. An endless loop hangs the game.", { code: z.string(), depth });
pass("events", "events", "What happened in the game since an event's number: game and planet changes, bytes, missions and objectives, what the player holds and rides, death, and calls of watched functions.", {
  after: z.number().int().optional().describe("The last number already seen"),
});
pass("watch", "watch", "Makes every call of a function an event with its arguments.", { function: z.string().describe("The function's path, e.g. /Script/Astro.PrinterComponent:StartPrinting") });
pass("unwatch", "unwatch", "Ends the watch of a function.", { function: z.string() });

// Seeing --------------------------------------------------------------------------------------------

pass("player", "player", "The player: place, planet, time of day, health, oxygen, power, what they hold and ride, the terrain tool, bytes.");
pass("inventory", "inventory", "What sits in the slots of the backpack, or of anything with slots.", { of: target.optional(), depth: z.number().int().min(1).max(6).optional() });
pass("around", "around", "What is near the player, nearest first, with its place and how far it is in metres. What sits in slots is left out unless asked for.", {
  metres: z.number().positive().max(5000).optional(), name: z.string().optional().describe("Part of the item's or class's name"),
  class: z.string().optional().describe("A class other than PhysicalItem"), slotted: z.boolean().optional(), at: place.optional(), limit: z.number().int().min(1).max(500).optional(),
});
pass("machines", "machines", "Machines near the player and what they do: printing, research, conversion, power.", { metres: z.number().positive().max(5000).optional(), limit: z.number().int().min(1).max(200).optional() });
pass("machine", "machine", "One machine in full, with its slots.", { object, depth: z.number().int().min(1).max(6).optional() });
pass("research", "research", "Bytes, and every item known with its price, unlocked or not.");
pass("missions", "missions", "Active missions with their objectives, and completed ones.");
pass("planets", "planets", "The planets: where they are, which one the player is on, time of day.");

// Changing ------------------------------------------------------------------------------------------

pass("give", "give", "Makes a new item: in a slot, or in front of the player when no slot is named.", { item, holder, slot: z.string().optional() });
pass("remove", "remove", "Takes an item or a machine out of the game, with all that sits in it.", { object });
pass("set_amount", "set_amount", "Sets how much of an item there is; 1 is one full item.", { object, amount: z.number().min(0) });
pass("set_bytes", "bytes", "Sets the bytes at hand.", { bytes: z.number().int().min(0) });
pass("unlock", "unlock", "Unlocks an item without its price.", { item });
pass("mission", "mission", "Activates or completes a mission, or claims its reward.", { mission: z.string().describe("The mission's id"), action: z.enum(["activate", "complete", "claim"]) });
pass("move", "move", "Puts the player or a thing somewhere else at once.", { object: object.optional(), to: z.union([place, object]).describe("A place, or an object to come out above") });
pass("time", "time", "Reads or sets the time of day on the player's planet, and how fast the game runs.", {
  day_time: z.number().min(0).max(1).optional(), speed: z.number().positive().max(20).optional().describe("1 is the game's own speed"),
});

// Acting as the player ------------------------------------------------------------------------------

act("walk", "walk", "Walks to a place or an object, round small things in the way.", { to: z.union([place, object]), within: z.number().positive().optional().describe("How near, in metres (default 2)"), sprint: z.boolean().optional() });
act("pick_up", "pick_up", "Takes an item in reach into the hand.", { object });
pass("stow", "stow", "Moves an item in reach into the backpack with a quick click.", { object });
pass("put", "put", "Puts the item in the hand into a slot in reach, or connects a cable end to it.", { holder, slot: z.string() });
pass("drop", "drop", "Drops the item in the hand.");
pass("use", "use", "Uses something in reach, as the use key does: opens, packs out, starts, enters.", { object, action: z.string().optional() });
act("print", "print", "Makes an item in the backpack's printer, or in another in reach, from what is there.", { item: z.string(), printer: object.optional(), seconds: z.number().positive().optional().describe("The longest the print may take") });
pass("start_research", "start_research", "Starts or stops the research of what is in a research chamber in reach.", { object });
pass("buy", "buy", "Spends bytes to unlock an item, as the research catalog does.", { item });
pass("leave_seat", "leave_seat", "Gets out of what the player rides.");
pass("task", "task", "How something the player does goes on.", { task: z.number().int() });
pass("cancel", "cancel", "Stops something the player does.", { task: z.number().int() });

await server.connect(new StdioServerTransport());
