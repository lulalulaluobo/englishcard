const { JSDOM } = require("jsdom"),
  yaml = require("js-yaml"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { fresh, encode, sample, decode } = require("./core");
const doc = new JSDOM("<body/>").window.document;
const root = doc.body;
root.empty = () => root.replaceChildren();
const errors = [];
const translations = [];
let apiStatus = 200;
let calls = 0,
  broken = false,
  failWrite = false,
  playing = 0;
const files = Array.from({ length: 5 }, (_, i) => ({
  path: "AudioCards/Cards/" + i + ".md",
  parent: { path: "AudioCards/Cards" },
  raw: encode(fresh(String(i), sample + i, "中文")),
}));
const audio = new Uint8Array(256);
audio.set([255, 251]);
global.Audio = class {
  async play() {
    playing++;
    assert.equal(playing, 1);
  }
  pause() {
    playing--;
  }
};
const app = {
  appId: "test",
  secretStorage: { getSecret: () => "mock" },
  vault: {
    getMarkdownFiles: () => files,
    read: (f) => f.raw,
    trash: async (f, system) => {
      assert.equal(system, false);
      if (files.includes(f)) files.splice(files.indexOf(f), 1);
      else removedAudio++;
    },
    cachedRead: (f) => f.raw,
    adapter: { readBinary: () => audio },
    process: async (f, fn) => {
      if (failWrite) throw Error("write");
      f.raw = fn(f.raw);
    },
    getAbstractFileByPath: () => ({}),
    createBinary: () => assert.fail("不应生成 MP3 附件"),
    create: (path, raw) => {
      const f = { path, raw, parent: files[0].parent };
      files.push(f);
      return f;
    },
  },
};
let view,
  removedAudio = 0;
const obs = {
  Platform: { isMobile: true },
  setIcon() {},
  parseYaml: yaml.load,
  Plugin: class {
    constructor() {
      this.app = app;
    }
    register() {}
    loadData() {}
    saveData() {}
    registerView(t, fn) {
      view = fn();
    }
    addSettingTab() {}
    addRibbonIcon() {}
    addCommand() {}
  },
  PluginSettingTab: class {},
  ItemView: class {
    constructor() {
      this.app = app;
      this.contentEl = root;
    }
  },
  Notice: class {
    constructor(s) {
      errors.push(s);
    }
  },
  Modal: class {
    titleEl = { setText() {} };
    contentEl = doc.createElement("div");
    open() {
      root.append(this.contentEl);
    }
    close() {
      this.contentEl.remove();
      this.onClose();
    }
  },
  requestUrl: async (opts) => {
    if (opts.url.includes("api.deepseek.com")) {
      const body = JSON.parse(opts.body);
      const en = body.messages[1].content;
      translations.push(en);
      assert.ok(files.some((f) => decode(f.raw, yaml.load).en === en));
      assert.equal(body.messages.length, 2);
      return {
        status: apiStatus,
        json: { choices: [{ message: { content: "译文" } }] },
      };
    }
    assert.fail("不应再请求 Azure 或本机服务");
  },
};
const mod = {};
new Function("module", "require", fs.readFileSync("main.js", "utf8"))(
  mod,
  (k) => {
    assert.equal(k, "obsidian");
    return obs;
  },
);
const tick = () => new Promise((r) => setImmediate(r));
async function click(s, twice = false) {
  const b = [...root.querySelectorAll("button")].find((x) =>
    (x.textContent || x.getAttribute("aria-label") || "").startsWith(s),
  );
  assert.ok(b, s);
  b.click();
  if (twice) b.click();
  await tick();
}
async function run() {
  const p = new mod.exports();
  await p.onload();
  // 模拟卡片都是新卡；此处验证两种模式的交互，不验证顺序解锁（见 test.js）。
  p.settings.unlockDays = 0;
  p.edge.synthesize = async (text, opts) => {
    calls++;
    if (broken) throw Error("network");
    assert.ok(opts.voice.startsWith("en-US-"));
    return new Blob([audio]);
  };
  p.audio.readDisk = async () => null;
  p.audio.forget = async (key) => p.audio.memory.delete(key);
  p.audio.putDisk = async () => {
    throw Error("disabled");
  };
  await view.onOpen();
  assert.ok(!root.textContent.includes(sample));
  assert.equal(root.querySelectorAll(".rating button").length, 3);
  await click("播放或重播");
  await click("取消");
  assert.equal(calls, 0);
  await click("播放或重播");
  await click("同意");
  assert.equal(view.player.playbackRate, 1);
  const firstPlayer = view.player;
  await click("1×");
  assert.equal(view.player, firstPlayer);
  assert.equal(view.player.playbackRate, 0.85);
  await click("播放或重播");
  assert.equal(view.player.playbackRate, 0.85);
  view.player.onended();
  await click("0.85×");
  assert.equal(view.player.playbackRate, 0.7);
  await click("0.7×");
  assert.equal(view.player.playbackRate, 0.5);
  await click("0.5×");
  assert.equal(view.player.playbackRate, 1);
  assert.equal(calls, 1);
  await click("查看原文");
  assert.ok(root.textContent.includes(sample));
  await click("收起原文");
  assert.ok(!root.textContent.includes(sample));
  root.querySelector("nav button").click();
  await tick();
  assert.equal(root.querySelectorAll("textarea").length, 1);
  const field = root.querySelector("textarea");
  field.value = "纯中文123";
  field.oninput();
  assert.ok(root.querySelector(".primary").disabled);
  field.value = "";
  field.oninput();
  await click("填入");
  broken = true;
  await click("保存卡片", true);
  assert.equal(calls, 1);
  assert.equal(files.length, 6);
  assert.ok(!files[5].raw.includes(".mp3"));
  broken = false;
  assert.equal(decode(files[5].raw, yaml.load).zh, "译文");
  assert.ok(files[5].raw.trimEnd().endsWith("译文"));
  assert.deepEqual(translations, [sample]);
  await click("开始复习");
  await click("1×");
  assert.equal(view.player.playbackRate, 0.85);
  assert.ok(!root.textContent.includes(sample));
  assert.equal(root.querySelectorAll(".rating button").length, 3);
  failWrite = true;
  await click("听懂");
  assert.ok(!root.textContent.includes(sample));
  failWrite = false;
  await click("听懂", true);
  assert.equal(view.done, 1);
  assert.equal(view.player.playbackRate, 1);
  assert.equal(root.querySelector(".ac-speed").textContent, "1×");
  assert.ok(!root.textContent.includes(sample));
  await click("本轮跳过");
  await click("管理");
  const afterAuto = calls;
  const search = root.querySelector("input");
  search.value = "中文";
  search.oninput();
  assert.equal(root.querySelectorAll(".item").length, 5);
  await click(sample);
  const zh = root.querySelectorAll("textarea")[1];
  app.secretStorage = null;
  await click("DeepSeek 翻译");
  assert.match(root.textContent, /API Key/);
  app.secretStorage = { getSecret: () => "mock" };
  await click("DeepSeek 翻译");
  assert.equal(zh.value, "中文");
  await click("采用译文");
  assert.equal(zh.value, "译文");
  zh.value = "";
  zh.oninput();
  await click("DeepSeek 翻译");
  assert.equal(zh.value, "译文");
  await click("保存修改");
  assert.equal(calls, afterAuto);
  const old = files[0].raw;
  assert.equal(decode(old, yaml.load).zh, "译文");
  assert.equal(decode(old, yaml.load).history.length, 1);
  const query = root.querySelector("input");
  query.value = "译文";
  query.oninput();
  await click(sample);
  const en = root.querySelector("textarea");
  en.value = "changed";
  en.oninput();
  broken = true;
  await click("试听");
  assert.equal(files[0].raw, old);
  await click("保存修改");
  assert.equal(decode(files[0].raw, yaml.load).en, "changed");
  await click("changed");
  await click("暂停");
  assert.equal(decode(files[0].raw, yaml.load).paused, true);
  await click("changed");
  await click("恢复");
  assert.equal(decode(files[0].raw, yaml.load).paused, false);
  assert.equal(errors.length, 2);
  await click("删除卡片");
  await click("取消");
  assert.equal(files.length, 6);
  await click("删除卡片");
  await click("确认删除");
  assert.equal(files.length, 5);
  assert.equal(removedAudio, 0);
  async function saveNew(text) {
    await view.go(0);
    const field = root.querySelector("textarea");
    field.value = text;
    field.oninput();
    await click("保存卡片", true);
    return files.at(-1);
  }
  apiStatus = 402;
  const failed = await saveNew("Try again.");
  assert.match(root.textContent, /余额不足/);
  assert.equal(decode(failed.raw, yaml.load).zh, "");
  apiStatus = 200;
  const before = translations.length;
  p.settings.autoTranslate = false;
  const manual = await saveNew("Save for later.");
  p.settings.autoTranslate = true;
  app.secretStorage = null;
  const noKey = await saveNew("No key.");
  assert.equal(translations.length, before);
  app.secretStorage = { getSecret: () => "mock" };
  view.search = "Try again";
  await view.go(2);
  await click("批量补译 · 1");
  await click("取消");
  assert.equal(translations.length, before);
  await click("批量补译 · 1");
  await click("开始补译");
  assert.equal(decode(failed.raw, yaml.load).zh, "译文");
  assert.equal(decode(manual.raw, yaml.load).zh, "");
  view.search = "";
  await view.go(2);
  await click("批量补译 · 2");
  const original = decode(noKey.raw, yaml.load);
  noKey.raw = encode({ ...original, zh: "手动翻译" });
  await click("开始补译");
  assert.equal(decode(manual.raw, yaml.load).zh, "译文");
  assert.equal(decode(noKey.raw, yaml.load).zh, "手动翻译");
  assert.equal(translations.length, before + 2);
  assert.ok(root.querySelector(".ac-translate").disabled);
  assert.equal(decode(files[0].raw, yaml.load).zh, "中文");
  broken = false;
  await view.go(1);
  const hearingId = view.current;
  const beforeModes = files.map((f) => f.raw);
  const dictate = (text) => {
    const field = root.querySelector(".ac-dictation");
    field.value = text;
    field.dispatchEvent(
      new doc.defaultView.InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: text,
      }),
    );
    return field;
  };
  assert.equal(root.querySelectorAll(".ac-modes button").length, 2);
  assert.ok(!root.textContent.includes("听后复述"));
  const attempts = "My spoken answer.";
  const entry = dictate(attempts);
  assert.equal(entry.lang, "en-US");
  assert.ok(!root.textContent.includes(sample));
  await click("对照答案");
  assert.ok(root.querySelector(".answer").textContent.includes(sample));
  assert.ok(root.querySelectorAll(".ac-w-missing").length > 5);
  assert.ok(root.querySelector(".ac-w-extra"));
  assert.equal(root.querySelector(".rating .ac-suggested"), null);
  assert.equal(entry.value, attempts);
  await click("播放或重播");
  assert.equal(entry.value, attempts);
  await click("清空");
  assert.equal(entry.value, "");
  assert.ok(!root.textContent.includes(sample));
  dictate(attempts);
  const beforeExpression = calls;
  await click("主动表达");
  assert.equal(playing, 0);
  assert.equal(calls, beforeExpression);
  assert.ok(!root.textContent.includes(sample));
  assert.equal(root.querySelector(".ac-prompt").textContent, "中文");
  assert.equal(root.querySelector(".ac-dictation").value, "");
  const expressionEntry = dictate("My own English.");
  await click("对照答案");
  assert.equal(expressionEntry.value, "My own English.");
  assert.ok(root.textContent.includes(sample));
  assert.equal(playing, 0);
  await click("收起答案");
  await click("听英文对照");
  assert.equal(playing, 1);
  assert.deepEqual(
    files.map((f) => f.raw),
    beforeModes,
  );
  await click("流畅表达", true);
  assert.equal(playing, 0);
  assert.equal(view.done, 1);
  const expressionId = view.current;
  assert.notEqual(expressionId, hearingId);
  assert.equal(root.querySelector(".ac-dictation").value, "");
  assert.ok(!files.some((f) => /My own English|My spoken answer/.test(f.raw)));
  const scored = decode(
    files.find((f) => f.path.endsWith("/" + hearingId + ".md")).raw,
    yaml.load,
  );
  assert.equal(scored.fsrs.reps, 0);
  assert.deepEqual(
    scored.history.map((event) => event.mode),
    ["express"],
  );
  await click("听力辨识");
  assert.equal(view.current, hearingId);
  assert.equal(view.done, 1);
  assert.ok(!root.textContent.includes(sample));
  await click("主动表达");
  assert.equal(view.current, expressionId);
  assert.equal(playing, 0);
  files.splice(0, files.length, {
    path: "AudioCards/Cards/blank.md",
    parent: files[0].parent,
    raw: encode(fresh("blank", sample)),
  });
  await view.go(1);
  assert.ok(!root.textContent.includes(sample));
  assert.equal(root.querySelectorAll(".ac-modes button").length, 2);
  await click("去补译");
  assert.equal(view.filter, "待翻译");
  assert.equal(root.querySelectorAll(".item").length, 1);
  await view.onClose();
  assert.equal(playing, 0);
  console.log("UI checks passed");
}
run().catch((e) => {
  console.error(errors, e);
  process.exitCode = 1;
});
