import { volumeText } from './cup.js';
import { pairingLink, drawPairingCode } from './pairing.js';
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

import { sumToday } from './import-steps.js';
import { actions, describeCheck } from './partner-status.js';
import { describePhone } from './steps.js';
import {
  HOURS, PHASES, barPercent, dailyRanking, describeUsage, formatDuration, hourIcon, hourPhase,
  phaseLabel, phaseUsage,
} from './app-usage.js';
import { quitApp } from './exit-app.js';

const TABS = ['overview', 'week', 'usage', 'settings', 'pairing', 'import', 'privacy', 'exit'];
const TAB_LABEL = { overview: '概览', week: '近七天', usage: '应用时长', settings: '设置', pairing: '配对', import: '导入', privacy: '隐私', exit: '退出' };

// 九个时段各一张柱顶图标：半夜满月、凌晨残月、清晨日出、上午/中午/下午
// 三种太阳（晨光 / 当空 / 云影）、傍晚日落、夜晚残月、深夜残月加星。
// 全部是静态 SVG，不含外部图片，也不把任何动态内容拼进 innerHTML。
const USAGE_ICONS = {
  midnight: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="6.1" fill="currentColor"/><circle cx="9.6" cy="10.2" r="1.1" fill="#000" opacity=".16"/><circle cx="14.2" cy="14" r="1.5" fill="#000" opacity=".16"/><circle cx="13.4" cy="8.4" r=".7" fill="#000" opacity=".16"/><circle cx="4" cy="5" r="1" fill="currentColor"/><circle cx="19.6" cy="7" r=".8" fill="currentColor"/></svg>`,
  predawn: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14.9 4.2a6.4 6.4 0 1 0 4.4 10.9A5.4 5.4 0 0 1 14.9 4.2Z" fill="currentColor"/><path d="M5 19h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="6" cy="6" r=".9" fill="currentColor"/></svg>`,
  early: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 19h16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M8 19a4 4 0 0 1 8 0Z" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 5v3M12 5l-1.3 1.3M12 5l1.3 1.3M6.6 12.4l1.4-1.4M17.4 12.4l-1.4-1.4"/></g></svg>`,
  morning: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.1" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 2.4v2.1M12 19.5v2.1M2.4 12h2.1M19.5 12h2.1M5.2 5.2l1.5 1.5M17.3 17.3l1.5 1.5M18.8 5.2l-1.5 1.5M6.7 17.3l-1.5 1.5"/></g></svg>`,
  noon: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.9" fill="currentColor"/><circle cx="12" cy="12" r="7.3" fill="none" stroke="currentColor" stroke-width="1.1" opacity=".5"/><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 1.8v1.6M12 20.6v1.6M1.8 12h1.6M20.6 12h1.6M4.8 4.8l1.2 1.2M18 18l1.2 1.2M19.2 4.8L18 6M6 18l-1.2 1.2"/></g></svg>`,
  afternoon: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.4" cy="10.4" r="3.7" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M10.4 2.8v1.9M10.4 16.1v1.9M2.8 10.4h1.9M16.1 10.4h1.9M5 5l1.4 1.4M14.4 14.4L15.8 15.8M15.8 5l-1.4 1.4M6.4 14.4 5 15.8"/></g><path d="M13.2 18h4.6a1.9 1.9 0 0 0 .1-3.8 2.4 2.4 0 0 0-4.4-.7 2 2 0 0 0-.3 4.5Z" fill="currentColor" opacity=".6"/></svg>`,
  dusk: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 19h16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M8 19a4 4 0 0 1 8 0Z" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 4v3.4M12 7.4l-1.4-1.4M12 7.4l1.4-1.4M6.4 12.8l1.5-1.5M17.6 12.8l-1.5-1.5"/></g></svg>`,
  evening: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15.2 3.6a7.6 7.6 0 1 0 4.6 13.6A6.4 6.4 0 0 1 15.2 3.6Z" fill="currentColor"/><circle cx="5.8" cy="6" r="1" fill="currentColor"/></svg>`,
  latenight: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15.2 3.6a7.6 7.6 0 1 0 4.6 13.6A6.4 6.4 0 0 1 15.2 3.6Z" fill="currentColor"/><circle cx="5.4" cy="5.2" r=".9" fill="currentColor"/><circle cx="8.2" cy="3" r=".6" fill="currentColor"/><circle cx="4" cy="9" r=".6" fill="currentColor"/></svg>`,
};

function usageIcon(name) {
  return USAGE_ICONS[name] || USAGE_ICONS.evening;
}

function usageRankingHtml(usage, ranking) {
  const head = `<div class="sp-usage-panel-head">
    <h3>使用排行</h3>
    <span>占今日总时长 · 共 ${esc(usage.totalMinutes !== null
      ? usage.totalText
      : (ranking && ranking.totalMinutes > 0 ? formatDuration(ranking.totalMinutes) : '—'))}</span>
  </div>`;
  if (!ranking || (!ranking.items.length && !ranking.other)) {
    return `<section class="sp-usage-panel sp-usage-rank" aria-label="今日应用使用排行">
      ${head}
      <p class="sp-usage-empty">${ranking ? '今日暂无应用使用记录。' : '手机端暂未上报应用排行。'}</p>
    </section>`;
  }
  const rows = ranking.items.map((app) => `<li class="sp-usage-rank-item">
      <div class="sp-usage-rank-main">
        <span class="sp-usage-rank-name" title="${esc(app.label)}">${esc(app.label)}</span>
        <span class="sp-usage-rank-minutes">${app.minutes} 分钟</span>
        <span class="sp-usage-rank-percent">${app.percent}%</span>
      </div>
      <span class="sp-usage-rank-bar" aria-hidden="true"><i style="width:${app.percent}%"></i></span>
    </li>`);
  if (ranking.other) {
    rows.push(`<li class="sp-usage-rank-item is-other">
      <div class="sp-usage-rank-main">
        <span class="sp-usage-rank-name">其他应用</span>
        <span class="sp-usage-rank-minutes">${ranking.other.minutes} 分钟</span>
        <span class="sp-usage-rank-percent">${ranking.other.percent}%</span>
      </div>
      <span class="sp-usage-rank-bar" aria-hidden="true"><i style="width:${ranking.other.percent}%"></i></span>
    </li>`);
  }
  return `<section class="sp-usage-panel sp-usage-rank" aria-label="今日应用使用排行">
    ${head}
    <ol class="sp-usage-rank-list">${rows.join('')}</ol>
  </section>`;
}

function usagePhasesHtml(usage, phases) {
  const head = `<div class="sp-usage-panel-head">
    <h3>各时段应用</h3>
    <span>占比按各时段总时长 · 前 8 名外为其他</span>
  </div>`;
  if (!Array.isArray(phases)) {
    return `<section class="sp-usage-panel sp-usage-phase-details" aria-label="各时段应用详情">
      ${head}
      <p class="sp-usage-empty">手机端暂未上报逐小时应用明细。</p>
    </section>`;
  }
  if (!phases.some((phase) => phase.minutes > 0 || phase.apps.length || phase.other)) {
    return `<section class="sp-usage-panel sp-usage-phase-details" aria-label="各时段应用详情">
      ${head}
      <p class="sp-usage-empty">今天还没有应用使用记录。</p>
    </section>`;
  }
  const cards = phases.map((phase) => {
    const rows = phase.apps.map((app) => `<li>
        <span class="sp-usage-phase-app-name" title="${esc(app.label)}">${esc(app.label)}</span>
        <span class="sp-usage-phase-app-minutes">${app.minutes} 分钟</span>
        <span class="sp-usage-phase-app-percent">${app.percent}%</span>
      </li>`);
    if (phase.other) {
      rows.push(`<li class="is-other">
        <span class="sp-usage-phase-app-name">其他</span>
        <span class="sp-usage-phase-app-minutes">${phase.other.minutes} 分钟</span>
        <span class="sp-usage-phase-app-percent">${phase.other.percent}%</span>
      </li>`);
    }
    const from = String(phase.from).padStart(2, '0');
    const to = String(phase.to + 1).padStart(2, '0');
    return `<article class="sp-usage-phase-card is-${phase.key}">
      <header>
        <strong>${phase.label}</strong>
        <span>${from}–${to} · ${phase.minutes} 分钟</span>
      </header>
      ${rows.length
        ? `<ul class="sp-usage-phase-apps">${rows.join('')}</ul>`
        : '<p class="sp-usage-empty">暂无使用</p>'}
    </article>`;
  }).join('');
  return `<section class="sp-usage-panel sp-usage-phase-details" aria-label="各时段应用详情">
    ${head}
    <div class="sp-usage-phase-grid">${cards}</div>
  </section>`;
}

function renderUsageDetail(usage) {
  if (usage.state === 'none') {
    return `<p class="sp-usage-detail-empty">手机端同步应用时长后，这里会直接显示使用排行和各时段应用。</p>`;
  }
  return `<div class="sp-usage-detail">
    ${usageRankingHtml(usage, dailyRanking(usage))}
    ${usagePhasesHtml(usage, phaseUsage(usage))}
  </div>`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export function createScreenPanel({ onClose, onQuit, getAction, getPlantProgress, getStreak, setStepGoal } = {}) {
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


  // ---- 数据获取（协议 v0.1 真链路）----

  async function fetchToken() {

    const r = await fetch('/api/token', { cache: 'no-store' });
    if (!r.ok) throw Error();
    return r.json();
  }

  async function renderOverview() {
    const request = revision;
    bodyEl.innerHTML = '<p class="sp-loading">读取中…</p>';
    const [state, summary, sitting] = await Promise.all([
      fetch('/api/state').then((r) => r.ok ? r.json() : null).catch(() => null),
      fetch('/api/sitting/summary').then(r => r.ok ? r.json() : null).catch(() => null),
      fetch('/api/sitting/latest').then((r) => r.ok ? r.json() : null).catch(() => null),
    ]);
    if (request !== revision) return;
    if (!state) {
      bodyEl.innerHTML = '<p class="sp-error">暂时无法连接房间，今日记录未同步。</p><button class="sp-btn">重新读取</button>';
      bodyEl.querySelector('button').onclick = renderOverview;
      return;
    }
    const phone = state.phone ?? null;
    const action = actions[getAction?.()];
    const streak = getStreak?.() ?? 0;
    const calibrated = state?.capabilities_ready?.calibrated;
    const stepView = describePhone(phone);
    const usage = describeUsage(phone);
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
    const sittingTotal = st?.since_ts != null && st?.total_sitting_sec != null && Number.isFinite(Number(st.total_sitting_sec))
      ? Number(st.total_sitting_sec) : null;
    const sittingText = sittingTotal === null ? null
      : sittingTotal >= 3600 ? `${Math.floor(sittingTotal / 3600)}小时${Math.round((sittingTotal % 3600) / 60)}分`
      : `${Math.round(sittingTotal / 60)}分钟`;
    const sinceHms = st?.since_ts ? new Date(st.since_ts).toTimeString().slice(0, 5) : null;
    const highlights = [];
    if (stepView.value) highlights.push(`走了 ${stepView.value} 步`);
    if (cups != null && cups > 0) highlights.push(`记了 ${cups} 杯水`);
    const note = highlights.length ? highlights.join('，')+'。' : '今天的记录，从第一杯水开始。';
    const reward = streak >= 5 ? '紫色花瓣与青瓷花盆' : streak >= 3 ? '已换青瓷花盆，连续 5 天解锁紫花瓣' : '连续达标 3 天换青瓷花盆，5 天换紫花瓣';
    const rows = [
      ['今日步数', stepView.value ? `${stepView.value} 步` : '无数据', esc(stepView.note)],
      ['书架盆栽', plant ? plant.label : '—',
        plant ? `近 7 天 ${plant.total.toLocaleString()} 步 · ${growthNote}` : growthNote],
      ['步数目标', plant ? `连续达标 ${streak} 天` : '待同步', reward],
      ['小栖的动作', action?.text ?? '—', ''],
      state?.pose_source === 'sim'
        ? ['模拟校准', calibrated ? '已校准' : '未校准', '']
        : ['坐姿来源', state?.pose_source === 'spot_check' ? '摄像头抽检' : '未就绪', ''],
      ['最近坐姿抽检', sitting ? describeCheck(sit, state?.pose_source).text : '暂时无法读取',
        sit?.ts ? new Date(sit.ts).toTimeString().slice(0,8) : esc(sitting?.last_error || '等待抽检数据')],
      ['喝水次数', cups !== null ? `${cups} 杯` : '—', cups !== null ? volumeText(state.drink) || '点桌上的水杯记录' : '暂无饮水记录'],
      state.pose_source !== 'sim'
        ? ['起身提醒', '定时提醒', '按连接时间提醒，抽检不计入久坐时长']
        : ['模拟久坐时长', sittingText !== null ? esc(sittingText) : '—',
        sittingText !== null
          ? `起身 ${esc(String(Number(st.standup_count) || 0))} 次${sinceHms ? ` · 自 ${esc(sinceHms)} 统计` : ''}`
          : '暂无久坐记录'],
      ['今日手机应用时长',
        usage.totalMinutes === null ? '总时长：—' : `总时长：${esc(usage.totalText)}`,
        esc(usage.note)],
    ];
    bodyEl.innerHTML = `
      <section class="sp-recap">
        <strong>今日小结</strong><span>${esc(note)}</span>
      </section>
      <section class="check-summary">
        <strong>今日坐姿抽检</strong>
        ${summary?.valid ? `
          <p>正常 ${Number(summary.normal)} / ${Number(summary.valid)} 次（${Number(summary.normal_pct)}%） · 最近连续异常 ${Number(summary.streak)} 次</p>
          <p>最近有效抽检 ${new Date(summary.last_ts).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}</p>
          <details><summary>按小时查看正常比例</summary>
          ${summary.hours.map(h=>`<div><span>${String(Number(h.hour)).padStart(2,'0')} 时</span>
            <meter min="0" max="100" value="${Number(h.normal_pct)}"></meter>
            <span>${Number(h.normal_pct)}%（${Number(h.normal)}/${Number(h.valid)}）</span></div>`).join('')}
          </details>` : `<p>${!summary ? '暂时无法读取' : state.pose_source === 'sim' ? '模拟模式不生成真实抽检' : '今日暂无有效抽检'}</p>`}
        <small>仅统计能识别坐姿的记录。</small>
      </section>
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
      bodyEl.innerHTML = '<p class="sp-error">暂时无法获取配对信息，请检查小栖是否正在运行。</p>';
      return;
    }
    const hosts = t.hosts || [];
    const current = location.hostname;
    const initial = hosts.includes(current) ? current : hosts[0] || (pairingLink(current, t.port, t.token) ? current : '');
    bodyEl.innerHTML = `
      <section class="sp-pair">
        <div class="sp-qr" role="img" aria-label="手机配对二维码"></div>
        <div>
          <h3>扫码连接手机</h3>
          <p>电脑和手机连接同一 Wi-Fi。在小栖安卓端选择「扫码配对」，扫描二维码并确认。</p>
          <label>电脑局域网 IP
            <input class="sp-input" data-host list="pair-hosts" value="${esc(initial)}" placeholder="例如 192.168.1.5" autocomplete="off">
          </label>
          <datalist id="pair-hosts">${hosts.map(h => `<option value="${esc(h)}"></option>`).join('')}</datalist>
          <p class="sp-note" role="status" data-pair-status></p>
        </div>
      </section>
      <details class="sp-alternate">
        <summary>其他配对方式</summary>
        <p>在手机上手动填写服务地址与配对令牌。也可用手机浏览器打开下方手填页。</p>
        <p data-manual></p>
        <pre class="sp-token">${esc(t.token || '未获取令牌')}</pre>
      </details>
      <button type="button" class="sp-btn" data-reset-token>重置令牌</button>
      <span class="sp-note" data-reset-note>重置后，已配对的手机需重新扫码。</span>
    `;
    const input = bodyEl.querySelector('[data-host]');
    const box = bodyEl.querySelector('.sp-qr');
    const status = bodyEl.querySelector('[data-pair-status]');
    const manual = bodyEl.querySelector('[data-manual]');
    const reset = bodyEl.querySelector('[data-reset-token]');
    function refresh() {
      const host = input.value.trim();
      const link = pairingLink(host, t.port, t.token);
      const base = 'http://' + host + ':' + t.port;
      const ready = drawPairingCode(box, link);
      manual.textContent = link ? `服务地址 ${base} · 手填页 ${base}/phone.html` : '请先填写局域网 IP。';
      if (!ready) box.textContent = link ? '二维码加载失败' : '等待局域网地址';
      status.textContent = !link ? '请输入电脑连接 Wi-Fi 时的局域网 IPv4 地址。'
        : !ready ? '请展开其他配对方式，手动输入令牌。'
        : hosts.length > 1 ? '检测到多个地址，请选择与手机同一网络的 IP。'
        : '二维码含配对令牌，请勿分享截图。';
    }
    if (t.local_only) {
      bodyEl.innerHTML = '<h3>当前仅限本机访问</h3><p>手机暂时无法配对。</p><details><summary>如何开启局域网配对？</summary><p>在可信 Wi-Fi 下，使用 <code>python -m xiaoqi --host 0.0.0.0</code> 启动小栖，再打开配对页。无需摄像头时可加 <code>--sim</code>。</p></details>';
      return;
    }
    input.addEventListener('input', refresh);
    refresh();
    reset.addEventListener('click', async () => {
      const noteEl = bodyEl.querySelector('[data-reset-note]');
      if (!window.confirm('重置后旧令牌立即失效，手机需要重新配对。确定重置？')) return;
      reset.disabled = true;
      noteEl.textContent = '重置中…';
      try {
        const r = await fetch('/api/token/reset', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
        }).then(x => x.json());
        if (request !== revision) return;
        if (!r.ok || !r.token) {
          noteEl.textContent = '重置失败，请在运行小栖的电脑上操作。';
          return;
        }
        t.token = r.token;
        bodyEl.querySelector('.sp-token').textContent = t.token;
        refresh();
        noteEl.textContent = '令牌已更新，请重新配对。';
      } catch {
        if (request === revision) renderPairing();
      } finally {
        reset.disabled = false;
      }
    });
  }


  function renderImport() {
    bodyEl.innerHTML = `
      <p class="sp-lead">导入健康 App 导出的步数文件：JSON <code>{"steps": 3210}</code>
      或 Apple Health <code>export.xml</code>（只统计今天的步数，多个来源可能重复计数）。</p>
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
        <p class="sp-note">步数以当天最后一次同步为准。「—」表示没有记录。</p>`;
    } catch {
      if (request !== revision) return;
      bodyEl.innerHTML = '<p class="sp-error">暂时无法读取本机记录。</p><button class="sp-btn" type="button">重新读取</button>';
      bodyEl.querySelector('button').onclick = renderWeek;
    }
  }

  async function renderUsage() {
    const request = revision;
    bodyEl.innerHTML = '<p class="sp-loading">正在读取手机应用时长…</p>';
    let state;
    try {
      const response = await fetch('/api/state', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      state = await response.json();
    } catch {
      if (request !== revision) return;
      bodyEl.innerHTML = '<p class="sp-error">暂时无法读取手机应用时长。</p><button class="sp-btn" type="button">重新读取</button>';
      bodyEl.querySelector('button').onclick = renderUsage;
      return;
    }
    if (request !== revision) return;

    const usage = describeUsage(state.phone ?? null);
    const total = usage.totalMinutes === null ? '—' : usage.totalText;
    const phaseRow = PHASES.map((phase) => {
      const span = phase.to - phase.from + 1;
      return `<span class="sp-usage-phase is-${phase.key}" style="grid-column:${phase.from + 1} / span ${span}">${phase.label}</span>`;
    }).join('');
    const columns = Array.from({ length: HOURS }, (_, hour) => {
      const minutes = usage.hourly ? usage.hourly[hour] : null;
      const phase = hourPhase(hour);
      const icon = hourIcon(hour);
      const percent = barPercent(minutes);
      const bar = percent === null
        ? ''
        : `<div class="sp-usage-bar" style="height:${percent}%"></div>`;
      const clock = String(hour).padStart(2, '0');
      const phaseName = phaseLabel(phase);
      const title = minutes === null
        ? `${clock} 时 · ${phaseName} · 暂无数据`
        : `${clock} 时 · ${phaseName} · ${minutes} 分钟`;
      return `<div class="sp-usage-col is-${phase}" title="${title}">
        <span class="sp-usage-icon">${usageIcon(icon)}</span>
        <span class="sp-usage-track" aria-hidden="true">${bar}</span>
      </div>`;
    }).join('');
    // 时间轴刻度落在柱子的交界处：0、3、6、8、11、14、17、19、22、24 时，
    // 正好是九段的起止边界；柱子本身表示 [i, i+1) 这一小时。
    const axis = [...PHASES.map((phase) => phase.from), HOURS].map((hour) => {
      const percent = (hour / HOURS) * 100;
      const onLight = hour >= 8 && hour <= 17;
      const edge = hour === 0 ? ' is-start' : hour === HOURS ? ' is-end' : '';
      return `<span class="sp-usage-tick ${onLight ? 'on-light' : 'on-dark'}${edge}" style="left:${percent}%">${String(hour).padStart(2, '0')}</span>`;
    }).join('');
    const chartNote = usage.hourly
      ? '每根柱子是一小时内的手机使用分钟数，满格 60 分钟。'
      : usage.totalMinutes !== null
        ? '手机端未提供每小时分布，只显示今日总时长。'
        : '手机端同步应用时长后，这里会显示 24 小时柱状图。';
    bodyEl.innerHTML = `
      <section class="sp-usage" aria-label="今日手机应用时长">
        <div class="sp-usage-head">
          <p class="sp-usage-kicker">今日手机应用时长</p>
          <p class="sp-usage-total">${esc(total)}</p>
          <p class="sp-usage-sub">${esc(usage.note)}</p>
        </div>
        <div class="sp-usage-chart" role="img" aria-label="今日 24 小时手机使用时长柱状图：${usage.totalMinutes === null ? '暂无数据' : esc(total)}">
          <div class="sp-usage-phases" aria-hidden="true">${phaseRow}</div>
          <div class="sp-usage-cols">${columns}</div>
          <div class="sp-usage-axis" aria-hidden="true">${axis}</div>
        </div>
        <p class="sp-usage-note">${esc(chartNote)}</p>
        ${renderUsageDetail(usage)}
      </section>
    `;
  }

  function renderExit() {
    bodyEl.innerHTML = `
      <p>退出小栖会关掉后端和网页服务，手机将无法继续同步步数。</p>
      <p class="sp-note">只能在运行小栖的这台电脑上退出。局域网里的手机打开本页面看不到这个按钮。</p>
      <button type="button" class="sp-btn sp-btn-danger" data-quit>退出小栖</button>
      <p class="sp-note" data-quit-note></p>
    `;
    const note = bodyEl.querySelector('[data-quit-note]');
    const button = bodyEl.querySelector('[data-quit]');
    button.addEventListener('click', async () => {
      button.disabled = true;
      note.textContent = '正在退出…';
      const done = await quitApp({
        onStopped: onQuit,
      });
      if (done) return;                 // 成功：页面已被替换成「已退出」
      button.disabled = false;
      note.textContent = '退出失败。只有本机能退出，请确认小栖在本机运行。';
    });
  }

  function renderPrivacy() {
    bodyEl.innerHTML = `
      <ul class="sp-privacy">
        <li>摄像头画面：<b>不保存 · 不上传</b>（镜子可在本机预览，抽检只留数值与结果）</li>
        <li>坐姿数据：只保存测量数据和抽检结果</li>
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
             <p class="sp-note">今天最近 ${samples.length} 条记录</p>`
          : '<p class="sp-note">今日暂无记录。</p>';
      } catch (err) {
        out.innerHTML = `<p class="sp-error">暂时无法读取记录，请稍后重试。</p>`;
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
        steps = data.steps ?? data?.data?.steps;
      } else {
        const doc = new DOMParser().parseFromString(text, 'application/xml');
        const records = [...doc.querySelectorAll('Record[type="HKQuantityTypeIdentifierStepCount"]')];
        steps = sumToday(records);
      }
      if (!Number.isFinite(steps) || steps < 0) throw new Error('没读出今天的步数，请换一个文件试试');
      const t = await fetchToken();
      const r = await fetch('/api/ingest/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Xiaoqi-Token': t.token },
        body: JSON.stringify({ steps: Math.round(steps), source: 'manual', device_id: 'frontend-import' }),
      });
      const resp = await r.json();
      resultEl.textContent = resp.ok
        ? `已记录 ${Math.round(steps).toLocaleString()} 步${resp.deduped ? '（60 秒内重复提交，只记一次）' : ''}`
        : resp.error === 'STORAGE_FAILED' ? '保存失败，请稍后重新导入。' : '导入失败，请检查步数文件和连接。';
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
      bodyEl.innerHTML = `<p class="sp-loading">暂时无法读取设置，请稍后重试。</p>`;
      return;
    }
    if (request !== revision) return;
    const qh = s.quiet_hours || {};
    bodyEl.innerHTML = `
      <button type="button" class="sp-btn" data-go-pair>手机扫码配对</button>
      <table class="sp-table sp-settings">
        <tr><td>盆栽每日目标</td><td><input class="sp-input" aria-label="盆栽每日目标" data-set="step_goal" type="number" min="100" max="100000" value="${esc(String(s.step_goal ?? 6000))}"> 步</td></tr>
        <tr><td>喝水提醒间隔</td><td><input class="sp-input" data-set="drink_interval_min" type="number" min="1" max="720" value="${esc(String(s.drink_interval_min ?? 60))}"> 分钟</td></tr>
        <tr><td>起身提醒间隔<br><small>连接后开始计时</small></td><td><input class="sp-input" data-set="standup_interval_min" type="number" min="1" max="720" value="${esc(String(s.standup_interval_min ?? 45))}"> 分钟</td></tr>
        <tr><td>模拟姿态确认时间</td><td><input class="sp-input" data-set="posture_debounce_sec" type="number" min="0" max="60" step="0.5" value="${esc(String(s.posture_debounce_sec ?? 3))}"> 秒</td></tr>
        <tr><td>模拟起身计时重置</td><td><input class="sp-input" data-set="standup_reset_sec" type="number" min="5" max="3600" value="${esc(String(s.standup_reset_sec ?? 60))}"> 秒<span class="sp-note">（持续离开座位达到该时长后计为起身）</span></td></tr>
        <tr><td>静默时段</td><td>
          <input class="sp-input" data-qh="from" type="time" value="${esc(qh.from || '22:00')}"> 至
          <input class="sp-input" data-qh="to" type="time" value="${esc(qh.to || '07:00')}">
          <label class="sp-quiet-off"><input type="checkbox" data-qh="off" ${s.quiet_hours ? '' : 'checked'}> 不启用</label>
        </td></tr>
        <tr><td>摄像头</td><td><label><input type="checkbox" data-set="camera_enabled" ${s.camera_enabled ? 'checked' : ''}> 启用（重启小栖后生效）</label></td></tr>
      </table>
      <button type="button" class="sp-btn" data-save-settings>保存设置</button>
      <p class="sp-note" data-settings-note>设置保存在本机。静默时段仍有画面提示。</p>
    `;
    bodyEl.querySelector('[data-go-pair]').onclick = () => renderTab('pairing');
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
          note.textContent = '保存失败，请检查设置后重试。';
          return;
        }
        Object.assign(s,payload);
        setStepGoal?.(s.step_goal);
        note.textContent = r.pending_restart
          ? '已保存。请重启小栖以应用摄像头设置。'
          : '已保存到本机。';
      } catch (err) {
        note.textContent = '保存失败，请检查连接后重试。';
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
    else if (tab === 'usage') renderUsage();
    else if (tab === 'settings') renderSettings();
    else if (tab === 'pairing') renderPairing();
    else if (tab === 'import') renderImport();
    else if (tab === 'exit') renderExit();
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
