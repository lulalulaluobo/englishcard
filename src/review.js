// 复习页：两种练习模式、播放控制、听写对照与评分。
const { state, scheduleFor, diffWords, queue, preview } = require("../core");
const { modes, reviewRates, uid } = require("./shared");
const { el, icon, button, dictation } = require("./ui");
const { expand } = require("./expand");
module.exports = class ReviewPage {
  refreshDaily() {
    if (
      this.tab !== 1 ||
      this.mode !== "express" ||
      this.scope !== "daily" ||
      this.closed ||
      this.busy ||
      this.player
    )
      return;
    if (
      this.contentEl.querySelector(
        ".ac-practice, .ac-dictation:focus, .answer:not(:empty)",
      ) ||
      this.contentEl.querySelector(".ac-dictation")?.value
    )
      return;
    return this.go(1, false);
  }
  review(auto, step) {
    const body = this.body;
    const mode = this.mode;
    const config = modes[mode];
    const express = mode === "express";
    const cards = this.records.map((r) => r.c);
    const now = Date.now();
    const daily = express && this.scope === "daily";
    const deck = daily
      ? this.dailyDeck.show(
          cards,
          step,
          now,
          this.current,
          this.plugin.settings.dailySize,
        )
      : express
        ? this.deck.show(cards, step, now, this.current)
        : null;
    const list = express ? [] : queue(cards, this.skip, now);
    const c = express
      ? deck.card
      : list.find((c) => c.id === this.current) || list[0];
    this.current = c?.id;
    const line = el(body, "header", "", "ac-review-header");
    const selector = el(line, "div", "", "ac-modes");
    el(
      line,
      "small",
      express
        ? daily
          ? "今日完成 " + deck.completed
          : "全部卡片　·　已评 " + this.done
        : "已评 " + this.done + "　·　剩余 " + list.length + " 张",
      "ac-count",
    );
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
    const translationHint = () => {
      if (!missing) return;
      const hint = el(body, "div", "", "ac-missing");
      el(hint, "small", missing + " 张缺中文");
      button(hint, "去补译", () => {
        this.filter = "待翻译";
        this.search = "";
        return this.go(2);
      });
    };
    const switchScope = (scope) => {
      if (this.busy || this.scope === scope || !body.isConnected) return;
      this.scope = scope;
      return this.go(1, false);
    };
    if (daily && deck.eligible) {
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      const refresh = Math.min(+midnight, deck.nextDue);
      this.timer = setTimeout(
        () => this.refreshDaily(),
        Math.max(100, refresh - Date.now() + 50),
      );
    }
    if (daily && !c && deck.eligible) {
      const completed = deck.completed > 0;
      const box = el(body, "div", "", "box ac-day-end");
      icon(
        el(box, "h2", completed ? "今日精选已完成" : "暂无待练的表达"),
        "circle-check",
      );
      el(
        box,
        "p",
        completed
          ? "今天完成 " + deck.completed + " 张，明天再来练新一组。"
          : "目前没有到期或没练过的卡片。",
      );
      button(box, "练习全部卡片", () => switchScope("all"), "primary");
      translationHint();
      return;
    }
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
        .filter((card) => state(card, now, mode) === "待复习")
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
              ? "可以切换到其他模式继续练习。"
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
    const record = { ...this.records.find((r) => r.c === c) };
    if (express) {
      const pager = el(line, "div", "", "line ac-pager");
      pager.title = daily
        ? "今日完成 " +
          deck.completed +
          " / " +
          deck.size +
          "，左右切换待练卡片"
        : "本次已评 " + this.done + " 张";
      const move = (direction) => {
        if (pager.isConnected) return this.go(1, false, direction);
      };
      const jump = (name, direction) => {
        const control = icon(
          button(pager, "", () => move(direction), "ac-jump"),
          direction < 0 ? "chevron-left" : "chevron-right",
        );
        control.title = name;
        control.setAttribute("aria-label", name);
      };
      jump("上一张", -1);
      el(pager, "small", deck.position + " / " + deck.total).setAttribute(
        "aria-live",
        "polite",
      );
      jump("下一张", 1);
      const tools = el(body, "div", "", "line ac-scope");
      const range = el(tools, "select");
      range.setAttribute("aria-label", "主动表达练习范围");
      el(range, "option", "今日精选").value = "daily";
      el(range, "option", "全部卡片").value = "all";
      range.value = this.scope;
      range.onchange = () => switchScope(range.value);
      el(tools, "small", daily ? deck.reason : "循环练习");
      if (daily) {
        const bar = el(body, "progress", "", "ac-daily-progress");
        bar.max = deck.size;
        bar.value = deck.completed;
        bar.setAttribute(
          "aria-label",
          "今日完成 " + deck.completed + " / " + deck.size,
        );
      }
    } else {
      const progress = el(body, "progress");
      progress.max = this.done + list.length;
      progress.value = this.done;
      progress.setAttribute("aria-label", "本轮进度");
    }
    const source = express ? el(body, "div") : body;
    const panel = (this.panel = el(source, "div", "", "listen"));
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
      if (this.busy) return;
      const open = toggle.getAttribute("aria-expanded") !== "true";
      if (open) attempt.finish();
      showAnswer(open);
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
    if (express) {
      icon(
        button(
          controls,
          "AI 造句",
          () => expand(this, source, record),
          "ac-expand",
        ),
        "sparkles",
      );
    } else
      icon(
        button(controls, "本轮跳过", () => {
          if (!this.busy) {
            this.skip.add(c.id);
            this.go(1, true);
          }
        }),
        "skip-forward",
      );
    const { comparison, field, answer, attempt } = dictation(
      this,
      source,
      record,
      mode,
      express ? "我的口述" : "我的听写",
      express ? "口述或输入英文" : "输入听到的句子",
      (cleared) => {
        if (cleared) showAnswer(false);
        else if (toggle.getAttribute("aria-expanded") === "true")
          showAnswer(true, false);
        else updateToggle(false);
      },
    );
    toggle.setAttribute("aria-controls", answer.id);
    const ratings = el(source, "div", "", "rating");
    ratings.setAttribute("aria-label", config.rating);
    let options, gradedCard;
    config.labels.forEach((label, i) => {
      const rate = button(ratings, label, async () => {
        if (this.busy || !rate.isConnected) return;
        this.stop();
        const graded = await this.lock(async () => {
          const saved = attempt.finish();
          await this.writing;
          if (!(await saved)) return;
          if (gradedCard !== record.c) {
            options = preview(record.c, uid(), new Date(), mode);
            gradedCard = record.c;
          }
          await this.update(record, options[i].next);
          this.done++;
          this.current = null;
          return true;
        });
        if (graded) await this.go(1, true, express ? 1 : 0);
      });
      icon(rate, ["frown", "meh", "smile"][i]);
    });
    translationHint();
    this.startReview = express ? null : play;
    if (auto) this.startReview?.();
  }
};
