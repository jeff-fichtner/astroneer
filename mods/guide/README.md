# Guide

An Astroneer mod that keeps the top three things to do now in the corner of the screen, the first one first. Each comes
with the bigger goal it serves, the step, what it needs, where that is found, and why it is on the list. Only the player
who runs it sees it.

- **F8** collapses the panel to the three titles, then hides it, then brings the full panel back.
- **A goal of your own:** put an item's in-game name, such as `Small Shuttle`, in `goal.txt` in the installed mod's folder.
  Delete the file to go back to the missions.
- **Two lists over time,** in the installed mod's folder: `suggestions.tsv` gets a line each time the top three change,
  and `actions.tsv` one each time you make progress on a mission, finish one, claim a reward, unlock an item or land on
  another planet. Hidden panel or not. `node tools/compare.mjs <that folder>` shows, for each thing you got done, where the
  guide had it then (#1, #2, #3 or not shown) and how often its #1 changed.
- **Every save kept:** `node tools/keep-saves.mjs <the game's save folder> <folder for the copies> --watch` copies each
  new save as the game writes it, so there is a save from each point in the lists. It only reads the game's folder.

## How it chooses
Rewards to claim come first, then your own goal, then the missions that lead to the current bigger goal, then the mission
that opens the most others. A step that needs another planet waits until there is a shuttle, and timed events come last.
Things count as at hand within 100 m of you or of a Medium or Large Printer.

## Install
It needs [UE4SS](https://github.com/UE4SS-RE/RE-UE4SS) 4 in the game's `Astro/Binaries/Win64` folder, with
`EngineVersionOverride` set to 4.27. Copy `Scripts/` to `ue4ss/Mods/guide/Scripts/` and put `guide : 1` in
`ue4ss/Mods/mods.txt`. The game has to restart to load a changed copy. What the guide says and any error go to
`ue4ss/UE4SS.log`, on lines with `[guide]`.

To play without mods, rename `dwmapi.dll` in `Astro/Binaries/Win64`.

## Files
| File | What it holds |
|---|---|
| `Scripts/world.lua` | Facts the game does not give a mod: where resources are, what they look like, the bigger goals. |
| `Scripts/game.lua` | Reads the running game. |
| `Scripts/steps.lua` | Chooses the step. No game calls, so it can be tested outside the game. |
| `Scripts/panel.lua` | Draws the panel. |
| `Scripts/history.lua` | Works out the lines of the two lists. No game calls either. |
| `Scripts/main.lua` | Looks every two seconds, writes the two lists and ties the rest together. |
| `tools/compare.mjs` | Lines the two lists up. |
| `tools/keep-saves.mjs` | Keeps a copy of every save the game writes. The game keeps only the latest. |

`npm install`, then `npm test`, runs the tests of `steps.lua` and `history.lua`.
