const { PluginSettingTab, Setting, Notice } = require("obsidian");
const { voiceLabels, sample } = require("../core");
const { type, uid, keyName } = require("./shared");
const { synth } = require("./services");
class Settings extends PluginSettingTab {
  hide() {
    this.request = null;
    this.player?.pause();
    if (this.src) URL.revokeObjectURL(this.src);
    this.src = null;
    this.player = null;
  }
  display() {
    this.hide();
    this.containerEl.empty();
    const plugin = this.plugin;
    const views = () =>
      this.app.workspace.getLeavesOfType(type).map((leaf) => leaf.view);
    new Setting(this.containerEl)
      .setName("美式英语角色 · Edge TTS")
      .setDesc("用于新卡。已有卡片保留原音色，可在编辑时单独更换。")
      .addDropdown((drop) =>
        drop
          .addOptions(voiceLabels)
          .setValue(plugin.settings.voice)
          .onChange(async (voice) => {
            this.hide();
            plugin.settings.voice = voice;
            for (const view of views()) {
              if (!view.create || view.create.en || view.create.zh || view.busy)
                continue;
              view.create.voice = voice;
              if (view.tab === 0) view.form(view.create);
            }
            await plugin.saveData(plugin.settings);
          }),
      )
      .addButton((btn) =>
        btn.setButtonText("试听").onClick(async () => {
          this.hide();
          for (const view of views()) view.stop?.();
          const request = (this.request = uid());
          btn.setDisabled(true).setButtonText("合成中…");
          try {
            const bytes = await synth(this, sample, plugin.settings.voice);
            if (!bytes || this.request !== request) return;
            this.src = URL.createObjectURL(
              new Blob([bytes], { type: "audio/mpeg" }),
            );
            this.player = new Audio(this.src);
            this.player.onended = () => {
              if (this.request === request) this.hide();
            };
            await this.player.play();
          } catch (e) {
            if (this.request === request) new Notice(e.message);
          } finally {
            btn.setDisabled(false).setButtonText("试听");
          }
        }),
      );
    const storage = this.app.secretStorage;
    new Setting(this.containerEl)
      .setName("本机语音缓存")
      .setDesc(
        "首次播放通过 etts.lucc.fun 获取语音，之后优先离线播放。缓存上限 32 MB，不随笔记同步。清空后需要联网重新获取。",
      )
      .addButton((btn) =>
        btn.setButtonText("清空缓存").onClick(async () => {
          try {
            await plugin.audio.clear();
            new Notice("已清空本机语音缓存");
          } catch {
            new Notice("清空缓存失败，请重试");
          }
        }),
      );
    new Setting(this.containerEl)
      .setName("主动表达解锁条件")
      .setDesc(
        "先听懂、再说出。听力记忆稳定度达到所选天数后，卡片才进入主动表达；已开始表达练习的卡片不受影响。",
      )
      .addDropdown((drop) =>
        drop
          .addOptions({
            0: "不锁定，立即可练",
            3: "稳定度 ≥ 3 天",
            7: "稳定度 ≥ 7 天（推荐）",
            14: "稳定度 ≥ 14 天",
            21: "稳定度 ≥ 21 天",
          })
          .setValue(String(plugin.settings.unlockDays))
          .onChange(async (value) => {
            plugin.settings.unlockDays = Number(value);
            await plugin.saveData(plugin.settings);
            for (const view of views())
              if (view.tab && !view.busy && !view.edit) view.go(view.tab, false);
          }),
      );
    const setting = new Setting(this.containerEl)
      .setName("DeepSeek API Key")
      .setDesc(
        "翻译只发送英文原句，可能产生 API 费用。密钥保存在 Obsidian 密钥库。",
      );
    if (!storage) {
      setting.setDesc("请升级 Obsidian 后配置翻译密钥。");
      return;
    }
    this.keyField(setting, storage, keyName);
    new Setting(this.containerEl)
      .setName("新卡自动翻译")
      .setDesc(
        "配置密钥后，保存新卡时自动生成中文。翻译失败会保留英文，可在管理页补译。",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(plugin.settings.autoTranslate)
          .onChange(async (enabled) => {
            plugin.settings.autoTranslate = enabled;
            await plugin.saveData(plugin.settings);
          }),
      );
  }
  keyField(setting, storage, name) {
    let input;
    setting
      .addText((t) => {
        input = t;
        t.inputEl.type = "password";
        t.inputEl.autocomplete = "off";
        t.setPlaceholder(
          storage.getSecret(name) ? "已保存，输入可替换" : "输入 API Key",
        );
      })
      .addButton((b) =>
        b.setButtonText("保存").onClick(async () => {
          const value = input.getValue().trim();
          if (!value) return new Notice("请输入密钥");
          await storage.setSecret(name, value);
          input.setValue("").setPlaceholder("已保存，输入可替换");
          new Notice("密钥已保存");
        }),
      );
  }
}
module.exports = Settings;
