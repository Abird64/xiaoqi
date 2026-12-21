// Only the local mirror receives frames. Keep at most one outstanding request.
export function createMirror(card, check) {
  const button = card.querySelector('[data-preview]');
  const image = card.querySelector('img');
  const note = card.querySelector('[data-preview-note]');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  let socket, url, timer;

  function stop(message = '') {
    clearTimeout(timer);
    const previous = socket;
    socket = null;
    previous?.close();
    image.onload = image.onerror = null;
    image.hidden = true;
    image.removeAttribute('src');
    if (url) URL.revokeObjectURL(url);
    url = null;
    button.textContent = '打开摄像头';
    note.textContent = message;
  }

  button.onclick = () => {
    if (socket) return stop('预览已关闭，定时抽检仍按设置运行。');
    if (!local || card.hidden || document.hidden) return;
    const endpoint = new URL('/mirror-preview', location.href);
    endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    if (endpoint.port === '5173') endpoint.port = '8000';
    const ws = socket = new WebSocket(endpoint);
    button.textContent = '关闭预览';
    note.textContent = '正在打开摄像头…';
    let first = true;
    const request = () => {
      if (socket === ws && ws.readyState === WebSocket.OPEN) ws.send('frame');
    };
    ws.onopen = request;
    ws.onclose = ({code}) => {
      if (socket !== ws) return;
      const tips = {
        4403: '预览未启用。请检查摄像头设置与模型状态。',
        4409: '另一扇镜子正在预览，请先关闭它。',
        4410: '未能读取画面。请检查设备连接，关闭占用相机的应用后重试。',
        1008: '请在本机打开房间，再重新开启预览。',
      };
      stop(tips[code] || '预览中断，请检查摄像头和本机连接后重试。');
    };
    ws.onmessage = ({data}) => {
      if (socket !== ws) return;
      url = URL.createObjectURL(data);
      image.src = url;
    };
    image.onerror = () => stop('画面加载失败，请重试。');
    image.onload = () => {
      if (socket !== ws) return;
      URL.revokeObjectURL(url);
      url = null;
      image.hidden = false;
      if (first) {
        first = false;
        note.textContent = '● 本机实时画面 · 坐姿仅在抽检时更新';
        check?.();
      }
      request();
    };
    timer = setTimeout(() => {
      if (socket === ws && first) stop('打开超时，请检查设备后重试。');
    }, 10000);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && socket) stop('页面已隐藏，预览已停止。');
  });
  window.addEventListener('pagehide', () => stop());
  return {
    stop,
    enable(ready) {
      button.disabled = !local || !ready;
      if (button.disabled) stop(local ? '' : '请在运行小栖的电脑上用 localhost 打开。');
    },
  };
}
