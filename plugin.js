const { Plugin, Notice, parseYaml } = require("obsidian");
const { voices } = require("./core");
const { AudioCache } = require("./cache");
const { EdgeTtsProvider } = require("./edge");
const { CardStore } = require("./src/store");
const { type } = require("./src/shared");
const { defaultSize, sizes } = require("./src/daily");
const Settings = require("./src/settings");
const Cards = require("./src/view");
module.exports = class AudioCards extends Plugin {
  async onload() {
    this.settings = {
      approved: "",
      autoTranslate: true,
      ...(await this.loadData()),
    };
    delete this.settings.unlockDays;
    if (!sizes.includes(this.settings.dailySize))
      this.settings.dailySize = defaultSize;
    this.audio = new AudioCache(this.app.appId || this.app.vault.getName());
    this.edge = new EdgeTtsProvider();
    this.store = new CardStore(this.app.vault, parseYaml);
    // 外部改动（同步、手动编辑、重命名）时作废对应缓存，作为 mtime 比对之外的保险。
    if (this.app.vault.on && this.registerEvent) {
      const drop = (f, oldPath) => {
        this.store.invalidate(f?.path);
        this.store.invalidate(oldPath);
      };
      for (const name of ["modify", "delete", "rename"])
        this.registerEvent(this.app.vault.on(name, drop));
    }
    this.controller = new AbortController();
    this.activeDocs = new Set();
    if (this.app.workspace?.on && this.registerEvent) {
      const sync = () => this.syncMobileChrome();
      for (const name of ["active-leaf-change", "layout-change"])
        this.registerEvent(this.app.workspace.on(name, sync));
    }
    this.register(() => {
      this.controller.abort();
      this.audio.close();
      this.store.clear();
      for (const doc of this.activeDocs)
        doc.body?.classList.remove("ac-view-active");
      this.activeDocs.clear();
    });
    delete this.settings.region;
    delete this.settings.url;
    delete this.settings.token;
    if (!voices.includes(this.settings.voice)) this.settings.voice = voices[0];
    this.registerView(type, (leaf) => {
      const view = new Cards(leaf);
      view.plugin = this;
      return view;
    });
    this.addSettingTab(new Settings(this.app, this));
    this.addRibbonIcon("audio-lines", "Audio Cards", () => this.open());
    this.addCommand({
      id: "open",
      name: "打开听力卡片",
      callback: () => this.open(),
    });
    this.addCommand({
      id: "create",
      name: "创建听力卡",
      editorCallback: (editor) => this.open(editor.getSelection().trim()),
    });
    this.syncMobileChrome();
  }
  syncMobileChrome() {
    const w = this.app.workspace;
    if (!w?.getActiveViewOfType) return;
    const active = w.getActiveViewOfType(Cards)?.contentEl?.ownerDocument;
    for (const doc of this.activeDocs) {
      if (doc !== active) {
        doc.body?.classList.remove("ac-view-active");
        this.activeDocs.delete(doc);
      }
    }
    if (active?.body) {
      active.body.classList.add("ac-view-active");
      this.activeDocs.add(active);
    }
  }
  async open(selection) {
    const w = this.app.workspace;
    let leaf = w.getLeavesOfType(type)[0];
    if (!leaf) {
      leaf = w.getLeaf(true);
      await leaf.setViewState({ type, active: true });
    }
    await w.revealLeaf(leaf);
    const view = leaf.view;
    if (selection === undefined && view.tab === 1 && !view.busy && !view.player)
      view.startReview?.();
    if (selection !== undefined && !view.busy) {
      if (selection && view.create.en && view.create.en !== selection) {
        new Notice("请先保存当前草稿");
        return view.go(0);
      }
      if (selection) view.create.en = selection;
      await view.go(0);
    }
  }
};
