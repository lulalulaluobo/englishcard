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
const exerciseCalls = [];
let delayExercise, delayAnalysis;
const analyses = [];
const feedback = {
  verdict: "意思准确",
  tip: "这句话换种说法也很自然。",
  meaning: "用另一种说法表达了相同的意思。",
  grammar: "语法正确。",
  naturalness: "口语自然。",
  revision: "Another phrasing.",
};
const exerciseReply = (batch) => ({
  pattern: "… may …, but …",
  meaning: "前后对比",
  keyword: "but（但是）",
  items: ["工作", "旅行", "购物"].map((scene, i) => ({
    scene: scene + batch,
    words:
      i === 1
        ? ["toothache（牙痛）"]
        : ["toothache（牙痛）", "opportunity（机会）", "miss（错过）"],
    zh: "中文造句" + i,
    en: "We may miss opportunity " + i + ", but life goes on.",
  })),
});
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
      if (body.response_format?.type === "json_object") {
        const data = JSON.parse(en);
        if (Object.hasOwn(data, "attempt")) {
          analyses.push(data);
          if (delayAnalysis) await delayAnalysis;
          return {
            status: apiStatus,
            json: {
              choices: [{ message: { content: JSON.stringify(feedback) } }],
            },
          };
        }
        exerciseCalls.push(data);
        if (delayExercise) await delayExercise;
        return {
          status: apiStatus,
          json: {
            choices: [
              {
                message: {
                  content: JSON.stringify(exerciseReply(exerciseCalls.length)),
                },
              },
            ],
          },
        };
      }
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
  assert.equal(p.settings.voice, "en-US-EmmaNeural");
  assert.equal(p.settings.dailySize, 5);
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
  assert.equal(decode(files[5].raw, yaml.load).voice, "en-US-EmmaNeural");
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
  const firstExpress = view.current;
  assert.equal(firstExpress, hearingId);
  await click("上一张");
  assert.notEqual(view.current, firstExpress);
  await click("下一张");
  assert.equal(view.current, firstExpress);
  const scope = async (value) => {
    const select = root.querySelector(".ac-scope select");
    select.value = value;
    await select.onchange();
  };
  await scope("all");
  assert.equal(view.current, firstExpress);
  const getCard = (id) =>
    decode(files.find((f) => f.path.endsWith("/" + id + ".md")).raw, yaml.load);
  const stats = () => getCard(firstExpress).attempts;
  assert.equal(stats().listen.count, 2);
  assert.equal(stats().express, undefined);
  const expressionEntry = dictate("My own English.");
  app.secretStorage = null;
  await click("AI 造句");
  assert.match(root.textContent, /DeepSeek API Key/);
  app.secretStorage = { getSecret: () => "mock" };
  await click("重试", true);
  assert.equal(exerciseCalls.length, 1);
  const sourceText = decode(
    files.find((f) => f.path.endsWith("/" + firstExpress + ".md")).raw,
    yaml.load,
  ).en;
  assert.deepEqual(exerciseCalls[0], { original: sourceText, avoid: [] });
  assert.ok(!root.textContent.includes(sourceText));
  assert.equal(root.querySelector(".ac-original"), null);
  await click("听原句");
  assert.equal(playing, 1);
  view.player.onended();
  assert.equal(playing, 0);
  const structure = root.querySelector(".ac-structure");
  assert.equal(structure.hidden, true);
  await click("核心句型");
  assert.equal(structure.hidden, false);
  assert.match(structure.textContent, /前后对比/);
  await click("核心句型");
  assert.equal(structure.hidden, true);
  assert.match(root.textContent, /中文造句0/);
  const visibleWords = () =>
    [...root.querySelectorAll(".ac-word")].map(
      (node) =>
        node.firstChild.textContent +
        (node.querySelector("small")
          ? "（" + node.lastChild.textContent + "）"
          : ""),
    );
  assert.equal(root.querySelector(".ac-hint-toggle"), null);
  assert.deepEqual(visibleWords(), ["opportunity（机会）", "miss（错过）"]);
  assert.ok(!root.textContent.includes("牙痛"));
  assert.ok(!root.textContent.includes("We may miss"));
  assert.equal(stats().express.count, 1);
  assert.equal(stats().sentence, undefined);
  const analyzeButton = root.querySelector(".ac-analyze");
  assert.ok(analyzeButton.disabled);
  dictate("中文");
  assert.ok(analyzeButton.disabled);
  const practiceEntry = dictate("My own attempt.");
  assert.equal(analyses.length, 0);
  assert.equal(analyzeButton.disabled, false);
  await click("AI 解析", true);
  assert.equal(stats().sentence.count, 1);
  assert.equal(root.querySelector(".ac-saved").textContent, "已记录");
  assert.deepEqual(analyses, [
    {
      zh: "中文造句0",
      reference: exerciseReply(1).items[0].en,
      attempt: "My own attempt.",
    },
  ]);
  assert.ok(!root.textContent.includes("We may miss"));
  assert.match(root.textContent, /意思准确/);
  assert.match(root.textContent, /Another phrasing/);
  assert.match(root.querySelector(".ac-takeaway").textContent, /换种说法/);
  assert.ok(root.querySelector(".ac-analysis-notes").hidden);
  await click("详细解析");
  assert.ok(!root.querySelector(".ac-analysis-notes").hidden);
  assert.ok(root.querySelector(".ac-takeaway").hidden);
  await click("收起详情");
  assert.ok(root.querySelector(".ac-analysis-notes").hidden);
  await click("收起解析");
  assert.ok(!root.textContent.includes("意思准确"));
  await click("查看解析");
  assert.equal(analyses.length, 1);
  assert.equal(practiceEntry.value, "My own attempt.");
  await click("查看参考");
  assert.match(root.textContent, /We may miss/);
  assert.equal(practiceEntry.value, "My own attempt.");
  assert.ok(!root.textContent.includes("意思准确"));
  await click("查看解析");
  assert.equal(analyses.length, 1);
  assert.equal(root.querySelector(".answer").textContent, "");
  await click("查看参考");
  await click("听参考句");
  assert.equal(playing, 1);
  dictate("New sentence.");
  assert.ok(!root.textContent.includes("意思准确"));
  apiStatus = 402;
  await click("AI 解析");
  assert.match(root.textContent, /余额不足/);
  assert.equal(practiceEntry.value, "New sentence.");
  apiStatus = 200;
  await click("重试解析");
  assert.match(root.textContent, /意思准确/);
  assert.equal(stats().sentence.count, 1);
  await click("清空");
  assert.equal(root.querySelector(".ac-saved").textContent, "");
  assert.ok(analyzeButton.disabled);
  assert.equal(root.querySelector(".ac-feedback").textContent, "");
  let releaseReply;
  delayAnalysis = new Promise((resolve) => {
    releaseReply = resolve;
  });
  dictate("Old answer.");
  await click("AI 解析");
  assert.ok(analyzeButton.disabled);
  dictate("Edited while waiting.");
  releaseReply();
  await tick();
  assert.ok(!root.textContent.includes("意思准确"));
  assert.equal(analyzeButton.disabled, false);
  delayAnalysis = new Promise((resolve) => {
    releaseReply = resolve;
  });
  await click("AI 解析");
  await click("再练一句", true);
  releaseReply();
  await tick();
  assert.ok(!root.textContent.includes("意思准确"));
  assert.equal(playing, 0);
  assert.equal(root.querySelector(".ac-dictation").value, "");
  assert.ok(!root.textContent.includes("We may miss"));
  assert.match(root.textContent, /中文造句1/);
  assert.equal(root.querySelector(".ac-hint-toggle"), null);
  assert.deepEqual(visibleWords(), ["miss"]);
  assert.ok(!root.textContent.includes("牙痛"));
  await click("再练一句");
  assert.equal(exerciseCalls.length, 1);
  assert.deepEqual(visibleWords(), ["opportunity（机会）", "miss（错过）"]);
  apiStatus = 402;
  dictate("Do not send me.");
  await click("再生成", true);
  assert.match(root.textContent, /余额不足/);
  assert.equal(root.querySelector(".ac-dictation").value, "Do not send me.");
  apiStatus = 200;
  await click("再生成");
  assert.deepEqual(exerciseCalls[2].avoid, ["工作1", "旅行1", "购物1"]);
  assert.ok(!JSON.stringify(exerciseCalls).includes("Do not send me."));
  assert.ok(!JSON.stringify(analyses).includes("Do not send me."));
  assert.ok(
    !JSON.stringify([...view.exercises.values()]).includes("My own attempt."),
  );
  assert.match(root.textContent, /工作3/);
  await click("返回原卡");
  assert.equal(stats().express.count, 1);
  assert.equal(stats().sentence.count, 3);
  assert.equal(expressionEntry.value, "My own English.");
  await click("AI 造句");
  assert.equal(exerciseCalls.length, 3);
  await click("下一张");
  assert.notEqual(view.current, firstExpress);
  let release;
  delayExercise = new Promise((resolve) => {
    release = resolve;
  });
  await click("AI 造句");
  await click("上一张");
  release();
  await tick();
  assert.equal(view.current, firstExpress);
  assert.equal(root.querySelector(".ac-practice"), null);
  assert.ok(!root.textContent.includes("中文造句"));
  const restored = dictate("My own English.");
  await click("对照答案");
  assert.equal(restored.value, "My own English.");
  assert.ok(root.textContent.includes(sample));
  assert.equal(playing, 0);
  await click("收起答案");
  await click("听英文对照");
  assert.equal(playing, 1);
  assert.deepEqual(
    files
      .filter((f, i) => f.raw !== beforeModes[i])
      .map((f) => decode(f.raw, yaml.load).id),
    [hearingId],
  );
  const { attempts: recorded, ...ungradedCard } = getCard(hearingId);
  assert.equal(recorded.express.count, 2);
  assert.equal(recorded.sentence.count, 3);
  assert.deepEqual(
    ungradedCard,
    decode(
      beforeModes[
        files.findIndex((f) => f.path.endsWith("/" + hearingId + ".md"))
      ],
      yaml.load,
    ),
  );
  assert.ok(
    !files.some((f) =>
      /Edited while|New sentence|Do not send me|Old answer|My own attempt/.test(
        f.raw,
      ),
    ),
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
  assert.deepEqual(scored.attempts, recorded);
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
  assert.notEqual(view.current, firstExpress);
  assert.equal(view.scope, "daily");
  assert.equal(root.querySelector(".ac-daily-progress").value, 1);
  assert.equal(playing, 0);
  files.splice(
    0,
    files.length,
    ...Array.from({ length: 9 }, (_, i) => ({
      path: "AudioCards/Cards/daily" + i + ".md",
      parent: files[0].parent,
      raw: encode(fresh("daily" + i, sample + i, "译文" + i)),
    })),
  );
  view.dailyDeck = new view.dailyDeck.constructor(app);
  view.current = null;
  await view.go(1, false);
  const progress = () => root.querySelector(".ac-pager small")?.textContent;
  assert.equal(progress(), "1 / 5");
  const today = view.current;
  const ungraded = files.map((f) => f.raw);
  await scope("all");
  assert.equal(progress(), "1 / 9");
  await click("下一张");
  await scope("daily");
  assert.equal(view.current, today);
  assert.deepEqual(
    files.map((f) => f.raw),
    ungraded,
  );
  assert.equal(root.querySelector(".ac-scope small").textContent, "尚未练过");
  const seen = new Set();
  for (let i = 0; i < 5; i++) {
    seen.add(view.current);
    assert.equal(root.querySelector(".ac-daily-progress").value, i);
    const id = view.current;
    if (i === 0) {
      dictate("I answered without grading.");
      await click("下一张");
      assert.equal(getCard(id).attempts.express.count, 1);
      assert.equal(getCard(id).practice, undefined);
      assert.equal(getCard(id).history.length, 0);
    } else if (i === 1) {
      await click("AI 造句");
      dictate("Just a sentence.");
      await click("再练一句");
      dictate("Another sentence.");
      await click("上一张");
      assert.equal(getCard(id).attempts.sentence.count, 2);
      assert.equal(getCard(id).history.length, 0);
    } else if (i === 2) {
      dictate("Only count once.");
      failWrite = true;
      await click("流畅表达");
      assert.equal(view.current, id);
      assert.equal(getCard(id).attempts, undefined);
      failWrite = false;
      await click("流畅表达", true);
      assert.equal(getCard(id).history.length, 1);
      assert.equal(getCard(id).attempts.express.count, 1);
    } else {
      await click("流畅表达");
      assert.equal(getCard(id).attempts, undefined);
    }
  }
  assert.equal(seen.size, 5);
  assert.ok(
    root.querySelector(".ac-day-end").textContent.includes("今日精选已完成"),
  );
  assert.equal(root.querySelector(".rating"), null);
  await click("练习全部卡片");
  assert.match(progress(), /\/ 9$/);
  await scope("daily");
  assert.ok(root.querySelector(".ac-day-end"));
  await click("管理");
  assert.ok(root.textContent.includes("练习 2 次"));
  await click(sample + "0");
  assert.ok(root.querySelector(".ac-stats").textContent.includes("口述 1 次"));
  view.edit = null;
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
  // 多次操作连在一起，写入慢于切题或关闭时也不丢次数。
  files[0].raw = encode(fresh("blank", sample, "译文"));
  view.dailyDeck = new view.dailyDeck.constructor(app);
  await view.go(1, false);
  const processNote = app.vault.process;
  let unblock;
  const waiting = new Promise((resolve) => {
    unblock = resolve;
  });
  app.vault.process = async (file, fn) => {
    await waiting;
    return processNote(file, fn);
  };
  dictate("A first attempt.");
  await click("对照答案");
  await click("清空");
  dictate("A second attempt.");
  const closing = view.onClose();
  unblock();
  await closing;
  assert.equal(getCard("blank").attempts.express.count, 2);
  assert.equal(getCard("blank").history.length, 0);
  assert.ok(!files[0].raw.includes("attempt."));
  assert.equal(playing, 0);
  console.log("UI checks passed");
}
run().catch((e) => {
  clearTimeout(view?.timer);
  console.error(errors, e);
  process.exitCode = 1;
});
