// 极简 CommonJS 打包：从 plugin.js 出发收集相对路径模块与 ts-fsrs，生成单文件 main.js。
// obsidian 由宿主提供，保留为外部依赖。
const fs = require("node:fs");
const path = require("node:path");
const root = __dirname;
const modules = new Map();
const idOf = (file) => path.relative(root, file).split(path.sep).join("/");
function resolve(from, request) {
  if (request === "ts-fsrs") return require.resolve("ts-fsrs");
  if (!request.startsWith(".")) return null;
  const base = path.resolve(path.dirname(from), request);
  for (const file of [base, base + ".js"])
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  throw Error("找不到模块 " + request + "（来自 " + idOf(from) + "）");
}
function collect(file) {
  const id = idOf(file);
  if (modules.has(id)) return id;
  modules.set(id, null);
  let source = fs.readFileSync(file, "utf8");
  source = source.replace(
    /require\((["'])([^"']+)\1\)/g,
    (whole, quote, request) => {
      const target = resolve(file, request);
      return target ? "__require(" + JSON.stringify(collect(target)) + ")" : whole;
    },
  );
  modules.set(id, source);
  return id;
}
const entry = collect(path.join(root, "plugin.js"));
const body = [...modules]
  .map(
    ([id, source]) =>
      JSON.stringify(id) +
      ": function (module, exports, __require) {\n" +
      source +
      "\n}",
  )
  .join(",\n");
const code =
  "(() => {\nconst __host = require;\nconst __modules = {\n" +
  body +
  "\n};\nconst __cache = {};\nfunction __require(id) {\n" +
  "  if (!(id in __modules)) return __host(id);\n" +
  "  if (!__cache[id]) {\n    const module = (__cache[id] = { exports: {} });\n" +
  "    __modules[id](module, module.exports, __require);\n  }\n" +
  "  return __cache[id].exports;\n}\nmodule.exports = __require(" +
  JSON.stringify(entry) +
  ");\n})();\n";
fs.writeFileSync("main.js", code);
const dest = "demo/.obsidian/plugins/audio-cards/";
fs.mkdirSync(dest, { recursive: true });
fs.copyFileSync("node_modules/ts-fsrs/LICENSE", "LICENSE-ts-fsrs");
for (const file of [
  "main.js",
  "styles.css",
  "manifest.json",
  "LICENSE-ts-fsrs",
])
  fs.copyFileSync(file, dest + file);
console.log("main.js：" + modules.size + " 个模块，" + code.length + " 字节");
