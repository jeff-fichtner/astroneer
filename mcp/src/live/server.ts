import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";

/**
 * The server Claude Code talks to. The tools run in a process of their own (tools.ts), which this one starts and passes
 * messages to and from. When a tool asks for it (reload), the tools are started again from the files as they stand and
 * the session is told that its list of tools changed, so new tools arrive with neither the session nor the game
 * restarted.
 */

interface Message { jsonrpc: "2.0"; id?: string | number; method?: string; params?: unknown; result?: unknown; error?: unknown }

const HANDSHAKE = "front-handshake";

class Tools {
  readonly process: ChildProcess;
  readonly pending = new Set<string | number>();
  /** Settles once this process answers the session's initialize; rejects if it ends before that. */
  readonly ready: Promise<void>;
  retired = false;
  #errors = "";

  constructor(initialize: Message | undefined) {
    this.process = spawn(process.execPath, [join(import.meta.dirname, "tools.ts")], { stdio: ["pipe", "pipe", "pipe", "ipc"], windowsHide: true });
    this.process.stderr!.on("data", (chunk: Buffer) => {
      this.#errors = (this.#errors + chunk.toString()).slice(-4000);
      process.stderr.write(chunk);
    });
    this.ready = new Promise((resolve, reject) => {
      this.process.on("exit", (code) => reject(new Error(`the tools stopped (exit ${code}): ${this.#errors.trim()}`)));
      createInterface({ input: this.process.stdout! }).on("line", (line) => {
        const message = JSON.parse(line) as Message;
        if (message.id === HANDSHAKE) {
          this.process.stdin!.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
          resolve();
          return;
        }
        if (message.id !== undefined && message.method === undefined) {
          this.pending.delete(message.id);
        }
        process.stdout.write(line + "\n");
        this.endWhenDone();
      });
      if (initialize === undefined) {
        resolve();
      } else {
        this.process.stdin!.write(JSON.stringify({ ...initialize, id: HANDSHAKE }) + "\n");
      }
    });
    // Whoever needs this process awaits ready; one that ends unneeded is no error of its own.
    this.ready.catch(() => {});
  }

  send(message: Message): void {
    if (message.id !== undefined && message.method !== undefined) {
      this.pending.add(message.id);
    }
    this.process.stdin!.write(JSON.stringify(message) + "\n");
  }

  /** A process that has been replaced ends once its last answer is out. */
  endWhenDone(): void {
    if (this.retired && this.pending.size === 0) {
      this.process.stdin!.end();
    }
  }
}

let initialize: Message | undefined;
let tools = start(undefined);

function start(first: Message | undefined): Tools {
  const started = new Tools(first);
  started.process.on("message", () => void reload(started));
  started.process.on("exit", (code) => {
    for (const id of started.pending) {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: `the tools stopped while answering (exit ${code}); the next call starts them again` } }) + "\n");
    }
    started.pending.clear();
    // Before the session began there is nothing to recover: a missing setting is reported and the server ends.
    if (initialize === undefined) {
      process.exit(code ?? 1);
    }
  });
  return started;
}

/** Starts the tools from the files as they stand; the ones running stay if the new ones do not start. */
async function reload(asked: Tools): Promise<void> {
  const fresh = start(initialize);
  try {
    await fresh.ready;
  } catch (error) {
    asked.process.send!({ reloaded: false, why: (error as Error).message });
    return;
  }
  tools = fresh;
  asked.process.send!({ reloaded: true });
  asked.retired = true;
  asked.endWhenDone();
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }) + "\n");
}

const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  const message = JSON.parse(line) as Message;
  if (message.method === "initialize") {
    initialize = message;
  }
  if (tools.process.exitCode !== null) {
    tools = start(initialize);
  }
  tools.send(message);
  // A call that is cancelled gets no answer, so nothing more is waited for.
  if (message.method === "notifications/cancelled") {
    tools.pending.delete((message.params as { requestId: string | number }).requestId);
  }
});
input.on("close", () => {
  tools.retired = true;
  tools.endWhenDone();
});
