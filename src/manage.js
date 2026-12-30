// 管理页：筛选、批量补译与删除。
const { Modal, Notice } = require("obsidian");
const { audioPath, notePath, state } = require("../core");
const { keyFor } = require("../cache");
const { activity } = require("./attempts");
const { modes, hasKey, needsTranslation } = require("./shared");
const { el, icon, button } = require("./ui");
module.exports = class ManagePage {
  async removeCard(r) {
    if (this.busy) return;
    this.stop();
    const v = this.app.vault;
    const path = audioPath(r.c.id);
    const legacy = r.c.version === 1 && v.getAbstractFileByPath(path);
    const shared = () =>
      Object.entries(this.app.metadataCache?.resolvedLinks || {}).some(
        ([name, links]) => name !== r.f.path && links[path],
      );
    const ok = await new Promise((resolve) => {
      const m = new Modal(this.app);
      m.titleEl.setText("删除卡片？");
      el(m.contentEl, "p", r.c.en);
      el(
        m.contentEl,
        "p",
        !legacy
          ? "卡片和评分记录将移到库内回收站（.trash）。"
          : shared()
            ? "卡片和评分记录将移到库内回收站。其他笔记引用了音频，将保留音频。"
            : "卡片、评分记录与对应音频将移到库内回收站（.trash）。",
      );
      button(m.contentEl, "取消", () => m.close());
      button(
        m.contentEl,
        "确认删除",
        () => {
          resolve(true);
          m.close();
        },
        "mod-warning",
      );
      m.onClose = () => resolve(false);
      m.open();
    });
    if (!ok || this.closed || this.busy) return;
    await this.lock(async () => {
      if (r.f.path !== notePath(r.c.id) || (await v.read(r.f)) !== r.raw)
        throw Error("卡片已变更，请刷新后重试");
      const audio = legacy;
      const keep = shared();
      await v.trash(r.f, false);
      this.plugin.store.invalidate(r.f.path);
      this.skip.delete(r.c.id);
      if (this.current === r.c.id) this.current = null;
      for (const round of this.rounds.values()) {
        round.skip.delete(r.c.id);
        if (round.current === r.c.id) round.current = null;
      }
      if (
        !this.records.some(
          (item) =>
            item !== r && item.c.voice === r.c.voice && item.c.en === r.c.en,
        )
      )
        await this.plugin.audio
          .forget(keyFor(r.c.en, r.c.voice))
          .catch(() => {});
      if (audio && !keep) {
        try {
          await v.trash(audio, false);
        } catch {
          new Notice("卡片已移到回收站，音频移除失败");
          return;
        }
      }
      new Notice("卡片已移到库内回收站");
    });
    await this.go(2);
  }
  async batchTranslate(records) {
    if (this.busy || !records.length) return;
    if (!hasKey(this.app))
      throw Error("请先在设置 → Audio Cards 中保存 DeepSeek API Key");
    this.stop();
    const modal = new Modal(this.app);
    modal.titleEl.setText("批量补译");
    const status = el(
      modal.contentEl,
      "p",
      "将当前列表中 " +
        records.length +
        " 张缺少中文的卡片逐张发送给 DeepSeek 翻译，只发送英文原句，可能产生 API 费用。已有译文会保留。",
    );
    let cancelled = false;
    modal.onClose = () => {
      cancelled = true;
    };
    const stop = button(modal.contentEl, "取消", () => modal.close());
    const start = button(
      modal.contentEl,
      "开始补译",
      async () => {
        if (this.busy || cancelled) return;
        start.remove();
        stop.textContent = "完成当前张后停止";
        let count = 0,
          skipped = 0,
          problem = "";
        await this.lock(async () => {
          for (const record of records) {
            if (cancelled || this.closed) break;
            status.textContent =
              "正在补译第 " +
              (count + skipped + 1) +
              " / " +
              records.length +
              " 张";
            try {
              if (await this.fillTranslation(record)) count++;
              else skipped++;
            } catch (e) {
              problem = e.message;
              break;
            }
          }
        });
        if (!cancelled) modal.close();
        new Notice(
          "已补译 " +
            count +
            " 张" +
            (skipped ? "，跳过已变更的 " + skipped + " 张" : "") +
            (problem ? "。" + problem + "，可再次补译。" : ""),
        );
        if (!this.closed) await this.go(2);
      },
      "mod-cta",
    );
    modal.open();
  }
  manage() {
    if (this.edit) return this.form(this.edit.d, this.edit.r);
    const body = this.body;
    const header = el(body, "div", "", "line");
    el(header, "h1", "卡片管理");
    let missing = [];
    const batch = button(
      header,
      "",
      () => this.batchTranslate(missing),
      "ac-translate",
    );
    el(body, "small", modes[this.mode].title + " · 复习状态", "ac-status-mode");
    const line = el(body, "div", "", "line");
    const input = el(line, "input");
    input.placeholder = "搜索英文或中文";
    input.value = this.search;
    const filter = el(line, "select");
    for (const label of ["全部", "到期", "新卡", "已暂停", "待翻译"])
      el(filter, "option", label);
    filter.value = this.filter;
    const list = el(body, "div");
    const render = () => {
      this.search = input.value;
      this.filter = filter.value;
      list.replaceChildren();
      missing = [];
      for (const r of this.records) {
        const c = r.c;
        const status = state(c, Date.now(), this.mode);
        if (
          this.filter === "待翻译"
            ? !needsTranslation(c)
            : this.filter !== "全部" && this.filter !== status
        )
          continue;
        if (
          !(c.en + c.zh)
            .toLowerCase()
            .includes(this.search.trim().toLowerCase())
        )
          continue;
        if (needsTranslation(c)) missing.push(r);
        const row = el(list, "div", "", "row");
        const item = button(
          row,
          "",
          () => {
            this.stop();
            this.edit = { d: { ...c }, r };
            this.form(this.edit.d, r);
          },
          "item",
        );
        el(item, "span", c.en);
        const stats = activity(c, this.mode);
        const info = [status === "新卡" && stats.count ? "未自评" : status];
        if (needsTranslation(c) && status !== "待翻译") info.push("待翻译");
        if (stats.count) info.push("练习 " + stats.count + " 次");
        el(item, "small", info.join(" · "));
        icon(
          button(row, "", () => this.play(c), "light"),
          "volume-2",
        ).setAttribute("aria-label", "试听");
        icon(
          button(row, "", () => this.removeCard(r), "ac-delete"),
          "trash-2",
        ).setAttribute("aria-label", "删除卡片");
      }
      batch.textContent = "批量补译 · " + missing.length;
      batch.hidden = batch.disabled = !missing.length;
      if (!list.children.length) el(list, "p", "没有匹配的卡片");
    };
    input.oninput = filter.onchange = render;
    render();
  }
};
