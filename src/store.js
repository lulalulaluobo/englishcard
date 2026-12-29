// 卡片增量读取：按文件 mtime+size 判断是否变化，只重读变化的笔记。
// 不用 metadataCache 的 frontmatter：它在写入后异步更新，且评分冲突检测需要原始文本。
const { decode, notePath } = require("../core");
const folder = "AudioCards/Cards";
const stampOf = (f) =>
  Number.isFinite(f.stat?.mtime) ? f.stat.mtime + ":" + f.stat.size : null;
class CardStore {
  constructor(vault, parseYaml) {
    this.vault = vault;
    this.parseYaml = parseYaml;
    this.entries = new Map();
    this.reads = 0;
  }
  invalidate(path) {
    if (path) this.entries.delete(path);
  }
  clear() {
    this.entries.clear();
  }
  async parse(f) {
    this.reads++;
    const raw = await this.vault.cachedRead(f);
    const c = decode(raw, this.parseYaml);
    if (notePath(c.id) !== f.path) throw Error("卡片路径不符");
    return { c, raw, f };
  }
  // 返回 { records, bad }；未变化的卡片复用上次解析的同一对象。
  async load() {
    const files = this.vault
      .getMarkdownFiles()
      .filter((f) => f.parent?.path === folder);
    const live = new Set(files.map((f) => f.path));
    for (const path of this.entries.keys())
      if (!live.has(path)) this.entries.delete(path);
    const results = await Promise.all(
      files.map(async (f) => {
        const stamp = stampOf(f);
        const cached = this.entries.get(f.path);
        if (stamp && cached && cached.stamp === stamp && cached.f === f)
          return cached.record;
        let record = null;
        try {
          record = await this.parse(f);
        } catch {}
        // 没有 stat 的文件（如测试替身）不缓存，每次重读。
        if (stamp) this.entries.set(f.path, { stamp, f, record });
        else this.entries.delete(f.path);
        return record;
      }),
    );
    const records = results.filter(Boolean);
    return { records, bad: results.length - records.length };
  }
}
module.exports = { CardStore, folder };
