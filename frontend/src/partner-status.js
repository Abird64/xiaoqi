// 小栖的动作只描述角色。坐姿抽检另行展示，不根据动画、角度或置信度推断用户行为。
export const actions = {
  upright:    { text: '敲键盘', tone: 'ok' },
  slouch:     { text: '靠椅休息', tone: 'idle' },
  desk_hunch: { text: '俯身打字', tone: 'info' },
  away:       { text: '窗边散步', tone: 'idle' },
  drinking:   { text: '举杯喝水', tone: 'info' },
  unknown:    { text: '安静待机', tone: 'idle' },
};

export function describeCheck(result, source) {
  if (source === 'sim') return {text:'演示中未启用',tone:'idle'};
  if (source === null) return {text:'抽检未就绪',tone:'warn'};
  if (result?.error || result?.ok === false) return {text:'抽检失败',tone:'idle'};
  if (!result?.state) return {text:'等待首次抽检',tone:'idle'};
  if (result.reason === 'no_person') return {text:'未检测到人',tone:'idle'};
  if (result.reason === 'no_person_away') return {text:'连续未见人',tone:'idle'};
  if (['missing_face_kpts','edge_clipped'].includes(result.reason)) {
    return {text:'请调整镜头',tone:'idle'};
  }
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
