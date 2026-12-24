-- Live Link: answers requests that programs on this computer leave in the mod's mailbox folder, inside the running game.
-- This file only holds the mailbox, the clock and the loading of the other files, which `reload` loads again in place.

local here = debug.getinfo(1, "S").source:sub(2):match("^(.*[\\/])")
local MAILBOX = here .. "../mailbox/"
local PARTS = { "json", "values", "reach", "game", "look", "change", "act", "events" }

-- What outlives a reload: the frame count, the tasks under way, the events not read yet.
local kept = { frame = 0, tasks = {}, last_task = 0, events = {}, last_event = 0 }
local mod

local function loadParts()
    local fresh = { here = here, kept = kept, ops = {}, each_frame = {} }
    for _, name in ipairs(PARTS) do
        assert(loadfile(here .. name .. ".lua"))(fresh)
    end
    fresh.ops.reload = function()
        loadParts()
        return { reloaded = PARTS }
    end
    if mod and mod.leave then
        mod.leave()
    end
    mod = fresh
end

local function readRequest()
    local file = io.open(MAILBOX .. "request.json", "rb")
    if not file then
        return nil
    end
    local text = file:read("a")
    file:close()
    os.remove(MAILBOX .. "request.json")
    return text
end

local function writeAnswer(text)
    local file = assert(io.open(MAILBOX .. "answer.tmp", "wb"))
    file:write(text)
    file:close()
    os.remove(MAILBOX .. "answer.json")
    assert(os.rename(MAILBOX .. "answer.tmp", MAILBOX .. "answer.json"))
end

local function answer(text)
    local json = mod.json
    local read, request = pcall(json.decode, text)
    if not read then
        return json.encode({ ok = false, error = "the request is not JSON: " .. tostring(request) })
    end
    local done, result = xpcall(function()
        local op = mod.ops[request.op]
        if not op then
            error("Live Link has no operation " .. tostring(request.op), 0)
        end
        return op(request)
    end, function(problem) return tostring(problem) end)
    if not done then
        return json.encode({ id = request.id, ok = false, error = result })
    end
    -- What is encoded is read from the game as it is encoded, so this can fail too.
    local encoded, body = pcall(json.encode, { id = request.id, ok = true, result = result == nil and json.null or result })
    return encoded and body or json.encode({ id = request.id, ok = false, error = tostring(body) })
end

local function frame()
    kept.frame = kept.frame + 1
    local text = readRequest()
    if text then
        writeAnswer(answer(text))
    end
    for _, each in ipairs(mod.each_frame) do
        local fine, problem = pcall(each)
        if not fine then
            print("[Live Link] " .. tostring(problem) .. "\n")
        end
    end
end

loadParts()
os.remove(MAILBOX .. "request.json")
LoopInGameThreadAfterFrames(1, function()
    local fine, problem = pcall(frame)
    if not fine then
        print("[Live Link] " .. tostring(problem) .. "\n")
    end
end)
print("[Live Link] ready\n")
