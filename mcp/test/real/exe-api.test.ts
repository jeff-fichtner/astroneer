import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { ApiReference } from "../../src/live/api.ts";
import { PROGRAM } from "../../src/live/config.ts";
import { readExeApi } from "../../src/live/exe-api.ts";

const install = process.env["ASTRONEER_INSTALL"];
if (install === undefined || install.trim() === "") {
  throw new Error("ASTRONEER_INSTALL is not set");
}
const program = join(install, PROGRAM);

test("the installed game's classes are read from its program with their members", () => {
  const api = readExeApi(program);
  assert.ok(api.classes.length > 3000 && api.structs.length > 3000 && api.enums.length > 1000);
  const character = api.classes.find((c) => c.name === "AstroCharacter")!;
  assert.equal(character.package, "/Script/Astro");
  assert.equal(character.parent, "Pawn");
  assert.equal(character.properties.find((p) => p.name === "OxygenLevel")?.type, "float");
  const unread = api.classes.flatMap((c) => c.properties).filter((p) => p.type === "?");
  assert.ok(unread.length < 50, `${unread.length} properties without a type`);
});

test("a function's signature marks what the game writes", () => {
  const reference = new ApiReference(program);
  assert.deepEqual(reference.signatures("TryGetCurrentGameMenuContext"), {
    "/Script/Astro.AstroGameMenuStatics:TryGetCurrentGameMenuContext": [{ name: "WorldContextObject" }, { name: "OutCurrentMenuContext", out: true }],
  });
});

test("the reference is searched by class, member, enum and word", () => {
  const reference = new ApiReference(program);
  const found = reference.search("PrinterComponent.StartPrinting") as { functions: string[] };
  assert.deepEqual(found.functions, ["PrinterComponent.StartPrinting()"]);
  assert.equal((reference.search("EDeformType") as { values: Record<string, number> }).values["Subtract"], 0);
  assert.ok(JSON.stringify(reference.search("teleport")).includes("DebugTeleportCoord"));
});
