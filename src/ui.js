// 轻量 DOM 构造：按钮动作出错时统一以 Notice 提示。
const { setIcon, Notice } = require("obsidian");
const { hasEnglish } = require("./shared");
function el(parent, tag, text = "", cls = "") {
  const node = parent.ownerDocument.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}
function icon(node, name) {
  const mark = el(node, "span", "", "ac-icon");
  mark.setAttribute("aria-hidden", "true");
  setIcon(mark, name);
  node.prepend(mark);
  return node;
}
function button(parent, text, action, cls = "") {
  const b = el(parent, "button", text, cls);
  b.onclick = () =>
    Promise.resolve()
      .then(action)
      .catch((e) => new Notice(e.message));
  return b;
}
// 口述由系统输入法完成。插件不录音，造句页可主动提交文字进行解析。
function dictation(view, parent, record, kind, title, placeholder, onChange) {
  const comparison = el(parent, "div", "", "ac-comparison");
  const heading = el(comparison, "div", "", "line");
  const label = icon(
    el(heading, "label", title),
    view.mode === "express" ? "speech" : "pencil-line",
  );
  const saved = el(label, "small", "", "ac-saved");
  saved.setAttribute("role", "status");
  // 一次作答只写一次，清空重练或切到新题后重新计数。
  let write;
  const reset = () => {
    write = undefined;
    saved.textContent = "";
  };
  const attempt = {
    finish() {
      if (write) return write;
      if (!hasEnglish(field.value)) return true;
      const pending = view.saveAttempt(record, kind);
      write = pending;
      pending.then((ok) => {
        if (write !== pending) return;
        if (ok) saved.textContent = "已记录";
        else write = undefined;
      });
      return pending;
    },
  };
  view.attempt = attempt;
  const clear = button(
    heading,
    "清空",
    () => {
      field.value = "";
      reset();
      field.style.height = "";
      clear.disabled = true;
      onChange(true);
      field.focus();
    },
    "ac-clear",
  );
  clear.disabled = true;
  const field = el(comparison, "textarea", "", "ac-dictation");
  field.id = label.htmlFor = "ac-dictation-" + view.epoch;
  field.lang = "en-US";
  field.rows = 2;
  field.spellcheck = false;
  field.autocomplete = "off";
  field.setAttribute("autocorrect", "off");
  field.placeholder = placeholder;
  field.oninput = () => {
    clear.disabled = !field.value;
    if (!field.value.trim()) reset();
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
    onChange(false);
  };
  const answer = el(comparison, "div", "", "answer");
  answer.id = "ac-answer-" + view.epoch;
  return { comparison, field, answer, attempt };
}
module.exports = { el, icon, button, dictation };
