const { el, icon, button, dictation } = require("./ui");
const { generateExercises } = require("./services");
const { attachFeedback } = require("./feedback");

// 在原卡位置练习，不覆盖原卡输入或评分。只缓存最近 20 张卡的题目，不缓存口述。
function expand(view, source, record) {
  if (view.busy || !source.isConnected) return;
  const card = record.c;
  const base = view.attempt;
  base.finish();
  view.attempt = null;
  const key = JSON.stringify([card.id, card.en]);
  const cache = view.exercises;
  const session = cache.get(key) || { index: 0 };
  cache.delete(key);
  cache.set(key, session);
  if (cache.size > 20) cache.delete(cache.keys().next().value);

  const area = source.ownerDocument.createElement("div");
  area.className = "ac-practice";
  const originalPanel = view.panel;
  const originalCue = view.cue;
  view.stop();
  view.finished = false;
  const body = source.parentNode;
  const pager = body.querySelector(".ac-pager");
  const scroll = body.closest(".ac-scroll");
  const oldScroll = scroll?.scrollTop;
  body.classList.add("ac-practicing");
  source.replaceWith(area);
  if (scroll) scroll.scrollTop = 0;
  const epoch = view.epoch;
  const active = () => view.epoch === epoch && area.parentNode && !view.closed;
  const panel = (view.panel = el(area, "div", "", "ac-pattern"));
  panel.hidden = true;
  const back = icon(
    button(
      pager,
      "返回原卡",
      () => {
        if (!active()) return;
        view.attempt?.finish();
        view.attempt = base;
        view.stop();
        view.finished = false;
        back.remove();
        body.classList.remove("ac-practicing");
        area.replaceWith(source);
        view.panel = originalPanel;
        view.cue = originalCue;
        if (scroll) scroll.scrollTop = oldScroll;
        source.querySelector(".ac-expand")?.focus({ preventScroll: true });
      },
      "ac-return",
    ),
    "arrow-left",
  );
  pager.prepend(back);
  const play = icon(
    button(panel, "", () => view.play(card), "ac-original-audio"),
    "volume-2",
  );
  play.setAttribute("aria-label", "听原句");
  play.title = "听原句";
  const structure = button(
    panel,
    "",
    () => {
      const open = structure.getAttribute("aria-expanded") !== "true";
      structure.setAttribute("aria-expanded", String(open));
      details.hidden = !open;
    },
    "ac-structure-toggle",
  );
  const text = el(structure, "span");
  el(text, "small", "核心句型");
  const pattern = el(text, "span", "", "ac-template");
  pattern.lang = "en-US";
  icon(structure, "chevron-down");
  structure.setAttribute("aria-expanded", "false");
  structure.setAttribute("aria-label", "句型说明");
  structure.disabled = true;
  view.cue = el(panel, "div", "", "ac-cue");
  const details = el(panel, "div", "", "ac-structure");
  details.id = "ac-structure-" + epoch;
  details.hidden = true;
  structure.setAttribute("aria-controls", details.id);
  const task = el(area, "div", "", "ac-task");
  const message = el(area, "div", "", "ac-task-status");
  message.setAttribute("role", "status");

  function show() {
    const { batch, index } = session;
    const item = batch.items[index];
    structure.disabled = false;
    pattern.textContent = batch.pattern;
    details.replaceChildren();
    el(details, "p", batch.meaning);
    el(details, "p", batch.keyword, "ac-keyword");
    task.replaceChildren();
    const topic = el(task, "div", "", "line ac-topic");
    icon(el(topic, "strong", item.scene), "messages-square");
    const progress = el(topic, "div", "", "ac-steps");
    progress.setAttribute("aria-label", "造句进度");
    el(progress, "small", index + 1 + " / " + batch.items.length);
    batch.items.forEach((_, i) =>
      el(progress, "i", "", i <= index ? "is-done" : ""),
    );
    el(task, "h2", item.zh, "ac-task-zh").setAttribute("aria-live", "polite");
    if (item.words.length) {
      const words = el(task, "div", "", "ac-words");
      words.setAttribute("aria-label", "可选用词");
      icon(words, "lightbulb");
      for (const word of item.words) {
        const chip = el(words, "span", "", "ac-word");
        const parts = word.match(/^(.+?)\s*[（(](.+)[）)]$/);
        el(chip, "span", parts ? parts[1] : word).lang = "en-US";
        if (parts) el(chip, "small", parts[2]);
      }
    }
    panel.hidden = false;
    task.append(panel);
    const { field, answer, attempt } = dictation(
      view,
      task,
      record,
      "sentence",
      "我的造句",
      "用自己的话说，或输入英文",
      (cleared) => {
        feedback.reset();
        if (cleared) reveal(false);
      },
    );
    const actions = el(task, "div", "", "ac-task-actions");
    const toggle = button(
      actions,
      "查看参考",
      () => reveal(!answer.hasChildNodes()),
      "light",
    );
    task.append(answer);
    const feedback = attachFeedback(
      view,
      item,
      field,
      answer,
      actions,
      active,
      () => reveal(false),
      attempt,
    );
    toggle.setAttribute("aria-controls", answer.id);
    toggle.setAttribute("aria-expanded", "false");
    function reveal(open) {
      if (open) {
        attempt.finish();
        feedback.hide();
      }
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "收起参考" : "查看参考";
      answer.replaceChildren();
      if (!open) return;
      const heading = el(answer, "div", "", "line");
      el(heading, "small", "参考表达");
      icon(
        button(
          heading,
          "听参考句",
          () => view.play({ en: item.en, voice: card.voice }),
          "ac-clear",
        ),
        "volume-2",
      );
      el(answer, "h2", item.en);
      answer.scrollIntoView?.({ block: "nearest" });
    }
    const more = index + 1 === batch.items.length;
    const next = icon(
      button(
        actions,
        more ? "再生成 3 句" : "再练一句",
        () => {
          if (!next.isConnected || session.pending) return;
          attempt.finish();
          view.stop();
          if (more) return load(next);
          session.index++;
          show();
          if (scroll) scroll.scrollTop = 0;
        },
        "primary",
      ),
      more ? "sparkles" : "arrow-right",
    );
  }

  async function load(next) {
    if (next) next.disabled = true;
    message.textContent = "DeepSeek 正在生成 3 个新场景…";
    // 切卡再回来复用未完成的请求，迟到的响应不能切换当前卡片。
    session.pending ??= generateExercises(view.app, card.en, session.batch)
      .then((batch) => {
        session.batch = batch;
        session.index = 0;
      })
      .finally(() => {
        session.pending = null;
      });
    try {
      await session.pending;
      if (!active()) return;
      view.attempt?.finish();
      message.replaceChildren();
      show();
      if (next && scroll) scroll.scrollTop = 0;
    } catch (error) {
      if (!active()) return;
      message.textContent = error.message;
      if (next) next.disabled = false;
      else button(message, "重试", () => load(), "light");
    }
  }
  if (session.batch && !session.pending) show();
  else return load();
}
module.exports = { expand };
