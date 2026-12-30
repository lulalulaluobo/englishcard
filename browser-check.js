// 可选联网验收：只发送 demo 示例句，在临时 Chromium 配置中测试跨刷新离线播放。
const { chromium } = require("playwright");
const fs = require("node:fs");
const assert = require("node:assert/strict");
async function test() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({
      viewport: { width: 360, height: 760 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    let requests = 0;
    page.on("websocket", (ws) => {
      if (ws.url() === "wss://etts.lucc.fun/") requests++;
    });
    page.on("pageerror", (e) => console.error(e.message));
    await page.route("https://test.invalid/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.view-content{height:100vh}</style><body class="workspace-leaf-content"><div class="view-content"></div>',
      }),
    );
    async function open() {
      await page.goto("https://test.invalid/");
      await page.addStyleTag({ path: "styles.css" });
      await page.evaluate(
        async ({ code, md, icons }) => {
          const root = document.querySelector(".view-content");
          root.empty = () => root.replaceChildren();
          const app = {
            appId: "test",
            secretStorage: { getSecret: () => "test" },
            vault: {
              getMarkdownFiles: () => [
                {
                  parent: { path: "AudioCards/Cards" },
                  path: "AudioCards/Cards/ac-001.md",
                },
              ],
              cachedRead: () => md,
              process: async (_file, update) => (md = update(md)),
            },
          };
          const api = {
            requestUrl: async (opts) => ({
              status: 200,
              json: {
                choices: [
                  {
                    message: {
                      content: JSON.stringify(
                        JSON.parse(opts.body).messages[0].content.includes(
                          "verdict",
                        )
                          ? {
                              verdict: "基本达意",
                              tip: "可以用 earn back 表达把失去的信任赢回来。",
                              meaning: "保留了对比，但没有说明信任很难赢回。",
                              grammar: "语法成立。",
                              naturalness: "可以用 earn back 表达赢回。",
                              revision:
                                "We can redo the project, but trust is hard to earn back.",
                            }
                          : {
                              pattern: "… may … again, but …",
                              keyword: "come back（回来）",
                              meaning: "用转折对比可以再来的事和无法挽回的事。",
                              items: [
                                [
                                  "工作",
                                  "项目可以重做，但失去的信任很难回来。",
                                  "We may redo the project, but lost trust is hard to win back.",
                                ],
                                [
                                  "体育",
                                  "比赛可以重赛，但机会不会再来。",
                                  "We may play again, but this opportunity won't come back.",
                                ],
                                [
                                  "旅行",
                                  "车票可以再买，但错过的日落不会再来。",
                                  "We may buy another ticket, but the sunset is gone.",
                                ],
                              ].map(([scene, zh, en]) => ({
                                scene,
                                zh,
                                en,
                                words: [
                                  "miss a chance（错过机会）",
                                  "win back（赢回）",
                                ],
                              })),
                            },
                      ),
                    },
                  },
                ],
              },
            }),
            setIcon(mark, name) {
              mark.innerHTML = icons[name] || "<svg></svg>";
            },
            Notice: class {
              constructor(s) {
                window.error = s;
              }
            },
            parseYaml: (s) =>
              Object.fromEntries(
                s
                  .split("\n")
                  .map((l) => [
                    l.split(":")[0],
                    JSON.parse(l.slice(l.indexOf(":") + 1)),
                  ]),
              ),
            Plugin: class {
              constructor() {
                this.app = app;
              }
              loadData() {
                return { approved: "wss://etts.lucc.fun/" };
              }
              register() {}
              registerView(t, fn) {
                window.view = fn();
              }
              addSettingTab() {}
              addRibbonIcon() {}
              addCommand() {}
            },
            ItemView: class {
              constructor() {
                this.app = app;
                this.contentEl = root;
              }
            },
            PluginSettingTab: class {},
          };
          const m = {};
          new Function("module", "require", code)(m, () => api);
          window.plugin = new m.exports();
          await window.plugin.onload();
          await window.view.onOpen();
        },
        {
          icons: process.env.AC_ICONS
            ? JSON.parse(fs.readFileSync(process.env.AC_ICONS, "utf8"))
            : {},
          code: fs.readFileSync("main.js", "utf8"),
          md: fs.readFileSync("demo/AudioCards/Cards/ac-001.md", "utf8"),
        },
      );
    }
    async function play() {
      await page.locator(".play").tap();
      await page.waitForFunction(
        () => window.error || window.view.player?.currentTime > 0.05,
        null,
        { timeout: 22000 },
      );
      const report = await page.evaluate(() => ({
        error: window.error,
        duration: window.view.player?.duration,
      }));
      assert.ok(!report.error, report.error);
      assert.ok(report.duration > 2);
      return report.duration;
    }
    await open();
    assert.equal(requests, 0);
    const duration = await play();
    assert.equal(requests, 1);
    await open();
    await context.setOffline(true);
    assert.equal(await play(), duration);
    const speed = page.locator(".ac-speed");
    await speed.tap();
    assert.equal(await speed.innerText(), "0.85×");
    assert.ok(await page.evaluate(() => window.view.player.preservesPitch));
    await speed.tap();
    await speed.tap();
    assert.equal(
      await page.evaluate(() => window.view.player.playbackRate),
      0.5,
    );
    assert.equal(await play(), duration);
    const elapsed = await page.evaluate(async () => {
      const audio = window.view.player;
      const start = audio.currentTime;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return audio.currentTime - start;
    });
    assert.ok(elapsed > 0.35 && elapsed < 0.7, "半速播放实际进度 " + elapsed);
    for (const width of [320, 360, 748]) {
      await page.setViewportSize({ width, height: 760 });
      assert.ok(
        await page
          .locator(".ac-controls button")
          .evaluateAll(
            (nodes) =>
              nodes.length === 3 &&
              nodes.every((n) => n.scrollWidth <= n.clientWidth + 1),
          ),
      );
    }
    assert.equal(requests, 1);
    assert.equal(await page.locator(".rating button").count(), 3);
    const selectMode = async (name) => {
      await page.locator(".ac-modes button", { hasText: name }).tap();
      await page
        .locator('.ac-modes [aria-pressed="true"]', { hasText: name })
        .waitFor({ timeout: 4000 });
    };
    const hiddenEnglish = async () =>
      assert.ok(
        !(await page.locator(".ac-root").textContent()).includes("Flowers"),
      );
    await page.setViewportSize({ width: 320, height: 680 });
    await selectMode("主动表达");
    const range = page.getByRole("combobox", { name: "主动表达练习范围" });
    assert.equal(await range.inputValue(), "daily");
    await range.selectOption("all");
    await page.locator(".ac-scope small", { hasText: "循环练习" }).waitFor();
    await range.selectOption("daily");
    await page.locator(".ac-daily-progress").waitFor();
    await hiddenEnglish();
    assert.equal(await page.evaluate(() => window.view.player === null), true);
    assert.match(await page.locator(".ac-prompt").textContent(), /花有再开时/);
    await page.locator(".ac-compare").tap();
    await page.waitForFunction(
      () => window.view.player?.currentTime > 0.05,
      null,
      { timeout: 5000 },
    );
    await hiddenEnglish();
    const field = page.locator(".ac-dictation");
    const compare = async () => {
      await field.tap();
      await page.keyboard.insertText("Flowers can bloom again.");
      await hiddenEnglish();
      const compareButton = page.getByRole("button", { name: "对照答案" });
      await compareButton.tap();
      assert.match(await page.locator(".answer").textContent(), /Flowers may/);
      assert.equal(await field.inputValue(), "Flowers can bloom again.");
    };
    await compare();
    await context.setOffline(false);
    await page.locator(".ac-expand").tap();
    await page.locator(".ac-task-zh").waitFor({ timeout: 3500 });
    assert.ok(await page.locator(".ac-scope").isHidden());
    assert.ok(await page.locator(".ac-daily-progress").isHidden());
    assert.ok(
      !(await page.locator(".ac-practice").textContent()).includes("We may"),
    );
    const hints = page.locator(".ac-word");
    assert.ok(await hints.first().isVisible());
    assert.deepEqual(await hints.allTextContents(), ["win back赢回"]);
    const desc = page.getByRole("button", { name: "句型说明" });
    assert.ok(await page.locator(".ac-structure").isHidden());
    await desc.tap();
    assert.ok(await page.locator(".ac-structure").isVisible());
    await desc.tap();
    await hiddenEnglish();
    const analyze = page.getByRole("button", { name: "AI 解析" });
    assert.ok(await analyze.isDisabled());
    await field.fill("We can start over, but it's hard.");
    await analyze.tap();
    await page.locator(".ac-feedback-body").waitFor({ timeout: 3000 });
    assert.match(await page.locator(".ac-feedback").textContent(), /基本达意/);
    assert.equal(await page.locator(".answer").textContent(), "");
    assert.ok(await page.locator(".ac-analysis-notes").isHidden());
    await page.getByRole("button", { name: "详细解析" }).tap();
    assert.ok(await page.locator(".ac-analysis-notes").isVisible());
    await page.getByRole("button", { name: "收起详情" }).tap();
    for (const width of [320, 360, 375, 390, 414, 748, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 760 });
      assert.ok(
        await page
          .locator(
            ".ac-scroll, .ac-task-actions button, .ac-pager button, .ac-template, .ac-words, .ac-word, .ac-topic, .ac-feedback-body, .ac-root nav",
          )
          .evaluateAll((nodes) =>
            nodes.every((n) => n.scrollWidth <= n.clientWidth + 1),
          ),
      );
      if (process.env.AC_SHOTS && [320, 390, 748].includes(width)) {
        await page.setViewportSize({
          width,
          height: width === 390 ? 844 : 960,
        });
        await page.locator(".ac-scroll").evaluate((el) => (el.scrollTop = 0));
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
        await page.screenshot({
          path: process.env.AC_SHOTS + "/practice-" + width + ".png",
        });
      }
    }
    await page.getByRole("button", { name: "查看参考" }).tap();
    assert.match(await page.locator(".answer").textContent(), /We may redo/);
    assert.ok(await page.locator(".ac-feedback-body").isHidden());
    await page.getByRole("button", { name: "再练一句" }).tap();
    assert.match(await page.locator(".ac-task-zh").textContent(), /比赛/);
    assert.equal(await field.inputValue(), "");
    await page.getByRole("button", { name: "返回原卡" }).tap();
    assert.equal(await field.inputValue(), "Flowers can bloom again.");
    await page.getByRole("button", { name: "下一张" }).tap();
    await hiddenEnglish();
    await page.locator(".ac-day-end").waitFor({ timeout: 3000 });
    await page.getByRole("button", { name: "练习全部卡片" }).tap();
    assert.deepEqual(
      await page.evaluate(() => {
        const c = window.view.records[0].c;
        return [
          c.attempts.express.count,
          c.attempts.sentence.count,
          c.history.length,
        ];
      }),
      [1, 1, 0],
    );
    await page.getByRole("button", { name: "上一张" }).tap();
    await hiddenEnglish();
    if (process.env.AC_SHOTS)
      await page
        .locator(".ac-main")
        .screenshot({ path: process.env.AC_SHOTS + "/express.png" });
    await context.setOffline(true);
    await selectMode("听力辨识");
    assert.equal(await field.inputValue(), "");
    await hiddenEnglish();
    await compare();
    await page.locator(".ac-clear").tap();
    assert.equal(await field.inputValue(), "");
    await hiddenEnglish();
    assert.equal(requests, 1);
    for (const width of [320, 360, 748]) {
      await page.setViewportSize({ width, height: 740 });
      assert.ok(
        await page
          .locator(".ac-modes button")
          .evaluateAll(
            (nodes) =>
              nodes.length === 2 &&
              nodes.every((n) => n.scrollWidth <= n.clientWidth + 1),
          ),
      );
    }
    await page.evaluate(() => window.plugin.audio.clear());
    await page.evaluate(async () => {
      const cache = window.plugin.audio;
      const data = new Uint8Array(12 * 1024 * 1024);
      data.set([255, 251]);
      for (const key of ["first", "second", "third"])
        await cache.putDisk(key, data.buffer);
      if ((await cache.readDisk("first")) || !(await cache.readDisk("third")))
        throw Error("缓存淘汰失败");
    });
    console.log(
      "移动端尺寸模拟：两种练习及口述对照、循环翻卡、模拟 AI 造句与解析、真实语音、断网重播、缓存淘汰均通过",
      {
        duration,
        requests,
      },
    );
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
