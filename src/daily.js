// 每台设备按本地日期保留今日名单。练习、自评和复习时间始终从卡片读取。
const { activity } = require("./attempts");
const storageKey = "audio-cards:daily-expression";
const dayMs = 86400000;
const sizes = [3, 5, 8, 10];
const defaultSize = 5;

function describe(card, now) {
  const schedule = card.practice?.express;
  const history = card.history.filter((e) => e.mode === "express");
  const recent = history.slice(-3).reverse();
  const practice = activity(card, "express");
  const last = Math.max(
    practice.last,
    +new Date(recent[0]?.time) || 0,
    +new Date(schedule?.last_review) || 0,
  );
  const reps = Math.max(schedule?.reps || 0, history.length);
  const due = schedule?.reps ? +new Date(schedule.due) : 0;
  // 难度按最近三次表达自评加权。逾期越久优先级越高，避免老卡长期排不上。
  const difficulty = recent.reduce(
    (sum, e, i) => sum + (3 - e.rating) * [3, 1.5, 0.5][i],
    0,
  );
  const overdue = due ? Math.max(0, now - due) / dayMs : 0;
  const idle = last ? Math.min(3, Math.max(0, now - last) / (7 * dayMs)) : 0;
  const priority =
    overdue + difficulty + idle + 4 / (1 + practice.count) + 1 / (1 + reps);
  const reason = !reps
    ? practice.count
      ? "尚未自评"
      : "尚未练过"
    : recent[0]?.rating === 1
      ? "上次没说出"
      : recent[0]?.rating === 2
        ? "上次有点卡顿"
        : last && now - last >= 7 * dayMs
          ? "较久未练"
          : practice.count < 3 && reps < 3
            ? "练习较少"
            : "已到期";
  return {
    card,
    id: card.id,
    last,
    reps,
    count: practice.count,
    due,
    priority,
    reason,
  };
}

function choose(pool, count, offered, startId) {
  if (count <= 0) return [];
  const byOffer = (a, b) => (offered.get(a.id) || 0) - (offered.get(b.id) || 0);
  const due = pool
    .filter((c) => c.reps)
    .sort(
      (a, b) => b.priority - a.priority || a.last - b.last || byOffer(a, b),
    );
  const fresh = pool
    .filter((c) => !c.reps)
    .sort((a, b) => a.count - b.count || a.last - b.last || byOffer(a, b));
  // 到期卡优先，给没练过的表达留一个位置。刚听过的句子只在符合筛选时优先。
  const reserve = fresh.length && count > 1 ? 1 : 0;
  const selected = due.slice(0, count - reserve);
  const first = fresh.findIndex((c) => c.id === startId);
  if (first > 0 && fresh[first].count === fresh[0].count)
    fresh.unshift(...fresh.splice(first, 1));
  selected.push(...fresh.slice(0, count - selected.length));
  return selected.map((c) => c.id);
}

class DailyExpressionDeck {
  constructor(app) {
    this.app = app;
  }
  read() {
    try {
      return this.app.loadLocalStorage?.(storageKey) ?? this.saved;
    } catch {
      return this.saved;
    }
  }
  save(state) {
    this.saved = state;
    try {
      this.app.saveLocalStorage?.(storageKey, state);
    } catch {
      // 在无法使用设备存储时，当前视图仍维持同一批题。
    }
  }
  show(cards, step = 0, now = Date.now(), startId, limit = defaultSize) {
    const today = new Date(now).setHours(0, 0, 0, 0);
    if (!sizes.includes(limit)) limit = defaultSize;
    const pool = cards
      .filter((c) => !c.paused && c.zh?.trim())
      .map((c) => describe(c, now));
    const byId = new Map(pool.map((c) => [c.id, c]));
    const saved = this.read();
    const same = saved?.day === today && Array.isArray(saved.ids);
    let ids = same ? saved.ids.filter((id) => byId.has(id)) : [];
    if (ids.length > limit) {
      // 调低每日上限也不能丢掉已完成的练习，或额外再安排一批。
      const done = ids.filter((id) => byId.get(id).last >= today);
      const left = ids.filter((id) => byId.get(id).last < today);
      ids = done.concat(left.slice(0, Math.max(0, limit - done.length)));
    }
    const offered = new Map(
      Array.isArray(saved?.offered)
        ? saved.offered.filter(
            (entry) => Array.isArray(entry) && byId.has(entry[0]),
          )
        : [],
    );
    // 已练或已自评的卡仍占用今日名额。即使下次到期在今天，也不会再挤进本轮。
    const freshStart = !same || !saved.ids.length;
    const candidates = pool.filter(
      (c) => c.last < today && c.due <= now && !ids.includes(c.id),
    );
    const slots =
      freshStart || saved.limit !== limit
        ? limit
        : Math.min(saved.ids.length, limit);
    const initial = !saved || (same && freshStart) ? startId : null;
    const picks = choose(candidates, slots - ids.length, offered, initial);
    for (const id of picks) {
      ids.push(id);
      offered.set(id, today);
    }
    const pending = ids.filter((id) => byId.get(id).last < today);
    const current = freshStart ? initial : saved.cursor;
    let index = pending.indexOf(current);
    if (index < 0) {
      // 刚练过当前卡时，按翻页方向取相邻待练卡，避免再多跳一张。
      const previous = step < 0 && ids.includes(current);
      const following = previous
        ? ids
            .slice(0, ids.indexOf(current))
            .reverse()
            .find((id) => pending.includes(id))
        : ids
            .slice(ids.indexOf(current) + 1)
            .find((id) => pending.includes(id));
      index = following
        ? pending.indexOf(following)
        : previous && pending.length
          ? pending.length - 1
          : 0;
    } else if (step && same) {
      index = (index + step + pending.length) % pending.length;
    }
    const cursor = pending[index] ?? null;
    if (
      !same ||
      saved.limit !== limit ||
      saved.cursor !== cursor ||
      saved.ids.length !== ids.length ||
      picks.length
    )
      this.save({ day: today, limit, ids, cursor, offered: [...offered] });
    const currentEntry = byId.get(cursor);
    return {
      card: currentEntry?.card,
      reason: currentEntry?.reason,
      total: pending.length,
      position: pending.length ? index + 1 : 0,
      completed: ids.length - pending.length,
      size: ids.length,
      eligible: pool.length,
      nextDue: !ids.length
        ? pool.reduce(
            (next, c) =>
              c.last < today && c.due > now ? Math.min(next, c.due) : next,
            Infinity,
          )
        : Infinity,
    };
  }
}
module.exports = { DailyExpressionDeck, defaultSize, sizes };
