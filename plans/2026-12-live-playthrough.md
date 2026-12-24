# The live tools in the running game, then a counted playthrough

## Where it stands
The mod Live Link and the server `astroneer-live` are written and tested against a stand-in for the game. Nothing of them has
run in the game itself: on the computer they were written on, less memory was free than the game needs. What they call was
read from the game's program and its menus, so each call exists; whether it does what its name says is what step 1 shows.

## 1. Show it in the running game
Needs about 8 GB of free memory (the game's 4, and 4 left for the computer).

1. The start: `start_game` with a folder of its own. The game has to take `-UserDir`, the loader `--ue4ss-path`. Afterwards the
   save folder and the loader's folder of the person's game are compared with before: nothing may have changed.
2. Reach: `get`, `set`, `call`, `lua`, `describe`, `events`, `watch`, `reload`. A task is a coroutine that calls the game, which
   the loader has to allow.
3. `new_game`, `save_game`, `stop_game`, `start_game`, `load_game`, `leave_game`. A new game begins in the drop pod: getting out
   of it is a step of its own.
4. `player`, `inventory`, `around`, `machines`, `research`, `missions`, `planets`, `picture`, each beside a picture.
5. `give`, `remove`, `set_amount`, `set_bytes`, `unlock`, `mission`, `move`, `time`, and whether each is still so after a save
   and a load.
6. `walk`, `pick_up`, `stow`, `put`, `drop`, `use`, `print`, `start_research`, `buy`, `leave_seat`.
7. A save changed by each kind of edit of `astroneer-saves`, opened with `copy_save` and `load_game`.

## 2. Build what is missing
- Digging and filling with the terrain tool, plugging cables, placing tethers, packing out and packing up, driving, and
  flying a shuttle to another planet. The game's calls for them are in `api`: `DeformTool`, `MultiTool.ServerMakeSlotConnection`,
  `AstroCharacter.PlaceTetherFromBackpack`, `WheeledChassisComponent.SetThrottle`, `ActorAttachmentsComponent`.
- Finishing missions, and adding, moving and removing machines: in the running game (`mission`, `give`, `move`, `remove`), where
  the game itself makes everything that follows from them. A save is only edited for them if the game turns out not to.
- A fair mode: the tools that reach past the game's rules (`get` and `set`, `call`, `lua`, and all under Changing) refuse while a
  counted run is on, and the run's record says which tools it used.

## 3. The counted playthrough
- A new game of the AI's own, in fair mode, from the drop pod to the end: the gateway chambers of every planet opened, then the
  one at the centre of the satellite in orbit.
- Counted: time in the game, time on the clock, deaths, and calls to the tools.
- The order: tethers and a small printer; the platforms, smelter and research chamber on Sylva; bytes from what lies about; a
  medium shuttle; then planet by planet, by which resource the next recipes ask for.
- After each planet a save is kept and a line written: what took longest, and which tool was missing. A tool that is missing is
  built between two parts of the run, never during one.
- What could stop it: caves and steep ground, which straight walking does not solve, and driving. If walking fails more than one
  time in five, finding ways over the terrain comes first (`SolarBody.GetTerrainDensity` answers for any place).
