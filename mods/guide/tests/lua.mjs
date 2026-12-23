import { readFileSync } from "node:fs";
import { LuaFactory } from "wasmoon";

const script = (name) => readFileSync(new URL(`../Scripts/${name}.lua`, import.meta.url), "utf8");

/** Plain data as a Lua table constructor; what is undefined is left out. */
export function literal(value) {
  if (Array.isArray(value)) return `{${value.map(literal).join(",")}}`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => `[${JSON.stringify(k)}]=${literal(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Runs the step chooser on a situation given as plain data: items by path, and how many of each are at hand. With few, only
 * the top few tasks the panel shows. */
export async function tasksFor({ held = {}, few, ...situation }) {
  const state = { rewards: [], done: {}, active: [], missions: {}, planet: "Terran", bytes: 0, ...situation };
  const lua = await new LuaFactory().createEngine();
  try {
    lua.global.set("worldSource", script("world"));
    lua.global.set("stepsSource", script("steps"));
    const out = await lua.doString(`
      local state, held = ${literal(state)}, ${literal(held)}
      state.item = function(path) return state.items[path] or error("no item " .. path) end
      state.held = function(path) return held[path] or 0 end
      local world = assert(load(worldSource, "world"))()
      local lines = {}
      local steps = assert(load(stepsSource, "steps"))(world)
      local tasks = steps.tasks(state)
      if ${few ?? "nil"} then tasks = steps.top(tasks, ${few ?? "nil"}) end
      for _, t in ipairs(tasks) do
        lines[#lines + 1] = table.concat({ t.title, t.detail or "", t.why or "", t.where or "", t.purpose or "" }, "\\t")
      end
      return table.concat(lines, "\\f")`);
    return out === "" ? [] : out.split("\f").map((line) => {
      const [title, detail, why, where, purpose] = line.split("\t");
      return { title, detail, why, where, purpose };
    });
  } finally {
    lua.global.close();
  }
}

/** Runs history.lua: the suggestions line for each list of top tasks in turn (null where none is written), and the
 * actions between each situation and the next. */
export async function historyFor({ suggestions = [], situations = [], items = {} }) {
  const lua = await new LuaFactory().createEngine();
  try {
    lua.global.set("historySource", script("history"));
    const out = await lua.doString(`
      local history = assert(load(historySource, "history"))()
      local items = ${literal(items)}
      local lines, key, fields = {}, nil, nil
      for _, s in ipairs(${literal(suggestions)}) do
        key, fields = history.suggested(key, s.state, s.shows, s.tasks)
        lines[#lines + 1] = fields and table.concat(fields, "\\t") or "-"
      end
      local did, before = {}, nil
      for _, state in ipairs(${literal(situations)}) do
        state.item = function(path) return items[path] or error("no item " .. path) end
        local now = history.snapshot(state)
        for _, f in ipairs(history.did(before, now, state)) do did[#did + 1] = table.concat(f, "\\t") end
        before = now
      end
      return table.concat(lines, "\\n") .. "\\f" .. table.concat(did, "\\n")`);
    const [s, d] = out.split("\f");
    const rows = (t) => (t === "" ? [] : t.split("\n"));
    return { suggested: rows(s).map((l) => (l === "-" ? null : l.split("\t"))), did: rows(d).map((l) => l.split("\t")) };
  } finally {
    lua.global.close();
  }
}
