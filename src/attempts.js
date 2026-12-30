// 练习次数与自评排程分开。只存按类型累计的次数和最近完成时间。
function read(card, kind) {
  const entry = card.attempts?.[kind];
  const count = entry?.count;
  return Number.isSafeInteger(count) && count > 0
    ? { count, last: +new Date(entry.lastAt) || 0 }
    : { count: 0, last: 0 };
}

function activity(card, mode) {
  const base = read(card, mode);
  if (mode !== "express") return base;
  const sentence = read(card, "sentence");
  return {
    count: base.count + sentence.count,
    last: Math.max(base.last, sentence.last),
    spoken: base.count,
    sentences: sentence.count,
  };
}

function addAttempt(card, kind, time) {
  const { count } = read(card, kind);
  return {
    ...card,
    attempts: {
      ...card.attempts,
      [kind]: { count: count + 1, lastAt: time.toISOString() },
    },
  };
}

module.exports = { activity, addAttempt };
