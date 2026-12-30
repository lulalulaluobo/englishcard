const { analyzeAttempt } = require("./services");
const { hasEnglish } = require("./shared");
const { el, icon, button } = require("./ui");

// 同一道题只展示一个结果面板。切换到参考句不丢弃已经付费生成的解析。
function attachFeedback(
  view,
  item,
  field,
  answer,
  actions,
  active,
  closeReference,
  attemptTracker,
) {
  const container = el(answer.parentNode, "div", "", "ac-feedback");
  answer.before(container);
  container.id = "ac-feedback-" + view.epoch;
  container.setAttribute("role", "status");
  const analyze = button(actions, "AI 解析", submit, "ac-analyze");
  analyze.setAttribute("aria-controls", container.id);
  const notice = el(
    field.parentNode,
    "small",
    "解析时将本题和回答发给 DeepSeek",
    "ac-privacy",
  );
  notice.id = "ac-privacy-" + view.epoch;
  analyze.setAttribute("aria-describedby", notice.id);
  let revision = 0;
  let result;
  let pending = false;
  let wanted = false;

  function sync() {
    const ready = hasEnglish(field.value);
    analyze.disabled = !ready || pending;
    analyze.setAttribute("aria-expanded", String(wanted));
    actions.classList.toggle("has-feedback", !!result);
    notice.hidden = !ready || !!result || pending;
    analyze.textContent = pending
      ? "解析中…"
      : result
        ? wanted
          ? "收起解析"
          : "查看解析"
        : "AI 解析";
  }
  function hide() {
    wanted = false;
    container.replaceChildren();
    sync();
  }
  function reset() {
    revision++;
    result = null;
    pending = false;
    hide();
  }
  function display() {
    container.replaceChildren();
    sync();
    const panel = el(container, "div", "", "ac-feedback-body");
    const accurate = result.verdict === "意思准确";
    const heading = el(panel, "div", "", "line");
    icon(
      el(
        heading,
        "strong",
        result.verdict,
        accurate ? "is-accurate" : "is-note",
      ),
      accurate ? "circle-check" : "info",
    );
    const summary = el(
      panel,
      "p",
      result.tip || (accurate ? result.naturalness : result.meaning),
      "ac-takeaway",
    );
    const details = el(panel, "div", "", "ac-analysis-notes");
    details.id = "ac-notes-" + view.epoch;
    details.hidden = true;
    const more = button(
      heading,
      "详细解析",
      () => {
        details.hidden = !details.hidden;
        more.setAttribute("aria-expanded", String(!details.hidden));
        more.textContent = details.hidden ? "详细解析" : "收起详情";
        icon(more, "chevron-down");
        summary.hidden = !details.hidden;
        if (!details.hidden) details.scrollIntoView?.({ block: "nearest" });
      },
      "ac-more",
    );
    icon(more, "chevron-down");
    more.setAttribute("aria-controls", details.id);
    more.setAttribute("aria-expanded", "false");
    for (const [label, text] of [
      ["意思", result.meaning],
      ["语法", result.grammar],
      ["口语", result.naturalness],
    ]) {
      const row = el(details, "p");
      el(row, "b", label);
      el(row, "span", text);
    }
    if (result.revision && result.revision !== field.value.trim()) {
      const alt = el(panel, "div", "", "ac-revision");
      el(alt, "small", "建议说法");
      el(alt, "div", result.revision).lang = "en-US";
    }
    panel.scrollIntoView?.({ block: "nearest" });
  }
  async function submit() {
    if (analyze.disabled || !active() || !actions.parentNode) return;
    attemptTracker.finish();
    if (result && wanted) return hide();
    closeReference();
    wanted = true;
    if (result) return display();
    const attempt = field.value.trim();
    const version = revision;
    const current = () =>
      active() &&
      actions.parentNode &&
      revision === version &&
      field.value.trim() === attempt;
    pending = true;
    sync();
    container.textContent = "DeepSeek 正在分析你的表达…";
    try {
      const feedback = await analyzeAttempt(view.app, item, attempt);
      if (!current()) return;
      result = feedback;
      pending = false;
      if (wanted) display();
      else sync();
    } catch (error) {
      if (!current()) return;
      pending = false;
      sync();
      if (wanted) {
        container.textContent = error.message;
        analyze.textContent = "重试解析";
      }
    }
  }
  reset();
  return { reset, hide };
}
module.exports = { attachFeedback };
