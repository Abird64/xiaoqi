/**
 * Owl attention head: pointer-following gaze, idle re-centering,
 * occasional autonomous head tilts, tap-triggered nod + tilt.
 * Pure state machine: no DOM, no timers, no global/health side effects.
 *
 * Conventions: pointer x/y are normalized to [-1, 1] (right / up positive);
 * yaw / pitch / roll are head-relative rotations in radians.
 */

const MAX_YAW = 0.55; // rad at |x| = 1
const MAX_PITCH = 0.45;
const MAX_ROLL = 0.35;

const FOLLOW_K = 6; // smoothing rate (1/s)
const FOLLOW_SPEED = 3; // yaw/pitch speed cap (rad/s)
const ROLL_K = 5;
const ROLL_SPEED = 2.5;

const IDLE_DELAY = 2.5; // s of stillness before re-centering
const IDLE_K = 1.2; // re-centering rate (1/s)
const IDLE_SPEED = 1; // re-centering speed cap (rad/s)

const TILT_FIRST = 0.9; // s after the idle delay for the first tilt
const TILT_GAP = [12, 24]; // s between autonomous tilts
const TILT_DUR = 1.4;
const TILT_AMP = 0.28;

const TAP_DUR = 0.45;
const TAP_CD = 0.9;
const NOD_AMP = 0.28;
const TAP_TILT = 0.16;

const OFF_K = 8; // decay rate when disabled (1/s)
const OFF_SPEED = 6;
const SETTLE = 1e-3; // below this a value snaps to its target
const MAX_DT = 0.25; // clamp a stalled frame (background tab)

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Ease `cur` toward `target`: exponential, speed capped at `maxSpeed` rad/s. */
function approach(cur, target, dt, k, maxSpeed) {
  const diff = target - cur;
  if (Math.abs(diff) < SETTLE) return target;
  const cap = maxSpeed * dt;
  return cur + clamp(diff * (1 - Math.exp(-k * dt)), -cap, cap);
}

export function createAttention() {
  const s = {
    px: 0, py: 0, // last pointer position (for change detection)
    tx: 0, ty: 0, // gaze target
    yaw: 0, pitch: 0, roll: 0,
    idle: 0, // s since the pointer last moved
    tiltWait: TILT_FIRST, // s until the next autonomous tilt
    tiltT: 0, tiltSign: 1, // autonomous tilt timer / direction
    tapT: 0, tapCd: 0, tapSign: 1,
  };

  /** Move the gaze target to the normalized pointer position. */
  function point(x, y) {
    const nx = clamp(Number.isFinite(x) ? x : 0, -1, 1);
    const ny = clamp(Number.isFinite(y) ? y : 0, -1, 1);
    if (nx === s.px && ny === s.py) return; // unchanged: let the idle clock run
    s.px = nx;
    s.py = ny;
    s.tx = nx;
    s.ty = ny;
    s.idle = 0;
    s.tiltT = 0;
    s.tiltWait = TILT_FIRST;
  }

  /** Short nod + head tilt. Returns false while on cooldown. */
  function tap() {
    if (s.tapCd > 0) return false;
    s.tapCd = TAP_CD;
    s.tapT = TAP_DUR;
    s.tapSign = -s.tapSign;
    s.idle = 0;
    s.tiltT = 0;
    s.tiltWait = TILT_FIRST;
    return true;
  }

  /** Advance the head by `dt` seconds; returns { yaw, pitch, roll } in radians. */
  function tick(dt, enabled = true) {
    const step = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_DT);
    s.tapCd = Math.max(0, s.tapCd - step);

    if (!enabled) {
      // disabled: relax back to neutral and drop pending gestures
      s.yaw = approach(s.yaw, 0, step, OFF_K, OFF_SPEED);
      s.pitch = approach(s.pitch, 0, step, OFF_K, OFF_SPEED);
      s.roll = approach(s.roll, 0, step, OFF_K, OFF_SPEED);
      s.tapT = 0;
      s.tiltT = 0;
      return { yaw: s.yaw, pitch: s.pitch, roll: s.roll };
    }

    s.idle += step;

    if (s.idle > IDLE_DELAY) {
      // still for a while: look back to center, then tilt on our own
      s.tx = approach(s.tx, 0, step, IDLE_K, IDLE_SPEED);
      s.ty = approach(s.ty, 0, step, IDLE_K, IDLE_SPEED);
      if (s.tiltT <= 0) {
        s.tiltWait -= step;
        if (s.tiltWait <= 0) {
          s.tiltT = TILT_DUR;
          s.tiltSign = -s.tiltSign;
          s.tiltWait = TILT_GAP[0] + Math.random() * (TILT_GAP[1] - TILT_GAP[0]);
        }
      }
    }

    let pitchOff = 0;
    let rollOff = 0;
    if (s.tiltT > 0) {
      const p = clamp(1 - s.tiltT / TILT_DUR, 0, 1); // 0 at start, 1 at end
      rollOff += s.tiltSign * TILT_AMP * Math.sin(Math.PI * p);
    }
    if (s.tapT > 0) {
      const p = clamp(1 - s.tapT / TAP_DUR, 0,  1);
      pitchOff -= NOD_AMP * Math.sin(Math.PI * p);
      const tp = clamp((p - 0.25) / 0.75, 0, 1); // tilt trails the nod
      rollOff += s.tapSign * TAP_TILT * Math.sin(Math.PI * tp);
    }

    s.yaw = approach(s.yaw, s.tx * MAX_YAW, step, FOLLOW_K, FOLLOW_SPEED);
    s.pitch = approach(s.pitch, s.ty * MAX_PITCH, step, FOLLOW_K, FOLLOW_SPEED);
    s.roll = approach(s.roll, 0, step, ROLL_K, ROLL_SPEED);

    s.tiltT = Math.max(0, s.tiltT - step);
    s.tapT = Math.max(0, s.tapT - step);

    return {
      yaw: clamp(s.yaw, -MAX_YAW, MAX_YAW),
      pitch: clamp(s.pitch + pitchOff, -MAX_PITCH, MAX_PITCH),
      roll: clamp(s.roll + rollOff, -MAX_ROLL, MAX_ROLL),
    };
  }

  return { point, tap, tick };
}
