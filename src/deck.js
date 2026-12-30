// 主动表达每轮遍历所有可练卡。顺序在本轮内固定，方便来回对照。
const { activity } = require("./attempts");
function order(cards, now) {
  const ranked = cards.map((c) => {
    const schedule = c.practice?.express;
    const history = c.history.filter((entry) => entry.mode === "express");
    const last = history.at(-1);
    const practice = activity(c, "express");
    return {
      id: c.id,
      due: schedule?.reps && schedule.due <= now ? 0 : 1,
      difficulty: last?.rating ?? 2,
      count: practice.count,
      practiced: practice.last,
      reps: Math.max(schedule?.reps || 0, history.length),
      date: +schedule?.due || 0,
    };
  });
  ranked.sort(
    (a, b) =>
      a.due - b.due ||
      a.difficulty - b.difficulty ||
      a.count - b.count ||
      a.practiced - b.practiced ||
      a.reps - b.reps ||
      a.date - b.date,
  );
  return ranked.map((item) => item.id);
}

class ExpressionDeck {
  rounds = [];
  round = 0;
  index = 0;
  show(cards, step = 0, now = Date.now(), startId) {
    const eligible = cards.filter((c) => !c.paused && c.zh?.trim());
    const byId = new Map(eligible.map((c) => [c.id, c]));
    let ids = this.rounds[this.round];
    // 增删、暂停和补译都会改变卡池。尽量保留正在练的那张。
    if (!ids || ids.length !== byId.size || ids.some((id) => !byId.has(id))) {
      const current = ids?.[this.index];
      ids = order(eligible, now);
      if (!this.rounds.length && ids.includes(startId)) {
        ids.splice(ids.indexOf(startId), 1);
        ids.unshift(startId);
      }
      this.rounds = [ids];
      this.round = 0;
      this.index = Math.max(0, ids.indexOf(current));
    }
    if (ids.length && step) {
      this.index += step;
      if (this.index < 0) {
        if (this.round === 0) {
          this.rounds.unshift(ids);
          if (this.rounds.length > 3) this.rounds.pop();
        } else this.round--;
        this.index = ids.length - 1;
      } else if (this.index >= ids.length) {
        // 跨轮回看后再前进，回到原位置。只在首次进入下一轮时重新排序。
        if (!this.rounds[this.round + 1]) {
          const next = order(eligible, now);
          if (next.length > 1 && next[0] === ids.at(-1))
            [next[0], next[1]] = [next[1], next[0]];
          this.rounds.push(next);
          if (this.rounds.length > 3) {
            this.rounds.shift();
            this.round--;
          }
        }
        this.round++;
        this.index = 0;
      }
    }
    return {
      card: byId.get(this.rounds[this.round][this.index]),
      total: ids.length,
      position: this.index + 1,
    };
  }
}
module.exports = { ExpressionDeck };
