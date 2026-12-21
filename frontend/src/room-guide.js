// 只控制镜头和伙伴的表演。演示不生成步数、不提交喝水记录、不触发相机。
export const welcome = [
  ['chair', '你好呀，我是小栖', '以后学习的时候，我就坐在这里陪你。', 'upright', 'hello'],
  ['mug', '喝水了，记一杯', '点桌上的玻璃杯，再按「记一杯」。'],
  ['calendar', '今天走了多少步？', '手机同步后，抬头看看墙上的挂历。'],
  ['plant', '让脚步开出花', '每一步都在浇灌书架上的小花。'],
  ['default', '现在，轮到你啦', '点电脑看今日小结，按 Esc 回到书桌。'],
];

export const showcase = [
  ['default', '早安，今天一起学习', '拖动视角，看看窗外的城市。', 'upright'],
  ['chair', '书桌旁的小伙伴', '我会敲键盘、眨眨眼，也会偷偷打个盹。', 'desk_hunch'],
  ['chair', '坐累了就靠一靠', '我陪你歇一会儿。', 'slouch'],
  ['default', '该喝口水了', '我会伸出翅膀，指给你看。', 'upright', 'water'],
  ['mug', '点水杯，记一杯', '这次演示不会记入今天的杯数。'],
  ['chair', '一起喝一口', '每记一杯，桌上的水位下降四分之一。', 'drinking'],
  ['calendar', '挂历上的今天', '手机同步步数，墙上的挂历跟着更新。', 'upright'],
  ['plant', '从种子到开花', '近 7 天走满 3 万步，小花就开了。'],
  ['mirror', '想看看自己的坐姿吗？', '点一下镜子吧。抽检不会保存画面。'],
  ['chair', '活动一下', '陪我一起伸个懒腰吧！', 'upright', 'standup'],
  ['default', '去窗边走一走', '点电脑可以查看近七天的记录和提醒设置。', 'away'],
  ['default', '明天见', '房间里的光线会随时间改变。', 'upright'],
];

export function createRoomGuide({visit, leave}) {
  const box = document.createElement('section');
  box.className = 'room-guide';
  box.hidden = true;
  box.setAttribute('aria-label', '小栖的房间导览');
  box.innerHTML = `<div class="guide-meta"><span></span><button type="button">跳过</button></div>
    <div aria-live="polite"><strong></strong><p></p></div>
    <div class="guide-row"><progress></progress><button type="button">暂停</button><button type="button">下一站</button></div>`;
  document.body.appendChild(box);
  const [skip, pause, next] = box.querySelectorAll('button');
  const bar = box.querySelector('progress');
  let sequence, index, timer, paused, duration, end, remaining;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function run() {
    end = performance.now() + remaining;
    timer = setTimeout(advance, remaining);
  }
  function advance() {
    clearTimeout(timer);
    if (++index >= sequence.length) return close();
    const [view,title,copy,state,gesture] = sequence[index];
    const demo = sequence === showcase;
    box.querySelector('span').textContent = (demo ? '动作演示' : '初见小栖')+'   ·   '+(index+1)+' / '+sequence.length;
    box.querySelector('strong').textContent = title;
    box.querySelector('p').textContent = copy;
    bar.max = sequence.length;
    bar.value = index+1;
    next.textContent = index===sequence.length-1 ? '完成' : '下一站';
    visit(view,state,gesture);
    remaining = duration;
    if (!paused) run();
  }
  function close() {
    if (box.hidden) return;
    clearTimeout(timer);
    box.hidden = true;
    document.body.classList.remove('guiding');
    if (sequence === welcome) {
      try { localStorage.setItem('xiaoqi.welcome','seen'); } catch { /* 无存储权限时仍可跳过 */ }
    }
    leave();
  }
  function toggle() {
    if (paused) run();
    else {
      clearTimeout(timer);
      remaining = Math.max(0,end-performance.now());
    }
    paused = !paused;
    pause.textContent = paused ? '继续' : '暂停';
  }
  pause.onclick = toggle;
  next.onclick = advance;
  skip.onclick = close;
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden && !box.hidden && !paused) toggle();
  });
  return {
    start(demo=false) {
      if (!box.hidden) return;
      sequence = demo ? showcase : welcome;
      index = -1;
      duration = demo ? 5000 : 3000;
      paused = reduced;
      pause.textContent = paused ? '继续' : '暂停';
      box.hidden = false;
      document.body.classList.add('guiding');
      advance();
    },
    close,
    get active() { return !box.hidden; }
  };
}

export function shouldWelcome(params) {
  if (params.has('tour')) return params.get('tour') === '1';
  if (['hud','view','state','live','studio','free','az','dist','el'].some(k=>params.has(k))) return false;
  try { return !localStorage.getItem('xiaoqi.welcome'); } catch { return false; }
}
