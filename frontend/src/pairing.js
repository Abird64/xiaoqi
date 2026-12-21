// 与安卓 PairPayload 和独立配对页共用深链格式。
export function pairingLink(host, port, token) {
  const parts = host.split('.');
  if (!token || parts.length !== 4 || !parts.every(p => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)) return '';
  const [a,b] = parts.map(Number);
  if (!(a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))) return '';
  if (!Number.isInteger(port) || port < 1 || port > 65535) return '';
  const base = 'http://' + host + ':' + port;
  return 'xiaoqi://pair?base=' + encodeURIComponent(base) + '&token=' + encodeURIComponent(token);
}

export function drawPairingCode(box, link) {
  box.replaceChildren();
  if (!link) return false;
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    box.innerHTML = qr.createSvgTag({cellSize: 5, margin: 20});
    return true;
  } catch {
    return false;
  }
}
