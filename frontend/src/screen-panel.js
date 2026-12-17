/**
 * 电脑屏 · 应用浮窗 —— 界面原型场景 6「唯一软件形态容器」（UC-05/06/08/09/10）
 * owner: A（张鹏）
 *
 * 点显示器 → 镜头推近到屏面正面（VIEWS.monitor）→ 本模块弹出一块**居中浮窗**
 * 承载应用内容，窗体自带电脑边框（厚边框读作「显示器外壳」）。
 * （2026-12-15 用户定稿：不再把 HTML 投影贴到屏幕 mesh 上——旧方案的镜头
 * 落点在屏背面时内容就「贴」在了背面，且投影几何复杂难维护。）
 *
 * 标签（v0.1 只做协议已有真链路的四个）：
 *   概览  GET /api/state + /api/sitting/latest —— 今日读数；协议未定义的
 *         指标（喝水次数 / 久坐时长）显示「—」，**不得补 0**（A-04）
 *   配对  GET /api/token —— 令牌 + 上报端点 + phone.html 手填页链接
 *   导入  选文件 → 解析 JSON/XML 步数 → POST /api/ingest/health
 *   隐私  静态口径说明 + GET /api/history 本地数据明细（最近 20 条）
 * 设置  GET /api/settings 与字段级更新。
 */

import { describePhone } from './steps.js';

const TABS = ['overview', 'week', 'settings', 'pairing', 'import', 'privacy'];
const TAB_LABEL = { overview: '概览', week: '近七天', settings: '设置', pairing: '配对', import: '导入', privacy: '隐私' };

/** 协议 §4.1 pose_state 枚举的中文展示（协议冻结，6 值稳定；未知值按原文显示） */
const POSE_LABEL = {
  upright: '坐直', slouch: '驼背', desk_hunch: '伏案',
  away: '离开', drinking: '喝水', unknown: '检测中',
};

function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export function createScreenPanel({ onClose, getPlantProgress } = {}) {
  const root = document.createElement('div');
  root.className = 'screen-panel';
  root.hidden = true;
  root.innerHTML = `
    <div class="screen-window">
      <header class="screen-titlebar">
        <span class="screen-title">小栖 · 电脑屏</span>
        <nav class="screen-tabs" aria-label="电脑功能">
          ${TABS.map((t) => `<button type="button" data-tab="${t}">${TAB_LABEL[t]}</button>`).join('')}
        </nav>
        <button type="button" class="screen-close" aria-label="关闭电脑屏" title="关闭（Esc 或点空白也可）">✕</button>
      </header>
      <div class="screen-body" data-body></div>
    </div>
  `;
  document.body.appendChild(root);

  const bodyEl = root.querySelector('[data-body]');
  const closeEl = root.querySelector('.screen-close');
  const tabEls = [...root.querySelectorAll('[data-tab]')];

  let open_ = false;
  let revision = 0;
  let tokenCache = null;

  // ---- 数据获取（协议 v0.1 真链路）----

  async function fetchToken() {
    if (tokenCache) return tokenCache;
    const r = await fetch('/api/token');
    tokenCache = await r.json();
    return tokenCache;
  }

  async function renderOverview() {
    const request = revision;
    bodyEl.innerHTML = '<p class="sp-loading">读取中…</p>';
    const [state, sitting] = await Promise.all([
      fetch('/api/state').then((r) => r.json()).catch(() => null),
      fetch('/api/sitting/latest').then((r) => r.json()).catch(() => null),
    ]);
    if (request !== revision) return;
    const phone = state?.phone ?? null;
    const pose = state?.pose?.state ?? null;
    const calibrated = state?.capabilities_ready?.calibrated;
    const stepView = describePhone(phone);
    const plant = getPlantProgress?.();
    const growthNote = !plant ? '同步步数后开始养成' : plant.remaining
      ? `再走 ${plant.remaining.toLocaleString()} 步可${plant.next === '小苗' ? '长成小苗' : plant.next}`
      : '已开花';
    const sit = sitting?.result;
    // 喝水（协议 v0.2 增 2）：drink.count_today 缺失 = 后端未实现 → 显「—」不补 0（A-04）
    const cups = state?.drink?.count_today != null && Number.isFinite(Number(state.drink.count_today))
      ? Number(state.drink.count_today) : null;
    // 坐姿当日统计（协议 v0.2 增 3）：sitting_today 缺失 = 后端未实现 → 显「—」不补 0。
    // 前端只做格式化，不做口径换算——久坐时长由后端直出 total_sitting_sec
    // （12-15 pi 审核第 15 条：review.md 展示层二次加工红线）
    const st = state?.sitting_today;
    const sittingTotal = st?.total_sitting_sec != null && Number.isFinite(Number(st.total_sitting_sec))
      ? Number(st.total_sitting_sec) : null;
    const sittingText = sittingTotal === null ? null
      : sittingTotal >= 3600 ? `${Math.floor(sittingTotal / 3600)}小时${Math.round((sittingTotal % 3600) / 60)}分`
      : `${Math.round(sittingTotal / 60)}分钟`;
    const sinceHms = st?.since_ts ? new Date(st.since_ts).toTimeString().slice(0, 5) : null;
    const rows = [
      ['今日步数', stepView.value ? `${stepView.value} 步` : '无数据', esc(stepView.note)],
      ['书架盆栽', plant ? plant.label : '—',
        plant ? `近 7 天 ${plant.total.toLocaleString()} 步 · ${growthNote}` : growthNote],
      ['伙伴状态', pose ? (POSE_LABEL[pose] || esc(pose)) : '—', '随伙伴动作更新'],
      ['坐姿校准', calibrated === true ? '已校准' : calibrated === false ? '未校准' : '—', '点墙上镜子可重新校准'],
      ['最近坐姿抽检', sit?.state ? (POSE_LABEL[sit.state] || esc(String(sit.state))) : '等待首检', '每分钟抽检一次'],
      ['喝水次数', cups !== null ? `${cups} 杯` : '—', cups !== null ? '点桌上的水杯记录' : '暂无饮水记录'],
      ['久坐时长', sittingText !== null ? esc(sittingText) : '—',
        sittingText !== null
          ? `起身 ${esc(String(Number(st.standup_count) || 0))} 次${sinceHms ? ` · 自 ${esc(sinceHms)} 统计` : ''}`
          : '暂无久坐记录'],
    ];
    bodyEl.innerHTML = `
      <table class="sp-table sp-overview">
        ${rows.map(([k, v, note]) => `
          <tr>
            <td class="sp-k">${k}</td>
            <td class="sp-v">${v}</td>
            <td class="sp-note">${note}</td>
          </tr>`).join('')}
      </table>
    `;
  }

  async function renderPairing() {
    const request = revision;
    bodyEl.innerHTML = '<p class="sp-loading">读取中…</p>';
    const t = await fetchToken().catch(() => null);
    if (request !== revision) return;
    if (!t) {
      bodyEl.innerHTML = '<p class="sp-error">读取 /api/token 失败（后端未启动？）</p>';
      return;
    }
    const phoneUrl = `http://${location.hostname}:8000/phone.html`;
    bodyEl.innerHTML = `
      <p class="sp-lead">手机与电脑连<b>同一 Wi-Fi</b>，任选一种接入：</p>
      <ol class="sp-steps">
        <li>手机浏览器打开手填页：<a href="${esc(phoneUrl)}" target="_blank" rel="noopener">${esc(phoneUrl)}</a></li>
        <li>或用安卓 App 扫后端控制台二维码自动配对</li>
        <li>上报协议：<code>POST /api/ingest/health</code> + 头 <code>X-Xiaoqi-Token</code></li>
      </ol>
      <p class="sp-lead">配对令牌（重置后旧令牌立即失效，手机需重新扫码/手填）：</p>
      <pre class="sp-token">${esc(t.token || '（未返回）')}</pre>
      <button type="button" class="sp-btn" data-reset-token>重置令牌</button>
      <p class="sp-note" data-reset-note>仅本机可重置（局域网设备调用返回 403）</p>
    `;
    bodyEl.querySelector('[data-reset-token]').addEventListener('click', async (e) => {
      const noteEl = bodyEl.querySelector('[data-reset-note]');
      if (!window.confirm('重置后旧令牌立即失效，手机端需要重新扫码/手填配对。确定重置？')) return;
      noteEl.textContent = '重置中…';
      try {
        // Content-Type: application/json 必须带——token/reset 有 CSRF 防护
        // （非 JSON 直接 403），不带它自己面板的按钮就会被自己拦下
        const r = await fetch('/api/token/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }).then((x) => x.json());
        if (r.ok) {
          tokenCache = { token: r.token };      // 就地换缓存，重渲染出新令牌
          if (request === revision) renderPairing();
        } else {
          noteEl.textContent = `重置失败：${r.error || '未知错误'}（本机浏览器应可重置，异常请查后端）`;
        }
      } catch (err) {
        noteEl.textContent = `重置失败：${err.message}`;
      }
    });
  }

  function renderImport() {
    bodyEl.innerHTML = `
      <p class="sp-lead">导入健康 App 导出的步数文件：JSON <code>{"steps": 3210}</code>
      或 Apple Health <code>export.xml</code>（StepCount 记录求和）。</p>
      <input type="file" accept=".json,.xml" class="sp-file" />
      <pre class="sp-result" data-import-result>尚未选择文件。</pre>
    `;
    const fileEl = bodyEl.querySelector('.sp-file');
    const resultEl = bodyEl.querySelector('[data-import-result]');
    fileEl.addEventListener('change', () => onImportFile(fileEl.files?.[0], resultEl));
  }

  async function renderWeek() {
    const request = revision;
    bodyEl.innerHTML = '<p class="sp-loading">正在读取近七天记录…</p>';
    try {
      const response = await fetch('/api/history/daily');
      if (!response.ok) throw new Error();
      const {days} = await response.json();
      if (request !== revision) return;
      const peak = Math.max(1, ...days.map(d => d.steps ?? 0));
      const show = n => Number.isFinite(n) ? n.toLocaleString() : '—';
      bodyEl.innerHTML = `
        <table class="sp-table sp-week" aria-label="近七天健康记录">
          <thead><tr><th>日期</th><th>步数</th><th>喝水（杯）</th><th>抽检（次）</th></tr></thead>
          <tbody>${days.map((d,i) => `<tr>
            <th scope="row">${i ? esc(d.day.slice(5).replace('-', '/')) : '今天'}</th>
            <td><div class="sp-step-value">${Number.isFinite(d.steps)
              ? `<meter min="0" max="${peak}" value="${d.steps}" aria-hidden="true"></meter>` : ''}
              ${show(d.steps)}</div></td>
            <td>${show(d.cups)}</td><td>${show(d.checks)}</td>
          </tr>`).join('')}</tbody>
        </table>
        <p class="sp-note">按东八区自然日统计。步数取当天最后一次同步值，横条以这七天的最高步数为基准。「—」表示没有记录。</p>`;
    } catch {
      if (request !== revision) return;
      bodyEl.innerHTML = '<p class="sp-error">暂时无法读取本机记录。</p><button class="sp-btn" type="button">重新读取</button>';
      bodyEl.querySelector('button').onclick = renderWeek;
    }
  }

  function renderPrivacy() {
    bodyEl.innerHTML = `
      <ul class="sp-privacy">
        <li>摄像头画面：<b>不落盘 · 不上传</b>（抽检只留关键点数值）</li>
        <li>姿态数据：仅关键点角度，不存图像</li>
        <li>前台应用：当前未采集</li>
        <li>步数和喝水次数：保存在本机，喝水记录只保留每日杯数和最后一次时间</li>
      </ul>
      <button type="button" class="sp-btn" data-history>查看本地数据明细</button>
      <div data-history-out></div>
    `;
    bodyEl.querySelector('[data-history]').addEventListener('click', async (e) => {
      const out = bodyEl.querySelector('[data-history-out]');
      out.innerHTML = '<p class="sp-loading">读取中…</p>';
      const now = Date.now();
      const dayStart = Math.floor((now+28800000)/86400000)*86400000-28800000;
      const q = `/api/history?from=${dayStart}&to=${now}`;
      try {
        const r = await fetch(q);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        const samples = (data.samples || []).slice(-20).reverse();
        out.innerHTML = samples.length
          ? `<table class="sp-table sp-history">
              <tr><th>时间</th><th>姿态</th><th>前台应用</th><th>步数</th></tr>
              ${samples.map((s) => `<tr>
                <td>${new Date(s.ts).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}</td>
                <td>${esc(s.pose_state ?? '—')}</td>
                <td>${esc(s.behavior_app ?? '—')}</td>
                <td>${s.steps ?? '—'}</td>
              </tr>`).join('')}
             </table>
             <p class="sp-note">今日读取 ${data.samples.length} 条，显示最近 20 条（GET /api/history）</p>`
          : '<p class="sp-note">今日暂无记录。</p>';
      } catch (err) {
        out.innerHTML = `<p class="sp-error">读取失败：${esc(err.message)}</p>`;
      }
      e.target.hidden = true;
    });
  }

  async function onImportFile(file, resultEl) {
    if (!file) return;
    try {
      resultEl.textContent = `解析 ${file.name}…`;
      const text = await file.text();
      let steps;
      if (file.name.endsWith('.json') || text.trim().startsWith('{')) {
        const data = JSON.parse(text);
        steps = Number(data.steps ?? data?.data?.steps);
      } else {
        const doc = new DOMParser().parseFromString(text, 'application/xml');
        const records = [...doc.querySelectorAll('Record[type="HKQuantityTypeIdentifierStepCount"]')];
        steps = records.reduce((sum, rec) => sum + (Number(rec.getAttribute('value')) || 0), 0);
      }
      if (!Number.isFinite(steps) || steps < 0) throw new Error('没解析出步数（字段缺失或格式不对）');
      const t = await fetchToken();
      const r = await fetch('/api/ingest/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Xiaoqi-Token': t.token },
        body: JSON.stringify({ steps: Math.round(steps), source: 'manual', device_id: 'frontend-import' }),
      });
      const resp = await r.json();
      resultEl.textContent = resp.ok
        ? `✅ 已上报 ${Math.round(steps).toLocaleString()} 步${resp.deduped ? '（60 秒窗口内重复，服务端幂等丢弃）' : ''}`
        : `❌ 上报被拒：${resp.error || JSON.stringify(resp)}`;
    } catch (err) {
      resultEl.textContent = `❌ ${err.message}`;
    }
  }

  // ---- 标签切换 ----

  // ---- 设置标签（协议 v0.2 增 4 · UC-05）：GET 回填 → 字段级 POST，改配置即生效（BR-13）----
  async function renderSettings() {
    const request = revision;
    bodyEl.innerHTML = '<p class="sp-loading">读取中…</p>';
    let s;
    try {
      const r = await fetch('/api/settings');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      s = (await r.json()).settings;
    } catch (err) {
      if (request !== revision) return;
      bodyEl.innerHTML = `<p class="sp-loading">设置读取失败：${esc(err.message)}</p>`;
      return;
    }
    if (request !== revision) return;
    const qh = s.quiet_hours || {};
    bodyEl.innerHTML = `
      <table class="sp-table sp-settings">
        <tr><td>喝水提醒间隔</td><td><input class="sp-input" data-set="drink_interval_min" type="number" min="1" max="720" value="${esc(String(s.drink_interval_min ?? 60))}"> 分钟</td></tr>
        <tr><td>起身提醒间隔</td><td><input class="sp-input" data-set="standup_interval_min" type="number" min="1" max="720" value="${esc(String(s.standup_interval_min ?? 45))}"> 分钟</td></tr>
        <tr><td>姿态变化确认时间</td><td><input class="sp-input" data-set="posture_debounce_sec" type="number" min="0" max="60" step="0.5" value="${esc(String(s.posture_debounce_sec ?? 3))}"> 秒</td></tr>
        <tr><td>起身计时重置</td><td><input class="sp-input" data-set="standup_reset_sec" type="number" min="5" max="3600" value="${esc(String(s.standup_reset_sec ?? 60))}"> 秒<span class="sp-note">（持续离开座位达到该时长后计为起身）</span></td></tr>
        <tr><td>静默时段</td><td>
          <input class="sp-input" data-qh="from" type="time" value="${esc(qh.from || '22:00')}"> 至
          <input class="sp-input" data-qh="to" type="time" value="${esc(qh.to || '07:00')}">
          <label class="sp-quiet-off"><input type="checkbox" data-qh="off" ${s.quiet_hours ? '' : 'checked'}> 不启用</label>
        </td></tr>
        <tr><td>摄像头</td><td><label><input type="checkbox" data-set="camera_enabled" ${s.camera_enabled ? 'checked' : ''}> 启用（改动需重启后端生效）</label></td></tr>
      </table>
      <button type="button" class="sp-btn" data-save-settings>保存设置</button>
      <p class="sp-note" data-settings-note>偏好保存在本机，重启后保留。静默时段仍显示画面提示。</p>
    `;
    bodyEl.querySelector('[data-save-settings]').addEventListener('click', async (e) => {
      const note = bodyEl.querySelector('[data-settings-note]');
      const button = e.currentTarget;
      const payload = {};
      for (const input of bodyEl.querySelectorAll('[data-set]')) {
        const key = input.dataset.set;
        input.required = input.type === 'number';
        if (!input.reportValidity()) return;
        const value = input.type === 'checkbox' ? input.checked : input.valueAsNumber;
        if (value !== s[key]) payload[key] = value;
      }
      const quiet = !bodyEl.querySelector('[data-qh="off"]').checked;
      const hours = quiet ? {} : null;
      for (const input of bodyEl.querySelectorAll('input[type="time"]')) {
        input.required = quiet;
        if (!input.reportValidity()) return;
        if (quiet) hours[input.dataset.qh] = input.value;
      }
      if (hours?.from !== s.quiet_hours?.from || hours?.to !== s.quiet_hours?.to) {
        payload.quiet_hours = hours;
      }
      button.disabled = true;
      note.textContent = '正在保存…';
      try {
        const r = await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then((x) => x.json());
        if (!r.ok) {
          note.textContent = `保存失败：${r.error}${r.field ? `（字段 ${r.field}）` : ''}`;
          return;
        }
        Object.assign(s,payload);
        note.textContent = r.pending_restart
          ? '已保存到本机。重启后端后，摄像头设置才会生效。'
          : '已保存到本机，重启后保留。';
      } catch (err) {
        note.textContent = `保存失败：${err.message}`;
      } finally {
        button.disabled = false;
      }
    });
  }

  function renderTab(tab) {
    revision++;
    bodyEl.scrollTop = 0;
    tabEls.forEach((el) => {
      const active = el.dataset.tab === tab;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-pressed', String(active));
      if (active) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    if (tab === 'overview') renderOverview();
    else if (tab === 'week') renderWeek();
    else if (tab === 'settings') renderSettings();
    else if (tab === 'pairing') renderPairing();
    else if (tab === 'import') renderImport();
    else renderPrivacy();
  }

  tabEls.forEach((el) => el.addEventListener('click', () => renderTab(el.dataset.tab)));
  closeEl.addEventListener('click', () => closePanel());

  // ---- 开关 ----

  function openWith(tab = 'overview') {
    open_ = true;
    root.hidden = false;
    renderTab(tab);
  }

  function closePanel() {
    if (!open_) return;
    revision++;
    open_ = false;
    root.hidden = true;
    onClose?.(); // pi 终验：✕ 关浮窗后 monitor 淡出还挂着，轨道一拖见幽灵
  }

  return {
    /** 打开应用浮窗（默认落在「概览」标签） */
    open: openWith,
    close: closePanel,
    toggle() {
      open_ ? closePanel() : openWith();
    },
    get isOpen() {
      return open_;
    },
  };
}
