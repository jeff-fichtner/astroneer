-- Acts as the player: through the calls the player's own clicks and keys make, with the game's own limits left to it.
--
-- What takes time is a task: a coroutine that goes on once a frame. A request starts it and answers its number at once;
-- `task` tells how it goes, `cancel` ends it.

local mod = ...
local json, values, reach, look, game = mod.json, mod.values, mod.reach, mod.look, mod.game
local kept = mod.kept
local valid, path = values.valid, values.path
local act = {}

-- Tasks -------------------------------------------------------------------------------------------

function act.start(name, body)
    game.must_play()
    for _, task in pairs(kept.tasks) do
        if task.state == "running" then
            error("the player is busy with " .. task.name .. " (task " .. task.id .. "): cancel it first", 0)
        end
    end
    kept.last_task = kept.last_task + 1
    local task = { id = kept.last_task, name = name, state = "running", since = os.clock() }
    task.thread = coroutine.create(function() return body(task) end)
    kept.tasks[task.id] = task
    return { task = task.id }
end

--- Lets a frame of the game pass. What was read before it may be gone after it.
function act.frame()
    coroutine.yield()
end

function act.wait_until(seconds, what, done)
    local start = os.clock()
    while true do
        local result = done()
        if result then
            return result
        end
        if os.clock() - start > seconds then
            error(what .. " did not happen within " .. seconds .. " s", 0)
        end
        act.frame()
    end
end

table.insert(mod.each_frame, function()
    for _, task in pairs(kept.tasks) do
        if task.state == "running" then
            local fine, result = coroutine.resume(task.thread)
            if not fine then
                task.state, task.error = "failed", tostring(result)
            elseif coroutine.status(task.thread) == "dead" then
                task.state, task.result = "done", result
            end
            if task.state ~= "running" then
                task.seconds, task.thread = os.clock() - task.since, nil
            end
        end
    end
end)

function mod.ops.task(request)
    local task = kept.tasks[request.task] or error("there is no task " .. tostring(request.task), 0)
    return { task = task.id, name = task.name, state = task.state, doing = task.doing, result = task.result, error = task.error, seconds = task.seconds or os.clock() - task.since }
end

function mod.ops.cancel(request)
    local task = kept.tasks[request.task] or error("there is no task " .. tostring(request.task), 0)
    if task.state == "running" then
        task.state, task.thread, task.seconds = "cancelled", nil, os.clock() - task.since
        local character = reach.find_character()
        if character then
            character:SetSprinting(false)
        end
    end
    return mod.ops.task(request)
end

-- Vectors -----------------------------------------------------------------------------------------

local function minus(a, b) return { X = a.X - b.X, Y = a.Y - b.Y, Z = a.Z - b.Z } end
local function dot(a, b) return a.X * b.X + a.Y * b.Y + a.Z * b.Z end
local function times(a, n) return { X = a.X * n, Y = a.Y * n, Z = a.Z * n } end
local function plus(a, b) return { X = a.X + b.X, Y = a.Y + b.Y, Z = a.Z + b.Z } end
local function cross(a, b) return { X = a.Y * b.Z - a.Z * b.Y, Y = a.Z * b.X - a.X * b.Z, Z = a.X * b.Y - a.Y * b.X } end
local function unit(a)
    local length = math.sqrt(dot(a, a))
    return length > 0 and times(a, 1 / length) or a, length
end

--- The part of a direction that lies along the ground, given which way is up.
local function level(direction, up)
    return unit(minus(direction, times(up, dot(direction, up))))
end
act.vectors = { minus = minus, dot = dot, times = times, plus = plus, cross = cross, unit = unit, level = level }

-- Walking -----------------------------------------------------------------------------------------

-- The ways round something in the way, in degrees from the straight line.
local ROUND = { 50, -50, 90, -90, 130, -130 }

--- Walks to a place, given by a function that is asked again every frame, until the player is within so many metres of it.
function act.walk(task, target, within, sprint)
    -- The nearest since the last turn, and the nearest of all: a step back and forward again is no way round.
    local best, since, attempt, turned_at = math.huge, os.clock(), 0, nil
    local nearest = math.huge
    while true do
        local character = reach.character()
        if not character.bIsAlive then
            error("the player died on the way", 0)
        end
        if character.Driving then
            error("the player sits in something: leave it first", 0)
        end
        local at, up = look.position(character), character:GetActorUpVector()
        local direction, left = level(minus(target(), at), up)
        left = left / 100
        task.doing = { metres_left = left }
        if left <= within then
            character:SetSprinting(false)
            return { at = at, metres_left = left }
        end
        local now = os.clock()
        if left < best - 0.5 then
            best, since = left, now
            if left < nearest - 0.5 then
                nearest = left
                if not turned_at then attempt = 0 end
            end
        elseif not turned_at and now - since > 1.5 then
            attempt = attempt + 1
            if attempt > #ROUND then
                character:SetSprinting(false)
                error(string.format("the way is blocked %.1f m short of the place", left), 0)
            end
            turned_at = now
        end
        if turned_at then
            local angle = math.rad(ROUND[attempt])
            direction = plus(times(direction, math.cos(angle)), times(cross(up, direction), math.sin(angle)))
            if now - turned_at > 1.5 then
                turned_at, since, best = nil, now, left
            elseif now - turned_at < 0.1 then
                character:DoJump()
            end
        end
        character:SetSprinting(sprint)
        character:AddMovementInput(direction, 1.0, false)
        act.frame()
    end
end

local function placeOf(to)
    if to.object then
        local at = to.object
        return function() return look.position(values.object(at)) end
    end
    return function() return to end
end

function mod.ops.walk(request)
    return act.start("walking", function(task)
        return act.walk(task, placeOf(request.to), request.within or 2, request.sprint ~= false)
    end)
end

-- Hands -------------------------------------------------------------------------------------------

function act.hands()
    local component = look.component(reach.controller(), "MultiTool") or look.component(reach.character(), "MultiTool")
    return component or error("the player has no hands to use now", 0)
end

--- Fails when a thing is farther from the player than their hands reach.
function act.in_reach(actor)
    local away = look.metres(look.position(actor), look.position(reach.character()))
    local far = act.hands().MaxDistance / 100
    if away > far then
        error(string.format("%s is %.1f m away and the player's hands reach %.1f m: walk there first", path(actor):match("[^.]+$"), away, far), 0)
    end
end

function act.item(object)
    local actor = reach.target(object)
    return look.is_item(actor) and actor or error("that is no item", 0)
end

--- Takes an item into the hand.
function mod.ops.pick_up(request)
    local item = act.item(request.object)
    act.in_reach(item)
    act.hands():ServerSelectItem(item, false)
    return act.start("picking up", function()
        return act.wait_until(3, "taking the item into the hand", function()
            local held = reach.character().HeldItem
            return valid(held) and look.item(held)
        end)
    end)
end

--- The quick move a click with the modifier key makes: from the world into the backpack, or from the backpack into what is open.
function mod.ops.stow(request)
    local item = act.item(request.object)
    act.in_reach(item)
    return { moved = reach.character():QuickItemClick(item), item = look.item(item) }
end

--- Puts the item in the hand into a slot of something in reach.
function mod.ops.put(request)
    local held = reach.character().HeldItem
    if not valid(held) then
        error("the player holds nothing", 0)
    end
    local slot = mod.change.slot(request)
    act.in_reach(slot.Component:GetOwner())
    if not reach.library("SlotsComponent"):SlotAcceptsItem(slot, held) then
        error("the slot does not take " .. (look.item(held).item or "it"), 0)
    end
    local subslot = reach.library("SlotStatics"):FindFirstAvailableSubslot(slot, held.ToolMoveTier, false)
    act.hands():ServerSlotItem(held, slot, subslot)
    return { put = look.item(held) }
end

function mod.ops.drop()
    reach.controller():DropHeldItem()
    return { holding = values.plain(reach.character().HeldItem, 1) or json.null }
end

--- Uses something in reach, as the use key does.
function mod.ops.use(request)
    local actor = reach.target(request.object)
    act.in_reach(actor)
    reach.controller():ServerUseActor(actor, FName(request.action or "Use"), 0, request.kind or 7)
    return { used = path(actor) }
end

-- Making ------------------------------------------------------------------------------------------

function act.printer(object)
    local actor = object and reach.target(object) or reach.character():GetBackpack()
    local component = look.component(actor, "PrinterComponent")
    if not component then
        for _, near in ipairs(FindAllOf("PrinterComponent") or {}) do
            local owner = valid(near) and near:GetOwner()
            if valid(owner) and valid(owner:GetAttachParentActor()) and path(owner:GetAttachParentActor()) == path(actor) then
                component = near
            end
        end
    end
    return component or error("that prints nothing", 0)
end

--- Turns a printer to an item, one blueprint at a time as its arrows do.
function act.select(printer_path, wanted)
    local controller, seen = reach.controller(), {}
    while true do
        local printer = values.object(printer_path)
        local now = printer:GetCurrentItem()
        local name = valid(now) and look.actor_item_name(now) or "nothing"
        if name:lower() == wanted:lower() then
            return name
        end
        local index = printer.CurrentBlueprintIndex
        if seen[index] then
            local names = {}
            for _, shown in pairs(seen) do names[#names + 1] = shown end
            error("the printer has no " .. wanted .. " to make now: it has " .. table.concat(names, ", "), 0)
        end
        seen[index] = name
        controller:ServerIncrementPrinterBlueprint(printer, 1)
        act.frame()
        act.frame()
    end
end

--- Makes an item in the backpack's printer or another: turns to it, checks what it takes, prints, and waits for it.
function mod.ops.print(request)
    local component = act.printer(request.printer)
    act.in_reach(component:GetOwner())
    local at = path(component)
    return act.start("printing", function(task)
        local name = act.select(at, request.item)
        local printer = values.object(at)
        if not printer:GetCanPrint() then
            error(name .. " can't be printed now: " .. (printer:GetHasAllIngredients() and "the output is taken or there is no room" or "what it is made of is not there"), 0)
        end
        reach.controller():ServerStartPrint(printer)
        act.wait_until(3, "the print starting", function() return values.object(at):GetPrinting() end)
        act.wait_until(request.seconds or 300, "the print finishing", function()
            local now = values.object(at)
            task.doing = { progress = now.Progress }
            return not now:GetPrinting()
        end)
        return { printed = name }
    end)
end

--- Starts or stops the research of what is in a research chamber.
function mod.ops.start_research(request)
    local actor = reach.target(request.object)
    act.in_reach(actor)
    local component = look.component(actor, "ActorResearchComponent") or error("that does no research", 0)
    return { done = component:AuthorityStartOrInterruptResearch(reach.controller()), machine = look.machine(actor) }
end

--- Spends bytes on an item, as the research catalog does.
function mod.ops.buy(request)
    request.pay = true
    return mod.ops.unlock(request)
end

-- Seats -------------------------------------------------------------------------------------------

function mod.ops.leave_seat()
    local character = reach.character()
    if not character.Driving then
        error("the player sits in nothing", 0)
    end
    character:DetachFromSeat(false, false)
    return { left = true }
end

mod.act = act
