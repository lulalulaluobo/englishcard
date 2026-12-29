// 复习页：两种练习模式、播放控制、听写对照与评分。
const { state, scheduleFor, diffWords, queue, preview } = require("../core");
const { modes, reviewRates, uid } = require("./shared");
const { el, icon, button } = require("./ui");
module.exports = class ReviewPage {
  review(auto) {
    const body = this.body;
    const mode = this.mode;
    const config = modes[mode];
    const express = mode === "express";
    const cards = this.records.map((r) => r.c);
    const now = Date.now();
    const unlock = this.plugin.settings.unlockDays;
    const list = queue(cards, this.skip, now, mode, unlock);
    const c = list.find((c) => c.id === this.current) || list[0];
    this.current = c?.id;
    const line = el(body, "div", "", "line");
    el(line, "h1", "英语练习");
    el(
      line,
      "small",
      "已评 " + this.done + "　·　剩余 " + list.length + " 张",
      "ac-count",
    );
    const selector = el(body, "div", "", "ac-modes");
    selector.setAttribute("role", "group");
    selector.setAttribute("aria-label", "练习模式");
    for (const [key, details] of Object.entries(modes)) {
      const choice = icon(
        button(selector, details.title, () => this.changeMode(key)),
        details.icon,
      );
      choice.setAttribute("aria-pressed", String(mode === key));
    }
    const missing = express
      ? cards.filter((card) => state(card, now, mode) === "待翻译").length
      : 0;
    const locked = express
      ? cards.filter((card) => state(card, now, mode, unlock) === "未解锁")
          .length
      : 0;
    const translationHint = () => {
      if (locked)
        el(
          body,
          "small",
          locked + " 张待解锁（听力稳定 ≥ " + unlock + " 天）",
          "hint ac-locked",
        );
      if (!missing) return;
      const hint = el(body, "div", "", "ac-missing");
      el(hint, "small", missing + " 张缺中文");
      button(hint, "去补译", () => {
        this.filter = "待翻译";
        this.search = "";
        return this.go(2);
      });
    };
    if (!c) {
      const box = el(body, "div", "", "box");
      el(
        box,
        "h2",
        this.done
          ? config.title + " · 本轮结束"
          : cards.length
            ? "暂无可练卡片"
            : "开始英语练习",
      );
      const next = cards
        .filter((card) => state(card, now, mode, unlock) === "待复习")
        .map((card) => scheduleFor(card, mode).due)
        .sort((a, b) => a - b)[0];
      el(
        box,
        "p",
        this.skip.size
          ? "本轮跳过 " + this.skip.size + " 张"
          : missing
            ? "主动表达需要先有中文提示。"
            : cards.length
              ? locked
                ? "先在听力辨识里多复习几轮。"
                : "可以切换到其他模式继续练习。"
              : "创建第一张卡片，开始练习。",
      );
      if (next)
        this.timer = setTimeout(
          () => this.go(1),
          Math.min(2147483647, Math.max(100, next - Date.now() + 50)),
        );
      if (this.skip.size)
        button(box, "开始新一轮", () => {
          this.skip.clear();
          this.done = 0;
          this.go(1, true);
        });
      translationHint();
      button(body, "创建卡片", () => this.go(0), "primary");
      return;
    }
    const record = this.records.find((r) => r.c === c);
    const progress = el(body, "progress");
    progress.max = this.done + list.length;
    progress.value = this.done;
    progress.setAttribute("aria-label", "本轮进度");
    const panel = (this.panel = el(body, "div", "", "listen"));
    if (express) {
      panel.classList.add("ac-express");
      el(panel, "h2", c.zh, "ac-prompt");
    }
    const player = el(panel, "div", "", "ac-player");
    function wave(reverse) {
      const w = el(player, "div", "", "wave");
      w.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 24; i++) {
        const n = reverse ? 23 - i : i;
        const bar = el(w, "i");
        bar.style.height =
          5 +
          (n + 1) * 2.65 * (0.24 + 0.76 * Math.abs(Math.sin(n * 0.61))) +
          "px";
        bar.style.opacity = String(0.32 + n * 0.028);
        bar.style.animationDelay = -n * 0.12 + "s";
      }
    }
    if (!express) wave(false);
    const play = () => this.play(c);
    const b = express
      ? icon(button(player, "听英文对照", play, "ac-compare"), "volume-2")
      : icon(button(player, "", play, "play"), "play");
    b.setAttribute("aria-label", express ? "听英文对照" : "播放或重播");
    if (!express) wave(true);
    const cue = el(panel, "div", "", "ac-cue");
    cue.setAttribute("aria-live", "polite");
    this.cue = cue;
    const controls = el(panel, "div", "", "ac-controls");
    const showLabel = express ? "查看英文" : "查看原文";
    const toggle = button(controls, showLabel, () => {
      if (!this.busy)
        showAnswer(toggle.getAttribute("aria-expanded") !== "true");
    });
    const updateToggle = (open) => {
      toggle.setAttribute("aria-expanded", String(open));
      const hasText = !!field.value.trim();
      const label = open
        ? hasText
          ? "收起答案"
          : express
            ? "收起英文"
            : "收起原文"
        : hasText
          ? "对照答案"
          : showLabel;
      if (toggle.textContent === label && toggle.querySelector(".ac-icon"))
        return;
      toggle.textContent = label;
      icon(toggle, open ? "eye-off" : "eye");
    };
    const showAnswer = (open, scroll = true) => {
      updateToggle(open);
      answer.replaceChildren();
      if (!open) return;
      const text = field.value.trim();
      if (text) {
        const result = diffWords(c.en, text);
        const words = (tokens, cls) => {
          const line = el(answer, "p", "", "ac-diff " + cls);
          tokens.forEach((t, k) => {
            if (k) line.append(" ");
            el(line, "span", t.text, "ac-w-" + t.status);
          });
        };
        words(result.reference, "ac-diff-ref");
        if (result.attempt.some((t) => t.status === "extra"))
          words(result.attempt, "ac-diff-got");
      } else {
        el(answer, "h2", c.en);
      }
      if (!express && c.zh) el(answer, "p", c.zh);
      if (scroll) comparison.scrollIntoView?.({ block: "nearest" });
    };
    icon(toggle, "eye");
    toggle.setAttribute("aria-expanded", "false");
    const speed = icon(
      button(
        controls,
        "",
        () => {
          if (this.busy || !speed.isConnected) return;
          this.speedIndex = (this.speedIndex + 1) % reviewRates.length;
          updateSpeed();
          if (this.player)
            this.player.playbackRate = reviewRates[this.speedIndex];
          else if (this.finished) return play();
        },
        "ac-speed",
      ),
      "gauge",
    );
    const speedText = el(speed, "span");
    const updateSpeed = () => {
      const rate = reviewRates[this.speedIndex];
      const next = reviewRates[(this.speedIndex + 1) % reviewRates.length];
      speedText.textContent = rate + "×";
      speed.classList.toggle("slow", rate < 1);
      speed.setAttribute(
        "aria-label",
        "播放速度 " + rate + " 倍，点击切换至 " + next + " 倍",
      );
    };
    updateSpeed();
    icon(
      button(controls, "本轮跳过", () => {
        if (!this.busy) {
          this.skip.add(c.id);
          this.go(1, true);
        }
      }),
      "skip-forward",
    );
    // 听写或口述内容只保存在本张卡片的输入框中，不传给语音、翻译或评分服务。
    const comparison = el(body, "div", "", "ac-comparison");
    const heading = el(comparison, "div", "", "line");
    const label = icon(
      el(heading, "label", express ? "我的口述" : "我的听写"),
      express ? "speech" : "pencil-line",
    );
    const clear = button(
      heading,
      "清空",
      () => {
        field.value = "";
        field.style.height = "";
        clear.disabled = true;
        showAnswer(false);
        field.focus();
      },
      "ac-clear",
    );
    clear.disabled = true;
    const field = el(comparison, "textarea", "", "ac-dictation");
    field.id = label.htmlFor = "ac-dictation-" + this.epoch;
    field.lang = "en-US";
    field.rows = 2;
    field.spellcheck = false;
    field.autocomplete = "off";
    field.setAttribute("autocorrect", "off");
    field.placeholder = express ? "口述或输入英文" : "输入听到的句子";
    const answer = el(comparison, "div", "", "answer");
    answer.id = "ac-answer-" + this.epoch;
    toggle.setAttribute("aria-controls", answer.id);
    field.oninput = () => {
      clear.disabled = !field.value;
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
      const open = toggle.getAttribute("aria-expanded") === "true";
      if (open) showAnswer(true, false);
      else updateToggle(false);
    };
    const ratings = el(body, "div", "", "rating");
    ratings.setAttribute("aria-label", config.rating);
    let options;
    config.labels.forEach((label, i) => {
      const rate = button(ratings, label, async () => {
        if (this.busy || !rate.isConnected) return;
        this.stop();
        await this.lock(async () => {
          options ??= preview(c, uid(), new Date(), mode);
          await this.update(record, options[i].next);
          this.done++;
          this.current = null;
        });
        await this.go(1, true);
      });
      icon(rate, ["frown", "meh", "smile"][i]);
    });
    translationHint();
    this.startReview = express ? null : play;
    if (auto) this.startReview?.();
  }
};
