import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** An error the game reported: the request reached it, and it refused or failed. */
export class GameError extends Error {}

/** No answer came: the game is loading, stuck or gone. */
export class NoAnswer extends Error {}

const POLL_MS = 5;

/**
 * Talks to the Live Link mod through two files in the mod's mailbox folder. The mod looks for request.json every frame,
 * takes it away, and puts answer.json there. One request is under way at a time; the others wait for their turn.
 */
export class Link {
  readonly #mailbox: string;
  #last: Promise<unknown> = Promise.resolve();
  /** Throws when the game this link is for is not up, so that nothing waits for an answer that can't come. */
  mayAsk: () => void = () => {};

  constructor(modFolder: string) {
    this.#mailbox = join(modFolder, "mailbox");
  }

  /** Sends one request and waits for its answer. */
  request<T = unknown>(op: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
    const answer = this.#last.then(() => this.#exchange(op, params, timeoutMs));
    this.#last = answer.catch(() => {});
    return answer as Promise<T>;
  }

  async #exchange(op: string, params: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    this.mayAsk();
    mkdirSync(this.#mailbox, { recursive: true });
    const request = join(this.#mailbox, "request.json");
    const answer = join(this.#mailbox, "answer.json");
    const id = randomUUID().slice(0, 8);
    const writing = join(this.#mailbox, `${id}.tmp`);
    writeFileSync(writing, JSON.stringify({ ...params, id, op }));
    renameSync(writing, request);
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const text = read(answer);
      if (text !== undefined) {
        const body = JSON.parse(text) as { id?: string; ok: boolean; result?: unknown; error?: string };
        // An answer to an earlier request, which nobody waits for any more, is passed over.
        if (body.id === id || body.id === undefined) {
          rmSync(answer, { force: true });
          if (body.ok) {
            return body.result ?? null;
          }
          throw new GameError(body.error ?? "the game reported an error without a message");
        }
      }
      await sleep(POLL_MS);
      this.mayAsk();
    }
    const taken = !existsSync(request);
    rmSync(request, { force: true });
    throw new NoAnswer(taken
      ? `the game took the request ${op} and has not answered within ${timeoutMs} ms: it is busy with it, or stuck`
      : `the game did not take the request ${op} within ${timeoutMs} ms: it is loading or stuck, or runs without Live Link`);
  }
}

/** The file's text, or nothing while it is not there or its writer still holds it. */
function read(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (["ENOENT", "EBUSY", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      return undefined;
    }
    throw error;
  }
}
