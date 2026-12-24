import { readFileSync, readdirSync } from "node:fs";
import { LuaFactory } from "wasmoon";

const scripts = new URL("../Scripts/", import.meta.url);

/** The mod's own files, started in the stand-in for the game. */
export async function startMod() {
  const factory = new LuaFactory();
  for (const file of readdirSync(scripts)) await factory.mountFile(`/mod/Scripts/${file}`, readFileSync(new URL(file, scripts), "utf8"));
  await factory.mountFile("/mod/mailbox/.keep", "");
  const lua = await factory.createEngine({ traceAllocations: false });
  await lua.doString(readFileSync(new URL("engine.lua", import.meta.url), "utf8"));
  await lua.doString(`
    clock = 0
    os.clock = function() return clock end
    function ask(text)
      local out = assert(io.open("/mod/mailbox/request.json", "wb")); out:write(text); out:close()
      engine.frame()
      local answer = assert(io.open("/mod/mailbox/answer.json", "rb"), engine.log[#engine.log])
      local body = answer:read("a"); answer:close(); os.remove("/mod/mailbox/answer.json")
      return body
    end
    function frames(count, seconds) for _ = 1, count do clock = clock + seconds; engine.frame() end end`);
  await lua.doFile("/mod/Scripts/main.lua");
  const ask = (op, params = {}) => {
    lua.global.set("asked", JSON.stringify({ ...params, op, id: "t" }));
    return JSON.parse(lua.doStringSync("return ask(asked)"));
  };
  return {
    lua: (code) => lua.doStringSync(code),
    ask: (op, params) => {
      const answer = ask(op, params);
      if (!answer.ok) throw new Error(answer.error);
      return answer.result;
    },
    answer: ask,
    raw: (text) => {
      lua.global.set("asked", text);
      return JSON.parse(lua.doStringSync("return ask(asked)"));
    },
    frames: (count, seconds = 1 / 30) => lua.doStringSync(`frames(${count}, ${seconds})`),
    write: (file, text) => {
      lua.global.set("written", text);
      lua.doStringSync(`local f = assert(io.open("/mod/Scripts/${file}", "wb")); f:write(written); f:close()`);
    },
    close: () => lua.global.close(),
  };
}
