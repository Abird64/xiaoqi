/**
 * 退出小栖 —— 网页上的「关掉这个程序」出口。
 *
 * 为什么需要它：启动小栖.sh 用 setsid 把后端和前端彻底脱离终端，
 * 关终端窗口、关浏览器都不会停服务，只能手动开终端敲 ./启动小栖.sh stop。
 * 这个模块把那个出口搬到网页里。
 *
 * 边界（与后端 /api/shutdown 一致）：
 * - 只有本机能退。后端按 TCP 对端判回环，再加 Content-Type + Sec-Fetch-Site
 *   双 CSRF 防护；局域网里的手机即使打开网页也点不动这个按钮。
 * - 退出范围是整个小栖：后端 + 前端 dev server。
 */

/** 退出说明：确认框里的正文。单独导出便于测试断言文案。 */
export const EXIT_CONFIRM_TEXT = '退出小栖会关掉后端和网页服务，手机将无法继续同步步数。确定退出？';

/**
 * 调后端退出接口。
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetchImpl]  注入用；默认 globalThis.fetch
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export async function requestShutdown({ fetchImpl = globalThis.fetch } = {}) {
  try {
    const r = await fetchImpl('/api/shutdown', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!r.ok) {
      let error = 'HTTP ' + r.status;
      try {
        const body = await r.json();
        if (body?.error) error = body.error;
      } catch {
        /* 不是 JSON 响应，保留状态码 */
      }
      return { ok: false, error };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'NETWORK' };
  }
}

/**
 * 退出小栖：确认 → 调接口 → 成功则关闭页面。
 *
 * 关掉页面是关键一步：后端会先回响应再停，前端拿到 200 后如果还留在页面上，
 * WS 会疯狂重连（live.js 的退避最长 30s），页面上会一直闪「连接中断」。
 * window.close() 对非脚本开的标签页无效，所以这里同时把页面内容换成
 * 「已退出」提示，让用户明确知道发生了什么，而不是盯着一个死掉的界面。
 *
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {() => boolean} [opts.confirm]  确认框；默认 window.confirm
 * @param {() => void} [opts.onStopped]   退出成功后的收尾（关 WS 等）
 * @param {Window} [opts.window]          注入用；默认 globalThis.window
 * @returns {Promise<boolean>} 是否真的退出了
 */
export async function quitApp({
  fetchImpl = globalThis.fetch,
  confirm = () => globalThis.confirm(EXIT_CONFIRM_TEXT),
  onStopped = () => {},
  window: win = globalThis.window,
} = {}) {
  if (!confirm()) return false;
  const result = await requestShutdown({ fetchImpl });
  if (!result.ok) return false;
  onStopped();
  try {
    win.close();
  } catch {
    /* 浏览器可能拒绝关掉非脚本打开的标签页 */
  }
  showStoppedNotice(win);
  return true;
}

/** 退出后替换页面内容：让人一眼看出「已经关掉了」，而不是界面卡住不动。 */
export function showStoppedNotice(win = globalThis.window) {
  const doc = win?.document;
  if (!doc?.body) return;
  doc.body.innerHTML = `
    <div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;
                flex-direction:column;gap:10px;font-family:system-ui,sans-serif;color:#3c4a44;background:#f4f1e8">
      <strong style="font-size:18px">小栖已退出</strong>
      <span style="font-size:13px;opacity:.75">后端与网页服务已关闭，可以关掉这个标签页了。</span>
    </div>`;
}
