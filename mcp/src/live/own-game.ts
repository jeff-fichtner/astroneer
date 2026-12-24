import { spawn } from "node:child_process";
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { constants as osConstants, freemem, setPriority } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { PROGRAM } from "./config.ts";
import type { Link } from "./link.ts";
import { gameProcesses, window, type GameProcess } from "./windows.ts";

/** The game these tools started last, written down as it starts, so that another session finds it. */
interface Started { pid: number; started_at: string }

/** How long after the moment written down a process may have begun and still be the one started then. */
const STARTED_WITHIN_MS = 10_000;
const START_TIMEOUT_MS = 240_000;

/** What the game takes at its most, and what has to stay free for everything else on the computer. */
const GAME_NEEDS_MB = 4_000;
const LEFT_FREE_MB = 4_000;

/** The game's Steam id. Without it a game started outside Steam asks Steam to start it again, without its arguments. */
const STEAM_APP_ID = "361420";

const MODS = resolve(import.meta.dirname, "..", "..", "..", "mods");
const SAVE = ".savegame";

/** Low picture settings and no sound, in a window: the game runs beside whatever else the computer does. */
const GAME_SETTINGS = `[ScalabilityGroups]
sg.ResolutionQuality=100.000000
sg.ViewDistanceQuality=1
sg.AntiAliasingQuality=0
sg.ShadowQuality=0
sg.PostProcessQuality=0
sg.TextureQuality=0
sg.EffectsQuality=0
sg.FoliageQuality=0
sg.ShadingQuality=0

[/Script/Astro.AstroGameUserSettings]
MasterVol=0.000000
MusicVol=0.000000
SoundFXVol=0.000000
VoiceVol=0.000000
AmbientVol=0.000000
HQTerrain=False
HQTerrainDithering=False
HQLighting=1
HQViewDistance=1
HQDetail=1
HQShadowCasting=1
bUseVSync=False
ResolutionSizeX=1280
ResolutionSizeY=720
LastUserConfirmedResolutionSizeX=1280
LastUserConfirmedResolutionSizeY=720
FullscreenMode=2
LastConfirmedFullscreenMode=2
PreferredFullscreenMode=2
Version=5
FrameRateLimit=30.000000
`;

/**
 * The AI's own game: the installed program, run with its saves, settings and mods in a folder of its own. It stops only
 * a process it started itself: one with that folder on its command line, whose id and start time are the ones written
 * down when it was started.
 */
export class OwnGame {
  readonly #install: string;
  readonly #folder: string;
  readonly #link: Link;

  constructor(install: string, folder: string, link: Link) {
    this.#install = install;
    this.#folder = folder;
    this.#link = link;
    link.mayAsk = () => {
      if (!this.isUp()) {
        throw new Error("the game is not running: start_game starts it");
      }
    };
  }

  get #startedFile(): string { return join(this.#folder, "started.json"); }
  get #user(): string { return join(this.#folder, "user"); }
  get #saved(): string { return join(this.#user, "Saved"); }
  get #loader(): string { return join(this.#folder, "loader"); }
  get #saves(): string { return join(this.#saved, "SaveGames"); }

  /** Whether the game these tools started last is still there. */
  isUp(): boolean {
    const started = this.#started();
    return started !== undefined && isUp(started.pid);
  }

  /** The running game's process id. Fails when none runs that these tools started. */
  async pid(): Promise<number> {
    const { ours } = await this.#look();
    if (ours === undefined) {
      throw new Error("the game is not running: start_game starts it");
    }
    return ours.pid;
  }

  // The folder ----------------------------------------------------------------------------------

  /** Copies the mod's files as they stand into the game's mods. */
  putMod(): void {
    cpSync(join(MODS, "live-link", "Scripts"), join(this.#loader, "Mods", "live-link", "Scripts"), { recursive: true });
  }

  /** The mod loader, copied from the installed one with only our mod in it, and the settings of a game never run yet. */
  #prepare(): void {
    const installed = join(this.#install, "Astro", "Binaries", "Win64", "ue4ss");
    if (!existsSync(join(installed, "UE4SS.dll"))) {
      throw new Error(`the mod loader UE4SS is not in the game's folder: ${installed}`);
    }
    mkdirSync(join(this.#loader, "Mods"), { recursive: true });
    copyFileSync(join(installed, "UE4SS.dll"), join(this.#loader, "UE4SS.dll"));
    copyFileSync(join(installed, "UE4SS-settings.ini"), join(this.#loader, "UE4SS-settings.ini"));
    writeFileSync(join(this.#loader, "Mods", "mods.txt"), "live-link : 1\n");
    mkdirSync(join(this.#loader, "Mods", "live-link", "mailbox"), { recursive: true });
    this.putMod();
    const settings = join(this.#saved, "Config", "WindowsNoEditor", "GameUserSettings.ini");
    if (!existsSync(settings)) {
      mkdirSync(join(settings, ".."), { recursive: true });
      writeFileSync(settings, GAME_SETTINGS);
    }
    mkdirSync(this.#saves, { recursive: true });
  }

  /** The saves in the game's own folder, newest first, as the game names them: the save's name and when it was written. */
  saves(): { save: string; written: string; megabytes: number }[] {
    if (!existsSync(this.#saves)) {
      return [];
    }
    return readdirSync(this.#saves)
      .filter((file) => file.endsWith(SAVE))
      .map((file) => ({ file, status: statSync(join(this.#saves, file)) }))
      .sort((a, b) => b.status.mtimeMs - a.status.mtimeMs)
      .map(({ file, status }) => ({ save: file.slice(0, -SAVE.length), written: status.mtime.toISOString(), megabytes: Math.round(status.size / 10_000) / 100 }));
  }

  /** Copies a save from anywhere on this computer into the game's own folder. The original is only read. */
  copyIn(from: string): { save: string } {
    const file = basename(from);
    if (!file.endsWith(SAVE)) {
      throw new Error(`not a save of the game: ${from}`);
    }
    mkdirSync(this.#saves, { recursive: true });
    copyFileSync(from, join(this.#saves, file), constants.COPYFILE_EXCL);
    return { save: file.slice(0, -SAVE.length) };
  }

  /** The file of a save of the game's own folder. */
  saveFile(save: string): string {
    if (!this.saves().some((s) => s.save === save)) {
      throw new Error(`there is no save ${save}; there are: ${this.saves().map((s) => s.save).join(", ") || "none"}`);
    }
    return join(this.#saves, `${save}${SAVE}`);
  }

  // What is running -----------------------------------------------------------------------------

  #started(): Started | undefined {
    return existsSync(this.#startedFile) ? (JSON.parse(readFileSync(this.#startedFile, "utf8")) as Started) : undefined;
  }

  async #look(): Promise<{ ours?: GameProcess; stranger?: GameProcess; others: GameProcess[]; started?: Started }> {
    const plain = (path: string) => path.replaceAll("\\", "/").toLowerCase();
    const all = await gameProcesses();
    const here = all.filter((p) => plain(p.commandLine).includes(plain(this.#user)));
    const started = this.#started();
    const ours = here.find((p) => {
      const after = started === undefined ? NaN : Date.parse(p.created) - Date.parse(started.started_at);
      return p.pid === started?.pid && after > -1_000 && after < STARTED_WITHIN_MS;
    });
    const stranger = here.find((p) => p !== ours);
    return { ...(ours && { ours }), ...(stranger && { stranger }), others: all.filter((p) => !here.includes(p)), ...(started && { started }) };
  }

  #loaderLog(count: number): string[] {
    const log = join(this.#loader, "UE4SS.log");
    return existsSync(log) ? readFileSync(log, "utf8").trimEnd().split(/\r?\n/).slice(-count) : [];
  }

  async status(): Promise<Record<string, unknown>> {
    const { ours, stranger, others, started } = await this.#look();
    const rest = others.length > 0 ? { other_games_running: others.map((p) => ({ pid: p.pid, note: "not started by these tools; never touched" })) } : {};
    if (stranger !== undefined) {
      return { state: "taken", pid: stranger.pid, note: "a game these tools did not start runs in this folder; they will not stop it", ...rest };
    }
    if (ours === undefined) {
      return started === undefined
        ? { state: "not running", ...rest }
        : { state: "crashed", started_at: started.started_at, note: "the game these tools started is gone, and they did not stop it", last_loader_lines: this.#loaderLog(15), ...rest };
    }
    const about = { pid: ours.pid, megabytes: ours.megabytes, started_at: started!.started_at };
    try {
      return { state: "running", ...about, game: await this.#link.request("status", {}, 3_000), ...rest };
    } catch (error) {
      return { state: "not answering", ...about, note: `the process is up and its Live Link does not answer: loading, or stuck (${(error as Error).message})`, last_loader_lines: this.#loaderLog(5), ...rest };
    }
  }

  // Starting and stopping -----------------------------------------------------------------------

  /** Starts the game and answers once it stands at its title. */
  async start(): Promise<Record<string, unknown>> {
    const { ours, stranger, others } = await this.#look();
    if (ours !== undefined) {
      throw new Error(`the game is already running (pid ${ours.pid})`);
    }
    const other = stranger ?? others[0];
    if (other !== undefined) {
      throw new Error(`another Astroneer runs on this computer (pid ${other.pid}); these tools will not stop it, and two at once share one Steam account`);
    }
    const free = Math.round(freemem() / 2 ** 20);
    if (free < GAME_NEEDS_MB + LEFT_FREE_MB) {
      throw new Error(`${free} MB of memory is free: the game takes up to ${GAME_NEEDS_MB} MB, and ${LEFT_FREE_MB} MB has to stay free for the rest of the computer`);
    }
    this.#prepare();
    const before = Date.now();
    const pid = this.#launch();
    try {
      const game = await this.#answers(pid, before + START_TIMEOUT_MS);
      return { state: "running", pid, seconds: (Date.now() - before) / 1000, game };
    } catch (error) {
      await end(pid);
      rmSync(this.#startedFile, { force: true });
      throw error;
    }
  }

  #launch(): number {
    rmSync(join(this.#loader, "UE4SS.log"), { force: true });
    const started_at = new Date().toISOString();
    const program = join(this.#install, PROGRAM);
    const game = spawn(program, [
      // The game joins this folder and the names below it as they are, so it ends in a slash.
      `-UserDir=${this.#user.replaceAll("\\", "/")}/`,
      "-windowed", "-ResX=1280", "-ResY=720", "-nosound", "-nosplash",
      "--ue4ss-path", join(this.#loader, "UE4SS.dll"),
    ], { cwd: join(program, ".."), detached: true, stdio: "ignore", env: { ...process.env, SteamAppId: STEAM_APP_ID, SteamGameId: STEAM_APP_ID } });
    if (game.pid === undefined) {
      throw new Error(`the game could not be started: ${program}`);
    }
    game.unref();
    writeFileSync(this.#startedFile, JSON.stringify({ pid: game.pid, started_at } satisfies Started, null, 2));
    setPriority(game.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
    return game.pid;
  }

  /** Waits until the game's Live Link answers and says the game stands at its title or in a game. */
  async #answers(pid: number, until: number): Promise<unknown> {
    let behind = false;
    let last: unknown = "nothing yet";
    while (Date.now() < until) {
      if (!isUp(pid)) {
        throw new Error(`the game ended while it started:\n${this.#loaderLog(20).join("\n")}`);
      }
      try {
        const status = await this.#link.request<{ phase: string }>("status", {}, 5_000);
        last = status;
        if (!behind) {
          await window(pid, "behind");
          behind = true;
        }
        if (status.phase === "title" || status.phase === "playing") {
          return status;
        }
      } catch (error) {
        last = (error as Error).message;
      }
      await sleep(250);
    }
    throw new Error(`the game did not reach its title in time; last: ${JSON.stringify(last)}\n${this.#loaderLog(10).join("\n")}`);
  }

  /** Stops the game these tools started. What is not saved is lost. */
  async stop(): Promise<Record<string, unknown>> {
    const { ours, stranger, started } = await this.#look();
    if (stranger !== undefined && ours === undefined) {
      throw new Error(`the game that runs in this folder (pid ${stranger.pid}) was not started by these tools; they will not stop it`);
    }
    if (ours === undefined) {
      rmSync(this.#startedFile, { force: true });
      return { state: "not running", note: started === undefined ? "nothing ran" : "it was gone already" };
    }
    await end(ours.pid);
    rmSync(this.#startedFile, { force: true });
    return { state: "not running", stopped: ours.pid };
  }

  /** A picture of the game's window, as a PNG file in the game's own folder. */
  async picture(): Promise<string> {
    const file = join(this.#folder, "picture.png");
    await window(await this.pid(), { picture: file });
    return file;
  }
}

function isUp(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Ends a process started here, and waits until it is gone. */
async function end(pid: number): Promise<void> {
  if (isUp(pid)) {
    process.kill(pid);
  }
  const until = Date.now() + 20_000;
  while (isUp(pid)) {
    if (Date.now() > until) {
      throw new Error(`the game (pid ${pid}) is still there 20 s after it was stopped`);
    }
    await sleep(50);
  }
}
