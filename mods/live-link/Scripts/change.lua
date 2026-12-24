-- Changes the running game past its own rules: items, bytes, unlocks, missions, the player's place, machines and time.

local mod = ...
local json, values, reach, look, game = mod.json, mod.values, mod.reach, mod.look, mod.game
local valid, path = values.valid, values.path
local change = {}

local function slotOf(place)
    local holder = place.holder and reach.target(place.holder) or reach.character():GetBackpack()
    local component = valid(holder) and look.slots_of(holder) or error("that has no slots", 0)
    local names = look.slot_names(component)
    for _, name in ipairs(names) do
        if name == place.slot then
            return look.slot(component, name)
        end
    end
    error("there is no slot " .. tostring(place.slot) .. ": there are " .. table.concat(names, ", "), 0)
end
change.slot = slotOf

--- Puts a new item into a slot, or beside the player when no slot is named.
function mod.ops.give(request)
    game.must_play()
    local type_ = look.item_type(request.item)
    local slots = reach.library("SlotsComponent")
    if request.slot then
        local slot = slotOf(request)
        local before = #slots:GetSlotItems(slot)
        if not slots:SpawnItemTypeInSlot(slot, type_, true) then
            error("the slot does not take " .. look.type_name(type_) .. (before > 0 and ": something is in it" or ""), 0)
        end
        local item = slots:GetSlotPrimaryItem(slot)
        return valid(item) and look.item(item) or { given = look.type_name(type_) }
    end
    local character = reach.character()
    local at, up, forward = look.position(character), character:GetActorUpVector(), character:GetActorForwardVector()
    local class = type_:GetCDO().PickupActor
    if not valid(class) then
        error(look.type_name(type_) .. " has no form in the world", 0)
    end
    local place = {}
    for _, axis in ipairs({ "X", "Y", "Z" }) do
        place[axis] = at[axis] + forward[axis] * 150 + up[axis] * 100
    end
    local actor = reach.world():SpawnActor(class, place, { Pitch = 0, Yaw = 0, Roll = 0 })
    if not valid(actor) then
        error("the game made nothing", 0)
    end
    if valid(actor.ItemComponent) then
        actor.ItemComponent:SetItem(type_, look.FULL, true)
    end
    return look.item(actor)
end

--- Takes an item out of the game, with all that sits in it.
function mod.ops.remove(request)
    local actor = reach.target(request.object)
    if not look.is_item(actor) then
        error("that is no item or machine", 0)
    end
    local shown = look.item(actor)
    reach.library("ItemStatics"):DestroyItemAndAllSlottedItemsRecursively(actor)
    return { removed = shown }
end

function mod.ops.set_amount(request)
    local component = reach.target(request.object).ItemComponent
    if not valid(component) then
        error("that holds no amount", 0)
    end
    component:SetAmount(math.floor(request.amount * look.FULL + 0.5), false)
    return look.item(component:GetOwner())
end

function mod.ops.bytes(request)
    game.must_play()
    local library, controller = reach.library("ResearchSystem"), reach.controller()
    local before = library:GetCurrentResearchPointBalance(controller)
    library:AuthorityGrantResearchPoints(controller, math.tointeger(request.bytes) - math.floor(before), true)
    return { before = before, now = library:GetCurrentResearchPointBalance(controller) }
end

--- Unlocks an item without its price: the bytes it takes are granted first.
function mod.ops.unlock(request)
    game.must_play()
    local library, controller = reach.library("ResearchSystem"), reach.controller()
    local type_ = look.item_type(request.item)
    if library:IsItemTypeUnlocked(controller, type_) then
        return { unlocked = look.type_name(type_), already = true }
    end
    local data = type_:GetCDO().CatalogData
    if not request.pay and valid(data) then
        library:AuthorityGrantResearchPoints(controller, math.floor(data.UnlockCost), true)
    end
    controller:ServerRequestUnlockItem(type_, false)
    return { item = look.type_name(type_), unlocked = library:IsItemTypeUnlocked(controller, type_), bytes = library:GetCurrentResearchPointBalance(controller) }
end

function mod.ops.mission(request)
    game.must_play()
    local manager, id = look.missions_manager(), FName(request.mission)
    if request.action == "activate" then
        manager:AuthorityActivateMission(id, "", true)
    elseif request.action == "complete" then
        manager:AuthorityCompleteMission(id)
    elseif request.action == "claim" then
        manager:AuthoritySetRewardClaimedMission(id)
    else
        error("a mission is activated, completed or claimed", 0)
    end
    return { active = manager:GetMissionIsActive(id), complete = manager:GetMissionIsComplete(id) }
end

--- Moves the player or a thing to a place in the world.
function mod.ops.move(request)
    game.must_play()
    local actor = request.object and reach.target(request.object) or reach.character()
    local at = request.to
    if at.object then
        local other = reach.target(at)
        at = look.position(other)
        local up = reach.library("PlanetStatics"):PlanetUp(actor, at)
        for _, axis in ipairs({ "X", "Y", "Z" }) do
            at[axis] = at[axis] + up[axis] * 300
        end
    end
    local moved = actor:K2_SetActorLocation(at, false, {}, true)
    return { moved = moved, at = look.position(actor) }
end

--- The time of day on the player's planet from 0 to 1, how fast days pass, and how fast everything runs.
function mod.ops.time(request)
    game.must_play()
    local character = reach.character()
    local body = character:GetLocalSolarBody()
    local plays = reach.library("GameplayStatics")
    if request.day_time then
        body:SetNormalizedDayTime(request.day_time)
    end
    if request.speed then
        plays:SetGlobalTimeDilation(character, request.speed)
    end
    return { day_time = body:GetNormalizedDayTime(), speed = plays:GetGlobalTimeDilation(character) }
end

mod.change = change
