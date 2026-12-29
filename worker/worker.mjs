// 保留线上 Worker 的 WebSocket 接口，复用 englishPodStudy 的 Edge TTS 客户端。
import {generateSecMsGec} from "./edgeToken.mjs";
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_FULL_VERSION = '143.0.3650.75';
const CHROMIUM_MAJOR = CHROMIUM_FULL_VERSION.split('.')[0];
const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;

async function normalizeWebSocketPayload(payload) {
  if (payload instanceof Blob) {
    return payload.arrayBuffer();
  }
  return payload;
}

function createOrderedWebSocketForwarder(target, onError = () => {}) {
  let pending = Promise.resolve();
  return (payload) => {
    pending = pending
      .then(async () => target.send(await normalizeWebSocketPayload(payload)))
      .catch(onError);
    return pending;
  };
}

export default {
  async fetch(request, env, ctx) {
    const upgradeHeader = request.headers.get("Upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return new Response("请通过 WebSocket 连接此 Worker 代理服务 (WSS)", { status: 400 });
    }

    // 1. 创建本地与客户端交互的 WebSocket 对
    const [client, server] = new WebSocketPair();

    // 2. 构造微软 Edge-TTS WebSocket URL 与安全鉴权 Token
    const gecToken = generateSecMsGec();
    const msUrl =
      `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1` +
      `?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
      `&Sec-MS-GEC=${gecToken}` +
      `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;

    const muid = crypto.randomUUID().replaceAll("-", "").toUpperCase();
    const msHeaders = {
      "Upgrade": "websocket",
      "Connection": "Upgrade",
      "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR}.0.0.0`,
      "Origin": "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
      "Cookie": "muid="+muid+";",
      "Pragma": "no-cache",
      "Cache-Control": "no-cache",
      "Sec-WebSocket-Version": "13",
      "Accept-Encoding": "gzip, deflate, br, zstd",
      "Accept-Language": "en-US,en;q=0.9"
    };

    try {
      const msResponse = await fetch(msUrl, {
        headers: msHeaders
      });

      const msWs = msResponse.webSocket;
      if (!msWs) {
        console.warn("Edge TTS HTTP", msResponse.status);
        return new Response("无法与微软 Edge-TTS 服务建立 WebSocket 连接", { status: 502 });
      }

      // 4. 双向透传事件绑定（先绑定监听器，后 accept() 激活，避免连接初期的并发数据帧丢失）
      
      // Cloudflare 会把微软的二进制帧表示为 Blob，必须转成 ArrayBuffer。
      // 使用 Promise 队列可避免异步转换导致音频分片乱序。
      const forwardToMicrosoft = createOrderedWebSocketForwarder(msWs, () => server.close());
      const forwardToClient = createOrderedWebSocketForwarder(server, () => msWs.close());

      // 本地插件 -> Worker -> 微软
      server.addEventListener("message", (event) => {
        void forwardToMicrosoft(event.data);
      });

      // 微软 -> Worker -> 本地插件
      msWs.addEventListener("message", (event) => {
        void forwardToClient(event.data);
      });

      // 错误与关闭状态同步传播，添加故障诊断指示器
      server.addEventListener("close", (event) => {
        try {msWs.close()} catch {}
      });
      msWs.addEventListener("close", (event) => {
        // 如果微软单方面断开，向客户端推送明文诊断消息，帮助定位问题
        try {
          server.send(`[SYSTEM_ERROR] 微软断开了 WebSocket 连接。状态码: ${event.code}, 原因: ${event.reason || '无'}`);
        } catch (e) {}
        try {server.close()} catch {}
      });

      server.addEventListener("error", () => msWs.close());
      msWs.addEventListener("error", (event) => {
        try {
          server.send(`[SYSTEM_ERROR] 微软连接发生异常: ${event.message || '未知错误'}`);
        } catch (e) {}
        server.close();
      });

      // 5. 绑定完所有事件后，最后调用 accept() 激活连接管道
      server.accept();
      msWs.accept();

      // 6. 握手成功，返回给客户端 101 Switching Protocols 状态
      return new Response(null, {
        status: 101,
        webSocket: client
      });

    } catch (err) {
      return new Response("语音服务连接失败", { status: 502 });
    }
  }
};
