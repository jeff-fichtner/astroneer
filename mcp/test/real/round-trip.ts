import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readContent, writeContent } from "../../src/save/level.ts";
import { pack, unpack } from "../../src/save/packed.ts";
import { Save } from "../../src/save/save.ts";
import { realSaves } from "./saves.ts";

/** Checks one part of the saves of this machine, so that two runs side by side cover them all. */
export function checkRoundTrip(part: number, parts: number): void {
  const saves = realSaves().filter((_, index) => index % parts === part);
  test(`${saves.length} real saves, written back unchanged, unpack to the same bytes`, (context) => {
    for (const { label, path } of saves) {
      const { content } = unpack(readFileSync(path));
      assert.ok(writeContent(readContent(content)).equals(content), `${label} differs as a whole`);
      const save = Save.open(readFileSync(path));
      save.objects.forEach((_, index) => {
        if (save.isContainer(index)) {
          save.container(index);
        } else if (save.hasProperties(index)) {
          save.properties(index);
        }
        if (save.hasSlots(index)) {
          save.slots(index);
        }
      });
      save.store();
      const again = writeContent(save.content);
      assert.ok(again.equals(content), `${label} differs once its parts are read`);
      assert.ok(unpack(pack(again)).content.equals(content), `${label} differs once packed`);
    }
    context.diagnostic(`${saves.length} saves are the same`);
  });
}
