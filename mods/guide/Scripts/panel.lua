-- The panel in the corner of the screen, made of the game's own interface parts. Nothing in it can be clicked.
local M = {}

local NAME = "GuidePanel"
local FONT = "/Game/UI/fonts/AstroneerFont.AstroneerFont"
local NOT_CLICKABLE = 3

local ink = { R = 0.01, G = 0.01, B = 0.015, A = 1 }
local quiet = { R = 0.025, G = 0.025, B = 0.03, A = 1 }
local accent = { R = 0, G = 0.06, B = 0.1, A = 1 }

-- How many tasks the panel has room for.
M.FEW = 3

-- The lines of one task. The first task's title is the largest.
local lines = {
    { key = "Purpose", size = 13, color = accent, face = "AstroBold" },
    { key = "Title", size = 18, first = 22, color = ink, face = "AstroBold" },
    { key = "Detail", size = 15, color = ink, face = "AstroReg" },
    { key = "Where", size = 15, color = ink, face = "AstroReg" },
    { key = "Why", size = 13, color = quiet, face = "AstroReg" },
}
local GAP = 10

-- Where the panel and its lines are in the game's memory. Looked up by path each time, never kept as objects.
local where

local function part(class, outer, name)
    local made = StaticConstructObject(StaticFindObject("/Script/UMG." .. class), outer, name and FName(name) or nil)
    if not made:IsValid() then
        error("the game could not make a " .. class)
    end
    return made
end

local function find(objectPath)
    local object = StaticFindObject(objectPath)
    return object:IsValid() and object or nil
end

local function pathOf(object)
    return (object:GetFullName():gsub("^%S+%s+", ""))
end

local function build()
    local font = find(FONT) or error("the game has no font " .. FONT)
    local widget = part("UserWidget", FindFirstOf("AstroGameInstance"))
    local tree = part("WidgetTree", widget)
    widget.WidgetTree = tree
    local canvas = part("CanvasPanel", tree)
    tree.RootWidget = canvas
    local border = part("Border", tree)
    border:SetBrushColor({ R = 1, G = 1, B = 1, A = 0.92 })
    border:SetPadding({ Left = 16, Top = 12, Right = 16, Bottom = 12 })
    local box = part("VerticalBox", tree)
    border:SetContent(box)
    where = { lines = {} }
    for task = 1, M.FEW do
        for _, line in ipairs(lines) do
            local text = part("TextBlock", tree, NAME .. task .. line.key)
            text.Font.FontObject = font
            text.Font.TypefaceFontName = FName(line.face)
            text.Font.Size = task == 1 and line.first or line.size
            text.WrapTextAt = 460
            text:SetColorAndOpacity({ SpecifiedColor = line.color, ColorUseRule = 0 })
            box:AddChildToVerticalBox(text)
            where.lines[task .. line.key] = pathOf(text)
        end
    end
    local slot = canvas:AddChildToCanvas(border)
    slot:SetAutoSize(true)
    slot:SetPosition({ X = 40, Y = 40 })
    widget:SetVisibility(NOT_CLICKABLE)
    widget:AddToViewport(50)
    where.widget = pathOf(widget)
end

-- Shows up to FEW tasks, each given by its lines' keys in lower case; an empty line takes no room. A task after the first
-- starts a little lower, at its first line that shows.
function M.show(tasks)
    local widget = where and find(where.widget)
    if not widget or not widget:IsInViewport() then
        build()
    end
    for task = 1, M.FEW do
        local texts, gap = tasks[task] or {}, task > 1 and GAP or 0
        for _, line in ipairs(lines) do
            local text = find(where.lines[task .. line.key]) or error("the panel lost its line " .. task .. line.key)
            local words = texts[line.key:lower()] or ""
            text:SetText(FText(words))
            text:SetVisibility(words == "" and 1 or NOT_CLICKABLE)
            if words ~= "" then
                text.Slot:SetPadding({ Left = 0, Top = gap, Right = 0, Bottom = 0 })
                gap = 0
            end
        end
    end
end

function M.hide()
    local widget = where and find(where.widget)
    if widget and widget:IsInViewport() then
        widget:RemoveFromParent()
    end
    where = nil
end

return M
