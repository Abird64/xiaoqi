import { parseCup, volumeText } from './cup.js';
import { mirrorTip } from './mirror-guide.js';
import { createMirror } from "./mirror.js";
/**
 * 平视信息层（HUD）—— XQ-009 重设计，对齐组长参考图截图
 * owner: A（张鹏）
 *
 * 结构（照参考图截图）：
 *   - 左上：演示工具条 13 钮（视角方式/电脑设置/配置/导入/隐形/镜子/日历/水杯/监视/隐私/退出）
 *   - 左下：今日步数卡（XQ-006 手机同步）+ 坐姿抽检行（XQ-012）+ 伙伴动作卡
 *   - 右上：FPS（M3-6 取证用，小且淡）
 *   - 底部中间：toast（演示占位提示，1.6s 自灭）
 *
 * 数据契约：来自后端的文案一律 textContent 写入，不用 innerHTML（防注入）。
 * 伙伴状态与步数由 main.js 接 WS 后驱动（XQ-006）；setState / setSteps / setConnected
 * 只接收「已经算好的展示文案」，三态判定在 steps.js 里，HUD 不认识协议字段。
 * 抽检行（setSitting）是 XQ-012 的独立通路：60s 一次、单帧绝对阈值，不参与状态机。
 */

import { actions, describeCheck } from './partner-status.js';

/** 演示工具条（文案与参考图截图逐字一致） */
const TOOLS = [
  ['view', '视角方式'], ['demo', '演示'], ['pc', '电脑设置'], ['config', '配置'], ['import', '导入'],
  ['stealth', '隐形'], ['mirror', '镜子'], ['calendar', '日历'], ['plant', '盆栽'], ['mug', '水杯'],
  ['monitor', '监视'], ['camera', '隐私'], ['quit', '退出'],
];

export function createHud({ onTool, onSound, onCalibrate, onDrink, initialState = 'upright', showToolbar = true } = {}) {
  const root = document.createElement('div');
  root.className = 'hud';

  // 骨架：静态文案走 innerHTML（与 XQ-008 同一约定）；动态文案一律 textContent
  root.innerHTML = `
    <div class="hud-toolbar" role="group" aria-label="房间工具" data-hud="toolbar">
      ${TOOLS.map(([id, label]) => `<button class="hud-tool" type="button" data-tool="${id}">${label}</button>`).join('')}
    </div>
    <section class="hud-summary" aria-label="今日健康">
      <header class="hud-brand">
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#527668" d="M12 21C4 21 2 16 2 9q11 0 10 12"/>
          <path fill="#93a66c" d="M13 18Q11 4 22 3q1 12-9 15"/>
        </svg>
        <strong>小栖</strong>
        <button type="button" class="room-option" data-guide>导览</button>
        <button type="button" class="room-option" data-sound aria-pressed="false">音效</button>
        <span data-hud="connection">未连接</span>
        <button type="button" class="hud-privacy" aria-label="隐私说明" title="隐私说明">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M12 2 3.5 6v5q0 7 8.5 11 8.5-4 8.5-11V6Z"/>
            <path d="m8 12 3 3 5-6"/>
          </svg>
        </button>
      </header>
      <div class="hud-steps" data-hud="steps" data-tone="idle">
        <span class="hud-steps-label">今日步数</span>
        <button type="button" class="plant-link" aria-label="查看步数盆栽">看盆栽 ↗</button>
        <span class="hud-steps-row">
          <span class="hud-steps-value" data-hud="steps-value">无数据</span>
          <span class="hud-steps-unit" data-hud="steps-unit"></span>
        </span>
        <span class="hud-steps-note" data-hud="steps-note">等待手机同步</span>
        <span class="hud-steps-note" data-hud="drink-note" hidden></span>
      </div>
      <div class="hud-check" data-hud="check" data-tone="idle">
        <span class="hud-check-label">坐姿抽检</span>
        <span class="hud-check-value" data-hud="check-value">等待首次抽检</span>
      </div>
      <div class="hud-partner" data-hud="partner">
        <span class="hud-dot is-idle" data-hud="dot"></span>
        <span class="hud-partner-body">
          <span class="hud-partner-label">小栖在做什么</span>
          <span class="hud-partner-value" data-hud="state">—</span>
        </span>
      </div>
    </section>
    <div class="hud-fps" data-hud="fps">-- FPS</div>
    <div class="hud-toast" data-hud="toast" role="status"></div>

    <!-- 物件浮卡（界面原型：相机=隐私快捷卡，镜子=校准入口；轻量浮层，不是页面） -->
    <div class="hud-card" data-hud="card-privacy" hidden>
      <header>隐私说明</header>
      <button type="button" class="hud-privacy-close" aria-label="关闭隐私说明">×</button>
      <ul>
        <li>摄像头画面：<b>不保存 · 不上传</b></li>
        <li>坐姿：只保存测量数据和抽检结果</li>
        <li>前台应用：当前未采集</li>
      </ul>
      <p class="hud-card-note">电脑屏「隐私」标签（点显示器）可看明细</p>
    </div>
    <div class="hud-card" data-hud="card-calibrate" hidden>
      <header>镜子 · 坐姿抽检</header>
      <p class="hud-card-note">① 打开预览　② 头肩入镜、面部朝光　③ 看首次抽检结果</p>
      <img class="mirror-feed" alt="本机摄像头镜像预览" hidden>
      <div data-preview-note role="status"></div>
      <button type="button" class="hud-card-btn" data-preview disabled>打开摄像头</button>
      <p data-hud="mirror-result">等待首次抽检</p>
      <p data-mirror-tip role="status" hidden></p>
      <p class="hud-card-state" data-hud="calibrate-state">读取设备状态…</p>
      <div class="hud-card-actions">
        <button type="button" class="hud-card-btn" data-hud="calibrate-btn" disabled>立即抽检</button>
        <button type="button" class="hud-card-btn hud-card-btn-ghost" data-hud="card-close">关闭</button>
      </div>
      <p class="hud-card-note">关掉预览也会按设置继续抽检，画面不留存。</p>
    </div>
    <!-- 水杯卡（UC-03）：点击水杯 = 看今日数据；「记一杯」是卡内显式动作 -->
    <div class="hud-card" data-hud="card-drink" hidden>
      <header>水杯 · 今日喝水</header>
      <p class="hud-card-state" data-hud="drink-count">今日喝水：—</p>
      <label class="cup-size">每杯 <input data-cup inputmode="numeric" maxlength="4" value="250" aria-label="每杯毫升数"> 毫升</label>
      <p class="hud-card-state" data-hud="drink-last" hidden></p>
      <div class="hud-card-actions">
        <button type="button" class="hud-card-btn" data-hud="drink-btn">记一杯</button>
        <button type="button" class="hud-card-btn hud-card-btn-ghost" data-undo disabled>撤销上杯</button>
        <button type="button" class="hud-card-btn hud-card-btn-ghost" data-hud="card-close">关闭</button>
      </div>
      <p class="hud-card-note">每记一杯，水位下降 ¼。60 秒内重复点击只记一次。</p>
    </div>

    <button class="hud-restore" type="button" data-hud="restore" hidden>显示界面</button>
  `;
  document.body.appendChild(root);

  root.querySelector('[data-guide]').onclick = () => onTool?.('guide');
  const soundButton = root.querySelector('[data-sound]');
  soundButton.onclick = async () => {
    try {
      const active = await onSound();
      soundButton.setAttribute('aria-pressed',String(active));
      showToast(active ? '房间音效已开启' : '房间音效已关闭');
    } catch { showToast('当前浏览器无法播放音效'); }
  };
  const connectionEl = root.querySelector('[data-hud="connection"]');
  const toolbarEl = root.querySelector('[data-hud="toolbar"]');
  root.querySelector('.plant-link').addEventListener('click', () => onTool?.('plant'));
  const stepsEl = root.querySelector('[data-hud="steps"]');
  const stepsValueEl = root.querySelector('[data-hud="steps-value"]');
  const stepsUnitEl = root.querySelector('[data-hud="steps-unit"]');
  const stepsNoteEl = root.querySelector('[data-hud="steps-note"]');
  const drinkNoteEl = root.querySelector('[data-hud="drink-note"]');
  const partnerEl = root.querySelector('[data-hud="partner"]');
  const dotEl = root.querySelector('[data-hud="dot"]');
  const checkEl = root.querySelector('[data-hud="check"]');
  const checkValueEl = root.querySelector('[data-hud="check-value"]');
  const stateEl = root.querySelector('[data-hud="state"]');
  const fpsEl = root.querySelector('[data-hud="fps"]');
  const toastEl = root.querySelector('[data-hud="toast"]');
  const restoreEl = root.querySelector('[data-hud="restore"]');
  const privacyCardEl = root.querySelector('[data-hud="card-privacy"]');
  const calibrateCardEl = root.querySelector('[data-hud="card-calibrate"]');
  const mirror = createMirror(calibrateCardEl, onCalibrate);
  const calibrateStateEl = root.querySelector('[data-hud="calibrate-state"]');
  const calibrateBtnEl = root.querySelector('[data-hud="calibrate-btn"]');
  const drinkCardEl = root.querySelector('[data-hud="card-drink"]');
  const drinkCountEl = root.querySelector('[data-hud="drink-count"]');
  const drinkLastEl = root.querySelector('[data-hud="drink-last"]');
  const drinkBtnEl = root.querySelector('[data-hud="drink-btn"]');

  const cup = drinkCardEl.querySelector('[data-cup]');
  const undo = drinkCardEl.querySelector('[data-undo]');
  try { cup.value = parseCup(localStorage.getItem('xiaoqi.cupMl')) ?? 250; } catch {}
  cup.oninput = () => cup.setCustomValidity('');
  undo.onclick = () => onDrink?.({undo_id: Number(undo.dataset.id)});
  calibrateBtnEl.addEventListener('click', () => {
    if (typeof onCalibrate === 'function') onCalibrate();
  });
  drinkBtnEl.addEventListener('click', () => {
    const ml = parseCup(cup.value);
    if (ml === null) {
      cup.setCustomValidity('请输入 50 至 1500 之间的整数');
      cup.reportValidity();
      return;
    }
    try { localStorage.setItem('xiaoqi.cupMl', String(ml)); } catch {}
    onDrink?.({ml});
  });
  // 两张带关闭钮的卡共用同一样式类；各自绑自己的按钮
  root.querySelectorAll('[data-hud="card-close"]').forEach((el) =>
    el.addEventListener('click', () => hideCard()));

  if (!showToolbar) toolbarEl.hidden = true;

  // 步数卡的上次渲染签名：rel time 每 10s 重算，签名不变就别碰 DOM
  let stepsSignature = '';
  // 伙伴状态卡的上次键：同值重入（hello 快照 + state 增量都带同一状态）不闪光
  let lastStateKey = null;

  // ---- 工具条：点击 → onTool(id)。按钮只做镜头快捷跳转，不承载业务入口 ----
  toolbarEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tool]');
    if (!btn) return;
    if (typeof onTool === 'function') onTool(btn.dataset.tool, btn);
  });

  // ---- 隐形：整层隐显；留一个常驻恢复钮 + Esc 快捷键 ----
  function setStealth(on) {
    if (on) mirror.stop();
    root.classList.toggle('is-stealth', on);
    restoreEl.hidden = !on;
  }
  restoreEl.addEventListener('click', () => setStealth(false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setStealth(false);
  });

  // ---- toast：1.6s 自灭 ----
  let toastTimer = 0;
  function showToast(text) {
    toastEl.textContent = text || '';
    toastEl.classList.toggle('is-on', Boolean(text));
    clearTimeout(toastTimer);
    if (text) {
      toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 1600);
    }
  }

  // ---- 数据回流一闪：卡片边框/底色短暂点亮后复原（CSS .hud-flash）。
  //      目的：录屏与 AC-07 实测里能看见「刚刚来了一条数据」，60s 一轮的
  //      抽检结果尤其需要；同值重复调用由各 setter 去重，不会连闪。 ----
  const flashTimers = new Map();
  function flashCard(el) {
    if (!el) return;
    el.classList.remove('hud-flash');
    void el.offsetWidth; // 重启动画（同类名重入时 CSS 动画不会自己重放）
    el.classList.add('hud-flash');
    clearTimeout(flashTimers.get(el));
    flashTimers.set(el, setTimeout(() => el.classList.remove('hud-flash'), 650));
  }

  const FPS_WINDOW_MS = 500;
  let frames = 0;
  let windowStart = performance.now();
  let firstWindow = true; // 首个窗口必然含着色器编译，不采信

  // ---- 物件浮卡：同一时刻至多一张（隐私卡 / 校准卡互斥）----
  let openCard = null;
  const privacyButton = root.querySelector('.hud-privacy');
  const closePrivacy = root.querySelector('.hud-privacy-close');
  privacyButton.addEventListener('click', () => {
    onTool?.('camera');
    closePrivacy.focus();
  });
  closePrivacy.addEventListener('click', () => {
    hideCard();
    privacyButton.focus();
  });

  function hideCard() {
    mirror.stop();
    if (!openCard) return;
    openCard.hidden = true;
    openCard = null;
  }

  return {
    /** 物件浮卡开关（'privacy' | 'calibrate' | 'drink' | null） */
    showCard(kind) {
      hideCard();
      openCard = kind === 'privacy' ? privacyCardEl
        : kind === 'calibrate' ? calibrateCardEl
        : kind === 'drink' ? drinkCardEl
        : null;
      if (openCard) openCard.hidden = false;
    },
    /** 水杯卡内容：d = { count_today, last_ts? } | null（未连接显示「—」） */
    setDrinkCard(d) {
      const n = d && Number(d.count_today);
      undo.disabled = !d?.undo_id;
      undo.dataset.id = d?.undo_id ?? '';
      drinkCountEl.textContent = volumeText(d) || (Number.isFinite(n)
        ? `今日喝水：${n} 杯`
        : '今日喝水：—（尚未连接）');
      const ts = d && Number(d.last_ts);
      const has = n > 0 && Number.isFinite(ts) && ts > 0;
      drinkLastEl.hidden = !has;
      if (has) drinkLastEl.textContent = `上次喝水：${new Date(ts).toTimeString().slice(0, 5)}`;
    },
    hideCard,
    enablePreview(ready) {
      mirror.enable(ready);
      calibrateCardEl.querySelector('[data-mirror-tip]').hidden = !ready;
    },
    /** 校准卡状态行文字（main.js 轮询 /api/state 后回填） */
    setCalibrateState(text, action) {
      calibrateBtnEl.disabled = !action;
      if (action) calibrateBtnEl.textContent = action;
      calibrateStateEl.textContent = text;
    },
    /** 当日喝水次数（协议 v0.2 增 2）：null/缺 count_today = 后端未实现 → 藏行，不补 0 */
    setDrink(d) {
      const n = d && Number(d.count_today);
      if (!Number.isFinite(n) || n <= 0) {
        drinkNoteEl.hidden = true;
        drinkNoteEl.textContent = '';
        return;
      }
      drinkNoteEl.hidden = false;
      drinkNoteEl.textContent = `喝水 ${n} 杯`;
    },
    /** 更新伙伴状态：传枚举键（upright/slouch/...）；非枚举键时按原文显示 */
    setState(key) {
      if (key === lastStateKey) return; // 同值重入不闪不碰 DOM
      lastStateKey = key;
      const s = actions[key];
      if (s) {
        stateEl.textContent = s.text;
        dotEl.className = `hud-dot is-${s.tone}`;
      } else {
        stateEl.textContent = key || '—';
        dotEl.className = 'hud-dot is-idle';
      }
      flashCard(partnerEl);
    },
    /** 是否已连上数据源（XQ-006 接 WS 后调用；当前只切样式类） */
    setConnected(connected, source) {
      const label = !connected ? '未连接' : source === 'sim' ? '模拟演示' : '已连接';
      if (connectionEl.textContent !== label) connectionEl.textContent = label;
      partnerEl.classList.toggle('is-live', Boolean(connected));
    },
    /**
     * 坐姿抽检结果（XQ-012）：60 秒一次、绝对阈值判定，**不是**伙伴的实时状态。
     * 后端刻意用独立 `type:"sitting"` 推送，就是为了不覆盖 setState；这里同理，
     * 只写自己这一行，绝不回头改伙伴状态卡。
     *
     * 入参是整条 WS 消息：`{ type:'sitting', ts, sitting:{ ok, state, confidence,
     * reason, reason_text, ts, error } }`；hello 快照里直接是 `{ ts, sitting }`。
     * 未知/非枚举状态按原文显示（协议向后兼容），失败显示「抽检失败」并把原因挂 title。
     */
    setSitting(msg) {
      const r = (msg && (msg.sitting || msg)) || {};
      const ts = Number(r.ts ?? msg?.ts);
      const check = describeCheck(r, msg?.pose_source);
      const time = Number.isFinite(ts) && ts > 0 && (r.state || r.error)
        ? new Date(ts).toTimeString().slice(0,8)+' · ' : '';
      checkEl.dataset.tone = check.tone;
      checkValueEl.textContent = time+check.text;
      calibrateCardEl.querySelector('[data-hud="mirror-result"]').textContent = (time ? "最近抽检 · " : "") + time + check.text;
      calibrateCardEl.querySelector('[data-mirror-tip]').textContent = mirrorTip(r);
      checkEl.title = r.error || r.reason_text || '';
      flashCard(checkEl); // 60s 一轮的结果回流必须可见（AC-07 实测观测点）
    },
    /**
     * 今日步数三态（XQ-006）。只吃 steps.js 算好的展示字段：
     *   { value: '3,210' | '', unit: '步', note: '3 分钟前同步', tone: 'ok'|'warn'|'idle' }
     * value 为空表示「无数据」——A-04 要求此时写「无数据」，不能补 0。
     * 每 10s 会重算一次相对时间，签名没变就不动 DOM（避免读数闪烁）。
     */
    setSteps(view) {
      const v = view || {};
      const signature = [v.value, v.unit, v.note, v.tone].join('|');
      if (signature === stepsSignature) return;
      stepsSignature = signature;
      stepsEl.dataset.tone = v.tone || 'idle';
      stepsValueEl.textContent = v.value || '无数据';
      stepsUnitEl.textContent = v.value ? v.unit || '' : '';
      stepsNoteEl.textContent = v.note || '';
      flashCard(stepsEl); // 签名去重后到这里必是内容真变了
    },
    showToast,
    setStealth,
    /**
     * 帧率统计。用 performance.now() 自己计时，不用渲染循环传进来的 delta ——
     * 后台标签页恢复、调试器断点、无头浏览器的虚拟时间都会让 delta 突变，
     * 那样算出来的帧率是假的。
     *
     * 有两类窗口不采信（否则会显示一个假低值）：
     *   1) 首个窗口 —— 含 WebGL 初始化与着色器编译，读数必然偏低；
     *   2) 跨度超过 4 个窗口长度 —— 标签页切回、断点后的第一个窗口。
     */
    tick() {
      frames += 1;
      const now = performance.now();
      const span = now - windowStart;
      if (span < FPS_WINDOW_MS) return;

      const trustworthy = !firstWindow && span < FPS_WINDOW_MS * 4;
      firstWindow = false;
      if (trustworthy) {
        fpsEl.textContent = `${Math.round((frames * 1000) / span)} FPS`;
      }
      frames = 0;
      windowStart = now;
    },
    get stateText() {
      return stateEl.textContent;
    },
  };
}
