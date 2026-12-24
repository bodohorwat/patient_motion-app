// 자세 추정·각도 계산·시뮬레이션·오버레이 렌더링
//  - MediaPipe Pose Landmarker (Heavy/Full, 로컬 벤더 파일)
//  - One Euro Filter 좌표 스무딩 + 3D 월드 랜드마크 기반 각도 계산
//  - 신뢰도(visibility) 낮은 관절점은 빨간 빈 점 + 각도 계산 제외
//  - 카메라 없이 전체 흐름을 검증할 수 있는 시뮬레이션(데모) 포즈 생성기

import { MODEL_INFO } from './constants.js';
import { MOTIONS } from './rom-data.js';

export const LM = {
  NOSE: 0, L_EYE_INNER: 1, L_EYE: 2, L_EYE_OUTER: 3, R_EYE_INNER: 4, R_EYE: 5, R_EYE_OUTER: 6,
  L_EAR: 7, R_EAR: 8, MOUTH_L: 9, MOUTH_R: 10,
  L_SHOULDER: 11, R_SHOULDER: 12, L_ELBOW: 13, R_ELBOW: 14, L_WRIST: 15, R_WRIST: 16,
  L_PINKY: 17, R_PINKY: 18, L_INDEX: 19, R_INDEX: 20, L_THUMB: 21, R_THUMB: 22,
  L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26, L_ANKLE: 27, R_ANKLE: 28,
  L_HEEL: 29, R_HEEL: 30, L_FOOT_INDEX: 31, R_FOOT_INDEX: 32,
};

export const SIDE_IDX = {
  L: { shoulder: 11, elbow: 13, wrist: 15, thumb: 21, index: 19, pinky: 17, hip: 23, knee: 25, ankle: 27, heel: 29, foot: 31, ear: 7 },
  R: { shoulder: 12, elbow: 14, wrist: 16, thumb: 22, index: 20, pinky: 18, hip: 24, knee: 26, ankle: 28, heel: 30, foot: 32, ear: 8 },
};

export const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32],
  [15, 17], [15, 19], [15, 21], [16, 18], [16, 20], [16, 22],
  [7, 11], [8, 12], [0, 7], [0, 8], [11, 7], [12, 8],
];

/* ───────────────────────── 벡터 유틸 ───────────────────────── */
const DEG = 180 / Math.PI;
// 어깨 내·외회전 허용 위팔 들기 각(°) — 정면 카메라에서 약간 처진 팔(45°)부터 머리 위(135°)까지
const ROT_ELEV_MIN = 45;
const ROT_ELEV_MAX = 135;
export const ROT_ELEV_RANGE = [ROT_ELEV_MIN, ROT_ELEV_MAX];
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mul = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const len = (a) => Math.hypot(a.x, a.y, a.z);
const norm = (a) => { const l = len(a) || 1; return mul(a, 1 / l); };
const mid = (a, b) => mul(add(a, b), 0.5);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ───────────────────────── One Euro Filter ───────────────────────── */
class LowPass {
  constructor() { this.y = null; }
  filter(x, alpha) {
    this.y = this.y == null ? x : alpha * x + (1 - alpha) * this.y;
    return this.y;
  }
}

export class OneEuroFilter {
  constructor({ minCutoff = 1.2, beta = 0.02, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xF = new LowPass();
    this.dxF = new LowPass();
    this.prevX = null;
    this.prevT = null;
  }

  static _alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(x, tSec) {
    let dt = 1 / 30;
    if (this.prevT != null) dt = clamp(tSec - this.prevT, 1 / 240, 0.5);
    let dx = 0;
    if (this.prevX != null) dx = (x - this.prevX) / dt;
    const edx = this.dxF.filter(dx, OneEuroFilter._alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const xhat = this.xF.filter(x, OneEuroFilter._alpha(cutoff, dt));
    this.prevX = x;
    this.prevT = tSec;
    return xhat;
  }
}

/** 33개 랜드마크 × (x,y,z)를 월드/영상 좌표 각각 One Euro Filter 로 스무딩 */
export class PoseFilter {
  constructor(opts = {}) {
    this.opts = opts;
    this.filters = { image: [], world: [] };
    this.resetCount = 0;
  }

  reset() { this.filters = { image: [], world: [] }; this.resetCount += 1; }

  filter(frame, tSec) {
    const out = { image: [], world: [] };
    for (const kind of ['image', 'world']) {
      const src = frame[kind] || [];
      if (!this.filters[kind][0]) {
        this.filters[kind] = src.map(() => ({
          x: new OneEuroFilter(this.opts), y: new OneEuroFilter(this.opts), z: new OneEuroFilter(this.opts),
        }));
      }
      for (let i = 0; i < src.length; i++) {
        const p = src[i];
        const f = this.filters[kind][i];
        if (!f) { out[kind].push({ ...p }); continue; }
        out[kind].push({
          x: f.x.filter(p.x ?? 0, tSec),
          y: f.y.filter(p.y ?? 0, tSec),
          z: f.z.filter(p.z ?? 0, tSec),
          visibility: p.visibility ?? 1,
        });
      }
    }
    return out;
  }
}

/* ───────────────────────── 3D 각도 계산 ───────────────────────── */

/** 영상(object-fit: contain) 안에서 비디오가 실제로 그려지는 사각형 — 캔버스 오버레이 좌표 변환용 */
export function computeContainRect(cw, ch, vw, vh) {
  if (!vw || !vh) return { x: 0, y: 0, w: cw, h: ch };
  const scale = Math.min(cw / vw, ch / vh);
  const w = vw * scale;
  const h = vh * scale;
  return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
}

/**
 * 한 프레임의 월드 랜드마크로부터 원시 각도들을 계산.
 * baseline(준비 자세)이 주어지면 몸통·경추 각도는 기준 축을 사용한다.
 */
export function computeRaw(world, baseline = null, visThreshold = 0.5) {
  const res = {
    shoulderElev: { L: null, R: null }, shoulderAbFront: { L: null, R: null }, shoulderSag: { L: null, R: null }, shoulderHoriz: { L: null, R: null },
    carrying: { L: null, R: null }, forearmRot: { L: null, R: null }, shoulderRotElev: { L: null, R: null },
    hipAb: { L: null, R: null }, hipSag: { L: null, R: null }, kneeSag: { L: null, R: null }, ankleAng: { L: null, R: null },
    elbowSag: { L: null, R: null },
    trunkLatL: null, trunkLatR: null, trunkSag: null, cervicalSag: null,
    // v1.4.0 — 화면 기준 자세 지표·보상작용 감지용 (THIRD_PARTY_NOTICES.md 참고)
    torsoLen: null, trunkVert: null, pelvicTilt: null, trunkRotation: null,
    shoulderHeight: { L: null, R: null },
  };
  if (!world || world.length < 33) return res;
  const ok = (i) => (world[i]?.visibility ?? 1) >= visThreshold;
  if (!ok(11) || !ok(12) || !ok(23) || !ok(24)) return res;

  const midHip = mid(world[23], world[24]);
  const midSh = mid(world[11], world[12]);
  const up = norm(sub(midSh, midHip));
  let lateral = sub(world[23], world[24]);
  lateral = norm(sub(lateral, mul(up, dot(lateral, up))));
  const forward = norm(cross(lateral, up));
  const down = mul(up, -1);

  // v1.4.0 — 화면 수직 기준 체간 기울기(°), 골반선·어깨선 회전(°), 어깨 높이(cm)
  res.torsoLen = len(sub(midSh, midHip));
  res.trunkVert = Math.atan2(up.x, -up.y) * DEG;
  if (baseline?.forward && baseline?.lateral) {
    res.pelvicTilt = Math.atan2(dot(lateral, baseline.forward), dot(lateral, baseline.lateral)) * DEG;
    const shLine = sub(world[11], world[12]);
    const shPerp = norm(sub(shLine, mul(up, dot(shLine, up))));
    res.trunkRotation = Math.atan2(dot(shPerp, baseline.forward), dot(shPerp, baseline.lateral)) * DEG;
  }

  if (baseline?.up) {
    res.trunkSag = Math.atan2(dot(up, baseline.forward), dot(up, baseline.up)) * DEG;
    res.trunkLatL = Math.atan2(dot(up, baseline.lateral), dot(up, baseline.up)) * DEG;
    res.trunkLatR = Math.atan2(dot(up, mul(baseline.lateral, -1)), dot(up, baseline.up)) * DEG;
    if (ok(7) && ok(8)) {
      const earMid = mid(world[7], world[8]);
      const v = norm(sub(earMid, midSh));
      res.cervicalSag = Math.atan2(dot(v, baseline.forward), dot(v, baseline.up)) * DEG;
    }
  }

  for (const side of ['L', 'R']) {
    const S = SIDE_IDX[side];
    const out = side === 'L' ? lateral : mul(lateral, -1);

    res.shoulderHeight[side] = ok(S.shoulder) ? dot(sub(world[S.shoulder], midHip), up) * 100 : null;
    if (ok(S.shoulder) && ok(S.elbow)) {
      const arm = norm(sub(world[S.elbow], world[S.shoulder]));
      res.shoulderElev[side] = Math.acos(clamp(dot(arm, down), -1, 1)) * DEG;
      // 정면 평면(몸통 좌우-상하)에 투영한 외전각 — 앞뒤 흔들림을 제거한 0° 기준 절대각
      // 0° = 팔이 몸통 아래, 90° = 옆으로 수평, 180° = 머리 위. 정면 기준이므로 음수가 나오지 않음.
      const armF = sub(arm, mul(forward, dot(arm, forward)));
      const fLen = len(armF);
      if (fLen > 0.15) {
        const uF = mul(armF, 1 / fLen);
        res.shoulderAbFront[side] = Math.acos(clamp(dot(uF, down), -1, 1)) * DEG;
      }
      res.shoulderSag[side] = Math.atan2(dot(arm, forward), dot(arm, down)) * DEG;
      const armH = sub(arm, mul(down, dot(arm, down)));
      const hLen = len(armH);
      if (hLen > 0.35 && res.shoulderElev[side] > 55) {
        const h = mul(armH, 1 / hLen);
        res.shoulderHoriz[side] = Math.atan2(dot(h, forward), dot(h, out)) * DEG;
      }
    }

    if (ok(S.shoulder) && ok(S.elbow) && ok(S.wrist)) {
      // 운반각 — 위팔·전완을 정면(몸통 좌우-위) 평면에 투영한 벌어짐 각
      if (res.shoulderElev[side] != null && res.shoulderElev[side] < 40) {
        const u = sub(world[S.elbow], world[S.shoulder]);
        const f = sub(world[S.wrist], world[S.elbow]);
        const uF = sub(u, mul(forward, dot(u, forward)));
        const fF = sub(f, mul(forward, dot(f, forward)));
        const nu = len(uF); const nf = len(fF);
        if (nu > 0.03 && nf > 0.03) {
          res.carrying[side] = Math.acos(clamp(dot(uF, fF) / (nu * nf), -1, 1)) * DEG;
        }
      }
      // 팔꿈치 굴곡(+)/과신전(−) — 시상면 부호 있는 각
      const uArm = norm(sub(world[S.elbow], world[S.shoulder]));
      const fore = norm(sub(world[S.wrist], world[S.elbow]));
      const ua = dot(uArm, down); const ub = dot(uArm, forward);
      const fa = dot(fore, down); const fb = dot(fore, forward);
      res.elbowSag[side] = Math.atan2(ua * fb - ub * fa, ua * fa + ub * fb) * DEG;

      // 어깨 회전 — 위팔 90° 외전(허용 45°~135°) 자세에서 전완의 상하 각.
      //  - 기준각: 전완을 "위팔 축에 수직인 평면"에 투영한 뒤 몸통 up/forward 성분으로 atan2.
      //    팔이 약간 처져도(45°~135°) 회전각이 유지되고, L/R 모두 같은 몸통 기준이라 부호가 대칭(위 = +외회전).
      //  - v1.2.0까지의 65°~115° 제한은 팔이 조금만 처져도 계속 null을 돌려 내회전이 측정되지 않았음.
      if (res.shoulderElev[side] != null && res.shoulderElev[side] >= ROT_ELEV_MIN && res.shoulderElev[side] <= ROT_ELEV_MAX) {
        const upper = norm(sub(world[S.elbow], world[S.shoulder]));
        const upP = sub(up, mul(upper, dot(up, upper)));
        const fwdP = sub(forward, mul(upper, dot(forward, upper)));
        const fPerp = sub(fore, mul(upper, dot(fore, upper)));
        const nUp = len(upP); const nFwd = len(fwdP); const nPerp = len(fPerp);
        if (nUp > 0.2 && nFwd > 0.2 && nPerp > 0.2) {
          res.shoulderRotElev[side] = Math.atan2(dot(fPerp, upP) / nUp, dot(fPerp, fwdP) / nFwd) * DEG;
        } else {
          res.shoulderRotElev[side] = Math.atan2(dot(fore, up), dot(fore, forward)) * DEG;
        }
      }
      // 전완 회내(−)/회외(+) — 엄지−손목 벡터(전완 축에 수직 성분)
      if (ok(S.thumb) && res.shoulderElev[side] != null && res.shoulderElev[side] < 45) {
        const h = sub(world[S.thumb], world[S.wrist]);
        const hv = sub(h, mul(fore, dot(h, fore)));
        if (len(hv) > 0.01) {
          res.forearmRot[side] = Math.atan2(dot(hv, out), dot(hv, up)) * DEG;
        }
      }
    }

    if (ok(S.hip) && ok(S.knee)) {
      const thigh = norm(sub(world[S.knee], world[S.hip]));
      res.hipSag[side] = Math.atan2(dot(thigh, forward), dot(thigh, down)) * DEG;
      const tF = sub(thigh, mul(forward, dot(thigh, forward)));
      const n = len(tF);
      if (n > 0.1) res.hipAb[side] = Math.atan2(dot(tF, out) / n, dot(tF, down) / n) * DEG;
      if (ok(S.ankle)) {
        const shank = norm(sub(world[S.ankle], world[S.knee]));
        const ta = dot(thigh, down); const tb = dot(thigh, forward);
        const sa = dot(shank, down); const sb = dot(shank, forward);
        res.kneeSag[side] = Math.atan2(ta * sb - tb * sa, ta * sa + tb * sb) * DEG;
        if (ok(S.heel) && ok(S.foot)) {
          const foot = sub(world[S.foot], world[S.heel]);
          const fa = dot(shank, down); const fb = dot(shank, forward);
          const ga = dot(foot, down); const gb = dot(foot, forward);
          res.ankleAng[side] = Math.atan2(fa * gb - fb * ga, fa * ga + fb * gb) * DEG;
        }
      }
    }
  }
  return res;
}

const BASE_SCALARS = ['shoulderElev', 'shoulderSag', 'hipAb', 'hipSag', 'kneeSag', 'elbowSag', 'ankleAng', 'shoulderHeight'];

/**
 * 준비 자세 프레임들(월드 랜드마크 배열)로 기준 축·기준 각도(평균)를 만든다.
 * visibility 0.5 이상인 프레임(어깨·골반 4점)과 관절점만 평균에 사용하고,
 * 모든 프레임이 저신뢰일 때만 기존 방식(전체 프레임·임계값 0)으로 폴백한다.
 */
export function buildBaselineFromFrames(worldFrames) {
  if (!worldFrames || !worldFrames.length) return null;
  const VIS_T = 0.5;
  const isFrameValid = (w) => !!w && w.length >= 33 && [11, 12, 23, 24].every((i) => (w[i]?.visibility ?? 1) >= VIS_T);
  let frames = worldFrames.filter(isFrameValid);
  let visThreshold = VIS_T;
  let usedFallback = false;
  if (!frames.length) {
    // 모든 프레임이 저신뢰일 때 기존 폴백 유지
    frames = worldFrames.filter((w) => !!w && w.length >= 33);
    visThreshold = 0;
    usedFallback = true;
    if (!frames.length) return null;
  }
  let up = { x: 0, y: 0, z: 0 };
  let lat = { x: 0, y: 0, z: 0 };
  let fwd = { x: 0, y: 0, z: 0 };
  for (const w of frames) {
    const mH = mid(w[23], w[24]);
    const mS = mid(w[11], w[12]);
    const u = norm(sub(mS, mH));
    let l = sub(w[23], w[24]);
    l = norm(sub(l, mul(u, dot(l, u))));
    const f = norm(cross(l, u));
    up = add(up, u); lat = add(lat, l); fwd = add(fwd, f);
  }
  up = norm(up); lat = norm(lat); fwd = norm(fwd);
  const axes = { up, lateral: lat, forward: fwd };
  const raws = frames.map((w) => computeRaw(w, axes, visThreshold));
  const avg = (getter) => {
    const vals = raws.map(getter).filter((v) => v != null && Number.isFinite(v));
    if (!vals.length) return 0;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };
  const baseline = {
    ...axes, frames: frames.length, totalFrames: worldFrames.length,
    visThreshold, fallback: usedFallback, createdAt: new Date().toISOString(),
  };
  for (const key of BASE_SCALARS) {
    baseline[key] = { L: avg((r) => r[key]?.L), R: avg((r) => r[key]?.R) };
  }
  baseline.cervicalSag = avg((r) => r.cervicalSag);
  baseline.trunkSag = avg((r) => r.trunkSag);
  return baseline;
}

/** 동작 + 원시 각도 + 기준값 → 측정값(도) */
export function computeAngle(motion, side, raw, baseline) {
  if (!raw || !motion) return null;
  const b = baseline || {};
  const s = side || 'L';
  const subb = (key) => {
    const r = raw[key]?.[s];
    if (r == null) return null;
    const bb = b[key]?.[s] ?? 0;
    return r - bb;
  };
  switch (motion.id) {
    case 'shoulder_abduction': {
      // baseline 단순 차감 금지 — 0° 기준 절대각(정면 평면 투영)을 0°~180°로 보정해 사용
      const v = raw.shoulderAbFront?.[s] ?? raw.shoulderElev?.[s];
      return v == null ? null : clamp(v, 0, 180);
    }
    case 'shoulder_flexion': {
      // baseline 단순 차감 금지 — 0° 기준 절대각을 0°~180°로 보정해 사용
      const v = raw.shoulderElev?.[s];
      return v == null ? null : clamp(v, 0, 180);
    }
    case 'shoulder_extension': { const v = subb('shoulderSag'); return v == null ? null : -v; }
    case 'shoulder_adduction': return raw.shoulderHoriz?.[s] ?? null;
    case 'elbow_carrying_angle': return raw.carrying?.[s] ?? null;
    case 'shoulder_internal_rotation': { const v = raw.shoulderRotElev?.[s]; return v == null ? null : -v; }
    case 'shoulder_external_rotation': return raw.shoulderRotElev?.[s] ?? null;
    case 'forearm_pronation': { const v = raw.forearmRot?.[s]; return v == null ? null : -v; }
    case 'forearm_supination': return raw.forearmRot?.[s] ?? null;
    case 'hip_abduction': return subb('hipAb');
    case 'hip_adduction': { const v = subb('hipAb'); return v == null ? null : -v; }
    case 'trunk_lateral_flexion': return (s === 'L' ? raw.trunkLatL : raw.trunkLatR) ?? null;
    case 'trunk_flexion': return raw.trunkSag ?? null;
    case 'trunk_extension': return raw.trunkSag == null ? null : -raw.trunkSag;
    case 'cervical_flexion': {
      if (raw.cervicalSag == null) return null;
      return raw.cervicalSag - (b.cervicalSag ?? 0);
    }
    case 'cervical_extension': {
      if (raw.cervicalSag == null) return null;
      return -(raw.cervicalSag - (b.cervicalSag ?? 0));
    }
    case 'elbow_flexion':
    case 'elbow_extension': return subb('elbowSag');
    case 'hip_flexion': return subb('hipSag');
    case 'hip_extension': { const v = subb('hipSag'); return v == null ? null : -v; }
    case 'knee_flexion':
    case 'knee_extension': { const v = subb('kneeSag'); return v == null ? null : -v; }
    case 'ankle_dorsiflexion': {
      if (raw.ankleAng?.[s] == null || b.ankleAng?.[s] == null) return null;
      return raw.ankleAng[s] - b.ankleAng[s];
    }
    case 'ankle_plantarflexion': {
      if (raw.ankleAng?.[s] == null || b.ankleAng?.[s] == null) return null;
      return b.ankleAng[s] - raw.ankleAng[s];
    }
    default: return null;
  }
}

/* ───────────────────────── 시뮬레이션(데모) 포즈 ───────────────────────── */

const AXES = {
  front: { lat: [1, 0, 0], up: [0, -1, 0], fwd: [0, 0, -1] },   // 카메라 정면
  side: { lat: [0, 0, 1], up: [0, -1, 0], fwd: [1, 0, 0] },      // 카메라를 향해 옆으로 (정면 = 이미지 오른쪽)
};
const SIM_ARM0 = 7;   // 준비 자세 팔 벌림(°)
const SIM_LEG0 = 2;   // 준비 자세 다리 벌림(°)
const SIM_VIS = 0.96;
export const SIM_NOSE_VISIBILITY = 0.2;   // 저신뢰 관절(빨간 빈 점) 시연용

/**
 * 시뮬레이션 랜드마크(33개)를 만든다.
 * @param {'front'|'side'} view
 * @param {string|null} motionId  null이면 준비 자세
 * @param {'L'|'R'|null} side
 * @param {number} param  측정값(도) — 동작별 정지 자세/최대 자세 파라미터
 */
export function simulatePose(view, motionId, side, param = 0) {
  const rad = Math.PI / 180;
  const cs = (d) => Math.cos(d * rad);
  const sn = (d) => Math.sin(d * rad);
  const sideKey = side || 'L';
  const sgn = sideKey === 'R' ? -1 : 1;
  const OUT = [sgn, 0, 0];
  const DOWN = [0, -1, 0]; const UP = [0, 1, 0]; const FWD = [0, 0, 1];
  const vadd = (p, v, s = 1) => [p[0] + v[0] * s, p[1] + v[1] * s, p[2] + v[2] * s];
  const comb = (v1, c1, v2, c2) => [v1[0] * c1 + v2[0] * c2, v1[1] * c1 + v2[1] * c2, v1[2] * c1 + v2[2] * c2];
  const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  const P = new Array(33).fill(null).map(() => [0, 0, 0]);

  // ── 몸통 축 ──
  let upDir = UP;
  let latDir = [1, 0, 0];
  if (motionId === 'trunk_lateral_flexion') {
    upDir = unit(comb(UP, cs(param), OUT, sn(param)));
    latDir = unit(unit(comb([1, 0, 0], cs(param), UP, -sgn * sn(param))));
  } else if (motionId === 'trunk_flexion') {
    upDir = unit(comb(UP, cs(param), FWD, sn(param)));
  } else if (motionId === 'trunk_extension') {
    upDir = unit(comb(UP, cs(param), FWD, -sn(param)));
  }

  const midHip = [0, 0, 0];
  const midSh = vadd(midHip, upDir, 0.50);
  const shL = vadd(midSh, latDir, 0.18);
  const shR = vadd(midSh, latDir, -0.18);

  // ── 머리 ──
  let headDir = upDir;
  let headFwd = FWD;
  if (motionId === 'cervical_flexion') {
    headDir = unit(comb(UP, cs(param), FWD, sn(param)));
    headFwd = unit(comb(FWD, cs(param), UP, -sn(param)));
  } else if (motionId === 'cervical_extension') {
    headDir = unit(comb(UP, cs(param), FWD, -sn(param)));
    headFwd = unit(comb(FWD, cs(param), UP, sn(param)));
  }
  const earMid = vadd(midSh, headDir, 0.165);
  const earL = vadd(earMid, latDir, 0.075);
  const earR = vadd(earMid, latDir, -0.075);
  const eyeBase = vadd(vadd(earMid, headDir, 0.018), headFwd, 0.085);
  const eyeInL = vadd(eyeBase, latDir, 0.022);
  const eyeInR = vadd(eyeBase, latDir, -0.022);
  const eyeL = vadd(vadd(eyeInL, latDir, 0.013), headFwd, -0.004);
  const eyeR = vadd(vadd(eyeInR, latDir, -0.013), headFwd, -0.004);
  const eyeOutL = vadd(vadd(eyeL, latDir, 0.013), headFwd, -0.012);
  const eyeOutR = vadd(vadd(eyeR, latDir, -0.013), headFwd, -0.012);
  const nose = vadd(vadd(earMid, headFwd, 0.112), headDir, -0.02);
  const mouthL = vadd(vadd(vadd(earMid, headFwd, 0.093), headDir, -0.055), latDir, 0.022);
  const mouthR = vadd(vadd(vadd(earMid, headFwd, 0.093), headDir, -0.055), latDir, -0.022);

  P[0] = nose; P[1] = eyeInL; P[2] = eyeL; P[3] = eyeOutL; P[4] = eyeInR; P[5] = eyeR; P[6] = eyeOutR;
  P[7] = earL; P[8] = earR; P[9] = mouthL; P[10] = mouthR;

  // ── 팔 ──
  const setArm = (key, upperDir, foreDir, hand) => {
    const S = SIDE_IDX[key];
    const sh = key === 'L' ? shL : shR;
    const elbow = vadd(sh, upperDir, 0.28);
    const wrist = vadd(elbow, foreDir, 0.25);
    P[S.shoulder] = sh; P[S.elbow] = elbow; P[S.wrist] = wrist;
    const o = [key === 'L' ? 1 : -1, 0, 0];
    const thumbVec = hand?.thumbVec || unit(comb(comb(foreDir, 1, o, -0.35), 1, FWD, 0.25));
    P[S.thumb] = vadd(wrist, thumbVec, 0.065);
    P[S.index] = vadd(vadd(wrist, foreDir, 0.075), thumbVec, 0.01);
    P[S.pinky] = vadd(vadd(wrist, foreDir, 0.07), thumbVec, -0.025);
  };
  const readyArm = (key) => {
    const o = [key === 'L' ? 1 : -1, 0, 0];
    return unit(comb(DOWN, cs(SIM_ARM0), o, sn(SIM_ARM0)));
  };
  setArm('L', readyArm('L'), readyArm('L'));
  setArm('R', readyArm('R'), readyArm('R'));

  if (motionId === 'shoulder_abduction') {
    // 외전·굴곡은 0° 기준 절대각(computeAngle 과 동일) — 준비 자세 각(SIM_ARM0)을 더하지 않음
    const d = unit(comb(DOWN, cs(param), OUT, sn(param)));
    setArm(sideKey, d, d);
  } else if (motionId === 'shoulder_flexion') {
    const d = unit(comb(DOWN, cs(param), FWD, sn(param)));
    setArm(sideKey, d, d);
  } else if (motionId === 'shoulder_extension') {
    const d = unit(comb(DOWN, cs(param), FWD, -sn(param)));
    setArm(sideKey, d, d);
  } else if (motionId === 'shoulder_adduction') {
    const d = unit(comb(OUT, cs(param), FWD, sn(param)));
    setArm(sideKey, d, d);
  } else if (motionId === 'elbow_carrying_angle') {
    setArm(sideKey, DOWN, unit(comb(DOWN, cs(param), OUT, sn(param))));
  } else if (motionId === 'shoulder_internal_rotation' || motionId === 'shoulder_external_rotation') {
    const sgnRot = motionId === 'shoulder_external_rotation' ? 1 : -1;
    const fore = unit(comb(FWD, cs(param), UP, sgnRot * sn(param)));
    setArm(sideKey, OUT, fore);
  } else if (motionId === 'forearm_pronation' || motionId === 'forearm_supination') {
    const sg = motionId === 'forearm_supination' ? 1 : -1;
    const hv = unit(comb(UP, cs(param), OUT, sg * sn(param)));
    setArm(sideKey, DOWN, FWD, { thumbVec: hv });
  } else if (motionId === 'elbow_flexion' || motionId === 'elbow_extension') {
    setArm(sideKey, DOWN, unit(comb(DOWN, cs(param), FWD, sn(param))));
  }

  // ── 다리 ──
  const setLeg = (key, thighDir, shankDir, footDir) => {
    const S = SIDE_IDX[key];
    const hip = key === 'L' ? [0.09, 0, 0] : [-0.09, 0, 0];
    const knee = vadd(hip, thighDir, 0.42);
    const ankle = vadd(knee, shankDir, 0.42);
    const heel = vadd(ankle, footDir, -0.04);
    const foot = vadd(ankle, footDir, 0.135);
    P[S.hip] = hip; P[S.knee] = knee; P[S.ankle] = ankle; P[S.heel] = heel; P[S.foot] = foot;
  };
  const readyLeg = (key) => {
    const o = [key === 'L' ? 1 : -1, 0, 0];
    return unit(comb(DOWN, cs(SIM_LEG0), o, sn(SIM_LEG0)));
  };
  setLeg('L', readyLeg('L'), readyLeg('L'), FWD);
  setLeg('R', readyLeg('R'), readyLeg('R'), FWD);

  if (motionId === 'hip_abduction') {
    const d = unit(comb(DOWN, cs(SIM_LEG0 + param), OUT, sn(SIM_LEG0 + param)));
    setLeg(sideKey, d, d, FWD);
  } else if (motionId === 'hip_adduction') {
    const d = unit(comb(DOWN, cs(SIM_LEG0 - param), OUT, sn(SIM_LEG0 - param)));
    setLeg(sideKey, d, d, FWD);
  } else if (motionId === 'hip_flexion') {
    const d = unit(comb(DOWN, cs(param), FWD, sn(param)));
    setLeg(sideKey, d, d, FWD);
  } else if (motionId === 'hip_extension') {
    const d = unit(comb(DOWN, cs(param), FWD, -sn(param)));
    setLeg(sideKey, d, d, FWD);
  } else if (motionId === 'knee_flexion' || motionId === 'knee_extension') {
    const shank = unit(comb(DOWN, cs(param), FWD, -sn(param)));
    setLeg(sideKey, DOWN, shank, FWD);
  } else if (motionId === 'ankle_dorsiflexion') {
    const footDir = unit(comb(FWD, cs(param), UP, sn(param)));
    setLeg(sideKey, DOWN, DOWN, footDir);
  } else if (motionId === 'ankle_plantarflexion') {
    const footDir = unit(comb(FWD, cs(param), UP, -sn(param)));
    setLeg(sideKey, DOWN, DOWN, footDir);
  }

  const ax = AXES[view] || AXES.front;
  const toWorld = (p) => ({
    x: ax.lat[0] * p[0] + ax.up[0] * p[1] + ax.fwd[0] * p[2],
    y: ax.lat[1] * p[0] + ax.up[1] * p[1] + ax.fwd[1] * p[2],
    z: ax.lat[2] * p[0] + ax.up[2] * p[1] + ax.fwd[2] * p[2],
  });
  const world = [];
  const image = [];
  for (let i = 0; i < 33; i++) {
    const w = toWorld(P[i]);
    const vis = i === 0 ? SIM_NOSE_VISIBILITY : SIM_VIS;
    world.push({ x: w.x, y: w.y, z: w.z, visibility: vis });
    image.push({
      x: clamp(0.5 + w.x / 3.3, 0.01, 0.99),
      y: clamp(0.52 + w.y / 2.15, 0.02, 0.99),
      z: 0,
      visibility: vis,
    });
  }
  return { world, image };
}

/* ───────────────────────── 균형(외발서기) 시뮬레이션 · 무게중심 ───────────────────────── */

/**
 * 외발서기 시뮬레이션 포즈(정면). stanceFoot: 'right' | 'left' | null(양발 서기)
 * swayMLmm / swayAPmm: 무게중심 이동(전체 몸을 강체 이동시켜 CoM 이동을 만든다)
 */
export function simulateBalancePose(stanceFoot = null, swayMLmm = 0, swayAPmm = 0) {
  const rad = Math.PI / 180;
  const cs = (d) => Math.cos(d * rad);
  const sn = (d) => Math.sin(d * rad);
  const DOWN = [0, -1, 0]; const UP = [0, 1, 0]; const FWD = [0, 0, 1];
  const vadd = (p, v, s = 1) => [p[0] + v[0] * s, p[1] + v[1] * s, p[2] + v[2] * s];
  const comb = (v1, c1, v2, c2) => [v1[0] * c1 + v2[0] * c2, v1[1] * c1 + v2[1] * c2, v1[2] * c1 + v2[2] * c2];
  const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const P = new Array(33).fill(null).map(() => [0, 0, 0]);

  const lifted = stanceFoot === 'right' ? 'L' : stanceFoot === 'left' ? 'R' : null;
  const stanceSide = stanceFoot === 'right' ? 'R' : stanceFoot === 'left' ? 'L' : null;
  const pelvisShift = stanceSide === 'R' ? -0.045 : stanceSide === 'L' ? 0.045 : 0;
  const hipC = [pelvisShift, 0, 0];
  const upDir = UP; const latDir = [1, 0, 0];
  const midSh = vadd(hipC, upDir, 0.50);

  // 머리
  const earMid = vadd(midSh, upDir, 0.165);
  P[7] = vadd(earMid, latDir, 0.075); P[8] = vadd(earMid, latDir, -0.075);
  const eyeBase = vadd(vadd(earMid, upDir, 0.018), FWD, 0.085);
  P[1] = vadd(eyeBase, latDir, 0.022); P[4] = vadd(eyeBase, latDir, -0.022);
  P[2] = vadd(P[1], latDir, 0.013);
  P[5] = vadd(P[4], latDir, -0.013);
  P[3] = vadd(P[2], latDir, 0.013); P[6] = vadd(P[5], latDir, -0.013);
  P[0] = vadd(vadd(earMid, FWD, 0.112), upDir, -0.02);
  P[9] = vadd(vadd(vadd(earMid, FWD, 0.093), upDir, -0.055), latDir, 0.022);
  P[10] = vadd(vadd(vadd(earMid, FWD, 0.093), upDir, -0.055), latDir, -0.022);

  // 팔 — 균형 잡기 위해 20° 정도 벌림
  for (const key of ['L', 'R']) {
    const S = SIDE_IDX[key];
    const o = [key === 'L' ? 1 : -1, 0, 0];
    const sh = vadd(midSh, latDir, key === 'L' ? 0.18 : -0.18);
    const d = unit(comb(DOWN, cs(20), o, sn(20)));
    const elbow = vadd(sh, d, 0.28); const wrist = vadd(elbow, d, 0.25);
    P[S.shoulder] = sh; P[S.elbow] = elbow; P[S.wrist] = wrist;
    const tv = unit(comb(comb(d, 1, o, -0.35), 1, FWD, 0.25));
    P[S.thumb] = vadd(wrist, tv, 0.065); P[S.index] = vadd(vadd(wrist, d, 0.075), tv, 0.01); P[S.pinky] = vadd(vadd(wrist, d, 0.07), tv, -0.025);
  }

  // 다리
  for (const key of ['L', 'R']) {
    const S = SIDE_IDX[key];
    const o = [key === 'L' ? 1 : -1, 0, 0];
    const hip = vadd(hipC, latDir, key === 'L' ? 0.09 : -0.09);
    P[S.hip] = hip;
    if (lifted && key === lifted) {
      // 든 쪽 다리 — 고관절 살짝 굴곡·외전, 무릎 굽힘
      const thighDir = unit(comb(comb(DOWN, cs(8), FWD, sn(8)), 1, o, 0.06));
      const knee = vadd(hip, thighDir, 0.42);
      const shankDir = unit([0, -0.72, -0.66]);
      const ankle = vadd(knee, shankDir, 0.42);
      P[S.knee] = knee; P[S.ankle] = ankle;
      P[S.heel] = vadd(ankle, FWD, -0.04); P[S.foot] = vadd(ankle, FWD, 0.135);
    } else {
      const legDir = unit(comb(DOWN, cs(2), o, sn(2)));
      const knee = vadd(hip, legDir, 0.42);
      const ankle = vadd(knee, legDir, 0.42);
      P[S.knee] = knee; P[S.ankle] = ankle;
      P[S.heel] = vadd(ankle, FWD, -0.04); P[S.foot] = vadd(ankle, FWD, 0.135);
    }
  }

  const ax = AXES.front;
  const toWorld = (p) => ({
    x: ax.lat[0] * p[0] + ax.up[0] * p[1] + ax.fwd[0] * p[2],
    y: ax.lat[1] * p[0] + ax.up[1] * p[1] + ax.fwd[1] * p[2],
    z: ax.lat[2] * p[0] + ax.up[2] * p[1] + ax.fwd[2] * p[2],
  });
  const dx = swayMLmm / 1000;
  const dz = -swayAPmm / 1000;   // 앞(+AP) = 카메라 쪽(−z)
  const world = [];
  const image = [];
  for (let i = 0; i < 33; i++) {
    const w = toWorld(P[i]);
    w.x += dx; w.z += dz;
    const vis = i === 0 ? SIM_NOSE_VISIBILITY : SIM_VIS;
    world.push({ x: w.x, y: w.y, z: w.z, visibility: vis });
    image.push({ x: clamp(0.5 + w.x / 3.3, 0.01, 0.99), y: clamp(0.52 + w.y / 2.15, 0.02, 0.99), z: 0, visibility: vis });
  }
  return { world, image };
}

/** 인체 분절 질량 가중 근사 무게중심(CoM) — 월드 좌표(m) */
export function computeCenterOfMass(world, visThreshold = 0.5) {
  if (!world || world.length < 33) return null;
  const ok = (i) => (world[i]?.visibility ?? 1) >= visThreshold;
  const need = [11, 12, 23, 24, 25, 26, 27, 28, 13, 14, 15, 16];
  if (!need.every(ok)) return null;
  const earMid = ok(7) && ok(8) ? mid(world[7], world[8]) : world[0];
  const mH = mid(world[23], world[24]);
  const mS = mid(world[11], world[12]);
  const segs = [
    [0.081, earMid],
    [0.497, add(mS, mul(sub(mH, mS), 0.55))],   // 몸통 — 어깨~골반 사이(골반 쪽 가중)
    [0.028, mid(world[11], world[13])], [0.028, mid(world[12], world[14])],
    [0.016, mid(world[13], world[15])], [0.016, mid(world[14], world[16])],
    [0.006, world[15]], [0.006, world[16]],
    [0.100, mid(world[23], world[25])], [0.100, mid(world[24], world[26])],
    [0.0465, mid(world[25], world[27])], [0.0465, mid(world[26], world[28])],
    [0.0145, mid(world[27], world[31] || world[27])], [0.0145, mid(world[28], world[32] || world[28])],
  ];
  let wsum = 0; const c = { x: 0, y: 0, z: 0 };
  for (const [w, p] of segs) { wsum += w; c.x += p.x * w; c.y += p.y * w; c.z += p.z * w; }
  return { x: c.x / wsum, y: c.y / wsum, z: c.z / wsum };
}

/* ───────────────────────── 오버레이 그리기 ───────────────────────── */

/**
 * 캔버스에 스켈레톤 & 관절점을 그린다.
 * 신뢰도 낮은 관절점은 "빨간 빈 점"(테두리만 빨강, 속 비움)으로 표시.
 */
export function drawPoseOverlay(ctx, opts) {
  const {
    cw, ch, image, contentRect, visThreshold = 0.5, showSkeleton = true, mirrored = false,
    sim = false, motionId = null,
  } = opts;
  ctx.clearRect(0, 0, cw, ch);

  if (sim) {
    // 가상 카메라 배경
    const g = ctx.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, '#10202c');
    g.addColorStop(0.65, '#16313f');
    g.addColorStop(1, '#0d1b24');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    // 바닥선
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, ch * 0.9);
    ctx.lineTo(cw, ch * 0.9);
    ctx.stroke();
  }

  if (!image || !image.length || !contentRect) return { lowVisCount: 0, drawn: 0 };

  const rect = contentRect;
  const mapPt = (p) => {
    const nx = mirrored ? 1 - p.x : p.x;
    return [rect.x + nx * rect.w, rect.y + p.y * rect.h];
  };
  const isLow = (i) => (image[i]?.visibility ?? 1) < visThreshold;

  let lowVisCount = 0;

  if (showSkeleton) {
    ctx.lineWidth = Math.max(2.5, rect.w * 0.006);
    ctx.lineCap = 'round';
    for (const [a, b] of POSE_CONNECTIONS) {
      if (isLow(a) || isLow(b)) continue;
      const [ax, ay] = mapPt(image[a]);
      const [bx, by] = mapPt(image[b]);
      ctx.strokeStyle = 'rgba(56, 230, 200, 0.88)';
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
  }

  // 관절점
  const r = Math.max(4, rect.w * 0.0085);
  for (let i = 0; i < image.length; i++) {
    const [x, y] = mapPt(image[i]);
    if (isLow(i)) {
      lowVisCount += 1;
      // 빨간 빈 점(테두리만, 속은 비움)
      ctx.beginPath();
      ctx.arc(x, y, r * 1.25, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0)';
      ctx.fill();
      ctx.lineWidth = Math.max(2.2, r * 0.5);
      ctx.strokeStyle = '#ff2b2b';
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, r * 0.82, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, r * 0.35);
      ctx.strokeStyle = 'rgba(10, 60, 60, 0.9)';
      ctx.stroke();
    }
  }
  return { lowVisCount, drawn: image.length };
}

/* ───────────────────────── MediaPipe · 카메라 ───────────────────────── */

let visionModPromise = null;

async function getVisionModule() {
  if (!visionModPromise) {
    const modUrl = new URL('../assets/vendor/mediapipe/vision_bundle.mjs', import.meta.url).href;
    visionModPromise = import(modUrl);
  }
  return visionModPromise;
}

/** MediaPipe Pose Landmarker 생성 (Heavy 기본 / Full 전환) — GPU 실패 시 CPU로 재시도 */
export async function createPoseLandmarker(modelId = 'heavy') {
  const { FilesetResolver, PoseLandmarker } = await getVisionModule();
  const wasmPath = new URL('../assets/vendor/mediapipe/wasm', import.meta.url).href;
  const modelPath = new URL(`../${MODEL_INFO[modelId].file}`, import.meta.url).href;
  const fileset = await FilesetResolver.forVisionTasks(wasmPath);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: modelPath, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    return await PoseLandmarker.createFromOptions(fileset, options('GPU'));
  } catch (e) {
    console.warn('[pose] GPU 델리게이트 실패 — CPU로 재시도:', e?.message || e);
    return await PoseLandmarker.createFromOptions(fileset, options('CPU'));
  }
}

export async function listVideoInputs() {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput').map((d, i) => ({
      deviceId: d.deviceId, label: d.label || `카메라 ${i + 1}`,
    }));
  } catch { return []; }
}

/**
 * 카메라 시작 + 초점 고정 시도(focusMode: 'manual').
 * @returns {{ok:boolean, label?:string, deviceId?:string, focus:'applied'|'unsupported'|'error', focusDetail:string}}
 */
export async function startCamera(videoEl, { deviceId = '', mirror = false } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, focus: 'error', focusDetail: '이 브라우저 환경에서는 카메라(getUserMedia)를 사용할 수 없습니다.' };
  }
  const constraints = {
    audio: false,
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }),
      width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 },
    },
  };
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (e) {
    return { ok: false, focus: 'error', focusDetail: `카메라 접근 실패: ${e?.name || e} ${e?.message || ''}`.trim() };
  }
  videoEl.srcObject = stream;
  videoEl.muted = true;
  videoEl.playsInline = true;
  try { await videoEl.play(); } catch { /* 자동재생 차단 시 무시 */ }

  const track = stream.getVideoTracks()[0];
  const st = track?.getSettings?.() || {};
  let focus = 'unsupported';
  let focusDetail = '이 기기/브라우저는 초점 고정(focusMode: manual)을 지원하지 않습니다. 카메라를 고정하고 환자와 거리를 일정하게 유지해 주세요.';
  try {
    const caps = track?.getCapabilities?.() || {};
    const modes = caps.focusMode || [];
    if (modes.includes('manual')) {
      await track.applyConstraints({ advanced: [{ focusMode: 'manual' }] });
      const after = track.getSettings?.() || {};
      if (after.focusMode === 'manual') {
        focus = 'applied';
        focusDetail = '초점 고정(manual)이 적용되었습니다.';
      } else {
        focusDetail = '초점 고정을 시도했지만 이 기기에서 적용되지 않았습니다. 카메라를 고정해 주세요.';
      }
    } else if (modes.length) {
      focusDetail = `이 기기는 수동 초점 고정을 지원하지 않습니다(지원 모드: ${modes.join(', ')}). 카메라를 고정하고 거리를 일정하게 유지해 주세요.`;
    }
  } catch (e) {
    focusDetail = `초점 고정 시도 중 오류(${e?.name || 'Error'}) — 카메라를 고정해 주세요.`;
  }
  return {
    ok: true, stream, track,
    label: track?.label || '카메라',
    deviceId: st.deviceId || deviceId || '',
    width: st.width || videoEl.videoWidth || 1280,
    height: st.height || videoEl.videoHeight || 720,
    focus, focusDetail,
  };
}

export function stopStream(stream) {
  try { stream?.getTracks?.().forEach((t) => t.stop()); } catch { /* noop */ }
}
