-- Shows the top few things to do now in the corner of the screen. F8 goes from the full panel to the titles alone, to
-- nothing, and back to the full panel. A goal of the player's own goes in goal.txt beside this folder, as the item's name
-- in the game ("Large Rover"); no file means no goal. Beside it, suggestions.tsv and actions.tsv grow by a line each time
-- the suggestions change and each time the player gets something done, panel shown or not.
local here = debug.getinfo(1, "S").source:sub(2):match("^(.*[\\/])")

local function load(name, ...)
    return assert(loadfile(here .. name .. ".lua"))(...)
end

local world = load("world")
local game = load("game", world)
local steps = load("steps", world)
local panel = load("panel")
local history = load("history")

local LOOK_EVERY_MS = 2000

local FULL, TITLES, HIDDEN = 1, 2, 3
local SHOWS = { "full", "titles", "hidden" }
local mode = FULL
local shown, lastError
local lastSuggested, lastSnapshot

local function say(text)
    print("[guide] " .. text .. "\n")
end

local function goal()
    local file = io.open(here .. "../goal.txt", "r")
    if not file then
        return nil
    end
    local name = file:read("a"):match("^%s*(.-)%s*$")
    file:close()
    if name == "" then
        error("goal.txt is empty: put an item's name in it, or delete it")
    end
    return name
end

-- Adds a line to one of the lists: the time, then the fields, none with a tab or line break of its own.
local function note(file, fields)
    local clean = {}
    for i, field in ipairs(fields) do
        clean[i] = tostring(field):gsub("[\t\r\n]+", " ")
    end
    local out = assert(io.open(here .. "../" .. file, "a"))
    out:write(os.date("%Y-%m-%d %H:%M:%S"), "\t", table.concat(clean, "\t"), "\n")
    out:close()
end

-- The panel's tasks. A bigger goal is named once, until a task has another. With the titles alone, only they show.
local function textOf(top)
    if #top == 0 then
        return { { title = "Nothing left to do", detail = "Every open mission is done." } }
    end
    local shown, said = {}, nil
    for i, task in ipairs(top) do
        shown[i] = mode == TITLES and { title = task.title } or {
            purpose = task.purpose ~= said and task.purpose or nil,
            title = task.title,
            detail = task.detail,
            where = task.where,
            why = task.why,
        }
        said = task.purpose
    end
    return shown
end

local function look()
    local state = game.read(goal())
    if not state then
        panel.hide()
        shown = nil
        return
    end
    local top = steps.top(steps.tasks(state), panel.FEW)
    local snapshot = history.snapshot(state)
    for _, fields in ipairs(history.did(lastSnapshot, snapshot, state)) do
        note("actions.tsv", fields)
    end
    lastSnapshot = snapshot
    local fields
    lastSuggested, fields = history.suggested(lastSuggested, state, SHOWS[mode], top)
    if fields then
        note("suggestions.tsv", fields)
    end
    if mode == HIDDEN then
        panel.hide()
        shown = nil
        return
    end
    local texts = textOf(top)
    panel.show(texts)
    local blocks = {}
    for i, t in ipairs(texts) do
        blocks[i] = table.concat({ t.purpose or "", t.title, t.detail or "", t.where or "", t.why or "" }, " | ")
    end
    local block = table.concat(blocks, " || "):gsub("\n", " ")
    if block ~= shown then
        say(block)
        shown = block
    end
end

local function lookSafely()
    local ok, problem = pcall(look)
    if not ok and problem ~= lastError then
        say("ERROR " .. tostring(problem))
    end
    lastError = not ok and problem or nil
end

RegisterKeyBind(Key.F8, function()
    mode = mode % HIDDEN + 1
    ExecuteInGameThread(lookSafely)
end)

LoopInGameThreadWithDelay(LOOK_EVERY_MS, lookSafely)
say("ready")
