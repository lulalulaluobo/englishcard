// 卡片视图：生命周期、播放、标签切换与写入；各页面方法由独立模块混入。
const { ExpressionDeck } = require("./deck");
const { DailyExpressionDeck } = require("./daily");
const { addAttempt } = require("./attempts");
const { ItemView, Notice } = require("obsidian");
const { notePath, commit } = require("../core");
const { keyFor } = require("../cache");
const {
  type,
  modes,
  reviewRates,
  draft,
  uid,
  needsTranslation,
} = require("./shared");
const { translate, synth } = require("./services");
const { el, icon, button } = require("./ui");
class Cards extends ItemView {
  getViewType() {
    return type;
  }
  getDisplayText() {
    return "Audio Cards";
  }
  getIcon() {
    return "audio-lines";
  }
  async onOpen() {
    this.tab = 1;
    this.mode = "listen";
    this.rounds = new Map();
    this.deck = new ExpressionDeck();
    this.dailyDeck = new DailyExpressionDeck(this.app);
    this.scope = "daily";
    this.exercises = new Map();
    this.writing = Promise.resolve(true);
    this.skip = new Set();
    this.done = 0;
    this.create = draft(this.plugin.settings.voice);
    this.filter = "全部";
    this.search = "";
    this.contentEl.classList.add("ac-root");
    this.plugin.syncMobileChrome?.();
    // 还原工作区或从笔记选区进入创建页时，不抢先播放。
    await this.go(1);
  }
  async onClose() {
    this.closed = true;
    this.stop();
    clearTimeout(this.timer);
    this.plugin.syncMobileChrome?.();
    this.attempt?.finish();
    this.attempt = null;
    await this.writing;
  }
  stop() {
    this.playId = (this.playId || 0) + 1;
    this.player?.pause();
    if (this.src) URL.revokeObjectURL(this.src);
    this.src = null;
    this.player = null;
    this.panel?.classList.remove("playing");
    if (this.cue) this.cue.textContent = "";
  }
  async play(data) {
    this.stop();
    this.finished = false;
    const id = this.playId;
    const card = data.en ? data : null;
    const fail = (message) => {
      if (id !== this.playId) return;
      this.stop();
      if (this.cue) this.cue.textContent = "";
      new Notice(message || "无法播放，请重试或跳过");
    };
    try {
      if (this.cue) this.cue.textContent = "加载中…";
      const bytes = card
        ? await synth(
            this,
            card.en,
            card.voice,
            card.version === 1 ? card.id : null,
          )
        : data;
      if (id !== this.playId) return;
      if (!bytes) {
        if (this.cue) this.cue.textContent = "";
        return;
      }
      this.src = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
      const p = (this.player = new Audio(this.src));
      if (this.tab === 1) {
        p.preservesPitch = true;
        p.defaultPlaybackRate = p.playbackRate = reviewRates[this.speedIndex];
      }
      p.onerror = () => {
        if (id !== this.playId) return;
        if (card)
          this.plugin.audio.forget(keyFor(card.en, card.voice)).catch(() => {});
        fail();
      };
      p.onended = () => {
        if (id === this.playId) {
          this.stop();
          this.finished = true;
          if (this.cue) this.cue.textContent = "";
        }
      };
      p.onplaying = () => {
        if (id === this.playId) {
          this.panel?.classList.add("playing");
          if (this.cue) this.cue.textContent = "";
        }
      };
      await p.play();
    } catch (e) {
      if (id !== this.playId) return;
      if (e.name === "NotAllowedError") fail("请点击播放");
      else fail(e.message);
    }
  }
  async read() {
    const { records, bad } = await this.plugin.store.load();
    if (bad) new Notice(bad + " 篇笔记无法识别，已略过");
    return records;
  }
  async go(tab, auto = tab === 1 && this.tab !== 1, step = 0) {
    if (this.busy || this.closed) return;
    this.attempt?.finish();
    this.attempt = null;
    this.stop();
    clearTimeout(this.timer);
    this.panel = this.cue = null;
    this.startReview = null;
    this.speedIndex = 0;
    this.finished = false;
    if (tab === 1 && this.tab !== 1) this.scope = "daily";
    this.tab = tab;
    const epoch = (this.epoch = uid());
    this.contentEl.empty();
    const scroll = el(this.contentEl, "div", "", "ac-scroll");
    const main = el(scroll, "div", "", "ac-main");
    const body = (this.body = el(main, "section"));
    const nav = el(this.contentEl, "nav");
    ["创建", "复习", "管理"].forEach((s, i) => {
      const tabButton = button(
        nav,
        s,
        () => this.go(i),
        i === tab ? "active" : "",
      );
      icon(tabButton, ["plus-circle", "headphones", "library"][i]);
      if (i === tab) tabButton.setAttribute("aria-current", "page");
    });
    if (tab === 0) return this.form(this.create);
    await this.writing;
    if (epoch !== this.epoch || this.closed) return;
    const records = await this.read();
    if (epoch !== this.epoch || this.closed) return;
    this.records = records;
    if (tab === 2) return this.manage();
    this.review(auto, step);
  }
  async changeMode(next) {
    if (this.busy || this.mode === next || !Object.hasOwn(modes, next)) return;
    this.rounds.set(this.mode, {
      skip: this.skip,
      done: this.done,
      current: this.current,
    });
    const session = this.rounds.get(next);
    this.mode = next;
    if (next === "express") this.scope = "daily";
    this.skip = session?.skip ?? new Set();
    this.done = session?.done ?? 0;
    // 刚听完切到主动表达，可以接着练同一句。已有表达轮次则回到原位。
    this.current =
      session?.current ??
      (next === "express" && (this.player || this.finished)
        ? this.current
        : null);
    await this.go(1, true);
  }
  async lock(fn) {
    if (this.busy) return;
    this.busy = true;
    this.contentEl.inert = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
      this.contentEl.inert = false;
    }
  }
  async update({ f, raw, c }, next) {
    try {
      let written;
      await this.app.vault.process(f, (current) => {
        written = commit(current, raw, next, c);
        return written;
      });
      return written;
    } finally {
      this.plugin.store.invalidate(f.path);
    }
  }
  // 同一张卡的口述、连续造句和自评依次落盘，沿用原有的冲突检查。
  saveAttempt(record, kind) {
    const time = new Date();
    this.writing = this.writing.then(async () => {
      try {
        const next = addAttempt(record.c, kind, time);
        const raw = await this.update(record, next);
        record.c = next;
        record.raw = raw;
        return true;
      } catch (error) {
        new Notice("练习次数未保存。" + error.message);
        return false;
      }
    });
    return this.writing;
  }
  async fillTranslation(record) {
    const { c, raw, f } = record;
    if (
      !needsTranslation(c) ||
      f.path !== notePath(c.id) ||
      (await this.app.vault.read(f)) !== raw
    )
      return null;
    const zh = await translate(this.app, c.en);
    if (f.path !== notePath(c.id)) throw Error("卡片路径已变更");
    await this.update(record, { ...c, zh });
    return zh;
  }
  async synth(en, voice) {
    return synth(this, en, voice);
  }
}
for (const Page of [
  require("./review"),
  require("./form"),
  require("./manage"),
])
  for (const key of Object.getOwnPropertyNames(Page.prototype))
    if (key !== "constructor")
      Object.defineProperty(
        Cards.prototype,
        key,
        Object.getOwnPropertyDescriptor(Page.prototype, key),
      );
module.exports = Cards;
