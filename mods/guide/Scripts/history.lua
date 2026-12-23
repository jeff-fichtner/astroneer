-- Two lists kept over time, a line each: what the guide suggested, and what the player did. Plain tables in, lists of
-- fields out; main.lua writes them. The first look at a save only takes note of where things stand.
local M = {}

-- A suggestion as written: its mission (or what else it is for) and its title.
local function named(task)
    return (task.id or "") .. "|" .. task.title
end

-- The same without its numbers, so "Earn 1,204 more bytes" counting down is not a new suggestion.
local function shape(task)
    return (named(task):gsub("[%d,]+", "#"))
end

-- The fields of a suggestions line when the top tasks, the planet, the save or how much of the panel shows changed since
-- the last one (key); nil when nothing did. Returns the key to pass next time as well.
function M.suggested(lastKey, state, shows, tasks)
    local key, fields = { state.save, state.planet, shows }, { state.save, state.planet, shows }
    for _, task in ipairs(tasks) do
        key[#key + 1] = shape(task)
        fields[#fields + 1] = named(task)
    end
    key = table.concat(key, "\t")
    if key == lastKey then
        return key, nil
    end
    return key, fields
end

local function copy(set)
    local out = {}
    for key, value in pairs(set) do
        out[key] = value
    end
    return out
end

-- Where the game stands, as far as the actions list cares.
function M.snapshot(state)
    local progress = {}
    for _, active in ipairs(state.active) do
        for i, objective in ipairs(active.objectives) do
            progress[active.id .. "#" .. i] = objective.progress
        end
    end
    local rewards = {}
    for _, id in ipairs(state.rewards) do
        rewards[id] = true
    end
    return { save = state.save, planet = state.planet, done = copy(state.done), rewards = rewards, progress = progress, unlocked = state.unlocked }
end

local function title(state, id)
    return state.missions[id] and state.missions[id].title or id
end

local function whole(n)
    return tostring(math.floor(n + 0.0005))
end

-- The actions between two snapshots, each as fields: what it was (arrived, unlocked, progress, finished, claimed), the
-- mission id when there is one, the planet, item or mission, and for progress the objective and how far along it is.
function M.did(before, now, state)
    local lines = {}
    if not before or before.save ~= now.save then
        return lines
    end
    if now.planet ~= before.planet then
        lines[#lines + 1] = { "arrived", "", now.planet }
    end
    local unlocked = {}
    for path in pairs(now.unlocked) do
        if not before.unlocked[path] then
            unlocked[#unlocked + 1] = state.item(path).name
        end
    end
    table.sort(unlocked)
    for _, name in ipairs(unlocked) do
        lines[#lines + 1] = { "unlocked", "", name }
    end
    for _, active in ipairs(state.active) do
        for i, objective in ipairs(active.objectives) do
            local was = before.progress[active.id .. "#" .. i] or 0
            if objective.progress > was + 0.0005 then
                local of = whole(objective.progress) .. "/" .. whole(objective.goal)
                lines[#lines + 1] = { "progress", active.id, title(state, active.id), objective.text .. " " .. of }
            end
        end
    end
    local finished, claimed = {}, {}
    for id in pairs(now.done) do
        if not before.done[id] then
            finished[#finished + 1] = id
        end
    end
    for id in pairs(before.rewards) do
        if not now.rewards[id] then
            claimed[#claimed + 1] = id
        end
    end
    table.sort(finished)
    table.sort(claimed)
    for _, id in ipairs(finished) do
        lines[#lines + 1] = { "finished", id, title(state, id) }
    end
    for _, id in ipairs(claimed) do
        lines[#lines + 1] = { "claimed", id, title(state, id) }
    end
    return lines
end

return M
