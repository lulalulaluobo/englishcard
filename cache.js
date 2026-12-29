// 音频按库隔离在设备的 IndexedDB 中，不写入 Vault 或插件 data.json。
const limit = 32 * 1024 * 1024;
function validMp3(bytes) {
  if (!bytes || bytes.byteLength < 128 || bytes.byteLength > 16 * 1024 * 1024)
    return false;
  const h = new Uint8Array(bytes);
  return (
    (h[0] === 255 && (h[1] & 224) === 224) ||
    (h[0] === 73 && h[1] === 68 && h[2] === 51)
  );
}
function keyFor(en, voice) {
  return JSON.stringify(["edge-mp3-v1", voice, en.trim()]);
}
async function diskKey(key) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return Array.from(new Uint8Array(digest), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
class AudioCache {
  constructor(vault) {
    this.name = "audio-cards-" + vault;
    this.memory = new Map();
    this.pending = new Map();
    this.epoch = 0;
  }
  open() {
    if (!this.database)
      this.database = new Promise((resolve, reject) => {
        const req = indexedDB.open(this.name, 1);
        req.onupgradeneeded = () =>
          req.result
            .createObjectStore("clips")
            .createIndex("recent", ["used", "size"]);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => resolve(req.result);
      });
    return this.database;
  }
  async write(fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("clips", "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || Error("设备缓存不可用"));
      fn(tx.objectStore("clips"));
    });
  }
  async readDisk(key) {
    const hash = await diskKey(key);
    let bytes;
    await this.write((store) => {
      const req = store.get(hash);
      req.onsuccess = () => {
        if (!req.result) return;
        if (!validMp3(req.result.bytes)) {
          store.delete(hash);
          return;
        }
        bytes = req.result.bytes;
        store.put({ ...req.result, used: Date.now() }, hash);
      };
    });
    return bytes;
  }
  async putDisk(key, bytes) {
    const hash = await diskKey(key);
    await this.write((store) => {
      store.put({ bytes, size: bytes.byteLength, used: Date.now() }, hash);
      // 只遍历索引，不把其余音频全部读入内存。
      let total = 0;
      const cursor = store.index("recent").openKeyCursor(null, "prev");
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        total += row.key[1];
        if (total > limit) store.delete(row.primaryKey);
        row.continue();
      };
    });
  }
  get(key, load) {
    if (this.pending.has(key)) return this.pending.get(key);
    const epoch = this.epoch;
    const task = this.fetch(key, load, epoch).finally(() => {
      if (this.pending.get(key) === task) this.pending.delete(key);
    });
    this.pending.set(key, task);
    return task;
  }
  async fetch(key, load, epoch) {
    const bytes =
      this.memory.get(key) || (await this.readDisk(key).catch(() => null));
    if (bytes) return bytes;
    const fresh = await load();
    if (!fresh) return;
    if (!validMp3(fresh)) throw Error("未收到有效的 MP3，请重试");
    if (epoch === this.epoch) {
      try {
        await this.putDisk(key, fresh);
      } catch {
        // WebView 禁用持久化或空间不足时，仍可在本次会话重播。
        if (this.memory.size >= 8)
          this.memory.delete(this.memory.keys().next().value);
        this.memory.set(key, fresh);
      }
    }
    return fresh;
  }
  async forget(key) {
    this.memory.delete(key);
    const hash = await diskKey(key);
    await this.write((store) => store.delete(hash));
  }
  async clear() {
    this.epoch++;
    this.memory.clear();
    this.pending.clear();
    if (globalThis.indexedDB) await this.write((store) => store.clear());
  }
  close() {
    this.epoch++;
    this.database?.then((db) => db.close()).catch(() => {});
  }
}
module.exports = { AudioCache, keyFor, validMp3 };
