-- What is in the running game, in short: the player, what they carry, what is around, machines, research and missions.
-- Distances are in metres; the game counts in centimetres. An amount of 1 is one full item.

local mod = ...
local json, values, reach, game = mod.json, mod.values, mod.reach, mod.game
local valid, path = values.valid, values.path
local look = {}

look.FULL = 138600
local METRE = 100

function look.position(actor)
    local at = actor:K2_GetActorLocation()
    return { X = at.X, Y = at.Y, Z = at.Z }
end

function look.metres(a, b)
    return math.sqrt((a.X - b.X) ^ 2 + (a.Y - b.Y) ^ 2 + (a.Z - b.Z) ^ 2) / METRE
end

local function round(number, step)
    return math.floor(number / step + 0.5) * step
end

local function rounded(at)
    return { X = round(at.X, 1), Y = round(at.Y, 1), Z = round(at.Z, 1) }
end

-- Items -------------------------------------------------------------------------------------------

function look.type_name(class)
    return class:GetCDO().Name:ToString()
end

--- What an actor is as an item: its object, its name, how much of it there is, and what a canister or package holds.
function look.item(actor)
    local out = { object = path(actor), class = values.class_name(actor) }
    local component = actor.ItemComponent
    if valid(component) and valid(component.ItemType) then
        out.item = look.type_name(component.ItemType)
        out.type = path(component.ItemType)
        out.amount = round(component.Amount / look.FULL, 0.001)
        if valid(component.StoredSubItemType) then
            out.holds = look.type_name(component.StoredSubItemType)
        end
    end
    return out
end

function look.is_item(object)
    return object:IsA("/Script/Astro.PhysicalItem")
end

--- The component that holds an actor's slots, or nil when it has none.
function look.slots_of(actor)
    local component = actor:GetComponentByClass(StaticFindObject("/Script/Astro.SlotsComponent"))
    return valid(component) and component or nil
end

function look.slot_names(component)
    local names = {}
    component.Slots:ForEach(function(_, slot) names[#names + 1] = slot:get().Name:ToString() end)
    return names
end

function look.slot(component, name)
    return { Component = component, SlotName = FName(name) }
end

local KINDS = { [0] = "power", "resource", "control", "tether", "rail", "inert", "power or resource", "chassis", "id card", "schematic",
    "actuator", "unpowered", "rail connection", "rail car", "spline", "mega module" }

--- An actor's slots with what is in them, and what is in those in turn, as deep as asked.
function look.slots(actor, depth)
    local out = json.list()
    local component = look.slots_of(actor)
    if not component then
        return out
    end
    local library = reach.library("SlotsComponent")
    for _, name in ipairs(look.slot_names(component)) do
        local slot = look.slot(component, name)
        local kind = library:GetSlotType(slot)
        local entry = { slot = name, kind = KINDS[kind] or kind }
        for _, held in ipairs(library:GetSlotItems(slot)) do
            local item = held:get()
            if valid(item) and path(item) ~= path(actor) then
                local shown = look.item(item)
                if depth > 1 then
                    local inside = look.slots(item, depth - 1)
                    shown.slots = #inside > 0 and inside or nil
                end
                entry.items = entry.items or json.list()
                table.insert(entry.items, shown)
            end
        end
        out[#out + 1] = entry
    end
    return out
end

-- The player --------------------------------------------------------------------------------------

function look.player()
    game.must_play()
    local controller, character = reach.controller(), reach.character()
    local body = character:GetLocalSolarBody()
    local at = look.position(character)
    local out = {
        object = path(character), at = rounded(at),
        facing = values.plain(character:GetActorForwardVector(), 1), up = values.plain(character:GetActorUpVector(), 1),
        alive = character.bIsAlive, health = character.Health, max_health = character.MaxHealth,
        oxygen = character.OxygenLevel, breathing = character.bHaveLifeSupport, powered = character.bIsPowered,
        speed = round(character.CurrentSpeed / METRE, 0.01), sprinting = character.Sprinting,
    }
    if valid(body) then
        out.planet = body.Name:ToString()
        out.day_time = round(body:GetNormalizedDayTime(), 0.001)
        out.height = round((look.metres(at, body:GetCenter())), 0.1)
    end
    if valid(character.HeldItem) then
        out.holding = look.is_item(character.HeldItem) and look.item(character.HeldItem) or values.plain(character.HeldItem, 1)
    end
    if character.Driving and valid(character.DrivingActor) then
        out.riding = values.plain(character.DrivingActor, 1)
    end
    local tool = character:GetDeformTool()
    if valid(tool) then
        out.terrain_tool = { object = path(tool), out = tool:IsToolDeployed(), tier = tool:GetDeformTier(), reach = round(tool.ToolRange / METRE, 0.1) }
    end
    out.bytes = reach.library("ResearchSystem"):GetCurrentResearchPointBalance(controller)
    return out
end

function mod.ops.player()
    return look.player()
end

function mod.ops.inventory(request)
    game.must_play()
    local holder = request.of and reach.target(request.of) or reach.character():GetBackpack()
    if not valid(holder) then
        error("the player has no backpack now", 0)
    end
    return { holder = path(holder), slots = look.slots(holder, request.depth or 3) }
end

-- Around ------------------------------------------------------------------------------------------

--- The actors of a class that are really in the world near a place, the nearest first.
function look.near(class, at, metres)
    local found = {}
    for _, actor in ipairs(FindAllOf(class) or {}) do
        -- The game keeps a hidden copy of some things at the centre of the world.
        if valid(actor) and not actor.bHidden and not path(actor):find("Default__", 1, true) then
            local away = look.metres(look.position(actor), at)
            if away <= metres then
                found[#found + 1] = { actor = actor, away = away }
            end
        end
    end
    table.sort(found, function(a, b) return a.away < b.away end)
    return found
end

--- What is around the player: loose items, and what stands there. What sits in a slot is left out unless asked for.
function mod.ops.around(request)
    game.must_play()
    local at = request.at or look.position(reach.character())
    local wanted = request.name and request.name:lower()
    local out, total = json.list(), 0
    for _, near in ipairs(look.near(request.class or "PhysicalItem", at, request.metres or 30)) do
        local actor = near.actor
        local slotted = look.is_item(actor) and valid(actor.CurrentSlot.Component)
        if request.slotted or not slotted then
            local shown = look.is_item(actor) and look.item(actor) or { object = path(actor), class = values.class_name(actor) }
            if not wanted or ((shown.item or "") .. " " .. shown.class):lower():find(wanted, 1, true) then
                total = total + 1
                if #out < (request.limit or 40) then
                    shown.away = round(near.away, 0.1)
                    shown.at = rounded(look.position(actor))
                    shown.slotted = slotted or nil
                    out[#out + 1] = shown
                end
            end
        end
    end
    return { total = total, nearest = out }
end

-- Machines ----------------------------------------------------------------------------------------

function look.component(actor, class)
    local component = actor:GetComponentByClass(StaticFindObject("/Script/Astro." .. class))
    return valid(component) and component or nil
end

local function printer(component)
    local out = { printing = component:GetPrinting(), progress = round(component.Progress, 0.001), can_print = component:GetCanPrint(), has_ingredients = component:GetHasAllIngredients() }
    local now = component:GetCurrentItem()
    out.selected = valid(now) and look.actor_item_name(now) or nil
    return out
end

local function power(component)
    return {
        makes = component.bIsGenerator, uses = component.bIsLoad, on = component.Enabled, powered = component:IsPowered(),
        fully_powered = component:IsFullyPowered(), output = component:GetNetPowerOutput(),
        charge = component.StorageCapacity > 0 and component:GetCurrentCharge() or nil,
        capacity = component.StorageCapacity > 0 and component.StorageCapacity or nil,
    }
end

local function research(component)
    local state = values.plain(component.ResearchReplicationData, 3)
    return { slots = values.plain(component.ResearchSlotNames, 1), state = state }
end

local function converter(component)
    local made = component:GetSelectedOutputItemType()
    return { makes = valid(made) and look.type_name(made) or nil, state = component:AuthorityGetItemConverterState(), repeats = component:GetShouldLoopProduction() }
end

--- The name of the item a class of actor is.
function look.actor_item_name(class)
    local component = class:GetCDO().ItemComponent
    if valid(component) and valid(component.ItemType) then
        return look.type_name(component.ItemType)
    end
    return class:GetFName():ToString()
end

local PARTS = { { "PrinterComponent", "printer", printer }, { "ActorResearchComponent", "research", research }, { "ActorItemConverterComponent", "converter", converter }, { "PowerComponent", "power", power } }

--- What a machine is and does.
function look.machine(actor)
    local out = look.is_item(actor) and look.item(actor) or { object = path(actor), class = values.class_name(actor) }
    for _, part in ipairs(PARTS) do
        local component = look.component(actor, part[1])
        if component then
            out[part[2]] = part[3](component)
        end
    end
    return out
end

function mod.ops.machines(request)
    game.must_play()
    local at, seen, out = look.position(reach.character()), {}, {}
    for _, part in ipairs(PARTS) do
        for _, component in ipairs(FindAllOf(part[1]) or {}) do
            local owner = valid(component) and component:GetOwner()
            if valid(owner) and not owner.bHidden and not path(owner):find("Default__", 1, true) and not seen[path(owner)] then
                seen[path(owner)] = true
                local away = look.metres(look.position(owner), at)
                if away <= (request.metres or 100) then
                    out[#out + 1] = { actor = owner, away = away }
                end
            end
        end
    end
    table.sort(out, function(a, b) return a.away < b.away end)
    local shown = json.list()
    for i = 1, math.min(#out, request.limit or 30) do
        shown[i] = look.machine(out[i].actor)
        shown[i].away = round(out[i].away, 0.1)
    end
    return { total = #out, nearest = shown }
end

function mod.ops.machine(request)
    game.must_play()
    local actor = reach.target(request.object)
    local out = look.machine(actor)
    out.at = rounded(look.position(actor))
    out.slots = look.slots(actor, request.depth or 2)
    return out
end

-- Research, missions, planets ----------------------------------------------------------------------

function look.known_items()
    local out = {}
    reach.target("state").KnownItemTypes:ForEach(function(_, element)
        local class = element:get()
        if valid(class) then
            out[#out + 1] = class
        end
    end)
    return out
end

--- The type of item with a name, as the game shows it, or at a path.
function look.item_type(name)
    if name:sub(1, 1) == "/" then
        return values.object(name)
    end
    local wanted, close = name:lower(), {}
    for _, class in ipairs(FindAllOf("BlueprintGeneratedClass") or {}) do
        if valid(class) and class:IsChildOf(StaticFindObject("/Script/Astro.ItemType")) then
            local shown = look.type_name(class)
            if shown:lower() == wanted then
                return class
            elseif shown:lower():find(wanted, 1, true) then
                close[#close + 1] = shown
            end
        end
    end
    error("the game has loaded no item named " .. name .. (#close > 0 and ": close to it are " .. table.concat(close, ", ", 1, math.min(#close, 20)) or ""), 0)
end

function mod.ops.research()
    game.must_play()
    local library, controller = reach.library("ResearchSystem"), reach.controller()
    local unlocked, locked = json.list(), json.list()
    for _, class in ipairs(look.known_items()) do
        local item = { item = look.type_name(class), type = path(class) }
        local data = class:GetCDO().CatalogData
        item.bytes = valid(data) and data.UnlockCost or nil
        table.insert(library:IsItemTypeUnlocked(controller, class) and unlocked or locked, item)
    end
    return {
        bytes = library:GetCurrentResearchPointBalance(controller), bytes_per_minute = library:GetCurrentResearchPointsPerMinute(controller),
        unlocked = unlocked, locked = locked,
    }
end

function look.missions_manager()
    local manager = reach.target("state").MissionsManager
    return valid(manager) and manager or error("the game has no missions yet", 0)
end

-- The game ends some of its texts with a plain or a non-breaking space.
local function trimmed(text)
    return (text:ToString():gsub("[%s\194\160]+$", ""))
end

function look.missions()
    local manager = look.missions_manager()
    local titles, active, completed = {}, json.list(), json.list()
    manager.AllMissions:ForEach(function(key, value) titles[key:get():ToString()] = trimmed(value:get().Title) end)
    manager.ActiveMissions:ForEach(function(_, element)
        local mission = element:get()
        local id = mission.MissionId:ToString()
        local objectives = json.list()
        mission.ObjectiveProgressList:ForEach(function(_, one)
            local objective = one:get()
            objectives[#objectives + 1] = { text = trimmed(objective.Description), progress = objective.Progress, goal = objective.Goal }
        end)
        active[#active + 1] = { id = id, title = titles[id], objectives = objectives }
    end)
    manager.CompletedMissions:ForEach(function(_, element)
        local mission = element:get()
        local id = mission.MissionId:ToString()
        completed[#completed + 1] = { id = id, title = titles[id], reward_waits = mission.bPendingReward }
    end)
    return { active = active, completed = completed }
end

function mod.ops.missions()
    game.must_play()
    return look.missions()
end

function mod.ops.planets()
    game.must_play()
    local character = reach.character()
    local here = character:GetLocalSolarBody()
    local out = json.list()
    for _, element in ipairs(reach.library("PlanetStatics"):GetPlanets(character)) do
        local planet = element:get()
        if valid(planet) then
            out[#out + 1] = {
                object = path(planet), name = planet.Name:ToString(), here = valid(here) and path(here) == path(planet),
                centre = rounded(planet:GetCenter()), radius = round(planet:GetRadius() / METRE, 1), day_time = round(planet:GetNormalizedDayTime(), 0.001),
                difficulty = planet.Difficulty,
            }
        end
    end
    return out
end

mod.look = look
