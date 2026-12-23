-- Reads what the guide needs from the running game into plain tables.
--
-- A call on a null or destroyed game object crashes the game, and pcall does not catch it: check IsValid before every
-- use, keep no game object from one look to the next, and read named properties only.
local world = ...
local M = {}

-- One full item, in the unit the game counts amounts in.
local FULL = 138600
-- Things this near the player, or near one of their printers, count as at hand.
local AT_HAND_CM = 10000

local printers = {
    { name = "Backpack", class = "/Game/Items/BackpackRail.BackpackRail_C" },
    { name = "Small Printer", class = "/Game/Components_Small/Printer_Breadboards_T1.Printer_Breadboards_T1_C" },
    { name = "Medium Printer", class = "/Game/Components_Medium/Printer_Breadboards_T2.Printer_Breadboards_T2_C", base = true },
    { name = "Large Printer", class = "/Game/Components_Large/Printer_Breadboards_T3.Printer_Breadboards_T3_C", base = true },
}

local enums = {
    kind = "/Script/Astro.EAstroMissionObjectiveType",
    planet = "/Script/Astro.EPlanetIdentifier",
}

-- What never changes while the game runs: items by class path, the printer that makes each, names of enum values, and the
-- missions with what follows them.
local items = {}
local missions
-- The items unlocked in the research catalog, by class path, and the save and byte balance they were read at. Spending
-- bytes is how items are unlocked, so they are read again when the balance drops.
local unlocked = { paths = {} }
local printerOf
local enumNames = {}

local function valid(object)
    return object ~= nil and object:IsValid()
end

local function path(object)
    return (object:GetFullName():gsub("^%S+%s+", ""))
end

local function shortName(classPath)
    return (classPath:match("[^.]+$"):gsub("_C$", ""))
end

local function each(array, visit)
    array:ForEach(function(_, element)
        visit(element:get())
    end)
end

local function enumName(key, value)
    if not enumNames[key] then
        local names = {}
        local enum = StaticFindObject(enums[key])
        if not valid(enum) then
            error("the game has no " .. enums[key])
        end
        enum:ForEachName(function(name, number)
            names[number] = name:ToString():match("[^:]+$")
        end)
        enumNames[key] = names
    end
    return enumNames[key][value] or error(enums[key] .. " has no " .. tostring(value))
end

local function readPrinters()
    local found = {}
    for _, printer in ipairs(printers) do
        local template = StaticFindObject(printer.class .. ":printer_GEN_VARIABLE")
        if not valid(template) then
            error("the game has no " .. printer.name .. " at " .. printer.class)
        end
        each(template.Blueprints, function(class)
            if valid(class) then
                found[path(class)] = found[path(class)] or printer.name
            end
        end)
    end
    return found
end

-- The parts of an item that stay the same: its name, price, recipe, the actor it is in the world, and the catalog card it is
-- a variant on (row), when it has no card of its own.
local function readItem(classPath)
    local class = StaticFindObject(classPath)
    if not valid(class) then
        error("the game has no item " .. classPath)
    end
    local defaults = class:GetCDO()
    local item = { path = classPath, id = shortName(classPath), name = defaults.Name:ToString(), cost = 0, recipe = {} }
    if valid(defaults.CatalogData) then
        item.cost = defaults.CatalogData.UnlockCost
        local base = defaults.CatalogData.BaseItemType
        if valid(base) and path(base) ~= classPath then
            item.row = path(base)
        end
    end
    each(defaults.ConstructionRecipe.Ingredients, function(part)
        if valid(part.ItemType) then
            item.recipe[#item.recipe + 1] = { path = path(part.ItemType), count = part.Count }
        end
    end)
    if valid(defaults.PickupActor) then
        item.actor = defaults.PickupActor:GetFName():ToString()
        printerOf = printerOf or readPrinters()
        item.printer = printerOf[path(defaults.PickupActor)]
    end
    return item
end

local function localController()
    for _, controller in ipairs(FindAllOf("AstroPlayerController") or {}) do
        if valid(controller) and controller:IsLocalController() then
            return controller
        end
    end
end

-- The game ends some of its texts with a plain or a non-breaking space.
local function trimmed(text)
    return (text:ToString():gsub("[%s\194\160]+$", ""))
end

local function near(a, b)
    return (a.X - b.X) ^ 2 + (a.Y - b.Y) ^ 2 + (a.Z - b.Z) ^ 2 <= AT_HAND_CM ^ 2
end

local function position(actor)
    local at = actor:K2_GetActorLocation()
    return { X = at.X, Y = at.Y, Z = at.Z }
end

local function readMissions(manager)
    local found = {}
    manager.AllMissions:ForEach(function(_, value)
        local data = value:get()
        local mission = { title = trimmed(data.Title), event = data.IsEventMission, next = {}, needs = {} }
        each(data.NextMissions, function(id)
            mission.next[#mission.next + 1] = id:ToString()
        end)
        each(data.PrerequisitMissions, function(id)
            mission.needs[#mission.needs + 1] = id:ToString()
        end)
        found[data.missionId:ToString()] = mission
    end)
    return found
end

local function readObjective(progress)
    local objective = {
        text = trimmed(progress.Description),
        progress = progress.Progress,
        goal = progress.Goal,
        kind = enumName("kind", progress.ObjectiveType),
        planet = enumName("planet", progress.Planet),
        elsewhere = progress.bIsPlanetExclude,
        hidden = progress.bIsHiddenObjective,
        optional = progress.bIsOptional,
        targets = {},
    }
    each(progress.TargetType, function(class)
        if valid(class) then
            objective.targets[#objective.targets + 1] = path(class)
        end
    end)
    return objective
end

-- The state steps.lua chooses from, or nil when no game is being played.
function M.read(goalName)
    local instance = FindFirstOf("AstroGameInstance")
    if not valid(instance) or not instance:HasGameSessionStarted() or instance:IsLoadingScreenActive() then
        return nil
    end
    local controller = localController()
    local pawn = controller and controller.Pawn
    if not valid(pawn) or not pawn:IsA("/Script/Astro.AstroCharacter") then
        return nil
    end
    local game = controller:GetWorld().GameState
    local manager = valid(game) and game.MissionsManager
    local body = pawn:GetLocalSolarBody()
    if not valid(manager) or not manager.bMissionsIntitialized or not valid(body) then
        return nil
    end
    local research = StaticFindObject("/Script/Astro.Default__ResearchSystem")
    missions = missions or readMissions(manager)

    local state = {
        save = instance:GetActiveSaveFileDescriptiveName():ToString(),
        bytes = research:GetCurrentResearchPointBalance(controller),
        planet = body.PlanetType:ToString(),
        missions = missions,
        active = {},
        done = {},
        rewards = {},
    }
    each(manager.CompletedMissions, function(mission)
        local id = mission.missionId:ToString()
        state.done[id] = true
        if mission.bPendingReward then
            state.rewards[#state.rewards + 1] = id
        end
    end)
    each(manager.ActiveMissions, function(mission)
        local active = { id = mission.missionId:ToString(), objectives = {} }
        each(mission.ObjectiveProgressList, function(progress)
            active.objectives[#active.objectives + 1] = readObjective(progress)
        end)
        state.active[#state.active + 1] = active
    end)

    local anchors = { position(pawn) }
    for _, printer in ipairs(printers) do
        if printer.base then
            for _, actor in ipairs(FindAllOf(shortName(printer.class) .. "_C") or {}) do
                -- The game keeps a hidden copy of each printer at the centre of the world.
                if valid(actor) and not actor.bHidden then
                    anchors[#anchors + 1] = position(actor)
                end
            end
        end
    end

    local known = {}
    function state.item(classPath)
        if not known[classPath] then
            items[classPath] = items[classPath] or readItem(classPath)
            local item = {}
            for key, value in pairs(items[classPath]) do
                item[key] = value
            end
            item.unlocked = research:IsItemTypeUnlocked(controller, StaticFindObject(classPath))
            known[classPath] = item
        end
        return known[classPath]
    end

    local held = {}
    function state.held(classPath)
        if not held[classPath] then
            local total = 0
            local item = state.item(classPath)
            for _, actor in ipairs(item.actor and FindAllOf(item.actor) or {}) do
                if valid(actor) and valid(actor.ItemComponent) then
                    local atHand = classPath == world.shuttle
                    for _, anchor in ipairs(anchors) do
                        atHand = atHand or near(position(actor), anchor)
                    end
                    -- Every gas comes in the same canister: what is in it tells them apart.
                    if atHand and valid(actor.ItemComponent.ItemType) and path(actor.ItemComponent.ItemType) == classPath then
                        total = total + actor.ItemComponent.Amount / FULL
                    end
                end
            end
            held[classPath] = total
        end
        return held[classPath]
    end

    if unlocked.save ~= state.save or state.bytes < unlocked.bytes then
        local paths = {}
        each(game.KnownItemTypes, function(class)
            if valid(class) and research:IsItemTypeUnlocked(controller, class) then
                paths[path(class)] = true
            end
        end)
        unlocked = { paths = paths, save = state.save }
    end
    unlocked.bytes = state.bytes
    state.unlocked = unlocked.paths

    if goalName then
        each(game.KnownItemTypes, function(class)
            if valid(class) and class:GetCDO().Name:ToString():lower() == goalName:lower() then
                state.goal = path(class)
            end
        end)
        if not state.goal then
            error("the game has no item named " .. goalName .. " (goal.txt)")
        end
    end
    return state
end

return M
