const { fsrs, createEmptyCard } = require("ts-fsrs");
// 打开随机间隔，避免同日创建的卡片永远在同一天到期。
const scheduler = fsrs({ request_retention: 0.9, enable_fuzz: true });
// 听力记忆稳定度达到该天数后，主动表达才会排入新卡；0 表示不锁定。
const unlockDays = 7;
// frontmatter 只保留最近的评分记录，排程本身只依赖 fsrs 字段。
const historyLimit = 20;
const roles = {
  Guy: "男声",
  Andrew: "男声",
  Brian: "男声",
  Christopher: "男声",
  Eric: "男声",
  Roger: "男声",
  Steffan: "男声",
  Jenny: "女声",
  Aria: "女声",
  Ava: "女声",
  Emma: "女声",
  Michelle: "女声",
  Ana: "童声",
};
const voiceLabels = Object.fromEntries(
  Object.entries(roles).map(([name, label]) => [
    "en-US-" + name + "Neural",
    name + " · " + label,
  ]),
);
const voices = Object.keys(voiceLabels);
const sample = "Flowers may bloom again, but youth never comes back.";
const audioPath = (id) => "AudioCards/Audio/" + id + ".mp3";
const notePath = (id) => "AudioCards/Cards/" + id + ".md";
function fresh(id, en, zh = "", voice = voices[0], now = new Date()) {
  return {
    id,
    en,
    zh,
    voice,
    version: 2,
    paused: false,
    fsrs: createEmptyCard(now),
    history: [],
  };
}
function encode(c) {
  const meta = Object.entries(c)
    .map(([k, v]) => k + ": " + JSON.stringify(v))
    .join("\n");
  const embed = c.version === 1 ? "![[" + audioPath(c.id) + "]]\n\n" : "";
  return "---\n" + meta + "\n---\n\n" + embed + c.en + "\n\n" + c.zh + "\n";
}
function decode(raw, parseYaml) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) throw Error("卡片属性缺失");
  const c = parseYaml(m[1]);
  if (
    ![1, 2].includes(c.version) ||
    !Array.isArray(c.history) ||
    !c.en ||
    !c.fsrs ||
    !Number.isFinite(+new Date(c.fsrs.due))
  )
    throw Error("卡片格式错误");
  for (const schedule of [c.fsrs, c.practice?.retell, c.practice?.express]) {
    if (!schedule) continue;
    for (const key of ["due", "last_review"])
      if (schedule[key]) schedule[key] = new Date(schedule[key]);
  }
  return c;
}
// fsrs 用于听力辨识，practice.express 用于主动表达；旧复述记录保留。
function scheduleFor(c, mode) {
  return mode === "listen" ? c.fsrs : c.practice?.[mode];
}
// 已开始表达练习的卡片不再回锁，避免听力遗忘后打断表达进度。
function unlocked(c, unlock = unlockDays) {
  return (
    !(unlock > 0) ||
    !!c.practice?.express?.reps ||
    (!!c.fsrs?.reps && (c.fsrs.stability || 0) >= unlock)
  );
}
function state(c, now = Date.now(), mode = "listen", unlock = unlockDays) {
  const schedule = scheduleFor(c, mode);
  return c.paused
    ? "已暂停"
    : mode === "express" && !c.zh?.trim()
      ? "待翻译"
      : mode === "express" && !unlocked(c, unlock)
        ? "未解锁"
        : !schedule?.reps
          ? "新卡"
          : schedule.due <= now
            ? "到期"
            : "待复习";
}
function queue(
  cards,
  skip,
  now = Date.now(),
  mode = "listen",
  unlock = unlockDays,
) {
  const rank = (c) => {
    const schedule = scheduleFor(c, mode);
    return schedule?.reps ? +schedule.due : Infinity;
  };
  return cards
    .filter(
      (c) =>
        !skip.has(c.id) &&
        ["到期", "新卡"].includes(state(c, now, mode, unlock)),
    )
    .sort((a, b) => rank(a) - rank(b));
}
function preview(c, eventId, now = new Date(), mode = "listen") {
  const options = scheduler.repeat(
    scheduleFor(c, mode) || createEmptyCard(now),
    now,
  );
  return [1, 2, 3].map((rating) => {
    const { card } = options[rating];
    const event = { eventId, time: now, mode, rating };
    const schedule =
      mode === "listen"
        ? { fsrs: card }
        : { practice: { ...c.practice, [mode]: card } };
    return {
      interval: Math.round((card.due - now) / 60000),
      next: {
        ...c,
        ...schedule,
        history: [...c.history.map(compact), event].slice(-historyLimit),
      },
    };
  });
}
// 旧版记录带完整 FSRS 日志，写回时只留时间、模式和评分。
function compact({ eventId, time, mode, rating }) {
  const event = { eventId, time, mode, rating };
  if (mode === undefined) delete event.mode;
  return event;
}
// 单词级对照：忽略大小写和首尾标点，按最长公共子序列对齐。
const wordKey = (w) =>
  w
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, "")
    .replace(/^'+|'+$/g, "");
function diffWords(reference, attempt) {
  const split = (s) =>
    String(s)
      .split(/\s+/)
      .filter(Boolean)
      .map((text) => ({ text, key: wordKey(text) }));
  const ref = split(reference),
    got = split(attempt);
  const a = ref.filter((t) => t.key),
    b = got.filter((t) => t.key);
  const n = a.length,
    m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[i][j] =
        a[i].key === b[j].key
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[i].key === b[j].key) {
      a[i++].status = "ok";
      b[j++].status = "ok";
    } else if (j < m && (i >= n || table[i][j + 1] >= table[i + 1][j]))
      b[j++].status = "extra";
    else a[i++].status = "missing";
  }
  const matched = table[0]?.[0] || 0;
  const score = n + m ? (2 * matched) / (n + m) : 0;
  return {
    reference: ref.map((t) => ({ text: t.text, status: t.status || "punct" })),
    attempt: got.map((t) => ({ text: t.text, status: t.status || "punct" })),
    matched,
    total: n,
    score,
  };
}
function commit(raw, previous, next, before) {
  let value = encode(next);
  if (before) {
    const divider = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/;
    const oldBody = previous.replace(divider, "").replaceAll("\r\n", "\n");
    const generated = encode(before).replace(divider, "").trimEnd();
    if (
      next.en === before.en &&
      next.zh === before.zh &&
      next.version === before.version
    ) {
      value = value.match(divider)[0] + oldBody;
    } else {
      if (!oldBody.startsWith(generated))
        throw Error("正文已手动修改，请先核对原笔记");
      value = value.trimEnd() + oldBody.slice(generated.length);
    }
  }
  if (raw === value) return raw;
  if (raw !== previous) throw Error("笔记已变更，请重新打开卡片");
  return value;
}
module.exports = {
  voiceLabels,
  voices,
  sample,
  audioPath,
  notePath,
  fresh,
  encode,
  decode,
  state,
  scheduleFor,
  unlockDays,
  historyLimit,
  unlocked,
  diffWords,
  queue,
  preview,
  commit,
};
