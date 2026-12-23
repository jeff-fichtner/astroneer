-- What the running game does not say in a form a mod can ask for: where each resource is found, and which machine turns
-- one into another. Places are from astroneer.wiki.gg (December 2026); the keys are the game's class names.
local M = {}

-- Easiest to reach and survive first, so the first planet that has a resource is the one to go to.
M.planets = { "Terran", "TerranMoon", "ExoticMoon", "Arid", "Exotic", "Tundra", "Radiated" }

M.planetNames = {
    Terran = "Sylva",
    TerranMoon = "Desolo",
    Arid = "Calidor",
    Exotic = "Vesania",
    ExoticMoon = "Novus",
    Tundra = "Glacio",
    Radiated = "Atrox",
}

-- Where each resource lies, by planet; `any` is for the planets with no note of their own. A planet that is missing has
-- the resource, with no place known for it.
M.everywhere = {
    Compound = {
        Terran = "all over the surface", TerranMoon = "on the plains and in craters", ExoticMoon = "in the big craters and the forest",
        Arid = "in the desert", Exotic = "on the surface slopes", Tundra = "on the glaciers", Radiated = "in the canyons",
    },
    Resin = {
        Terran = "all over the surface", TerranMoon = "on the plains and in craters", ExoticMoon = "in the big craters and the forest",
        Arid = "in the desert", Exotic = "on the surface slopes", Tundra = "on the glaciers", Radiated = "in the canyons",
    },
    Organic = { any = "in plants, above and below ground", TerranMoon = "in the craters", Tundra = "in the rock garden" },
    Clay = { Terran = "here and there on the plains" },
    Quartz = { Terran = "in caves, deep in the crust and the mantle", Tundra = "in caves" },
    Graphite = {
        any = "on mountains", Terran = "in ravines and mountains", ExoticMoon = "in the forest", Tundra = "on the ice plains",
        Radiated = "on the hills",
    },
    Ammonium = {
        Terran = "in forests; big deposits in the mantle", TerranMoon = "rarely, near the craters", ExoticMoon = "in the forest",
        Tundra = "on the glaciers",
    },
    Laterite = { any = "in caves underground", Terran = "in caves, deep in the crust and the mantle" },
    Astronium = { any = "very deep, in the outer core" },
}

-- These are on no other planet than the ones listed.
M.ores = {
    Sphalerite = { Terran = "in caves", TerranMoon = "on the surface and in the mantle" },
    Malachite = { Terran = "on the grey mountains and in the mantle", Arid = "in caves" },
    Wolframite = { TerranMoon = "in caves", Arid = "on top of the orange mesas and in the mantle" },
    Lithium = { Exotic = "in caves", ExoticMoon = "on the mountains and in the mantle" },
    Hematite = { ExoticMoon = "in caves", Tundra = "on the ice plains and in the mantle" },
    Titanite = { Exotic = "on the purple hills and in the mantle", Tundra = "in caves" },
}

M.looks = {
    Compound = "pale grey balls with a blue glow",
    Resin = "yellow-gold tubes",
    Organic = "green leaves",
    Clay = "red-brown pyramids",
    Quartz = "tall pink crystals",
    Graphite = "dark grey tubes",
    Ammonium = "green-tan diamonds",
    Laterite = "red and blue cylinders",
    Astronium = "shimmering green to pink",
    Sphalerite = "dark purple spiky crystals",
    Malachite = "tall brown-green shards",
    Wolframite = "green-yellow cubes",
    Lithium = "curly pink and gold tubes",
    Hematite = "red-black spikes",
    Titanite = "tall lime green cylinders",
}

M.samples = "Samples: on plants and rocks, in caves and by wrecks. The deeper, the more bytes."

-- Where to look for what a mission asks, when the mission is not about a resource or an item.
M.hints = {
    ["Trailhead01_1.1.1.1.3.2"] = M.samples,
    ["Trailhead01_1.1.1.1.3.2.1"] = "Desolo's craters have some.",
    ["Mission_2-1"] = "Follow a purple marker on the compass. A beam of light stands over the chamber.",
    ["Mission_2-2"] = "Chambers are the purple markers on the compass. On Sylva one takes 5 U/s for 30 seconds.",
}

M.gases = {
    Hydrogen = { Terran = true, Arid = true, Exotic = true, ExoticMoon = true },
    Nitrogen = { Terran = true, Exotic = true, Radiated = true },
    Argon = { Exotic = true, Tundra = true },
    Methane = { ExoticMoon = true, Radiated = true },
    Sulfur = { Arid = true, Radiated = true },
    Helium = { Radiated = true },
}

-- Things with a recipe in the game's data that a player finds or makes another way.
M.found = {
    EXO_Chip_IT = "Blow up an EXO cache with dynamite.",
    Scrap = "Put wreckage in a shredder. There are wrecks in Desolo's craters and on Glacio's ice plains.",
    Sediment = "Dig with a canister on the Terrain Tool.",
}

M.smelted = {
    Carbon = true, Ceramic = true, Glass = true, Aluminum = true, Zinc = true, Copper = true, Tungsten = true,
    Iron = true, Titanium = true,
}

M.mixed = {
    Rubber = true, Plastic = true, AluminumAlloy = true, TungstenCarbide = true, Graphene = true, Diamond = true,
    Fuel = true, Silicone = true, ExplosivePowder = true, Steel = true, TitaniumAlloy = true,
    NanocarbonAlloy = true,
}

-- The first mission is about things the lander brings, so nothing in it has to be made.
M.given = { ["Trailhead01_1.1.1"] = true }

-- What a whole line of missions is for, by how their ids start or end.
M.lines = {
    { "^Trailhead01_1%.1%.1%.1%.2%.3$", "Getting wheels, to move around the planet" },
    { "^Mission_2%-", "Following the gateways, toward waking the planets' cores" },
    { "^Mission_3%-", "Finding out who the Wanderer is" },
    { "^Rails", "Getting the railways running" },
    { "^Snails", "Befriending the Galastropods" },
    { "^Vehicle%d", "Rebuilding the lost prototype vehicles" },
    { "^Chronos", "Helping EVA restore Chronos" },
    { "^Hack", "Helping Frank deal with the hacker" },
    { "^Megatech", "Building megastructures" },
    { "Print$", "Building megastructures" },
    { "^LTE", "A seasonal event, on the side" },
}

-- What the playthrough as a whole is working toward until each mission is done, in order. The missions leading there come
-- first, except where `open` is set: by then there are several good ways on.
M.stages = {
    { "Trailhead01_1.1.1.1", "Getting settled: air, power and a first printer" },
    { "Trailhead01_1.1.1.1.2", "Building a livable base, and the metal for a first vehicle" },
    { "Trailhead01_1.1.1.1.2.1", "Getting ready to go off planet" },
    { "Trailhead01_1.1.1.1.2.2.1", "A foothold on Desolo, and its tungsten to open up chemistry" },
    { "Trailhead01_1.1.1.1.2.2.1.1", "Reaching further out, for iron and gases" },
    { "Mission_2-6", "Growing strong enough to wake every planet's core", open = true },
}
M.afterStages = "The whole system is open: build what you like"

local components = "/Game/Items/ItemTypes/Components/"
M.smelter = components .. "Smelter.Smelter_C"
M.lab = components .. "ResourceCombiner_IT.ResourceCombiner_IT_C"
M.condenser = components .. "AtmosphericCondenser.AtmosphericCondenser_C"
M.shuttle = components .. "Shuttle_T2_ThrusterSlot.Shuttle_T2_ThrusterSlot_C"
M.thruster = components .. "Thruster_Consumable.Thruster_Consumable_C"

return M
