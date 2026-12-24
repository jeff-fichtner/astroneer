import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { findInbound, partsOf, removeActor, tiesOf } from "../../src/save/actors.ts";
import { problemsOf } from "../../src/save/check.ts";
import { playerStateOf } from "../../src/save/references.ts";
import { Save } from "../../src/save/save.ts";
import { realSaves } from "./saves.ts";

function controllerOf(save: Save): number {
  return save.level.actors[save.content.players[0]!.controller]!.object;
}

function linksOf(save: Save): string[] {
  const controller = controllerOf(save);
  return [save.nameOf(controller), save.nameOf(playerStateOf(save, controller)!), save.nameOf(save.content.players[0]!.pawn)];
}

/** Checks one part of the saves of this machine, so that two runs side by side cover them all. */
export function checkLinks(part: number, parts: number): void {
  const saves = realSaves().filter((_, index) => index % parts === part);
  test("taking out an item listed before the player's things leaves their links theirs", (context) => {
    let tried = 0;
    for (const { label, path } of saves) {
      const save = Save.open(readFileSync(path));
      const first = linksOf(save);
      assert.match(first[0]!, /^PlayControllerInstance/, label);
      const inbound = findInbound(save);
      const state = playerStateOf(save, controllerOf(save))!;
      const slot = save.objects.flatMap((_, index) => save.hasSlots(index) ? save.slots(index).slots : [])
        .find(({ items: [item] }) => item !== undefined && item.object < state && tiesOf(save, partsOf(save, item.object), inbound).length === 0);
      if (slot === undefined) {
        continue;
      }
      const known = problemsOf(save).length;
      removeActor(save, partsOf(save, slot.items.pop()!.object));
      assert.deepEqual(linksOf(save), first, label);
      assert.equal(problemsOf(save).length, known, label);
      tried++;
    }
    assert.ok(tried > 0);
    context.diagnostic(`an item was taken out of ${tried} of ${saves.length} saves`);
  });
}
