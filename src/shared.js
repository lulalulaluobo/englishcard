// 视图、设置与服务共用的常量和小工具。
const type = "audio-cards";
const modes = {
  listen: {
    title: "听力辨识",
    icon: "headphones",
    labels: ["没听懂", "吃力", "听懂"],
    rating: "按第一遍听懂的程度评分",
  },
  express: {
    title: "主动表达",
    icon: "message-circle",
    labels: ["没说出", "有点卡顿", "流畅表达"],
    rating: "按独立表达的流畅程度评分",
  },
};
const reviewRates = [1, 0.85, 0.7, 0.5];
const draft = (voice) => ({ en: "", zh: "", voice });
const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
const keyName = "audio-cards-deepseek";
const hasEnglish = (s) => /[a-zA-Z]/.test(s);
const hasKey = (app) => !!app.secretStorage?.getSecret(keyName)?.trim();
const needsTranslation = (c) => !c.zh?.trim() && hasEnglish(c.en);
module.exports = {
  type,
  modes,
  reviewRates,
  draft,
  uid,
  keyName,
  hasEnglish,
  hasKey,
  needsTranslation,
};
