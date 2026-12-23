-- Chooses the one thing to do now from what the game says. No game calls here: the state comes in as plain tables and
-- functions (game.lua), so the choice can be tested without the game.
--
-- A step is { title, detail, where, flight }: where says how to find what it asks for, and flight is true when it is done
-- in order to leave the planet. A task is a step with the reasons for it: purpose (the bigger goal) and why.
local world = ...
local M = {}

-- A list of targets longer than this is a category ("any research sample"), which the game's own text says better.
local MOST_TARGETS = 4

local makes = { PrintItem = true, CreateItem = true }
local uses = {
    SlotItem = true, SlotInDeformTool = true, ItemPlaced = true, ItemUsed = true, FillItem = true, ConnectToPower = true,
    PowerItem = true, FullyChargeItem = true, ConsumeItem = true, SlottedByAutoArm = true,
}

local function whole(n)
    local text = tostring(math.ceil(n - 0.001))
    local grouped = text:reverse():gsub("(%d%d%d)", "%1,"):reverse()
    return (grouped:gsub("^,", ""))
end

local obtain

-- The step toward flying to a planet.
local function fly(state, planet, reason, trail)
    local name = world.planetNames[planet]
    for _, part in ipairs({ world.shuttle, world.thruster }) do
        local step = obtain(state, part, 1, trail)
        if step then
            step.flight = true
            return step
        end
    end
    return { title = "Fly to " .. name, detail = reason, flight = true }
end

local function nearestPlanet(places)
    for _, planet in ipairs(world.planets) do
        if places[planet] then
            return planet
        end
    end
end

local function earn(bytes, reason)
    return {
        title = "Earn " .. whole(bytes) .. " more bytes",
        detail = reason .. "Put research samples in the Research Chamber.",
        where = world.samples,
    }
end

-- "Research catalog, Large Printer tab, a variant on the Large Rover's card."
local function inCatalog(state, item)
    local tab = item.printer and ", " .. item.printer .. " tab" or ""
    local card = item.row and ", a variant on the " .. state.item(item.row).name .. "'s card" or ""
    return "Research catalog" .. tab .. card .. "."
end

local function unlock(state, item)
    local short = item.cost - state.bytes
    if short > 0 then
        return earn(short, "To unlock the " .. item.name .. ". ")
    end
    return {
        title = "Unlock the " .. item.name,
        detail = "For " .. whole(item.cost) .. " bytes. You have " .. whole(math.floor(state.bytes)) .. ".",
        where = inCatalog(state, item),
    }
end

-- "1/1 Zinc, 0/2 Resin": what a recipe needs and how much of it is there.
local function have(state, item, times)
    local parts = {}
    for _, part in ipairs(item.recipe) do
        local needed = math.ceil(part.count * times)
        parts[#parts + 1] = whole(math.min(needed, math.floor(state.held(part.path)))) .. "/" .. whole(needed) .. " " .. state.item(part.path).name
    end
    return table.concat(parts, ", ")
end

local function isHere(state, item)
    local ore = world.ores[item.id]
    return world.everywhere[item.id] ~= nil or ore ~= nil and ore[state.planet] ~= nil
end

-- "Laterite: in caves underground (red and blue cylinders)."
local function place(state, item)
    local places = world.everywhere[item.id] or world.ores[item.id]
    local at, look = places[state.planet] or places.any, world.looks[item.id]
    return item.name .. ": " .. (at and at .. " (" .. look .. ")" or look) .. "."
end

-- Where the resources of a recipe that are still short lie on this planet, one line each.
local function shortPlaces(state, item, times)
    local lines = {}
    for _, part in ipairs(item.recipe) do
        local ingredient = state.item(part.path)
        if isHere(state, ingredient) and part.count * times - state.held(part.path) > 0.001 then
            lines[#lines + 1] = place(state, ingredient)
        end
    end
    return table.concat(lines, "\n")
end

local function gather(state, item, count, trail)
    if isHere(state, item) then
        return { title = "Gather " .. whole(count) .. " " .. item.name, where = place(state, item) }
    end
    local places = world.ores[item.id]
    local planet = nearestPlanet(places)
    return fly(state, planet, item.name .. " is there, " .. places[planet] .. " (" .. world.looks[item.id] .. ").", trail)
end

-- The step toward making `count` of an item, whatever is already there.
local function make(state, path, count, trail)
    local item = state.item(path)
    for _, above in ipairs(trail) do
        if above == path then
            return { title = "Get " .. whole(count) .. " " .. item.name }
        end
    end
    trail = { path, table.unpack(trail) }
    if world.everywhere[item.id] or world.ores[item.id] then
        return gather(state, item, count, trail)
    end
    if world.found[item.id] then
        return { title = "Find " .. whole(count) .. " " .. item.name, detail = world.found[item.id] }
    end
    local gas = world.gases[item.id]
    if gas then
        if not gas[state.planet] then
            return fly(state, nearestPlanet(gas), item.name .. " is in the air there.", trail)
        end
        return obtain(state, world.condenser, 1, trail) or { title = "Condense " .. whole(count) .. " " .. item.name, detail = "In the Atmospheric Condenser." }
    end
    if not item.unlocked and item.cost > 0 then
        return unlock(state, item)
    end
    if #item.recipe == 0 then
        return { title = "Get " .. whole(count) .. " " .. item.name }
    end
    local station = world.smelted[item.id] and world.smelter or world.mixed[item.id] and world.lab
    if station then
        local step = obtain(state, station, 1, trail)
        if step then
            return step
        end
    end
    for _, part in ipairs(item.recipe) do
        local step = obtain(state, part.path, part.count * count, trail)
        if step then
            if not step.detail then
                step.detail = "For the " .. item.name .. ": " .. have(state, item, count) .. "."
                step.where = step.where and shortPlaces(state, item, count)
            end
            return step
        end
    end
    if world.smelted[item.id] then
        return { title = "Smelt " .. whole(count) .. " " .. item.name, detail = "From " .. have(state, item, count) .. "." }
    end
    if world.mixed[item.id] then
        return { title = "Mix " .. whole(count) .. " " .. item.name, detail = "In the Chemistry Lab, from " .. have(state, item, count) .. "." }
    end
    local printer = item.printer and " Print it in the " .. item.printer .. "." or ""
    return { title = "Print the " .. item.name, detail = "You have " .. have(state, item, count) .. "." .. printer }
end

-- The step toward having `count` of an item, or nil when they are there.
function obtain(state, path, count, trail)
    local short = count - state.held(path)
    if short <= 0.001 then
        return nil
    end
    return make(state, path, short, trail)
end

-- Of things that all count for an objective, the one nearest to done: there already, unlocked, then cheapest.
local function easiest(state, targets)
    local best, bestRank
    for _, path in ipairs(targets) do
        local item = state.item(path)
        local rank = state.held(path) >= 1 and -2 or item.unlocked and -1 or item.cost
        if bestRank == nil or rank < bestRank then
            best, bestRank = path, rank
        end
    end
    return best
end

-- Wreckage, shells and the like have a recipe in the game's data, but no machine makes them.
local function canBeHad(item)
    local id = item.id
    return item.printer or world.everywhere[id] or world.ores[id] or world.found[id] or world.gases[id] or world.smelted[id] or world.mixed[id]
end

local function objectiveStep(state, objective, given)
    local left = objective.goal - objective.progress
    local said = { title = objective.text }
    if objective.goal > 1 then
        said.detail = whole(math.floor(objective.progress)) .. " of " .. whole(objective.goal) .. " done."
    end
    if objective.kind == "BytesReached" then
        return earn(left, "")
    end
    if given or #objective.targets == 0 or #objective.targets > MOST_TARGETS then
        return said
    end
    local target = easiest(state, objective.targets)
    local item = state.item(target)
    if objective.kind == "CatalogUnlock" then
        return unlock(state, item)
    end
    if not canBeHad(item) then
        return said
    end
    if objective.kind == "HarvestResource" then
        return gather(state, item, left, {})
    end
    if makes[objective.kind] then
        return make(state, target, left, {})
    end
    if uses[objective.kind] then
        local step = obtain(state, target, objective.kind == "ConsumeItem" and left or 1, {})
        if step then
            return step
        end
        if objective.kind == "ItemPlaced" and objective.planet ~= "None" then
            local there = state.planet == objective.planet
            if objective.elsewhere and there then
                return fly(state, "TerranMoon", "To place the " .. item.name .. " there.", {})
            elseif not objective.elsewhere and not there then
                return fly(state, objective.planet, "To place the " .. item.name .. " there.", {})
            end
        end
    end
    return said
end

-- For each mission, the missions that wait for it, directly or further on (ahead), and how many of them are unfinished
-- (opens).
local function lookAhead(missions, done)
    local after = {}
    for id, mission in pairs(missions) do
        after[id] = after[id] or {}
        for _, follower in ipairs(mission.next) do
            after[id][follower] = true
        end
        for _, needed in ipairs(mission.needs) do
            after[needed] = after[needed] or {}
            after[needed][id] = true
        end
    end
    local found = {}
    for id in pairs(missions) do
        local seen, queue, count = { [id] = true }, { id }, 0
        while #queue > 0 do
            for follower in pairs(after[table.remove(queue)] or {}) do
                if not seen[follower] and missions[follower] then
                    seen[follower] = true
                    queue[#queue + 1] = follower
                    count = count + (done[follower] and 0 or 1)
                end
            end
        end
        found[id] = { ahead = seen, opens = count }
    end
    return found
end

local kept

-- This changes only when a mission is finished, so it is kept until then.
local function aheadOf(state)
    local finished = 0
    for _ in pairs(state.done) do
        finished = finished + 1
    end
    if not kept or kept.missions ~= state.missions or kept.finished ~= finished then
        kept = { missions = state.missions, finished = finished, found = lookAhead(state.missions, state.done) }
    end
    return kept.found
end

local function stageOf(state)
    for _, stage in ipairs(world.stages) do
        if not state.done[stage[1]] then
            return stage
        end
    end
end

-- The bigger goal behind a mission: that of its own line of missions, or else the stage the playthrough has reached.
local function purposeOf(state, id)
    for _, line in ipairs(world.lines) do
        if id and id:find(line[1]) then
            return line[2]
        end
    end
    local stage = stageOf(state)
    return stage and stage[2] or world.afterStages
end

local function missionTask(state, active, opens)
    for _, objective in ipairs(active.objectives) do
        if not objective.hidden and not objective.optional and objective.progress < objective.goal then
            local step = objectiveStep(state, objective, world.given[active.id])
            local mission = state.missions[active.id]
            local said = mission.title:find("[.!?]$") and mission.title or mission.title .. "."
            step.why = opens > 0 and said .. " It opens " .. opens .. " more " .. (opens == 1 and "mission." or "missions.") or said
            step.purpose = purposeOf(state, active.id)
            step.where = step.where or world.hints[active.id]
            step.event = mission.event
            step.opens = opens
            step.id = active.id
            return step
        end
    end
end

-- The things to do, the one to do now first: rewards, the player's own goal, the missions that lead to the current bigger
-- goal, then the mission that opens the most. What needs another planet waits behind the rest until there is a shuttle,
-- and timed events come last.
function M.tasks(state)
    local tasks = {}
    for _, id in ipairs(state.rewards) do
        tasks[#tasks + 1] = {
            title = "Claim your reward", detail = "In the mission log.", why = state.missions[id].title .. ".", purpose = purposeOf(state, id),
            id = "reward:" .. id,
        }
    end
    if state.goal then
        local step = obtain(state, state.goal, 1, {})
        if step then
            step.why = "Your goal: " .. state.item(state.goal).name .. "."
            step.purpose = purposeOf(state)
            step.id = "goal"
            tasks[#tasks + 1] = step
        end
    end
    local grounded = state.held(world.shuttle) < 1
    local ahead, stage = aheadOf(state), stageOf(state)
    local ranked = {}
    for _, active in ipairs(state.active) do
        local step = state.missions[active.id] and missionTask(state, active, ahead[active.id].opens)
        if step then
            step.leads = stage ~= nil and not stage.open and ahead[active.id].ahead[stage[1]] == true
            step.waits = grounded and step.flight == true
            ranked[#ranked + 1] = step
        end
    end
    table.sort(ranked, function(a, b)
        if a.event ~= b.event then
            return not a.event
        end
        if a.waits ~= b.waits then
            return not a.waits
        end
        if a.leads ~= b.leads then
            return a.leads
        end
        if a.opens ~= b.opens then
            return a.opens > b.opens
        end
        return a.id < b.id
    end)
    for _, step in ipairs(ranked) do
        tasks[#tasks + 1] = step
    end
    return tasks
end

-- The first `few` tasks, each title once: two missions that wait on the same thing ask for it once.
function M.top(tasks, few)
    local top, seen = {}, {}
    for _, task in ipairs(tasks) do
        if #top == few then
            break
        end
        if not seen[task.title] then
            seen[task.title] = true
            top[#top + 1] = task
        end
    end
    return top
end

return M
