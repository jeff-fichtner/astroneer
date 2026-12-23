import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The real saves on this machine, read from the folders the environment names. Nothing is written there. */

export interface RealSave {
  /** A number in place of the name, which may be a person's. */
  label: string;
  path: string;
}

function folders(): string[] {
  const value = process.env.ASTRONEER_TEST_SAVES;
  if (value === undefined || value.trim() === "") {
    throw new Error("ASTRONEER_TEST_SAVES is not set");
  }
  return value.split(";").map((folder) => folder.trim());
}

/** Every save in the folders and those inside them, once each by what is in it, the newest name first. */
export function realSaves(): RealSave[] {
  const seen = new Set<string>();
  const saves: RealSave[] = [];
  const paths = folders().flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => file.includes(".savegame"))
    .map((file) => join(folder, file)));
  for (const path of paths) {
    const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (!seen.has(hash)) {
      seen.add(hash);
      saves.push({ label: `save ${hash.slice(0, 8)}`, path });
    }
  }
  if (saves.length === 0) {
    throw new Error("the folders in ASTRONEER_TEST_SAVES hold no saves");
  }
  return saves;
}
