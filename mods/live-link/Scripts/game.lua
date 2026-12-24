-- The game itself: where it stands, its saves, and going from one game to another.

local mod = ...
local json, values, reach = mod.json, mod.values, mod.reach
local valid = values.valid
local game = {}

local function menus() return reach.library("AstroGameMenuStatics") end
local function statics() return reach.library("AstroStatics") end

local CONTEXTS = { [0] = "in game", "title", "tutorial starting", "ending film", "leaving", "drop pod landed", "title, out of respawns", "message of the day" }

--- Where the game stands: starting, loading, title or playing, with the game's name when one is played.
function game.status()
    local instance = FindFirstOf("AstroGameInstance")
    if not valid(instance) or not valid(instance:GetWorld()) then
        return { phase = "starting" }
    end
    local controller = reach.find_controller()
    if instance:IsLoadingScreenActive() or not controller then
        return { phase = "loading" }
    end
    local menu = {}
    menus():TryGetCurrentGameMenuContext(controller, menu)
    local out = { menu = CONTEXTS[menu.OutCurrentMenuContext] }
    local character = reach.find_character()
    if instance:HasGameSessionStarted() and character and character:IsA("/Script/Astro.AstroCharacter") then
        out.phase = "playing"
        out.save = instance:GetActiveSaveFileDescriptiveName():ToString()
        out.saving = statics():IsAsyncSaveInProgress()
        out.creative = statics():IsCreativeMode(controller)
    else
        out.phase = "title"
    end
    return out
end

function game.must_play()
    if game.status().phase ~= "playing" then
        error("no game is being played: the game is " .. game.status().phase, 0)
    end
end

mod.ops.status = game.status

--- The saves as the game itself lists them.
function mod.ops.game_saves()
    local out = json.list()
    for _, save in ipairs(values.plain(statics():GetNewestSaves(reach.controller()), 3)) do
        out[#out + 1] = {
            name = save.SaveFileDescriptiveName, file = save.SaveFileName, written = save.SaveFileDateString,
            creative = save.bHasBeenFlaggedAsCreativeModeSave, bytes = save.SaveFileSize,
        }
    end
    return out
end

function mod.ops.load(request)
    reach.controller():LoadGame(request.save)
    return { asked = request.save }
end

function mod.ops.save(request)
    game.must_play()
    if statics():IsAsyncSaveInProgress() then
        error("the game is still writing a save", 0)
    end
    reach.controller():SaveGame(request.name or reach.instance():GetActiveSaveFileDescriptiveName():ToString())
    return game.status()
end

function mod.ops.leave(request)
    game.must_play()
    menus():GameMenuForceQuitGame(reach.controller(), true, request.save, false)
    return { leaving = true }
end

function mod.ops.quit()
    local controller = reach.controller()
    ExecuteInGameThread(function()
        reach.library("KismetSystemLibrary"):QuitGame(controller, controller, 0, false)
    end)
    return { quitting = true }
end

mod.game = game
