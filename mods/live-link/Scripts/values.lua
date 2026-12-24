-- Turns what the game holds into plain data and plain data into what the game takes.
--
-- A call on a null or destroyed game object crashes the game, and pcall does not catch it: every object is checked with
-- IsValid before it is used, and none is kept from one frame to the next. Objects go out as { object = path, class = name }
-- and come back in as the same table, looked up again by its path.

local mod = ...
local json = mod.json
local values = {}

-- Lists longer than this go out cut, with their full length beside them.
local LONGEST = 200

function values.valid(object)
    return object ~= nil and object:IsValid()
end
local valid = values.valid

function values.path(object)
    return (object:GetFullName():gsub("^%S+%s+", ""))
end
local path = values.path

function values.class_name(object)
    return object:GetClass():GetFName():ToString()
end

--- The game object at a path. Fails when there is none now.
function values.object(at)
    local object = StaticFindObject(at)
    if not valid(object) then
        error("nothing in the game is at " .. tostring(at) .. " now", 0)
    end
    return object
end

--- The kind of value a property holds, as plain data that stays right after the property is gone.
function values.type_of(property)
    local kind = property:GetClass():GetFName():ToString()
    local type = { kind = kind }
    if kind == "StructProperty" then
        type.of = path(property:GetStruct())
    elseif kind == "ArrayProperty" then
        type.inner = values.type_of(property:GetInner())
    elseif kind == "EnumProperty" then
        type.of = path(property:GetEnum())
    elseif kind == "ObjectProperty" then
        local class = property:GetPropertyClass()
        type.of = valid(class) and path(class) or nil
    end
    return type
end

function values.type_text(type)
    local of = type.of and type.of:match("[^.]+$")
    if type.inner then
        return "list of " .. values.type_text(type.inner)
    end
    return (type.kind:gsub("Property$", "")) .. (of and " " .. of or "")
end

-- The fields of structs and classes by path. They hold no game objects, so they outlive what they describe.
local known = {}

--- What a class, struct or function declares, with what it inherits: properties in order and by name, and functions.
function values.members(struct)
    local at = path(struct)
    if known[at] then
        return known[at]
    end
    local found = { properties = {}, property = {}, functions = {}, ["function"] = {} }
    local current = struct
    while valid(current) do
        local from = current:GetFName():ToString()
        current:ForEachProperty(function(property)
            local name = property:GetFName():ToString()
            if not found.property[name] then
                found.property[name] = { name = name, type = values.type_of(property), from = from }
                table.insert(found.properties, found.property[name])
            end
        end)
        if current:type() == "UClass" then
            current:ForEachFunction(function(f)
                local name = f:GetFName():ToString()
                if not found["function"][name] then
                    found["function"][name] = { name = name, path = path(f), from = from }
                    table.insert(found.functions, found["function"][name])
                end
            end)
        end
        current = current:type() ~= "UFunction" and current:GetSuperStruct() or nil
    end
    known[at] = found
    return found
end

local function summary(object)
    return { object = path(object), class = values.class_name(object) }
end

-- Going out ---------------------------------------------------------------------------------------

local plain

local function list(count, each, depth)
    local out = json.list()
    each(function(element)
        if #out < LONGEST then
            local value = plain(element, depth)
            out[#out + 1] = value == nil and json.null or value
        end
    end)
    if count > #out then
        return { count = count, first = out }
    end
    return out
end

local kinds = {
    FName = function(v) return v:ToString() end,
    FString = function(v) return v:ToString() end,
    FAnsiString = function(v) return v:ToString() end,
    FText = function(v) return v:ToString() end,
    RemoteUnrealParam = function(v, depth) return plain(v:get(), depth) end,
    LocalUnrealParam = function(v, depth) return plain(v:get(), depth) end,
    FWeakObjectPtr = function(v, depth) return plain(v:Get(), depth) end,
    TArray = function(v, depth)
        if depth <= 0 then
            return { count = v:GetArrayNum() }
        end
        return list(v:GetArrayNum(), function(add)
            v:ForEach(function(_, element) add(element:get()) end)
        end, depth - 1)
    end,
    TSet = function(v, depth)
        local all = {}
        v:ForEach(function(element) all[#all + 1] = plain(element:get(), depth - 1) end)
        return depth <= 0 and { count = #all } or json.list(all)
    end,
    TMap = function(v, depth)
        local out, count = {}, 0
        v:ForEach(function(key, value)
            count = count + 1
            if depth > 0 and count <= LONGEST then
                local k, held = plain(key:get(), 1), plain(value:get(), depth - 1)
                out[type(k) == "table" and (k.object or json.encode(k)) or tostring(k)] = held == nil and json.null or held
            end
        end)
        return { count = count, map = out }
    end,
    UScriptStruct = function(v, depth)
        local out = {}
        if depth <= 0 then
            return { struct = v:GetProperty():GetStruct():GetFName():ToString() }
        end
        for _, field in ipairs(values.members(v:GetProperty():GetStruct()).properties) do
            -- A field of a kind the loader does not read is named with its kind.
            local read, value = pcall(function() return plain(v[field.name], depth - 1) end)
            if not read then
                value = { unread = values.type_text(field.type) }
            end
            out[field.name] = value == nil and json.null or value
        end
        return out
    end,
}

--- A value of the game as plain data, going as deep into lists and structs as depth says.
function values.plain(value, depth)
    local lua = type(value)
    if value == nil then
        return nil
    end
    if lua == "table" then
        if value == json.null then
            return value
        end
        if depth <= 0 and next(value) ~= nil then
            return { count = #value }
        end
        local out = json.is_list(value) and json.list() or {}
        for k, v in pairs(value) do
            local inner = plain(v, depth - 1)
            out[k] = inner == nil and json.null or inner
        end
        return out
    end
    if lua ~= "userdata" then
        return value
    end
    local kind = value:type()
    if kinds[kind] then
        return kinds[kind](value, depth)
    end
    if value.IsValid and not valid(value) then
        return json.null
    end
    if value.GetFullName then
        return summary(value)
    end
    return { unread = kind }
end
plain = values.plain

-- Coming in ---------------------------------------------------------------------------------------

local function enumValue(enumPath, name)
    local found, names = nil, {}
    values.object(enumPath):ForEachName(function(full, number)
        local short = full:ToString():match("[^:]+$")
        names[#names + 1] = short
        if short == name then
            found = number
        end
    end)
    return found or error(enumPath:match("[^.]+$") .. " has no " .. name .. ": it has " .. table.concat(names, ", "), 0)
end

--- Plain data as the game takes it for a value of the given type.
function values.for_game(value, type_)
    if value == json.null or value == nil then
        return nil
    end
    if type(value) == "table" and value.object then
        return values.object(value.object)
    end
    local kind = type_ and type_.kind
    if type(value) == "string" then
        if kind == "NameProperty" then
            return FName(value)
        elseif kind == "TextProperty" then
            return FText(value)
        elseif kind == "EnumProperty" then
            return enumValue(type_.of, value)
        elseif kind == "ObjectProperty" or kind == "ClassProperty" or kind == "WeakObjectProperty" then
            return values.object(value)
        end
        return value
    end
    if type(value) == "table" then
        local out = {}
        if kind == "StructProperty" then
            local fields = values.members(values.object(type_.of)).property
            for name, held in pairs(value) do
                local field = fields[name] or error(type_.of:match("[^.]+$") .. " has no field " .. tostring(name), 0)
                out[name] = values.for_game(held, field.type)
            end
        else
            for k, held in pairs(value) do
                out[k] = values.for_game(held, type_ and type_.inner)
            end
        end
        return out
    end
    return value
end

mod.values = values
