-- A stand-in for the game and its mod loader: objects with classes, properties and functions, looked up by path, as the
-- loader shows them to Lua. It holds only what the tests use.

local realType = type
local MARK = {}

--- What the loader makes is userdata, which plain Lua can't make: these tables say they are.
function type(value)
    return realType(value) == "table" and rawget(value, MARK) and "userdata" or realType(value)
end
local function made(kind, methods, index)
    methods.type = function() return kind end
    return setmetatable({ [MARK] = true }, { __index = index and function(t, k)
        if methods[k] ~= nil then return methods[k] end
        return index(t, k)
    end or methods, __newindex = methods.__newindex, __len = methods.__len })
end

engine = { objects = {}, all = {}, log = {} }

function FName(text) return made("FName", { ToString = function() return text end }) end
function FText(text) return made("FText", { ToString = function() return text end }) end
local function string_(text) return made("FString", { ToString = function() return text end }) end
engine.string = string_
local function param(value) return made("RemoteUnrealParam", { get = function() return value end }) end
engine.param = param

local nothing = made("UObject", { IsValid = function() return false end })
engine.nothing = nothing

function engine.array(items)
    return made("TArray", {
        GetArrayNum = function() return #items end, IsValid = function() return true end,
        ForEach = function(_, visit) for i, item in ipairs(items) do visit(i, param(item)) end end,
        __len = function() return #items end, __newindex = function(_, k, v) items[k] = v end,
    }, function(_, k) return items[k] end)
end

function engine.map(entries)
    return made("TMap", { ForEach = function(_, visit) for _, e in ipairs(entries) do visit(param(e[1]), param(e[2])) end end })
end

local function property(declared)
    local kind = declared.kind
    return made(kind, {
        GetFName = function() return FName(declared.name) end,
        GetClass = function() return { GetFName = function() return FName(kind) end } end,
        GetStruct = function() return engine.objects[declared.of] end,
        GetEnum = function() return engine.objects[declared.of] end,
        GetInner = function() return property(declared.inner) end,
        GetPropertyClass = function() return declared.of and engine.objects[declared.of] or nothing end,
    })
end

local function register(path, object)
    engine.objects[path] = object
    engine.all[#engine.all + 1] = { path = path, object = object }
    return object
end

local function short(path) return path:match("[^.:/]+$") end

--- A class, struct or function: what it declares, and what it inherits from.
local function struct(kind, path, super, properties, functions)
    return register(path, made(kind, {
        IsValid = function() return true end, GetFName = function() return FName(short(path)) end,
        GetFullName = function() return kind .. " " .. path end, GetSuperStruct = function() return super or nothing end,
        GetClass = function() return engine.objects["/Script/CoreUObject.Class"] or nothing end,
        ForEachProperty = function(_, visit) for _, p in ipairs(properties or {}) do visit(property(p)) end end,
        ForEachFunction = function(_, visit) for _, f in ipairs(functions or {}) do visit(engine.objects[path .. ":" .. f]) end end,
        super = super,
    }))
end

function engine.enum(path, names)
    return register(path, made("UEnum", {
        IsValid = function() return true end, GetFullName = function() return "Enum " .. path end,
        ForEachName = function(_, visit) for i, name in ipairs(names) do visit(FName(short(path) .. "::" .. name), i - 1) end end,
    }))
end

--- Declares a class. `functions` maps a name to { parameters..., run = function(self, ...) }.
function engine.class(path, super, properties, functions)
    local names = {}
    for name in pairs(functions or {}) do names[#names + 1] = name end
    table.sort(names)
    local class = struct("UClass", path, super, properties, names)
    getmetatable(class).run = functions or {}
    for _, name in ipairs(names) do struct("UFunction", path .. ":" .. name, nil, functions[name]) end
    return class
end
function engine.struct(path, fields) return struct("UScriptStruct", path, nil, fields) end

function engine.struct_value(path, fields)
    return made("UScriptStruct", {
        GetProperty = function() return { GetStruct = function() return engine.objects[path] end } end,
        __newindex = function(_, k, v) fields[k] = v end,
    }, function(_, k) return fields[k] end)
end

function engine.object(path, class, fields)
    local alive = true
    local object
    local methods = {
        IsValid = function() return alive end, GetClass = function() return class end,
        GetFullName = function() return short(values_path(class)) .. " " .. path end,
        IsA = function(_, wanted)
            local at = class
            while at do
                if values_path(at) == wanted then return true end
                at = at.super
            end
            return false
        end,
        GetWorld = function() return engine.world end,
        __newindex = function(_, k, v) fields[k] = v end,
    }
    object = made("UObject", methods, function(_, k)
        local at = class
        while at do
            local run = getmetatable(at).run[k]
            if run then
                return function(self, ...)
                    if select("#", ...) ~= #run then
                        error("expected " .. #run .. " parameters, received " .. select("#", ...), 0)
                    end
                    return run.run(self, ...)
                end
            end
            at = at.super
        end
        if fields[k] ~= nil then return fields[k] end
        return nothing
    end)
    fields.destroy = function() alive = false end
    return register(path, object)
end

function values_path(object) return (object:GetFullName():gsub("^%S+%s+", "")) end

function StaticFindObject(path) return engine.objects[path] or nothing end
function FindAllOf(name)
    local found = {}
    for _, entry in ipairs(engine.all) do
        if entry.object:type() == "UObject" and entry.object:IsValid() and entry.object:GetClass():GetFName():ToString() == name then
            found[#found + 1] = entry.object
        end
    end
    return #found > 0 and found or nil
end
function FindFirstOf(name) return (FindAllOf(name) or { nothing })[1] end
function RegisterHook(name, callback) engine.hook = { name = name, callback = callback } return 1, 2 end
function UnregisterHook() engine.hook = nil end
function ExecuteInGameThread(run) run() end
function LoopInGameThreadAfterFrames(_, run) engine.frame = run end
print = function(line) engine.log[#engine.log + 1] = line end

-- The game: a player on a flat world where up is Z, and the libraries the mod asks.
local Object = engine.class("/Script/CoreUObject.Object")
engine.struct("/Script/CoreUObject.Vector", { { name = "X", kind = "FloatProperty" }, { name = "Y", kind = "FloatProperty" }, { name = "Z", kind = "FloatProperty" } })
engine.enum("/Script/Astro.EColour", { "Red", "Green" })
local function vector(x, y, z) return { X = x, Y = y, Z = z } end

local at = vector(0, 0, 0)
engine.at = at
local Character = engine.class("/Script/Astro.AstroCharacter", Object, {
    { name = "Health", kind = "FloatProperty" }, { name = "Tags", kind = "ArrayProperty", inner = { name = "Tags", kind = "NameProperty" } },
    { name = "Home", kind = "StructProperty", of = "/Script/CoreUObject.Vector" }, { name = "Colour", kind = "EnumProperty", of = "/Script/Astro.EColour" },
    { name = "HeldItem", kind = "ObjectProperty" }, { name = "Title", kind = "TextProperty" }, { name = "Scores", kind = "MapProperty" },
}, {
    K2_GetActorLocation = { run = function() return vector(at.X, at.Y, at.Z) end },
    GetActorUpVector = { run = function() return vector(0, 0, 1) end },
    GetLocalSolarBody = { run = function() return engine.body end },
    SetSprinting = { { name = "sprint", kind = "BoolProperty" }, run = function() end },
    DoJump = { run = function() engine.jumps = (engine.jumps or 0) + 1 end },
    AddMovementInput = { { name = "WorldDirection", kind = "StructProperty", of = "/Script/CoreUObject.Vector" }, { name = "ScaleValue", kind = "FloatProperty" }, { name = "bForce", kind = "BoolProperty" }, run = function(_, d)
        local x, y = at.X + d.X * 20, at.Y + d.Y * 20
        if not (engine.wall and engine.wall(x, y)) then at.X, at.Y = x, y end
    end },
})
local Controller = engine.class("/Script/Astro.PlayController", Object, { { name = "Pawn", kind = "ObjectProperty" } }, {
    Add = { { name = "a", kind = "IntProperty" }, { name = "b", kind = "IntProperty" }, run = function(_, a, b) return a + b end },
    Measure = { { name = "Name", kind = "NameProperty" }, { name = "Colour", kind = "EnumProperty", of = "/Script/Astro.EColour" }, { name = "Size", kind = "IntProperty" }, { name = "Place", kind = "StructProperty", of = "/Script/CoreUObject.Vector" },
        run = function(_, name, colour, size, place)
            size.Size = #name:ToString() + colour
            place.X, place.Y, place.Z = 1, 2, 3
            return true
        end },
    ClearSaveFailedErrorData = { run = function() end },
    WorldName = { { name = "WorldContextObject", kind = "ObjectProperty" }, run = function(_, context) return string_(values_path(context)) end },
})
local Named = engine.class("/Script/Astro.SolarBody", Object)
local Library = engine.class("/Script/Astro.AstroGameMenuStatics", Object, {}, {
    DismissTitleGameMenu = { { name = "c", kind = "ObjectProperty" }, run = function() engine.playing = engine.set_up end },
    TryGetCurrentGameMenuContext = { { name = "c", kind = "ObjectProperty" }, { name = "o", kind = "ByteProperty" }, run = function(_, _, out) out.OutCurrentMenuContext = engine.playing and 0 or 1 return true end },
})
local Statics = engine.class("/Script/Astro.AstroStatics", Object, {}, {
    IsAsyncSaveInProgress = { run = function() return false end },
    IsCreativeMode = { { name = "c", kind = "ObjectProperty" }, run = function() return false end },
})
local Research = engine.class("/Script/Astro.ResearchSystem", Object, {}, {
    GetCurrentResearchPointBalance = { { name = "c", kind = "ObjectProperty" }, run = function() return engine.bytes end },
})
local Instance = engine.class("/Script/Astro.AstroGameInstance", Object, {}, {
    IsLoadingScreenActive = { run = function() return engine.loading or false end },
    HasGameSessionStarted = { run = function() return engine.playing end },
    NotifyOnTitleScreenCharacterCustomizationCommitted = { run = function() end },
    NotifyNewGameSetupComplete = { run = function() engine.set_up = true end },
    SetActiveSaveFileDescriptiveName = { { name = "newName", kind = "StrProperty" }, run = function(_, name) engine.save = name end },
    GetActiveSaveFileDescriptiveName = { run = function() return string_(engine.save) end },
})
local World, State, Player = engine.class("/Script/Engine.World", Object), engine.class("/Script/Astro.AstroGameState", Object, {}, {
    SetCreativeModeActive = { { name = "CreativeMode", kind = "BoolProperty" }, run = function(_, on) engine.creative = on end },
}), engine.class("/Script/Engine.LocalPlayer", Object)

engine.playing, engine.bytes, engine.save = true, 100, "Test"
engine.body = engine.object("/Game/Sylva", Named, { Name = FText("Sylva") })
engine.character = engine.object("/Game/Map.Level.Astronaut", Character, {
    Health = 1.5, Tags = engine.array({ FName("one"), FName("two") }), Home = engine.struct_value("/Script/CoreUObject.Vector", vector(4, 5, 6)),
    Colour = 1, Title = FText("Hi"), Scores = engine.map({ { FName("a"), 1 }, { FName("b"), 2 } }), bIsAlive = true, Driving = false,
})
engine.controller = engine.object("/Game/Map.Level.Controller", Controller, { Pawn = engine.character })
engine.world = engine.object("/Game/Map", World, { GameState = engine.object("/Game/Map.Level.State", State, {}) })
engine.object("/Engine/Transient.Instance", Instance, { LocalPlayers = engine.array({ engine.object("/Engine/Transient.Player", Player, { PlayerController = engine.controller }) }) })
engine.object("/Script/Astro.Default__AstroGameMenuStatics", Library, {})
engine.object("/Script/Astro.Default__AstroStatics", Statics, {})
engine.object("/Script/Astro.Default__ResearchSystem", Research, {})
