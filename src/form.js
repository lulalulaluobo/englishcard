// 创建与编辑卡片表单。
const {
  voices,
  voiceLabels,
  sample,
  notePath,
  fresh,
  encode,
} = require("../core");
const {
  draft,
  uid,
  hasEnglish,
  hasKey,
  needsTranslation,
} = require("./shared");
const { translate } = require("./services");
const { activity } = require("./attempts");
const { el, icon, button } = require("./ui");
module.exports = class FormPage {
  form(d, r) {
    const body = this.body;
    body.replaceChildren();
    el(body, "h1", r ? "编辑卡片" : "创建卡片");
    if (r) {
      const listen = activity(r.c, "listen");
      const express = activity(r.c, "express");
      el(
        body,
        "p",
        "听写 " +
          listen.count +
          " 次　口述 " +
          express.spoken +
          " 次　造句 " +
          express.sentences +
          " 次",
        "ac-stats",
      );
    }
    const box = el(body, "div", "", "box");
    let translateButton, suggestion;
    const fields = [["en", "英文"]];
    if (r) fields.push(["zh", "中文"]);
    for (const [key, label] of fields) {
      const field = el(el(box, "label", label), "textarea");
      field.rows = key === "en" ? 4 : 2;
      field.required = key === "en";
      if (key === "en") field.maxLength = 2000;
      field.value = d[key];
      field.placeholder = key === "en" ? sample : "花有再开时，人无再少年。";
      field.oninput = () => {
        d[key] = field.value;
        if (key === "en") suggestion?.replaceChildren();
        sync();
      };
      if (key === "zh") {
        translateButton = button(
          box,
          "DeepSeek 翻译",
          async () => {
            if (this.busy || !hasEnglish(d.en)) return;
            await this.lock(async () => {
              const en = d.en.trim();
              suggestion.textContent = "正在翻译…";
              try {
                const text = await translate(this.app, en);
                suggestion.replaceChildren();
                if (en !== d.en.trim()) return;
                if (!d.zh.trim()) {
                  field.value = d.zh = text;
                } else {
                  el(suggestion, "p", text);
                  button(suggestion, "采用译文", () => {
                    field.value = d.zh = text;
                    suggestion.replaceChildren();
                  });
                }
              } catch (e) {
                suggestion.textContent = e.message;
              }
            });
          },
          "ac-translate",
        );
        icon(translateButton, "languages");
        suggestion = el(box, "div", "", "ac-translation");
        suggestion.setAttribute("role", "status");
      }
    }
    const line = el(box, "div", "", "line");
    const select = el(line, "select");
    select.setAttribute("aria-label", "美式英语音色");
    for (const v of voices) el(select, "option", voiceLabels[v]).value = v;
    select.value = d.voice;
    select.onchange = () => (d.voice = select.value);
    const listen = button(
      line,
      "试听",
      () =>
        this.lock(async () => {
          this.stop();
          const bytes = await this.synth(d.en.trim(), d.voice);
          if (bytes && !this.closed) await this.play(bytes);
        }),
      "light",
    );
    icon(listen, "volume-2");
    const save = button(
      body,
      r ? "保存修改" : "保存卡片",
      async () => {
        if (this.busy || !save.isConnected) return;
        this.stop();
        const en = d.en.trim(),
          zh = d.zh.trim(),
          voice = d.voice;
        if (!hasEnglish(en)) return;
        if (en.length > 2000) throw Error("英文原句最多 2000 字符");
        let translation = "",
          problem = "";
        await this.lock(async () => {
          const v = this.app.vault;
          if (r) {
            const changed = en !== r.c.en || voice !== r.c.voice;
            await this.update(r, {
              ...r.c,
              en,
              zh,
              voice,
              version: changed ? 2 : r.c.version,
            });
          } else {
            const c = fresh(uid(), en, zh, voice);
            for (const path of ["AudioCards", "AudioCards/Cards"])
              if (!v.getAbstractFileByPath(path)) await v.createFolder(path);
            const raw = encode(c);
            const f = await v.create(notePath(c.id), raw);
            this.create = draft(this.plugin.settings.voice);
            if (this.plugin.settings.autoTranslate && needsTranslation(c)) {
              try {
                if (hasKey(this.app)) {
                  save.textContent = "英文已保存，正在翻译…";
                  translation = await this.fillTranslation({ c, raw, f });
                  if (!translation) problem = "卡片已变更，已跳过翻译";
                }
              } catch (e) {
                problem = e.message;
              }
            }
          }
        });
        if (r) {
          this.edit = null;
          return this.go(2);
        }
        body.replaceChildren();
        el(body, "h1", "卡片已保存");
        if (translation) {
          const result = el(body, "div", "", "box");
          el(result, "h2", en);
          el(result, "p", translation);
        } else if (problem) {
          el(
            body,
            "p",
            "英文已保存。" + problem + "。可在管理页补译。",
            "hint",
          );
        }
        button(body, "开始复习", () => this.go(1), "primary");
        button(body, "继续创建", () => this.go(0));
      },
      "primary",
    );
    let example;
    const sync = () => {
      if (example) example.disabled = !!(d.en || d.zh);
      listen.disabled = save.disabled = !hasEnglish(d.en);
      if (translateButton) translateButton.disabled = !hasEnglish(d.en);
    };
    sync();
    if (r) {
      const tools = el(body, "div", "", "line");
      button(tools, "返回列表", () => {
        this.edit = null;
        this.go(2);
      });
      button(tools, r.c.paused ? "恢复" : "暂停", async () => {
        await this.lock(() => this.update(r, { ...r.c, paused: !r.c.paused }));
        this.edit = null;
        await this.go(2);
      });
      button(tools, "打开笔记", () => {
        this.stop();
        return this.app.workspace.getLeaf(true).openFile(r.f);
      });
    } else {
      example = button(body, "填入示例句", () => {
        if (!d.en && !d.zh) {
          d.en = sample;

          this.form(d);
        }
      });
      sync();
    }
  }
};
