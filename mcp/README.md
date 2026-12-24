# MCP servers

| Server | What it does |
|---|---|
| `astroneer-saves` (`src/server.ts`) | Reads the game's saves in full and writes changed copies of them, with the game closed. The saves themselves are only read. |
| `astroneer-live` (`src/live/server.ts`) | Reaches the running game: starts one of its own, reads and changes anything in it, and acts as the player. See [src/live/README.md](src/live/README.md). |

What follows is about `astroneer-saves`.

## Settings

All are required and none has a default. The server names the first one that is missing or wrong and stops.

| Setting | What it is |
|---|---|
| `ASTRONEER_SAVES` | The folder the saves are read from. Nothing is written there. |
| `ASTRONEER_SAVE_COPIES` | The folder changed copies are written to. It can't be in the folder above, in the game's own data folder, or a link to either. |

`npm ci` installs what the server needs (Node 24 or later). `node src/server.ts` starts it on standard input and output.

## Tools

| Tool | What it does |
|---|---|
| `list_saves` | The saves in the folder, the newest first |
| `overview` | Bytes, unlocks, missions, the player, gateways and machines of a save, in short |
| `unlocks` | Bytes, and which items are unlocked |
| `missions` | Active missions with progress and goal, and completed ones |
| `containers` | What sits in the slots of the backpack, storages, platforms, vehicles and machines |
| `machines` | What has been made and stands in the world, with its planet and position |
| `planets` | Each planet's gateway engine and chambers |
| `player` | Where the player is, and the tether posts they can be moved to |
| `edit_save` | Makes one or more edits in a copy of a save |

`edit_save` takes a list of edits. When one can't be made, none is, and the answer says why.

| Edit | Sets |
|---|---|
| `bytes` | The bytes at hand |
| `unlocked` | Whether an item is unlocked, with the mission objectives that follow from it |
| `slot` | What a slot of a container or the backpack holds: the item, how much of it, the contents of a canister or tank |
| `mission` | The progress of an objective, short of finishing the mission |
| `player` | The player's place: above a tether post of the planet they are on |

A copy is named as the game names its saves, with the time it was written. Before it is written it is read back: it has to
agree with itself, and nothing may differ from the save outside what the edits touch.

## How a save is built

A save is 16 bytes of header and one zlib stream. Unpacked it is an Unreal save (`GVAS`) with one level in it:

- `src/save/packed.ts`: the packed file.
- `src/save/level.ts`: names, objects, actors and players. Objects refer to one another by number.
- `src/save/properties.ts`: the objects' values. A value of an unknown kind is kept as its bytes.
- `src/save/records.ts`: the containers of the game's entity system, with their lists of free places.
- `src/save/slots.ts`: what sits in the slots of an actor, and what the actor is attached to.
- `src/save/references.ts`, `src/save/actors.ts`: every reference to an object, and adding and removing actors.
- `src/save/check.ts`, `src/save/compare.ts`: whether a save agrees with itself, and what differs between two.

The packed file isn't byte for byte the game's own, because the game's packer picks other matches than zlib does. It
unpacks to the same bytes.

A new item is a copy of one that sits in a slot somewhere in the save. Where it goes in its new slot is taken from another
holder of that kind, so a slot nothing in the save is comparable to is refused. A thing with an identity of its own, such as
one the world was made with, is not copied.

## Checks

`npm run check` checks the types and runs the tests that need no game: `astroneer-saves` on made-up saves, and
`astroneer-live` with the mod's Lua in a stand-in for the game. The stand-in is part of `mods/live-link`, which needs its
own `npm ci`.

`npm run check:real` also runs the tests on real saves. They read the folders `ASTRONEER_TEST_SAVES` names in `.env` (see
`.env.example`) and write nothing. The program's own declarations are read from the game `ASTRONEER_INSTALL` names there.
