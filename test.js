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
test("听力稳定后才解锁主动表达，已开始的表达不回锁", () => {
  let c = { ...cards[0], zh: "译文" };
  const skip = new Set();
  assert.equal(state(c, now, "express"), "未解锁");
  assert.equal(queue([c], skip, now, "express").length, 0);
  assert.equal(queue([c], skip, now, "express", 0).length, 1);
  let t = now;
  while (!(c.fsrs.stability >= 7)) {
    c = good(c, t);
    t = c.fsrs.due;
  }
  assert.equal(state(c, t, "express"), "新卡");
  assert.equal(queue([c], skip, t, "express").length, 1);
  assert.equal(state(c, t, "express", 30), "未解锁");
  const spoken = preview(c, "x", t, "express")[0].next;
  const forgot = { ...spoken, fsrs: { ...spoken.fsrs, stability: 1 } };
  assert.notEqual(state(forgot, t, "express"), "未解锁");
  assert.equal(state({ ...c, zh: "" }, t, "express"), "待翻译");
});
test("历史只保留最近记录且不写入完整日志", () => {
  let c = cards[1];
  c = { ...c, history: [{ cardId: c.id, eventId: "old", time: now, rating: 3, log: { x: 1 } }] };
  let t = now;
  for (let i = 0; i < historyLimit + 5; i++) {
    c = preview(c, "e" + i, t)[i % 3].next;
    t = new Date(+c.fsrs.due + 1000);
  }
  assert.equal(c.history.length, historyLimit);
  assert.equal(c.history.at(-1).eventId, "e" + (historyLimit + 4));
  for (const event of c.history) {
    assert.deepEqual(Object.keys(event).sort(), ["eventId", "mode", "rating", "time"]);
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
  const exact = diffWords(ref, "flowers may bloom again but youth never comes back");
  assert.equal(exact.matched, 9);
  assert.ok(exact.reference.every((t) => t.status === "ok"));
  const partial = diffWords(ref, "flower may bloom again but you never come back");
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
    return { path: "AudioCards/Cards/" + id + ".md", parent, raw, stat: { mtime: t, size: raw.length } };
  };
  const files = Array.from({ length: 1000 }, (_, i) => make("c" + i, 1));
  files.push({ ...make("bad", 1), raw: "坏笔记" });
  files.push({ ...make("other", 1), parent: { path: "Other" } });
  const vault = { getMarkdownFiles: () => files, cachedRead: async (f) => f.raw };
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
  assert.equal(queue([enOnly], skip, now, "express", 0).length, 0);
  const old = preview({ ...enOnly, zh: "译文" }, "a", now)[2].next;
  delete old.history[0].mode;
  assert.equal(queue([old], skip, now).length, 0);
  assert.equal(queue([old], skip, now, "express", 0).length, 1);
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
