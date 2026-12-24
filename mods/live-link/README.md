# Live Link

A mod for UE4SS 4.0.0 that answers requests from programs on this computer inside the running game. The server
[astroneer-live](../../mcp/src/live/README.md) puts it into its own game and speaks to it.

## Requests

A program writes `request.json` into the folder `mailbox/` beside `Scripts/`, under another name first and then renamed. The
mod takes it in the next frame and leaves `answer.json`. One request is under way at a time.

    {"id": "a1", "op": "get", "target": "character", "path": ["OxygenLevel"]}
    {"id": "a1", "ok": true, "result": 0.93}

Objects go out as `{"object": path, "class": name}` and come back in the same way. They are looked up by path at every use,
because a call on an object that is gone ends the game.

## Files

| File | What it holds |
|---|---|
| `main.lua` | The mailbox, the clock, and loading the other files, which `reload` does again in place |
| `json.lua`, `values.lua` | The game's values as plain data and back |
| `reach.lua` | Any property and function by name, and Lua |
| `game.lua` | Where the game stands, loading, saving, leaving |
| `look.lua` | The player, what they carry, what is around, machines, research, missions, planets |
| `change.lua` | Items, bytes, unlocks, missions, places and time, past the game's rules |
| `act.lua` | What the player does, through the calls their own clicks and keys make |
| `events.lua` | What happened since the last look, and calls of watched functions |

## Tests

`npm ci`, then `npm test`: the mod's files run in a stand-in for the game (`tests/engine.lua`).
