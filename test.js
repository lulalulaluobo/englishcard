const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  fresh,
  encode,
  decode,
  queue,
  state,
  preview,
  commit,
  sample,
} = require("./core");
const now = new Date("2026-04-07T23:59:30Z");
const cards = Array.from({ length: 5 }, (_, i) =>
  fresh("card" + i, sample, "", "en-US-GuyNeural", now),
);
const parse = (s) =>
  Object.fromEntries(
    s
      .split("\n")
      .map((line) => [
        line.split(":")[0],
        JSON.parse(line.slice(line.indexOf(":") + 1)),
      ]),
  );
test("三档预览、落盘、重启和幂等重试", () => {
  const c = cards[0],
    raw = encode(c) + "\n补充笔记";
  const choices = preview(c, "event", now);
  assert.equal(choices.length, 3);
  choices.forEach(({ interval, next }, i) => {
    const text = commit(raw, raw, next, c);
    assert.ok(text.endsWith("补充笔记"));
    assert.equal(commit(text, raw, next, c), text);
    assert.throws(() => commit(raw + "修改", raw, next, c));
    const back = decode(text, parse);
    assert.deepEqual(back.fsrs, next.fsrs);
    assert.equal(back.history.length, 1);
    assert.equal(back.history[0].rating, i + 1);
    assert.equal(+back.fsrs.due, +now + 60000 * interval);
    assert.equal(
      preview(back, "second", back.fsrs.due)[2].next.history.length,
      2,
    );
  });
  assert.equal(c.history.length, 0);
});
test("五张卡、临时跳过、暂停恢复、同日和跨日到期", () => {
  const skip = new Set(["card1"]);
  for (const t of [now, new Date("2026-04-07T09:00:00Z")]) {
    const c = preview(cards[0], "e", t)[0].next;
    const all = [...cards.slice(1), c];
    assert.equal(queue(all, skip, t).length, 3);
    assert.equal(queue(all, skip, c.fsrs.due)[0], c);
    c.paused = true;
    assert.equal(state(c, c.fsrs.due), "已暂停");
    assert.equal(queue(all, skip, c.fsrs.due).length, 3);
    c.paused = false;
    assert.equal(queue(all, new Set(), c.fsrs.due).length, 5);
  }
});
test("新卡只保存 Markdown，旧卡迁移保留正文、排程和历史", () => {
  const initial = { ...cards[0], version: 1 };
  const old = preview(initial, "first", now)[2].next;
  const raw = encode(old) + "\n手写补充";
  const upgraded = { ...old, version: 2 };
  const updated = commit(raw, raw, upgraded, old);
  assert.ok(!updated.includes(".mp3"));
  assert.ok(updated.endsWith("手写补充"));
  assert.equal(decode(updated, parse).history[0].eventId, "first");
  assert.deepEqual(decode(updated, parse).fsrs, old.fsrs);
  assert.ok(!encode(cards[2]).includes("![["));
  assert.ok(encode(old).includes("![[AudioCards/Audio/"));
});
const { diffWords, historyLimit } = require("./core");
const good = (c, t) => preview(c, "g" + +t, t)[2].next;
const { ExpressionDeck } = require("./src/deck");
const { parseExercises, parseFeedback } = require("./src/exercises");
test("AI 解析接受同义改写，无需强制改句，拒绝缺失反馈和未知判断", () => {
  const feedback = {
    verdict: "意思准确",
    meaning: "已说明改期。",
    grammar: "语法正确。",
    naturalness: "口语自然。",
    revision: "",
  };
  assert.deepEqual(parseFeedback(JSON.stringify(feedback)), feedback);
  assert.equal(
    parseFeedback(JSON.stringify({ ...feedback, tip: "  用词自然。 " })).tip,
    "用词自然。",
  );
  for (const change of [
    { verdict: "100分" },
    { grammar: null },
    { meaning: " " },
    { naturalness: [] },
    { revision: 3 },
  ])
    assert.throws(
      () => parseFeedback(JSON.stringify({ ...feedback, ...change })),
      /解析/,
    );
  assert.throws(() => parseFeedback("空白"), /解析/);
});
test("新卡默认 Emma，有中文就能练，提前自评只更新历史", () => {
  const c = fresh("new", sample, "译文");
  assert.equal(c.voice, "en-US-EmmaNeural");
  assert.equal(cards[0].voice, "en-US-GuyNeural");
  assert.equal(state(c, now, "express"), "新卡");
  assert.equal(state({ ...c, zh: " " }, now, "express"), "待翻译");
  const spoken = preview(c, "first", now, "express")[2].next;
  const extra = preview(spoken, "extra", new Date(+now + 1000), "express")[0]
    .next;
  assert.deepEqual(extra.practice, spoken.practice);
  assert.deepEqual(extra.fsrs, c.fsrs);
  assert.deepEqual(
    extra.history.map((e) => e.rating),
    [3, 1],
  );
});
test("循环覆盖未到期卡，按到期、困难程度和次数排序，翻回时保留顺序", () => {
  const pool = cards.map((c) => ({ ...c, zh: "中文" }));
  const score = (c, rating) => preview(c, "a", now, "express")[rating - 1].next;
  const due = score(pool[0], 3);
  due.practice.express.due = now;
  const hard = score(pool[1], 1);
  const easy = score(pool[2], 3);
  const stuck = score(pool[4], 2);
  const paused = { ...cards[0], id: "paused", zh: "暂停", paused: true };
  const list = [
    easy,
    stuck,
    pool[3],
    hard,
    due,
    paused,
    { ...cards[0], id: "missing" },
  ];
  const deck = new ExpressionDeck();
  const turn = (step) => deck.show(list, step, now).card;
  assert.equal(turn(0), due);
  assert.equal(turn(-1), easy);
  assert.equal(turn(1), due);
  assert.equal(turn(1), hard);
  assert.equal(turn(1), pool[3]);
  assert.equal(turn(1), stuck);
  assert.equal(turn(1), easy);
  list[0] = score(easy, 1);
  assert.equal(turn(1), due);
  assert.equal(turn(-1), list[0]);
  assert.equal(turn(1), due);
  assert.equal(turn(1), hard);
  assert.equal(turn(1), list[0]);
  assert.equal(deck.show([paused], 1, now).total, 0);
  for (const step of [0, 1, -1, 1, 1, 1, -1])
    assert.equal(deck.show([easy], step, now).card, easy);
  assert.equal(deck.show([hard], 0, now).card, hard);
});
test("跨轮不连出同一张，已听原句可以优先练", () => {
  const [a, b] = cards.map((c) => ({ ...c, zh: "中文" }));
  const deck = new ExpressionDeck();
  assert.equal(deck.show([a, b], 0, now, b.id).card, b);
  assert.equal(deck.show([a, b], 1, now).card, a);
  for (let i = 0; i < 5; i++) {
    assert.equal(deck.show([a, b], 1, now).card, b);
    assert.equal(deck.show([a, b], 1, now).card, a);
  }
});
const { DailyExpressionDeck } = require("./src/daily");
const { addAttempt, activity } = require("./src/attempts");
const noon = +new Date(2026, 3, 10, 12);
const day = 86400000;
const poolOf = (n) =>
  Array.from({ length: n }, (_, i) =>
    fresh("d" + i, sample + i, "中文", undefined, new Date(noon - day)),
  );
function spokenCard(id, rating, reps = 5, daysAgo = 2, deadline = noon) {
  const time = new Date(noon - daysAgo * day);
  return {
    ...fresh(id, sample, "中文", undefined, time),
    history: [{ mode: "express", time, rating }],
    practice: { express: { reps, last_review: time, due: new Date(deadline) } },
  };
}
test("精选使用独立的表达评分，困难、低频和久未练的卡优先，留一张新卡", () => {
  const pool = [
    spokenCard("often", 3, 14),
    spokenCard("rare", 3, 1),
    spokenCard("older", 3, 14, 25),
    spokenCard("stuck", 2),
    spokenCard("hard", 1),
    spokenCard("future", 1, 1, 5, noon + 1000),
    { ...spokenCard("paused", 1), paused: true },
    { ...spokenCard("blank", 1), zh: "  " },
    ...poolOf(3),
  ];
  pool[0].history.push({ mode: "listen", rating: 1, time: new Date(noon) });
  const deck = new DailyExpressionDeck({});
  const result = Array.from({ length: 5 }, (_, i) =>
    deck.show(pool, i ? 1 : 0, noon),
  );
  assert.deepEqual(
    result.map((x) => x.card.id),
    ["hard", "stuck", "older", "rare", "d0"],
  );
  assert.equal(result[0].reason, "上次没说出");
  assert.equal(result[0].eligible, 9);
  assert.equal(deck.show(pool, 1, noon).position, 1);
  assert.equal(deck.show(pool, -1, noon).position, 5);
});
test("同日重开恢复名单和位置，评完不补位，跨过本地午夜才开始新一轮", () => {
  const pool = poolOf(12);
  const store = new Map();
  const app = {
    loadLocalStorage: (k) => store.get(k),
    saveLocalStorage: (k, v) => store.set(k, structuredClone(v)),
  };
  const deck = new DailyExpressionDeck(app);
  const turn = (step = 0) => deck.show(pool, step, noon, "d8", 3);
  assert.equal(turn().card.id, "d8");
  const second = turn(1).card;
  assert.equal(
    new DailyExpressionDeck(app).show([...pool].reverse(), 0, noon, "d7", 3)
      .card,
    second,
  );
  const selected = new Set();
  for (let i = 0; i < 3; i++) {
    const c = turn().card;
    selected.add(c.id);
    pool[pool.indexOf(c)] = preview(
      c,
      "score" + i,
      new Date(noon),
      "express",
    )[0].next;
    const result = turn(1);
    assert.deepEqual(
      [result.completed, result.total, result.size],
      [i + 1, 2 - i, 3],
    );
  }
  assert.equal(selected.size, 3);
  const before = new DailyExpressionDeck(app).show(
    pool,
    0,
    +new Date(2026, 3, 10, 23, 59),
    null,
    3,
  );
  assert.equal(before.card, undefined);
  assert.equal(before.completed, 3);
  const after = deck.show(pool, 0, +new Date(2026, 3, 11, 0, 0), null, 3);
  assert.ok(selected.has(after.card.id));
  assert.equal(after.completed, 0);
  assert.equal(after.total, 3);
});
test("只翻卡不写入评分，次日优先轮换未练的新句子", () => {
  const pool = poolOf(10);
  const deck = new DailyExpressionDeck({});
  const first = deck.show(pool, 0, noon, null, 100);
  assert.equal(first.size, 5);
  const today = new Set(
    Array.from({ length: 5 }, () => deck.show(pool, 1, noon).card.id),
  );
  const tomorrow = Array.from(
    { length: 5 },
    (_, i) => deck.show(pool, i ? 1 : 0, noon + day, first.card.id).card.id,
  );
  assert.equal(new Set([...today, ...tomorrow]).size, 10);
  assert.ok(pool.every((c) => c.history.length === 0));
});
test("暂停、删除、调整每日数量和补译，已完成的评分仍计入上限", () => {
  const pool = poolOf(12);
  const deck = new DailyExpressionDeck({});
  const turn = (limit = 5, step = 0) =>
    deck.show(pool, step, noon, undefined, limit);
  turn().card.paused = true;
  pool.splice(1, 1);
  assert.equal(turn().total, 5);
  assert.equal(turn(8).size, 8);
  assert.equal(turn(10).size, 10);
  const c = turn(10, -1).card;
  pool[pool.indexOf(c)] = preview(
    c,
    "rated",
    new Date(noon),
    "express",
  )[2].next;
  assert.equal(turn(3).total, 2);
  assert.equal(turn(3).completed, 1);
  assert.equal(turn(5).total, 4);
  const later = spokenCard("later", 3, 8, 3, noon + 1000);
  const empty = new DailyExpressionDeck({});
  assert.equal(empty.show([later], 0, noon).nextDue, noon + 1000);
  assert.equal(empty.show([later], 0, noon + 1000).card, later);
  assert.equal(empty.show([{ ...later, zh: "" }], 0, noon).eligible, 0);
  assert.equal(empty.show([later], 0, noon + 1000).size, 1);
});
test("新旧卡独立累计听写、口述与造句，保留正文、历史和两套排程", () => {
  const when = new Date(noon);
  const rated = preview(poolOf(1)[0], "rating", when, "express")[2].next;
  for (const version of [1, 2]) {
    const card = { ...rated, version };
    assert.equal(activity(card, "express").count, 0);
    const raw = encode(card) + "\n附加笔记";
    let practiced = addAttempt(card, "listen", when);
    practiced = addAttempt(practiced, "sentence", when);
    for (let i = 1; i <= 25; i++)
      practiced = addAttempt(practiced, "express", new Date(noon + i));
    const saved = commit(raw, raw, practiced, card);
    assert.equal(
      saved.slice(saved.indexOf("\n---\n")),
      raw.slice(raw.indexOf("\n---\n")),
    );
    const read = decode(saved, parse);
    assert.deepEqual(activity(read, "listen"), { count: 1, last: noon });
    assert.deepEqual(activity(read, "express"), {
      spoken: 25,
      sentences: 1,
      count: 26,
      last: noon + 25,
    });
    const { attempts, ...unchanged } = read;
    assert.deepEqual(unchanged, decode(raw, parse));
    const extra = preview(read, "more", new Date(noon + 30), "express")[0].next;
    assert.deepEqual(extra.attempts, read.attempts);
    assert.equal(extra.history.length, 2);
    assert.equal(card.attempts, undefined);
  }
});
test("主动表达练过就算当天完成，听写不抵扣。次日按实际练习次数和最近时间选题", () => {
  const [a, b, c, d, e] = poolOf(5);
  const practice = (card, ago, kind = "sentence") =>
    addAttempt(card, kind, new Date(noon - day * ago));
  const pool = [
    practice(practice(a, 8), 7),
    practice(b, 2),
    practice(c, 5, "express"),
    practice(d, 0, "listen"),
    practice(e, 0),
  ];
  const deck = new DailyExpressionDeck({});
  const turn = (step = 0) => deck.show(pool, step, noon, null, 3);
  assert.equal(turn().card.id, d.id);
  assert.equal(turn(1).card.id, c.id);
  assert.equal(turn(1).card.id, b.id);
  pool[1] = practice(pool[1], 0);
  assert.equal(turn(-1).card.id, c.id);
  assert.equal(turn().completed, 1);
  pool[2] = practice(pool[2], 0, "express");
  pool[3] = practice(pool[3], 0, "express");
  assert.equal(turn().total, 0);
  assert.equal(turn().completed, 3);
  const tomorrow = deck.show(pool, 0, noon + day, null, 3);
  assert.equal(tomorrow.total, 3);
  assert.equal(tomorrow.completed, 0);
  assert.equal(tomorrow.reason, "尚未自评");
  // d、e 次数和时间相同，e 昨天没有入选，优先轮到它。
  assert.equal(tomorrow.card.id, e.id);
});
test("到期和自评相同的表达优先安排实际练习次数更少的卡", () => {
  const low = spokenCard("low", 2);
  const high = addAttempt(
    spokenCard("high", 2),
    "sentence",
    new Date(noon - 3 * day),
  );
  assert.equal(
    new DailyExpressionDeck({}).show([high, low], 0, noon).card,
    low,
  );
  assert.equal(new ExpressionDeck().show([high, low], 0, noon).card, low);
});
test("AI 造句拒绝缺少参考、重复原句、跨批重复场景与异常字段", () => {
  const raw = {
    pattern: "may … but …",
    meaning: "表达转折",
    keyword: "but（但是）",
    items: ["工作", "家庭", "旅行"].map((scene, i) => ({
      scene,
      zh: scene + "可以推迟。",
      en: "It may take " + i + " days.",
      words: ["put off（推迟）"],
    })),
  };
  const parse = (data, avoid) =>
    parseExercises(JSON.stringify(data), sample, avoid);
  const batch = parse(raw);
  assert.equal(batch.items.length, 3);
  assert.throws(() => parse(raw, batch.scenes));
  for (const en of [null, "", sample, raw.items[1].en, {}])
    assert.throws(() =>
      parse({
        ...raw,
        items: [{ ...raw.items[0], en }, ...raw.items.slice(1)],
      }),
    );
  assert.throws(() => parseExercises("not json", sample));
});
test("造句提示只取本题参考句的完整用词，不强行凑词或泄露答案", () => {
  const data = {
    pattern: "Is it possible to …?",
    meaning: "礼貌询问",
    keyword: "reschedule（改期）",
    items: [
      {
        scene: "预约看牙医",
        zh: "我想把明天的洗牙预约改个时间。",
        en: "I'm just calling about my dental appointment. Is it possible to reschedule it for next week?",
        words: [
          "toothache（牙痛）",
          "dental appointment（牙科预约）",
          "Dental Appointment（看牙预约）",
          "schedule（安排）",
          "NEXT WEEK (下周)",
        ],
      },
      {
        scene: "工作",
        zh: "会议能改天吗？",
        en: "Could we move the meeting?",
        words: [
          "move meeting（调整会议）",
          "Could we move the meeting（会议能改天吗）",
          "toothache（牙痛）",
          null,
        ],
      },
      {
        scene: "旅行",
        zh: "我的航班不能改签。",
        en: "I can’t change my flight.",
        words: ["can't change（不能更改）"],
      },
    ],
  };
  const parse = () => parseExercises(JSON.stringify(data), sample).items;
  const [dental, work, travel] = parse();
  assert.deepEqual(dental.words, [
    "dental appointment（牙科预约）",
    "NEXT WEEK (下周)",
  ]);
  assert.deepEqual(work.words, ["move"]);
  assert.deepEqual(travel.words, ["can't change（不能更改）"]);
  delete data.items[0].words;
  data.items[1].words = [];
  assert.deepEqual(
    parse().map((item) => item.words.length),
    [1, 1, 1],
  );
});
test("社区投诉题提示参考句里的新词，漏词时从答案提取，短答案不泄露", () => {
  const original = "This thing came up at work. I have to take care of it.";
  const data = {
    pattern: "… came up.",
    meaning: "临时发生",
    keyword: "come up（发生）",
    items: [
      {
        scene: "社区事务",
        zh: "楼里有个投诉冒出来了，我得去处理一下。",
        en: "A complaint came up in my building, and I have to take care of it.",
        words: ["complaints（投诉）", "toothache（牙痛）", "complaint（投诉）"],
      },
      {
        scene: "旅行",
        zh: "伦敦有件事要处理。",
        en: "Something came up in London.",
        words: [],
      },
      {
        scene: "确认",
        zh: "当然。",
        en: "Absolutely!",
        words: ["Absolutely（当然）"],
      },
    ],
  };
  const hints = () =>
    parseExercises(JSON.stringify(data), original).items.map(
      (item) => item.words,
    );
  assert.deepEqual(hints(), [["complaint（投诉）"], ["London"], []]);
  data.items[0].words = ["complaints（投诉）", "toothache（牙痛）"];
  assert.deepEqual(hints()[0], ["complaint"]);
  delete data.items[0].words;
  assert.deepEqual(hints()[0], ["complaint"]);
});
test("历史只保留最近记录且不写入完整日志", () => {
  let c = cards[1];
  c = {
    ...c,
    history: [
      { cardId: c.id, eventId: "old", time: now, rating: 3, log: { x: 1 } },
    ],
  };
  let t = now;
  for (let i = 0; i < historyLimit + 5; i++) {
    c = preview(c, "e" + i, t)[i % 3].next;
    t = new Date(+c.fsrs.due + 1000);
  }
  assert.equal(c.history.length, historyLimit);
  assert.equal(c.history.at(-1).eventId, "e" + (historyLimit + 4));
  for (const event of c.history) {
    assert.deepEqual(Object.keys(event).sort(), [
      "eventId",
      "mode",
      "rating",
      "time",
    ]);
  }
  const saved = decode(encode(c), parse);
  assert.equal(saved.history.length, historyLimit);
});
test("随机间隔让同日卡片分散到期", () => {
  const days = new Set();
  for (let i = 0; i < 12; i++) {
    let c = cards[2],
      t = new Date(+now + i * 37000);
    for (let k = 0; k < 4; k++) {
      c = good(c, t);
      t = c.fsrs.due;
    }
    days.add(c.fsrs.scheduled_days);
  }
  assert.ok(days.size > 1, "应出现不同间隔：" + [...days]);
});
test("听写单词级对照", () => {
  const ref = "Flowers may bloom again, but youth never comes back.";
  const exact = diffWords(
    ref,
    "flowers may bloom again but youth never comes back",
  );
  assert.equal(exact.matched, 9);
  assert.ok(exact.reference.every((t) => t.status === "ok"));
  const partial = diffWords(
    ref,
    "flower may bloom again but you never come back",
  );
  assert.deepEqual(
    partial.reference.filter((t) => t.status === "missing").map((t) => t.text),
    ["Flowers", "youth", "comes"],
  );
  assert.deepEqual(
    partial.attempt.filter((t) => t.status === "extra").map((t) => t.text),
    ["flower", "you", "come"],
  );
  assert.equal(diffWords("I’m here — now.", "i'm here now").score, 1);
  assert.equal(diffWords(ref, "").matched, 0);
});
test("卡片库增量读取：只重读变化的笔记", async () => {
  const { CardStore } = require("./src/store");
  const parent = { path: "AudioCards/Cards" };
  const make = (id, t) => {
    const raw = encode(fresh(id, sample, "", "en-US-GuyNeural", now));
    return {
      path: "AudioCards/Cards/" + id + ".md",
      parent,
      raw,
      stat: { mtime: t, size: raw.length },
    };
  };
  const files = Array.from({ length: 1000 }, (_, i) => make("c" + i, 1));
  files.push({ ...make("bad", 1), raw: "坏笔记" });
  files.push({ ...make("other", 1), parent: { path: "Other" } });
  const vault = {
    getMarkdownFiles: () => files,
    cachedRead: async (f) => f.raw,
  };
  const store = new CardStore(vault, parse);
  let { records, bad } = await store.load();
  assert.equal(records.length, 1000);
  assert.equal(bad, 1);
  assert.equal(store.reads, 1001);
  const first = records[5];
  ({ records, bad } = await store.load());
  assert.equal(store.reads, 1001, "未变化时不应重读");
  assert.equal(records[5], first);
  assert.equal(bad, 1);
  const edited = preview(first.c, "e", now)[2].next;
  files[5].raw = encode(edited);
  files[5].stat = { mtime: 2, size: files[5].raw.length };
  ({ records } = await store.load());
  assert.equal(store.reads, 1002);
  assert.equal(records[5].c.fsrs.reps, 1);
  store.invalidate(files[7].path);
  files.splice(9, 1);
  ({ records } = await store.load());
  assert.equal(store.reads, 1003);
  assert.equal(records.length, 999);
  const noStat = { ...make("x", 1) };
  delete noStat.stat;
  files.push(noStat);
  await store.load();
  await store.load();
  assert.equal(store.reads, 1005, "无 stat 的文件每次重读");
});
const { AudioCache, keyFor } = require("./cache");
test("缓存合并并发请求，区分音色和文本，网络失败可重试", async () => {
  const cache = new AudioCache("test");
  const key = keyFor(sample, "voice");
  const audio = new Uint8Array(256);
  audio.set([255, 251]);
  let count = 0;
  const load = async () => {
    count++;
    return audio.buffer;
  };
  assert.equal(key, keyFor(sample + " ", "voice"));
  await Promise.all([cache.get(key, load), cache.get(key, load)]);
  await cache.get(key, load);
  assert.equal(count, 1);
  await cache.get(keyFor(sample, "other"), load);
  await cache.get(keyFor(sample + "!", "voice"), load);
  assert.equal(count, 3);
  await cache.clear();
  await assert.rejects(
    cache.get(key, async () => {
      throw Error("断网");
    }),
  );
  await assert.rejects(cache.get(key, async () => new ArrayBuffer(1)));
  assert.equal(await cache.get(key, load), audio.buffer);
  assert.equal(count, 4);
});
test("拒绝残缺音频与握手失败，不缓存半段文件", async () => {
  const { EdgeTtsProvider, endpoint } = require("./edge");
  const original = global.WebSocket;
  let socket;
  global.WebSocket = class {
    constructor(url) {
      assert.equal(url, endpoint);
      socket = this;
    }
    close() {}
    send() {}
  };
  try {
    const provider = new EdgeTtsProvider();
    const request = provider.synthesize(sample, { voice: "en-US-GuyNeural" });
    socket.onopen();
    socket.onmessage({ data: new Uint8Array([0, 80, 3]).buffer });
    await assert.rejects(request, /帧头/);
    const second = provider.synthesize(sample, { voice: "en-US-GuyNeural" });
    socket.onerror();
    await assert.rejects(second, /无法连接/);
  } finally {
    global.WebSocket = original;
  }
});
test("听力与表达独立排程，兼容旧版复述记录", () => {
  const enOnly = cards[0];
  const skip = new Set();
  assert.equal(queue([enOnly], skip, now, "express").length, 0);
  const old = preview({ ...enOnly, zh: "译文" }, "a", now)[2].next;
  delete old.history[0].mode;
  assert.equal(queue([old], skip, now).length, 0);
  assert.equal(queue([old], skip, now, "express").length, 1);
  const retold = preview(old, "b", now, "retell")[0].next;
  const spoken = preview(retold, "c", now, "express")[2].next;
  const saved = decode(encode(spoken), parse);
  assert.deepEqual(saved.practice, spoken.practice);
  assert.deepEqual(saved.fsrs, old.fsrs);
  assert.equal(saved.history.length, 3);
  assert.equal(
    queue([saved], skip, saved.practice.retell.due, "retell").length,
    1,
  );
  assert.equal(
    queue([saved], skip, saved.practice.retell.due, "express").length,
    0,
  );
  for (const mode of ["listen", "retell", "express"]) {
    assert.equal(
      queue([{ ...saved, paused: true }], skip, now, mode).length,
      0,
    );
  }
  const repeat = preview(saved, "d", saved.practice.express.due, "express")[2]
    .next;
  assert.deepEqual(repeat.practice.retell, retold.practice.retell);
  assert.equal(repeat.practice.express.reps, 2);
  assert.equal(repeat.fsrs.reps, 1);
});
