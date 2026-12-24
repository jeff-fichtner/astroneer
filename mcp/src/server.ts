import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadConfig } from "./config.ts";
import { listSaves, readSaveFile, writeCopy } from "./copies.ts";
import { readHolders } from "./edit/containers.ts";
import { readMissions } from "./edit/missions.ts";
import { readPlayer, tetherPosts } from "./edit/player.ts";
import { readResearch } from "./edit/research.ts";
import { readGateways, readMachines } from "./edit/world.ts";
import { Save } from "./save/save.ts";

const config = loadConfig();
const server = new McpServer({ name: "astroneer-saves", version: "0.1.0" });

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }] });

const save = z.string().describe("A file name from list_saves");
const open = (file: string) => Save.open(readSaveFile(config.saves, file));

server.registerTool("list_saves", {
  description: "Lists the saves in the folder they are read from, the newest first.",
}, async () => text(listSaves(config.saves)));

server.registerTool("overview", {
  description: "What a save holds in short: bytes, how much is unlocked, missions, the player's place, gateways, and how many machines of each kind stand on each planet.",
  inputSchema: { save },
}, async (args) => {
  const opened = open(args.save);
  const research = readResearch(opened);
  const missions = readMissions(opened);
  const machines: Record<string, Record<string, number>> = {};
  for (const { planet, kind } of readMachines(opened)) {
    const counts = machines[planet] ??= {};
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return text({
    bytes: research.bytes,
    bytesEarned: research.bytesEarned,
    unlocked: research.unlocked.length,
    missions: { active: missions.active.length, completed: missions.completed.length },
    player: readPlayer(opened),
    gateways: readGateways(opened),
    machines,
  });
});

server.registerTool("unlocks", {
  description: "Bytes, and which items are unlocked. The items not unlocked include things that are never bought, such as ore.",
  inputSchema: { save },
}, async (args) => text(readResearch(open(args.save))));

server.registerTool("missions", {
  description: "The active missions with the progress and goal of each objective, and the completed ones.",
  inputSchema: { save },
}, async (args) => text(readMissions(open(args.save))));

server.registerTool("containers", {
  description: "What sits in the slots of the backpack, storages, platforms, vehicles and machines. Amounts are in whole items: 1 is a full piece of ore, 0.5 half of one. Holders with nothing in them are left out unless empty is true.",
  inputSchema: {
    save,
    backpack: z.boolean().optional().describe("Only the backpack"),
    kind: z.string().optional().describe("Only holders whose class name contains this, such as Storage_Medium"),
    holding: z.string().optional().describe("Only holders of an item, or of a canister's contents, whose name contains this"),
    empty: z.boolean().optional().describe("Also holders with nothing in them"),
  },
}, async (args) => {
  const wanted = args.holding?.toLowerCase();
  const holders = readHolders(open(args.save)).filter((holder) => {
    const held = holder.slots.flatMap((slot) => slot.held);
    return (args.backpack !== true || holder.isBackpack)
      && (args.kind === undefined || holder.kind.toLowerCase().includes(args.kind.toLowerCase()))
      && (wanted === undefined || held.some((item) => `${item.item} ${item.contents ?? ""}`.toLowerCase().includes(wanted)))
      && (held.length > 0 || holder.isBackpack || args.empty === true);
  });
  return text(holders);
});

server.registerTool("machines", {
  description: "What players make that stands in the world by itself or on another such thing, with its planet and position in centimetres. What lies in the backpack or a wreck is left out.",
  inputSchema: { save, kind: z.string().optional().describe("Only machines whose item name contains this, such as Smelter") },
}, async (args) => text(readMachines(open(args.save)).filter((machine) => args.kind === undefined || machine.kind.toLowerCase().includes(args.kind.toLowerCase()))));

server.registerTool("planets", {
  description: "Each planet's gateway engine and chambers: which are on, of those the save knows of.",
  inputSchema: { save },
}, async (args) => text(readGateways(open(args.save))));

server.registerTool("player", {
  description: "Where the player is, whether they sit in something or are on a tether, and the nearest tether posts, which are the places edit_save can move them to.",
  inputSchema: { save, posts: z.number().int().min(0).max(1000).optional().describe("How many tether posts to list (20 when left out)") },
}, async (args) => {
  const opened = open(args.save);
  return text({ ...readPlayer(opened), tetherPosts: tetherPosts(opened).slice(0, args.posts ?? 20) });
});

const edit = z.discriminatedUnion("edit", [
  z.object({ edit: z.literal("bytes"), bytes: z.number() }).describe("Sets the bytes at hand. The total earned stays."),
  z.object({ edit: z.literal("unlocked"), item: z.string(), unlocked: z.boolean() })
    .describe("Unlocks or locks one item of the catalog, by its name in unlocks. Objectives that follow from it change with it."),
  z.object({
    edit: z.literal("slot"),
    holder: z.string().describe("The holder's name in containers"),
    slot: z.string(),
    item: z.string().nullable().optional().describe("What the slot holds, or null to empty it; left out, what is there stays. A new item is whole, and a new canister or tank empty, unless amount and contents say otherwise."),
    amount: z.number().optional().describe("In whole items, up to the capacity"),
    contents: z.string().nullable().optional().describe("What a canister or another store, such as a tank, holds, or null for nothing: what another of its class in the save holds"),
  }).describe("Changes what one slot of a container or of the backpack holds. A new item is a copy of one that sits in a slot somewhere in the save."),
  z.object({ edit: z.literal("mission"), mission: z.string(), objective: z.number().int().min(1), progress: z.number() })
    .describe("Sets the progress of one objective of an active mission. It can't finish the mission."),
  z.object({ edit: z.literal("player"), tetherPost: z.string().describe("A post's name in player") })
    .describe("Puts the player, with all they carry, above a tether post of the planet they are on. Not from a seat or a tether."),
]);

server.registerTool("edit_save", {
  description: "Makes the edits, in order, in a copy of a save, and writes the copy into the folder for copies. The save itself is only read, and no file is written over. The copy is read back first: it is written only when it agrees with itself and nothing differs outside the edits. The answer lists old and new values. When one edit can't be made, none is, and the answer says why.",
  inputSchema: { save, edits: z.array(edit).min(1) },
}, async (args) => text(writeCopy(config, args.save, args.edits, new Date())));

await server.connect(new StdioServerTransport());
