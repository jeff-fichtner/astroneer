-- Reads any property and calls any function of the running game by name.

local mod = ...
local json, values = mod.json, mod.values
local valid, path = values.valid, values.path
local reach = {}

-- Where a path can start ----------------------------------------------------------------------------

function reach.instance()
    local instance = FindFirstOf("AstroGameInstance")
    if not valid(instance) then
        error("the game has no game instance yet: it is still starting", 0)
    end
    return instance
end

--- The world the game shows now.
function reach.world()
    local world = reach.instance():GetWorld()
    if not valid(world) then
        error("the game has no world right now: it is loading", 0)
    end
    return world
end

--- The player's controller, or nil while there is none.
function reach.find_controller()
    local players = reach.instance().LocalPlayers
    if #players == 0 then
        return nil
    end
    local player = players[1]
    local controller = valid(player) and player.PlayerController
    return valid(controller) and controller or nil
end

function reach.controller()
    return reach.find_controller() or error("the game has no player yet", 0)
end

--- The astronaut, or nil while the player has none: at the title, or loading.
function reach.find_character()
    local controller = reach.find_controller()
    local pawn = controller and controller.Pawn
    return valid(pawn) and pawn or nil
end

function reach.character()
    return reach.find_character() or error("the player has no astronaut now: no game is open, or it is loading", 0)
end

local starts = {
    player = reach.controller,
    character = reach.character,
    instance = reach.instance,
    world = reach.world,
    mode = function() return reach.world().AuthorityGameMode end,
    state = function() return reach.world().GameState end,
}

--- The object that holds a library's functions, which are called without an object of their own.
function reach.library(name)
    for _, package in ipairs({ "Astro", "Engine", "AIModule", "UMG" }) do
        local object = StaticFindObject("/Script/" .. package .. ".Default__" .. name)
        if valid(object) then
            return object
        end
    end
    return nil
end

--- The object a target names: one of the starts above, "first:Class", a path, a library by name, or { object = path }.
function reach.target(target)
    if type(target) == "table" then
        return values.object(target.object or error("a target is a name, or an object from an earlier answer", 0))
    end
    local start = starts[target]
    if start then
        local object = start()
        return valid(object) and object or error("the game has no " .. target .. " now", 0)
    end
    local class = target:match("^first:(.+)$")
    if class then
        local object = FindFirstOf(class)
        return valid(object) and object or error("nothing of the class " .. class .. " is in the game now", 0)
    end
    if target:sub(1, 1) == "/" then
        return values.object(target)
    end
    return reach.library(target)
        or error(target .. " is none of player, character, instance, world, mode, state, first:Class, a path from /, or a library", 0)
end

-- Following a path ----------------------------------------------------------------------------------

local function likeIt(name, all)
    local close, part = {}, name:lower()
    for _, member in ipairs(all) do
        if member.name:lower():find(part, 1, true) then
            close[#close + 1] = member.name
        end
    end
    return #close > 0 and ": close to it are " .. table.concat(close, ", ", 1, math.min(#close, 20)) or ""
end

local function propertyOf(struct, name)
    local members = values.members(struct)
    return members.property[name] or error(struct:GetFName():ToString() .. " has no property " .. tostring(name) .. likeIt(tostring(name), members.properties), 0)
end

--- What a step of a path is taken on: the kind of holder, and for a named step the type the step leads to.
local function step(holder, key)
    if type(holder) ~= "userdata" then
        error("the path goes on after a plain value, at " .. tostring(key), 0)
    end
    local kind = holder:type()
    if kind == "TArray" then
        local count = holder:GetArrayNum()
        if math.type(key) ~= "integer" or key < 1 or key > count then
            error("the list has " .. count .. " entries, counted from 1, and none is " .. tostring(key), 0)
        end
        return "list"
    elseif kind == "TMap" then
        return "map"
    elseif kind == "UScriptStruct" then
        return "named", propertyOf(holder:GetProperty():GetStruct(), key).type
    elseif holder.GetClass and valid(holder) then
        return "named", propertyOf(holder:GetClass(), key).type
    end
    error("a " .. kind .. " has nothing inside to follow to " .. tostring(key), 0)
end

--- The values along a map's keys, which are matched by what they look like as text.
local function inMap(map, key)
    local found
    map:ForEach(function(k, v)
        local shown = values.plain(k:get(), 1)
        if tostring(type(shown) == "table" and shown.object or shown) == tostring(key) then
            found = v:get()
        end
    end)
    return found
end

function reach.follow(target, keys)
    local value = reach.target(target)
    for _, key in ipairs(keys or {}) do
        local how = step(value, key)
        if how == "map" then
            value = inMap(value, key)
            if value == nil then
                error("the map has no key " .. tostring(key), 0)
            end
        else
            value = value[key]
        end
        if type(value) == "userdata" and value:type() == "FWeakObjectPtr" then
            value = value:Get()
        end
    end
    return value
end

-- Calling -------------------------------------------------------------------------------------------

local function isWorldParameter(parameter)
    local name = parameter.name:lower()
    return name:find("worldcontext", 1, true) ~= nil or name == "world" or name == "inworld"
end

--- What to pass for the parameters of a function. `signature` lists them in order, with those the game writes to marked
--- out. A Blueprint's function has no signature that tells its parameters from its variables, so its arguments come as a
--- list, with { out = true } where it writes.
local function argumentsFor(f, signature, given)
    local declared = values.members(f)
    local passed, outs, count = {}, {}, 0
    given = given or {}
    local byName = not json.is_list(given) and next(given) ~= nil
    if signature then
        local used = {}
        for i, parameter in ipairs(signature) do
            count = i
            local name = parameter.name
            local type_ = (declared.property[name] or {}).type
            local value
            if byName then value = given[name] else value = given[i] end
            used[byName and name or i] = true
            if parameter.out then
                passed[i] = value ~= nil and value ~= json.null and values.for_game(value, type_) or {}
                outs[#outs + 1] = { at = i, name = name, kind = type_ and type_.kind }
            elseif value == nil and isWorldParameter(parameter) then
                passed[i] = parameter.name:lower():find("context", 1, true) and reach.controller() or reach.world()
            elseif value == nil then
                error("the argument " .. name .. " is missing: null passes nothing for it", 0)
            else
                passed[i] = values.for_game(value, type_)
            end
        end
        for key in pairs(given) do
            if not used[key] then
                error("the function has no parameter " .. tostring(key), 0)
            end
        end
    else
        if byName then
            error("a Blueprint's function takes its arguments as a list, in order", 0)
        end
        for i = 1, #given do
            count = i
            local parameter = declared.properties[i] or error("the function has " .. #declared.properties .. " parameters", 0)
            if type(given[i]) == "table" and given[i].out == true then
                passed[i] = {}
                outs[#outs + 1] = { at = i, name = parameter.name, kind = parameter.type.kind }
            else
                passed[i] = values.for_game(given[i], parameter.type)
            end
        end
    end
    return passed, count, outs
end

local WHOLE = { StructProperty = true, ArrayProperty = true, SetProperty = true }

--- Calls a function of an object. `signatures` holds those of the game's own functions of that name, by path. Answers what it returns and what it wrote to its out parameters, not yet as plain data.
function reach.call(object, name, given, signatures)
    local members = values.members(object:GetClass())
    local f = members["function"][name] or error(values.class_name(object) .. " has no function " .. tostring(name) .. likeIt(tostring(name), members.functions), 0)
    local passed, count, outs = argumentsFor(values.object(f.path), signatures and signatures[f.path], given)
    local returned = object[name](object, table.unpack(passed, 1, count))
    local written = {}
    for _, out in ipairs(outs) do
        if WHOLE[out.kind] then
            written[out.name] = passed[out.at]
        else
            written[out.name] = passed[out.at][out.name]
        end
    end
    return returned, #outs > 0 and written or nil
end

-- What requests ask for -------------------------------------------------------------------------------

function mod.ops.ping()
    return { live_link = 1, frame = mod.kept.frame }
end

function mod.ops.get(request)
    return values.plain(reach.follow(request.target, request.path), request.depth or 2)
end

function mod.ops.set(request)
    local keys = request.path
    local last = keys[#keys]
    local holder = reach.follow(request.target, table.move(keys, 1, #keys - 1, 1, {}))
    local how, type_ = step(holder, last)
    if how == "map" then
        error("a map's entries are changed with lua: map:Add(key, value)", 0)
    end
    local before = values.plain(holder[last], request.depth or 2)
    holder[last] = values.for_game(request.value, type_)
    return { before = before == nil and json.null or before, now = values.plain(holder[last], request.depth or 2) }
end

function mod.ops.call(request)
    local object = reach.follow(request.target, request.path)
    local returned, written = reach.call(object, request["function"], request.arguments, request.signatures)
    return { returned = values.plain(returned, request.depth or 3), written = written and values.plain(written, (request.depth or 3) + 1) }
end

function mod.ops.find(request)
    local found, total = json.list(), 0
    local name = request.name and request.name:lower()
    for _, object in ipairs(FindAllOf(request.class) or {}) do
        if valid(object) then
            local at = path(object)
            if not at:find("Default__", 1, true) and (not name or at:lower():find(name, 1, true)) then
                total = total + 1
                if #found < (request.limit or 50) then
                    found[#found + 1] = { object = at, class = values.class_name(object) }
                end
            end
        end
    end
    return { total = total, found = found }
end

function mod.ops.describe(request)
    local value = reach.follow(request.target, request.path)
    local struct = value:type() == "UScriptStruct" and value:GetProperty():GetStruct()
        or (value:type() == "UClass" or value:type() == "UFunction") and value
        or value:GetClass()
    local matching = request.name and request.name:lower()
    local members = values.members(struct)
    local out = { class = path(struct), properties = json.list(), functions = json.list() }
    local function wanted(name) return not matching or name:lower():find(matching, 1, true) end
    for _, property in ipairs(members.properties) do
        if wanted(property.name) then
            table.insert(out.properties, property.name .. ": " .. values.type_text(property.type) .. " (" .. property.from .. ")")
        end
    end
    for _, f in ipairs(members.functions) do
        if wanted(f.name) then
            table.insert(out.functions, { name = f.name, from = f.from, path = f.path })
        end
    end
    return out
end

--- Runs Lua with everything a mod of the loader has, and the parts of Live Link by their names.
function mod.ops.lua(request)
    local scope = setmetatable({
        mod = mod, json = json, values = values, reach = reach, game = mod.game, look = mod.look, change = mod.change, act = mod.act,
        player = reach.find_controller(), character = reach.find_character(),
    }, { __index = _G })
    local run = load("return " .. request.code, "request", "t", scope)
    if not run then
        local problem
        run, problem = load(request.code, "request", "t", scope)
        if not run then
            error(problem, 0)
        end
    end
    return values.plain(run(), request.depth or 3)
end

mod.reach = reach
