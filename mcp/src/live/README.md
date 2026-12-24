# astroneer-live

An MCP server that reaches the running game through the mod [Live Link](../../../mods/live-link/README.md).

## Settings

None has a default. The server names the first one that is missing or wrong and stops.

| Setting | What it is |
|---|---|
| `ASTRONEER_INSTALL` | The game's install folder. Nothing is written there. The mod loader UE4SS 4.0.0 has to be installed in it. |
| `ASTRONEER_OWN_GAME` | The folder the server's own game keeps its saves, settings and mods in. |
| `ASTRONEER_LIVE_MOD` | Instead of the one above, for a game a person starts: the folder of Live Link in that game's mods. The server then only connects, and starts and stops nothing. |

`npm ci` installs what the server needs, and `node src/live/server.ts` starts it on standard input and output.

## Its own game

`start_game` runs the installed program with its saves, settings and mods in `ASTRONEER_OWN_GAME`, so a person's game keeps
everything of its own. The game runs in a window of 1280 by 720 behind the others, without sound and below normal priority.
It is not started when less than 4 GB of memory would stay free, or while another Astroneer runs. `stop_game` stops only the
process `start_game` started.

## How it is built

- `server.ts`: what Claude Code talks to. It runs the tools in a process of their own, so that `reload` can start them anew.
- `tools.ts`: the tools. Each one is a request to the mod, but for those about the process.
- `link.ts`: requests and answers, as files in the mod's mailbox folder.
- `own-game.ts`, `windows.ts`, `window.ps1`: the game's process, its folder and its window.
- `exe-api.ts`, `api.ts`: the game's own classes and functions, read from its program. `call` takes from them which
  parameters a function writes to.
