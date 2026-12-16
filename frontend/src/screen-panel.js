/**
 * 电脑屏 · 屏内应用窗 —— 界面原型场景 6「唯一软件形态容器」（UC-05/06/08/09/10）
 * owner: A（张鹏）
 *
 * 点显示器 → 镜头推近（VIEWS.monitor）→ 本模块把一块 HTML 面板贴进显示器
 * 屏幕区域（原型建议：HTML 覆盖层贴屏，不烘焙进 3D 材质——能复用 CSS）。
 *
 * 贴屏方式：每帧把 screen mesh 的 4 个角投影到屏幕坐标，外层用 clip-path
 * 裁出屏形（透视下是梯形也能贴住），内容层用包围盒 + padding 近似仿射。
 * 推近飞行期间跟随，结束后静止；用户再拖拽轨道也能跟上。
 *
 * 标签（v0.1 只做协议已有真链路的四个）：
 *   概览  GET /api/state + /api/sitting/latest —— 今日读数；协议未定义的
 *         指标（喝水次数 / 久坐时长）显示「—」，**不得补 0**（A-04）
 *   配对  GET /api/token —— 令牌 + 上报端点 + phone.html 手填页链接
 *   导入  选文件 → 解析 JSON/XML 步数 → POST /api/ingest/health（UC-09 兜底）
 *   隐私  静态口径说明 + GET /api/history 本地数据明细（最近 20 条）
 * 「设置」标签暂缺：后端无读写配置端点，等协议增补后再做（不造假开关）。
 */
import * as THREE from 'three';

const CORNERS_LOCAL = [
  [-0.275, 0.15], // 左上（PlaneGeometry 0.55×0.30 中心在 mesh 原点）
  [0.275, 0.15],
  [0.275, -0.15],
  [-0.275, -0.15],
];

const TABS = ['overview', 'settings', 'pairing', 'import', 'privacy'];
const TAB_LABEL = { overview: '概览', settings: '设置', pairing: '配对', import: '导入', privacy: '隐私' };

/** 协议 §4.1 pose_state 枚举的中文展示（协议冻结，6 值稳定；未知值按原文显示）
 *  2026-12-16 起抽检通道 sitting 的 state 为模型输出 normal / abnormal，一并补上 */
const POSE_LABEL = {
  upright: '坐直', slouch: '驼背', desk_hunch: '伏案',
  away: '离开', drinking: '喝水', unknown: '检测中',
  normal: '正常', abnormal: '异常',
};

function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export function createScreenPanel({ camera, renderer, onChanged } = {}) {
  const root = document.createElement('div');
  root.className = 'screen-panel';
  root.hidden = true;
  root.innerHTML = `
    <div class="screen-window">
      <header class="screen-titlebar">
        <span class="screen-title">小栖 · 电脑屏</span>
        <nav class="screen-tabs">
          ${TABS.map((t) => `<button type="button" data-tab="${t}">${TAB_LABEL[t]}</button>`).join('')}
        </nav>
        <button type="button" class="screen-close" title="关闭（Esc 或点空白也可）">✕</button>
      </header>
      <div class="screen-body" data-body></div>
    </div>
  `;
  document.body.appendChild(root);

  const bodyEl = root.querySelector('[data-body]');
  const closeEl = root.querySelector('.screen-close');
  const tabEls = [...root.querySelectorAll('[data-tab]')];
  const winEl = root.querySelector('.screen-window');

  let screenMesh = null;
  let open_ = false;
  let currentTab = 'overview';
  let tokenCache = null;
  const cornerVecs = CORNERS_LOCAL.map(([x, y]) => new THREE.Vector3(x, y, 0));
  const tmp = new THREE.Vector3();

  // ---- 数据获取（协议 v0.1 真链路）----

  async function fetchToken() {
    if (tokenCache) return tokenCache;
    const r = await fetch('/api/token');
    tokenCache = await r.json();
    return tokenCache;
  }

  async function renderOverview() {
    bodyEl.innerHTML = '<p class="sp-loading">读取中…</p>';
    const [state, sitting] = await Promise.all([
      fetch('/api/state').then((r) => r.json()).catch(() => null),
      fetch('/api/sitting/latest').then((r) => r.json()).catch(() => null),
    ]);
    const phone = state?.phone ?? null;
    const pose = state?.pose?.state ?? null;
    const calibrated = state?.capabilities_ready?.calibrated;
    const steps = phone && Number.isFinite(Number(phone.steps)) ? Number(phone.steps).toLocaleString() : '';
    const synced = phone?.ts ? new Date(phone.ts).toTimeString().slice(0, 8) : '';
    const phoneStale = phone?.stale === true;
    const sit = sitting?.result;
    // 喝水（协议 v0.2 增 2）：drink.count_today 缺失 = 后端未实现 → 显「—」不补 0（A-04）
    const cups = state?.drink && Number.isFinite(Number(state.drink.count_today))
      ? Number(state.drink.count_today) : null;
    // 坐姿当日统计（协议 v0.2 增 3）：sitting_today 缺失 = 后端未实现 → 显「—」不补 0。
    // 前端只做格式化，不做口径换算——久坐时长由后端直出 total_sitting_sec
    // （12-15 pi 审核第 15 条：review.md 展示层二次加工红线）
    const st = state?.sitting_today;
    const sittingTotal = st && Number.isFinite(Number(st.total_sitting_sec))
      ? Number(st.total_sitting_sec) : null;
    const sittingText = sittingTotal === null ? null
      : sittingTotal >= 3600 ? `${Math.floor(sittingTotal / 3600)}小时${Math.round((sittingTotal % 3600) / 60)}分`
      : `${Math.round(sittingTotal / 60)}分钟`;
    const sinceHms = st?.since_ts ? new Date(st.since_ts).toTimeString().slice(0, 5) : null;
    const rows = [
      ['今日步数', steps ? `${esc(steps)} 步` : '无数据', steps ? (phoneStale ? '已断流（超 15 分钟未上报）' : `手机同步 ${esc(synced)}`) : '等待手机同步'],
      ['伙伴状态', pose ? (POSE_LABEL[pose] || esc(pose)) : '—', '由服务端状态机驱动'],
      ['坐姿校准', calibrated === true ? '已校准' : calibrated === false ? '未校准' : '—', '点墙上镜子可重新校准'],
      ['最近坐姿抽检', sit?.state ? (POSE_LABEL[sit.state] || esc(String(sit.state))) : '等待首检', '60 秒一轮 · 独立通道'],
      ['喝水次数', cups !== null ? `${cups} 杯` : '—', cups !== null ? '点桌上的水杯记录（UC-03）' : '计数接口待协议增补'],
      ['久坐时长', sittingText !== null ? esc(sittingText) : '—',
        sittingText !== null
          ? `起身 ${esc(String(Number(st.standup_count) || 0))} 次${sinceHms ? ` · 自 ${esc(sinceHms)} 统计` : ''}`
          : '统计接口待协议增补'],
    ];
    bodyEl.innerHTML = `
      <table class="sp-table">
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
    bodyEl.innerHTML = '<p class="sp-loading">读取中…</p>';
    const t = await fetchToken().catch(() => null);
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
      <button type="button" class="sp-btn" data-reset-token>重置令牌（UC-08）</button>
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
          renderPairing();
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
      <p class="sp-lead">导入健康 App 导出的步数文件（UC-09 兜底）：JSON <code>{"steps": 3210}</code>
      或 Apple Health <code>export.xml</code>（StepCount 记录求和）。</p>
      <input type="file" accept=".json,.xml" class="sp-file" />
      <pre class="sp-result" data-import-result>尚未选择文件。</pre>
    `;
    const fileEl = bodyEl.querySelector('.sp-file');
    const resultEl = bodyEl.querySelector('[data-import-result]');
    fileEl.addEventListener('change', () => onImportFile(fileEl.files?.[0], resultEl));
  }

  function renderPrivacy() {
    bodyEl.innerHTML = `
      <ul class="sp-privacy">
        <li>摄像头画面：<b>不落盘 · 不上传</b>（抽检只留关键点数值）</li>
        <li>姿态数据：仅关键点角度，不存图像</li>
        <li>前台应用：仅应用名称 + 使用时长</li>
        <li>步数：本地记录，不上传第三方</li>
      </ul>
      <button type="button" class="sp-btn" data-history>查看本地数据明细</button>
      <div data-history-out></div>
    `;
    bodyEl.querySelector('[data-history]').addEventListener('click', async (e) => {
      const out = bodyEl.querySelector('[data-history-out]');
      out.innerHTML = '<p class="sp-loading">读取中…</p>';
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const q = `/api/history?from=${dayStart.getTime()}&to=${Date.now()}`;
      try {
        const r = await fetch(q);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        const samples = (data.samples || []).slice(-20).reverse();
        out.innerHTML = samples.length
          ? `<table class="sp-table sp-history">
              <tr><th>时间</th><th>姿态</th><th>前台应用</th><th>步数</th></tr>
              ${samples.map((s) => `<tr>
                <td>${new Date(s.ts).toTimeString().slice(0, 8)}</td>
                <td>${esc(s.pose_state ?? '—')}</td>
                <td>${esc(s.behavior_app ?? '—')}</td>
                <td>${s.steps ?? '—'}</td>
              </tr>`).join('')}
             </table>
             <p class="sp-note">今日共 ${data.samples.length} 条，显示最近 20 条（GET /api/history）</p>`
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
      onChanged?.('import-done');
    } catch (err) {
      resultEl.textContent = `❌ ${err.message}`;
    }
  }

  // ---- 标签切换 ----

  // ---- 设置标签（协议 v0.2 增 4 · UC-05）：GET 回填 → 字段级 POST，改配置即生效（BR-13）----
  async function renderSettings() {
    bodyEl.innerHTML = '<p class="sp-loading">读取中…</p>';
    let s;
    try {
      const r = await fetch('/api/settings');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      s = (await r.json()).settings;
    } catch (err) {
      bodyEl.innerHTML = `<p class="sp-loading">设置读取失败：${esc(err.message)}</p>`;
      return;
    }
    const qh = s.quiet_hours || {};
    bodyEl.innerHTML = `
      <table class="sp-table sp-settings">
        <tr><td>喝水提醒间隔</td><td><input class="sp-input" data-set="drink_interval_min" type="number" min="1" max="720" value="${esc(String(s.drink_interval_min ?? 60))}"> 分钟</td></tr>
        <tr><td>起身提醒间隔</td><td><input class="sp-input" data-set="standup_interval_min" type="number" min="1" max="720" value="${esc(String(s.standup_interval_min ?? 45))}"> 分钟</td></tr>
        <tr><td>姿态防抖</td><td><input class="sp-input" data-set="posture_debounce_sec" type="number" min="0" max="60" step="0.5" value="${esc(String(s.posture_debounce_sec ?? 3))}"> 秒</td></tr>
        <tr><td>起身计时重置</td><td><input class="sp-input" data-set="standup_reset_sec" type="number" min="5" max="3600" value="${esc(String(s.standup_reset_sec ?? 60))}"> 秒<span class="sp-note">（= 状态机 away 判定防抖，影响离开判定与起身计数）</span></td></tr>
        <tr><td>静默时段</td><td>
          <input class="sp-input" data-qh="from" type="time" value="${esc(qh.from || '22:00')}"> 至
          <input class="sp-input" data-qh="to" type="time" value="${esc(qh.to || '07:00')}">
          <label class="sp-quiet-off"><input type="checkbox" data-qh="off" ${s.quiet_hours ? '' : 'checked'}> 不启用</label>
        </td></tr>
        <tr><td>摄像头</td><td><label><input type="checkbox" data-set="camera_enabled" ${s.camera_enabled ? 'checked' : ''}> 启用（改动需重启后端生效）</label></td></tr>
      </table>
      <button type="button" class="sp-btn" data-save-settings>保存设置</button>
      <p class="sp-note" data-settings-note>保存即生效（BR-13）· 本次运行有效，重启恢复 config.yaml；静默时段内只压声音，视觉照常（BR-06）</p>
    `;
    bodyEl.querySelector('[data-save-settings]').addEventListener('click', async (e) => {
      const note = bodyEl.querySelector('[data-settings-note]');
      const num = (sel, fallback) => {
        const v = Number(bodyEl.querySelector(sel).value);
        return Number.isFinite(v) ? v : fallback;
      };
      const qhOff = bodyEl.querySelector('[data-qh="off"]').checked;
      const payload = {
        drink_interval_min: num('[data-set="drink_interval_min"]', 60),
        standup_interval_min: num('[data-set="standup_interval_min"]', 45),
        posture_debounce_sec: num('[data-set="posture_debounce_sec"]', 3),
        standup_reset_sec: num('[data-set="standup_reset_sec"]', 60),
        camera_enabled: bodyEl.querySelector('[data-set="camera_enabled"]').checked,
      };
      if (!qhOff) {
        payload.quiet_hours = {
          from: bodyEl.querySelector('[data-qh="from"]').value || '22:00',
          to: bodyEl.querySelector('[data-qh="to"]').value || '07:00',
        };
      } else {
        payload.quiet_hours = null;
      }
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
        note.textContent = `已保存：${r.applied.join('、')} 生效`
          + (r.pending_restart ? '；摄像头项需重启后端' : '');
      } catch (err) {
        note.textContent = `保存失败：${err.message}`;
      }
    });
  }

  function renderTab(tab) {
    currentTab = tab;
    tabEls.forEach((el) => el.classList.toggle('is-active', el.dataset.tab === tab));
    if (tab === 'overview') renderOverview();
    else if (tab === 'settings') renderSettings();
    else if (tab === 'pairing') renderPairing();
    else if (tab === 'import') renderImport();
    else renderPrivacy();
  }

  tabEls.forEach((el) => el.addEventListener('click', () => renderTab(el.dataset.tab)));
  closeEl.addEventListener('click', () => closePanel());

  // ---- 贴屏几何：screen mesh 四角 → 屏幕坐标 ----

  function projectCorner(worldV) {
    worldV.project(camera);
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    return [(worldV.x + 1) / 2 * w, (1 - (worldV.y + 1) / 2) * h];
  }

  // ---- 开关与贴屏几何 ----

  function openWith(screenMeshArg, tab = 'overview') {
    screenMesh = screenMeshArg;
    open_ = true;
    root.hidden = false;
    renderTab(tab);
    align();
    onChanged?.('open');
  }

  function closePanel() {
    if (!open_) return;
    open_ = false;
    root.hidden = true;
    onChanged?.('close');
  }

  function align() {
    if (!open_ || !screenMesh) return;
    screenMesh.updateWorldMatrix(true, false);
    // cornerVecs 是本地角点常量；localToWorld 会就地改写传入向量，
    // 必须经 tmp 拷贝后再变换，否则第二次起坐标被污染、屏窗飞走。
    const px = cornerVecs.map((v) => {
      tmp.copy(v);
      screenMesh.localToWorld(tmp);
      return projectCorner(tmp);
    });
    const xs = px.map((p) => p[0]);
    const ys = px.map((p) => p[1]);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const width = Math.max(...xs) - left;
    const height = Math.max(...ys) - top;
    winEl.style.left = `${left}px`;
    winEl.style.top = `${top}px`;
    winEl.style.width = `${width}px`;
    winEl.style.height = `${height}px`;
    // 透视下是梯形：clip-path 按真实四角裁形，内容层在包围盒内近似仿射
    winEl.style.clipPath = `polygon(${px.map(([x, y]) => `${x - left}px ${y - top}px`).join(', ')})`;
  }

  return {
    /** 打开屏内应用窗；screenMesh 传 room 里的 NAME.screen 网格 */
    open: openWith,
    close: closePanel,
    toggle(screenMeshArg) {
      open_ ? closePanel() : openWith(screenMeshArg);
    },
    get isOpen() {
      return open_;
    },
    /** 渲染循环每帧调用（飞行/拖拽期间跟随屏幕投影） */
    update() {
      if (open_) align();
    },
  };
}
