-- JSON to and from Lua. A list is a table made by json.list or one whose keys are 1..n; an empty table is an object unless
-- it was made by json.list. json.null stands for null.

local mod = ...
local json = { null = setmetatable({}, { __tostring = function() return "null" end }) }
local LIST = {}

function json.list(items)
    return setmetatable(items or {}, LIST)
end

local function isList(t)
    if getmetatable(t) == LIST then
        return true
    end
    return t[1] ~= nil and #t == (function()
        local n = 0
        for _ in pairs(t) do n = n + 1 end
        return n
    end)()
end
json.is_list = isList

local ESCAPES = { ['"'] = '\\"', ["\\"] = "\\\\", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t" }

local function encodeString(s)
    if not utf8.len(s) then
        -- Bytes that are no UTF-8 would make the whole answer unreadable.
        s = s:gsub("[\x80-\xff]", "?")
    end
    return '"' .. s:gsub('[%c"\\]', function(c) return ESCAPES[c] or string.format("\\u%04x", c:byte()) end) .. '"'
end

local function encodeNumber(n)
    if math.type(n) == "integer" then
        return string.format("%d", n)
    end
    if n ~= n or n == math.huge or n == -math.huge then
        return encodeString(tostring(n))
    end
    if n == math.floor(n) and math.abs(n) < 1e15 then
        return string.format("%.0f", n)
    end
    return string.format("%.9g", n)
end

local function encode(value, out)
    local kind = type(value)
    if value == json.null then
        out[#out + 1] = "null"
    elseif kind == "string" then
        out[#out + 1] = encodeString(value)
    elseif kind == "number" then
        out[#out + 1] = encodeNumber(value)
    elseif kind == "boolean" then
        out[#out + 1] = tostring(value)
    elseif kind == "table" and isList(value) then
        out[#out + 1] = "["
        for i = 1, #value do
            if i > 1 then out[#out + 1] = "," end
            encode(value[i], out)
        end
        out[#out + 1] = "]"
    elseif kind == "table" then
        local keys = {}
        for k in pairs(value) do keys[#keys + 1] = k end
        table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
        out[#out + 1] = "{"
        for i, k in ipairs(keys) do
            if i > 1 then out[#out + 1] = "," end
            out[#out + 1] = encodeString(tostring(k)) .. ":"
            encode(value[k], out)
        end
        out[#out + 1] = "}"
    else
        error("a " .. kind .. " can't be written as JSON", 0)
    end
end

function json.encode(value)
    local out = {}
    encode(value, out)
    return table.concat(out)
end

local UNESCAPES = { b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }

function json.decode(text)
    local at = 1
    local value

    local function fail(what)
        error(what .. " at byte " .. at, 0)
    end
    local function skip()
        at = text:find("[^ \t\r\n]", at) or #text + 1
    end
    local function take(token)
        if text:sub(at, at + #token - 1) ~= token then
            fail("expected " .. token)
        end
        at = at + #token
    end
    local function hex()
        local code = tonumber(text:sub(at, at + 3), 16) or fail("a bad \\u escape")
        at = at + 4
        return code
    end
    local function string_()
        take('"')
        local parts = {}
        while true do
            local stop = text:find('["\\]', at) or fail("a string without an end")
            parts[#parts + 1] = text:sub(at, stop - 1)
            at = stop + 1
            if text:sub(stop, stop) == '"' then
                return table.concat(parts)
            end
            local c = text:sub(at, at)
            at = at + 1
            if c == "u" then
                local code = hex()
                if code >= 0xD800 and code < 0xDC00 and text:sub(at, at + 1) == "\\u" then
                    at = at + 2
                    code = 0x10000 + (code - 0xD800) * 0x400 + (hex() - 0xDC00)
                end
                parts[#parts + 1] = utf8.char(code)
            else
                parts[#parts + 1] = UNESCAPES[c] or c
            end
        end
    end
    local function items(close, one)
        at = at + 1
        skip()
        if text:sub(at, at) == close then
            at = at + 1
            return
        end
        while true do
            skip()
            one()
            skip()
            if text:sub(at, at) == close then
                at = at + 1
                return
            end
            take(",")
        end
    end

    function value()
        skip()
        local c = text:sub(at, at)
        if c == "{" then
            local object = {}
            items("}", function()
                local key = string_()
                skip()
                take(":")
                object[key] = value()
            end)
            return object
        elseif c == "[" then
            local list = json.list()
            items("]", function() list[#list + 1] = value() end)
            return list
        elseif c == '"' then
            return string_()
        elseif c == "t" then
            take("true")
            return true
        elseif c == "f" then
            take("false")
            return false
        elseif c == "n" then
            take("null")
            return json.null
        end
        local number = text:match("^-?%d+%.?%d*[eE]?[+-]?%d*", at) or fail("no value")
        at = at + #number
        return tonumber(number)
    end

    local result = value()
    skip()
    if at <= #text then
        fail("something after the end")
    end
    return result
end

mod.json = json
