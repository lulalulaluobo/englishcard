// 复用 yt-tts/extension/src/tts/providers/edge.ts（9bb7d4f）的 WebSocket 协议与分帧解析。
const endpoint = "wss://etts.lucc.fun/";
class EdgeProxyError extends Error {
  code;
  constructor(message, code) {
    super(message), (this.code = code);
  }
}
const escapeXml = (text) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[char],
  );
class EdgeTtsProvider {
  async synthesize(text, options) {
    if (options.signal?.aborted)
      throw new EdgeProxyError("配音已取消", "CANCELLED");
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(endpoint);
      ws.binaryType = "arraybuffer";
      const chunks = [];
      let settled = false;
      let requestStarted = false;
      let audioBytes = 0;
      let activityTimer;
      const totalTimer = setTimeout(
        () =>
          fail(new EdgeProxyError("配音超过总时限，请重试此片段", "TIMEOUT")),
        45_000,
      );
      const cleanup = () => {
        clearTimeout(activityTimer);
        clearTimeout(totalTimer);
        options.signal?.removeEventListener("abort", abort);
        if (ws.readyState !== WebSocket.CLOSED) ws.close();
      };
      const fail = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const abort = () => fail(new EdgeProxyError("配音已取消", "CANCELLED"));
      const deadline = (ms, message) => {
        clearTimeout(activityTimer);
        activityTimer = setTimeout(
          () => fail(new EdgeProxyError(message, "TIMEOUT")),
          ms,
        );
      };
      options.signal?.addEventListener("abort", abort, {
        once: true,
      });
      deadline(6000, "连接 etts.lucc.fun 超时");
      ws.onopen = () => {
        requestStarted = true;
        const timestamp = new Date()
          .toUTCString()
          .replace("GMT", "GMT+0000 (Coordinated Universal Time)");
        const requestId = Array.from(
          crypto.getRandomValues(new Uint8Array(16)),
          (n) => n.toString(16).padStart(2, "0"),
        ).join("");
        ws.send(
          `X-Timestamp:${timestamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
            JSON.stringify({
              context: {
                synthesis: {
                  audio: {
                    metadataoptions: {
                      sentenceBoundaryEnabled: "true",
                      wordBoundaryEnabled: "false",
                    },
                    outputFormat: "audio-24khz-48kbitrate-mono-mp3",
                  },
                },
              },
            }),
        );
        const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${escapeXml(options.voice)}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;
        ws.send(
          `X-RequestId:${requestId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${timestamp}Z\r\nPath:ssml\r\n\r\n${ssml}`,
        );
        deadline(25_000, "语音服务未返回首段音频");
      };
      ws.onmessage = (event) => {
        if (settled) return;
        if (typeof event.data === "string") {
          if (event.data === "[object Blob]") {
            fail(
              new EdgeProxyError(
                "代理未正确转发二进制音频，请升级代理",
                "PROTOCOL",
              ),
            );
          } else if (event.data.includes('"type":"auth.error"')) {
            fail(
              new EdgeProxyError(
                "代理仍使用旧版配对协议，请更新本地助手或 Worker",
                "PROTOCOL",
              ),
            );
          } else if (event.data.startsWith("[SYSTEM_ERROR]")) {
            fail(
              new EdgeProxyError(
                event.data.replace(/^\[SYSTEM_ERROR\]\s*/, "语音服务错误："),
                "UPSTREAM",
              ),
            );
          } else if (event.data.includes("Path:turn.end")) {
            if (!audioBytes) {
              fail(new EdgeProxyError("语音服务没有返回音频", "UPSTREAM"));
              return;
            }
            settled = true;
            cleanup();
            resolve(
              new Blob(chunks, {
                type: "audio/mpeg",
              }),
            );
          }
        } else if (event.data instanceof ArrayBuffer) {
          const buffer = event.data;
          if (buffer.byteLength < 2) {
            fail(new EdgeProxyError("音频帧不完整", "PROTOCOL"));
            return;
          }
          const headerLength = new DataView(buffer).getUint16(0);
          if (headerLength > buffer.byteLength - 2) {
            fail(new EdgeProxyError("音频帧头长度无效", "PROTOCOL"));
            return;
          }
          const header = new TextDecoder().decode(
            new Uint8Array(buffer, 2, headerLength),
          );
          if (!/(?:^|\r\n)Path:audio(?:\r\n|$)/i.test(header)) return;
          const bytes = new Uint8Array(buffer, 2 + headerLength);
          audioBytes += bytes.length;
          if (audioBytes > 16 * 1024 * 1024) {
            fail(new EdgeProxyError("单段音频超过大小限制", "PROTOCOL"));
            return;
          }
          if (bytes.length) chunks.push(bytes);
          deadline(20_000, "音频传输停顿超时，请重试此片段");
        }
      };
      ws.onerror = () =>
        fail(
          new EdgeProxyError(
            "无法连接 etts.lucc.fun，请检查网络或稍后重试",
            requestStarted ? "UPSTREAM" : "NETWORK",
          ),
        );
      ws.onclose = () =>
        fail(
          new EdgeProxyError(
            "配音完成前连接已关闭",
            requestStarted ? "UPSTREAM" : "NETWORK",
          ),
        );
    });
  }
}

module.exports = { endpoint, EdgeTtsProvider };
