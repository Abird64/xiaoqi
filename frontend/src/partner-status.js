// 小栖的动作只描述角色。坐姿抽检另行展示，不根据动画、角度或置信度推断用户行为。
export const actions = {
  upright:    { text: '敲键盘', tone: 'ok' },
  slouch:     { text: '靠椅休息', tone: 'idle' },
  desk_hunch: { text: '俯身打字', tone: 'info' },
  away:       { text: '窗边散步', tone: 'idle' },
  drinking:   { text: '举杯喝水', tone: 'info' },
  unknown:    { text: '安静待机', tone: 'idle' },
};

export function describeCheck(result) {
  if (result?.error || result?.ok === false) return {text:'抽检失败',tone:'idle'};
  if (!result?.state) return {text:'等待首次抽检',tone:'idle'};
  switch (result.state) {
    case 'normal':
    case 'upright':
      return {text:'坐姿正常',tone:'ok'};
    case 'abnormal':
    case 'slouch':
    case 'desk_hunch':
      return {text:'坐姿异常',tone:'warn'};
    default:
      return {text:'无法判断',tone:'idle'};
  }
}
