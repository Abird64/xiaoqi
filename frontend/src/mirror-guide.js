/**
 * 镜面检测结果 -> 简短中文可操作建议。
 *
 * 约束：
 * - 只复述检测结果本身与下一步动作，不推断失败原因；
 * - 不声称测得光照条件（只提醒保持光线充足）。
 *
 * result 结构：
 *   ok     : boolean，是否拿到有效姿态
 *   error  : string，出错原因（存在时优先于其它字段）
 *   state  : 'normal' | 'abnormal' | 'unknown' | 'away'
 *   reason : 'missing_face_kpts' | 'edge_clipped' | 'too_few_kpts:<数字>'
 *            | 'no_person' | 'no_person_away'
 */

const NO_RESULT = '未获得镜面检测结果，请让头肩完整入镜，并保持面部光线充足后重试';
const ERROR = '镜面检测出错，请检查摄像头是否被其他程序占用，或稍后重试';
const DEFAULT_TIP = '请让头肩完整入镜，并保持面部光线充足后重试';
const UNKNOWN_STATE = '未能识别坐姿，请让头肩完整入镜，并保持面部光线充足';

const TOO_FEW_PREFIX = 'too_few_kpts';

/**
 * @param {{ok?: boolean, error?: string, state?: string, reason?: string}|null|undefined} result
 * @returns {string} 一句简短、可操作的中文建议
 */
export function mirrorTip(result) {
  if (!result || typeof result !== 'object') {
    return NO_RESULT;
  }
  if (result.error) {
    return ERROR;
  }
  if (result.ok === true && ['normal', 'abnormal'].includes(result.state)) {
    return stateTip(result.state);
  }
  if (typeof result.reason === 'string' && result.reason.length > 0) {
    return reasonTip(result.reason);
  }
  if (result.state) {
    return stateTip(result.state);
  }
  return DEFAULT_TIP;
}

function stateTip(state) {
  switch (state) {
    case 'normal':
      return '坐姿正常，请保持当前姿势';
    case 'abnormal':
      return '检测到坐姿异常，请调整头部与肩膀位置';
    case 'away':
      return '画面中没有人，请回到座位并让头肩入镜';
    default:
      return UNKNOWN_STATE;
  }
}

function reasonTip(reason) {
  if (reason === 'missing_face_kpts') {
    return '未检测到面部关键点，请让头肩完整入镜，并保持面部光线充足';
  }
  if (reason === 'edge_clipped') {
    return '人物在画面边缘处被裁切，请让头肩完整入镜，并保持面部光线充足';
  }
  if (reason === TOO_FEW_PREFIX || reason.startsWith(`${TOO_FEW_PREFIX}:`)) {
    return tooFewTip(reason);
  }
  if (reason === 'no_person') {
    return '画面中未检测到人，请让头肩入镜，并保持面部光线充足';
  }
  if (reason === 'no_person_away') {
    return '画面中没有人，请回到座位，让头肩入镜并保持面部光线充足';
  }
  return DEFAULT_TIP;
}

function tooFewTip(reason) {
  const raw = reason.slice(`${TOO_FEW_PREFIX}:`.length);
  const count = raw === '' ? NaN : Number(raw);
  if (!Number.isFinite(count)) {
    return '关键点数量不足，请让头肩完整入镜，并保持面部光线充足';
  }
  return `关键点数量不足（${count}个），请让头肩完整入镜，并保持面部光线充足`;
}
