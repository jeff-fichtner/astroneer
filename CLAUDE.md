# Astroneer

The folder layout is in [README.md](README.md). The direction is in
[plans/2026-12-guide.md](plans/2026-12-guide.md): a guide that tells Jeff the top few things to do
now, and a look at what this game's mods can do. Ask before widening it.

## Where the game lives on this machine
- Install: `D:\SteamLibrary\steamapps\common\ASTRONEER` (Steam app 361420). The version is in
  `build.version`. The game's data is one file, `Astro\Content\Paks\pakchunk0-WindowsNoEditor.pak`.
- Saves: `%LOCALAPPDATA%\Astro\Saved\SaveGames\`, named `<save>$<date>-<time>.savegame`.
- Settings: `%LOCALAPPDATA%\Astro\Saved\Config\WindowsNoEditor\`.

These paths differ per machine. Code takes them from configuration and fails loudly when
one is missing or wrong; it never guesses a default.

## Working rules
- Saves are Jeff's. Read copies in `out/`. Nothing writes to the save folder, and no mod or mod
  loader is installed into the game, without Jeff's yes.
- Steam Cloud syncs the save folder, so a file put there travels to Jeff's other machines.
