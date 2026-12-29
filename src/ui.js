// 轻量 DOM 构造：按钮动作出错时统一以 Notice 提示。
const { setIcon, Notice } = require("obsidian");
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
module.exports = { el, icon, button };
