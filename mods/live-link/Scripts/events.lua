-- What happens in the game, as a list that goes on: a look every half second, and what differs from the look before.

local mod = ...
local json, values, reach, look, game = mod.json, mod.values, mod.reach, mod.look, mod.game
local kept = mod.kept
local valid = values.valid

local EVERY = 0.5
local LONGEST = 1000

local function add(kind, about)
    kept.last_event = kept.last_event + 1
    about.number, about.what, about.seconds = kept.last_event, kind, os.clock()
    table.insert(kept.events, about)
    if #kept.events > LONGEST then
        table.remove(kept.events, 1)
    end
end

local function situation()
    local status = game.status()
    local now = { phase = status.phase, save = status.save, active = {}, done = {}, progress = {} }
    if status.phase ~= "playing" then
        return now
    end
    local character, controller = reach.character(), reach.controller()
    local body = character:GetLocalSolarBody()
    now.planet = valid(body) and body.Name:ToString() or nil
    now.alive = character.bIsAlive
    now.holding = valid(character.HeldItem) and look.is_item(character.HeldItem) and look.item(character.HeldItem).item or nil
    now.riding = character.Driving
    now.bytes = reach.library("ResearchSystem"):GetCurrentResearchPointBalance(controller)
    if valid(reach.target("state").MissionsManager) then
        local missions = look.missions()
        for _, mission in ipairs(missions.active) do
            now.active[mission.id] = mission.title
            for i, objective in ipairs(mission.objectives) do
                now.progress[mission.id .. " " .. i] = { mission = mission.title, objective = objective.text, progress = objective.progress, goal = objective.goal }
            end
        end
        for _, mission in ipairs(missions.completed) do
            now.done[mission.id] = mission.title
        end
    end
    return now
end

--- What happened between two looks.
local function compare(before, now)
    if before.phase ~= now.phase or before.save ~= now.save then
        add("game", { phase = now.phase, save = now.save })
        return
    end
    for _, field in ipairs({ "planet", "alive", "holding", "riding", "bytes" }) do
        if before[field] ~= now[field] then
            add(field, { before = before[field], now = now[field] })
        end
    end
    for id, title in pairs(now.done) do
        if not before.done[id] then add("mission completed", { id = id, title = title }) end
    end
    for id, title in pairs(now.active) do
        if not before.active[id] then add("mission activated", { id = id, title = title }) end
    end
    for key, objective in pairs(now.progress) do
        local old = before.progress[key]
        if old and old.progress ~= objective.progress then
            add("objective", { mission = objective.mission, objective = objective.objective, progress = objective.progress, goal = objective.goal })
        end
    end
end

local last_look = 0
table.insert(mod.each_frame, function()
    if os.clock() - last_look < EVERY then
        return
    end
    last_look = os.clock()
    local now = situation()
    if kept.situation then
        compare(kept.situation, now)
    end
    kept.situation = now
end)

-- Functions of the game that are watched: every call of one is an event with its arguments.
local hooks = {}

function mod.ops.watch(request)
    local name = request["function"]
    if hooks[name] then
        return { watching = name }
    end
    local before, after = RegisterHook(name, function(object, ...)
        local arguments = json.list()
        for i, argument in ipairs({ ... }) do
            local fine, plain = pcall(values.plain, argument, 1)
            arguments[i] = fine and plain ~= nil and plain or json.null
        end
        add("call", { ["function"] = name, object = values.plain(object, 1), arguments = arguments })
    end)
    hooks[name] = { before, after }
    return { watching = name }
end

function mod.ops.unwatch(request)
    local hook = hooks[request["function"]] or error("nothing watches " .. tostring(request["function"]), 0)
    UnregisterHook(request["function"], hook[1], hook[2])
    hooks[request["function"]] = nil
    return { watching = json.null }
end

--- Called before the files are loaded again: hooks of the old ones would call code that is gone.
function mod.leave()
    for name, hook in pairs(hooks) do
        UnregisterHook(name, hook[1], hook[2])
    end
end

function mod.ops.events(request)
    local out = json.list()
    for _, event in ipairs(kept.events) do
        if event.number > (request.after or 0) then
            out[#out + 1] = event
        end
    end
    return { last = kept.last_event, events = out }
end
