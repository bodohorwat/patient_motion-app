// 움직임 품질 · 캘리브레이션(0점) · 보상작용 · 부드러움 지표 — v1.4.0
//
// 참고한 오픈소스 (전체 출처·라이선스는 저장소 루트의 THIRD_PARTY_NOTICES.md 참고)
//  - davidpagnon/Sports2D (BSD 3-Clause)
//      · Hampel-style 이상치 제거, 저역 통과 필터, 결측 보간 등 후처리 파이프라인 구성
//      · 분절(segment) 길이의 중앙값으로 스케일을 잡고, 극단값(50% 최외곽)을 배제하는 발상
//        (README "Model scaling is done according to the mean of the segment lengths … 50% most extreme")
//      · 카메라 캘리브레이션 파일(roll/원점) 발상
//  - 23f3002138/rehabitation (MIT)
//      · capture_calibration(): 중립 자세에서 spine·shoulder_line·pelvis·upper_arm·thigh 기준 벡터 캡처
//      · comp_trunk_and_hiking / comp_pelvic_tilt / comp_shoulder_rotation (src/exercises.py)
//      · compensation_events(): 연속 프레임 경고를 하나의 이벤트로 병합 (src/session_report.py)
//      · SPARC(스펙트럼 호장)·LDLJ(로그 무차원 저크)·sparc_band (src/clinical_metrics.py)
//
// 이 파일은 순수 함수만 모아 두어(브라우저·테스트 어디서든 동일) 단위 검증이 쉽도록 한다.

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ───────────────────────── 공통 벡터 유틸 ───────────────────────── */
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const mul = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const len = (a) => Math.hypot(a.x, a.y, a.z);
const norm = (a) => { const l = len(a) || 1; return mul(a, 1 / l); };

export const medianOf = (arr) => {
  const a = (arr || []).filter((v) => v != null && Number.isFinite(v)).slice().sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const meanOf = (arr) => {
  const a = (arr || []).filter((v) => v != null && Number.isFinite(v));
  return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
};

/* ───────────────────────── 설정값 (v1.4.0 기본) ───────────────────────── */
export const QUALITY_CONFIG = {
  // Sports2D 후처리(Hampel/저역통과)에서 착안한 급변 각속도 상한: 이보다 빠른 1프레임 점프는 이상치로 거부
  maxAngleRateDegPerSec: 1200,
  // 분절 길이 일관성 게이트(환자 기준 길이 대비 허용 비율) — 스포츠2D의 분절 길이 기반 이상치 배제 발상
  segmentTolerance: { min: 0.72, max: 1.32 },
  // 보상작용 임계값 — rehabitation 임계(체간 12°/골반 10°/어깨 5cm)를 단일 카메라 해상도에 맞게 조정
  compensation: { trunkLeanDeg: 10, shoulderShrugCm: 4, pelvicTiltDeg: 10, trunkRotationDeg: 12 },
  // 0점 테스트 허용 오차
  zeroTest: { alignDeg: 5, armMinDeg: 0, armMaxDeg: 15 },
  // 캘리브레이션 자동 캡처 안정 대기(ms) — 약 2초
  calibrationStableMs: 1800,
};

/** 보상작용 검사 대상 동작 그룹 (rehabitation 의 comp_fn 배분을 참고) */
export const COMPENSATION_GROUPS = {
  shoulder_abduction: { trunkLean: true, shoulderShrug: true },
  shoulder_flexion: { trunkLean: true, shoulderShrug: true },
  shoulder_adduction: { trunkLean: true, shoulderShrug: true, trunkRotation: true },
  shoulder_internal_rotation: { trunkLean: true, trunkRotation: true, shoulderShrug: true },
  shoulder_external_rotation: { trunkLean: true, trunkRotation: true, shoulderShrug: true },
  shoulder_extension: { trunkLean: true },
  hip_abduction: { pelvicTilt: true, trunkLean: true },
  hip_adduction: { pelvicTilt: true, trunkLean: true },
  hip_flexion: { trunkLean: true, shoulderShrug: false },
  hip_extension: { trunkLean: true },
};

export const SEGMENT_KEYS = ['upperArmL', 'upperArmR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'shankL', 'shankR'];
export const SEGMENT_KO = {
  upperArmL: '왼쪽 위팔', upperArmR: '오른쪽 위팔', forearmL: '왼쪽 아래팔', forearmR: '오른쪽 아래팔',
  thighL: '왼쪽 허벅지', thighR: '오른쪽 허벅지', shankL: '왼쪽 종아리', shankR: '오른쪽 종아리',
};

/* ───────────────────────── 분절 길이 · 이상치 게이트 (Sports2D 영감) ───────────────────────── */

/** 한 프레임(월드 랜드마크 33점, m)의 주요 분절 길이(위팔·아래팔·허벅지·종아리) */
export function segmentLengths(world) {
  if (!world || world.length < 33) return null;
  const dist = (a, b) => len(sub(world[a], world[b]));
  return {
    upperArmL: dist(11, 13), upperArmR: dist(12, 14),
    forearmL: dist(13, 15), forearmR: dist(14, 16),
    thighL: dist(23, 25), thighR: dist(24, 26),
    shankL: dist(25, 27), shankR: dist(26, 28),
  };
}

/** 여러 프레임의 분절 길이 중앙값 → 환자 개인 기준 길이 */
export function buildSegmentReference(worldFrames) {
  const frames = (worldFrames || []).filter((w) => w && w.length >= 33);
  if (!frames.length) return null;
  const lens = frames.map(segmentLengths).filter(Boolean);
  if (!lens.length) return null;
  const ref = {};
  let valid = 0;
  for (const k of SEGMENT_KEYS) {
    const med = medianOf(lens.map((l) => l[k]));
    ref[k] = med != null && med > 0.01 ? round2(med) : null;
    if (ref[k] != null) valid += 1;
  }
  if (!valid) return null;
  ref.count = valid;
  ref.frames = lens.length;
  ref.ratios = {
    upperArmLR: ref.upperArmL && ref.upperArmR ? round2(ref.upperArmL / ref.upperArmR) : null,
    thighLR: ref.thighL && ref.thighR ? round2(ref.thighL / ref.thighR) : null,
  };
  return ref;
}

/**
 * 분절 길이 일관성 게이트 — 기준(캘리브레이션 또는 최근 중앙값) 대비 허용 비율을 벗어난 프레임을 이상치로 표시.
 * @returns {{ok:boolean, flagged:string[], ratios:object, maxDevPct:number}}
 */
export function evaluateSegmentQuality(world, ref, tol = QUALITY_CONFIG.segmentTolerance) {
  const cur = segmentLengths(world);
  if (!cur || !ref) return { ok: true, flagged: [], ratios: {}, maxDevPct: 0 };
  const flagged = [];
  const ratios = {};
  let maxDevPct = 0;
  for (const k of SEGMENT_KEYS) {
    const base = ref[k];
    if (base == null || base < 0.01) continue;
    const ratio = cur[k] / base;
    ratios[k] = round2(ratio);
    const devPct = Math.abs(ratio - 1) * 100;
    if (Number.isFinite(devPct) && devPct > maxDevPct) maxDevPct = devPct;
    if (ratio < tol.min || ratio > tol.max) flagged.push(k);
  }
  return { ok: flagged.length === 0, flagged, ratios, maxDevPct: round1(maxDevPct) };
}

/* ───────────────────────── 카메라 롤 보정 (프레임 회전) ───────────────────────── */

/**
 * 카메라 롤(수평 기울기) 보정 — 월드 랜드마크를 화면(x-y) 평면에서 -rollDeg 만큼 강체 회전.
 * 회전은 직교 변환이므로 모든 관절 해부학 각도(내적 기반)는 변하지 않고,
 * 화면 수평/수직을 기준으로 하는 자세 지표(어깨·골반 수평, 체간 수직축)만 보정된다.
 * (v1.2.0 어깨 외전 절대각 버그처럼 각도에서 기준값을 단순 차감하지 않는다.)
 */
export function applyCameraRoll(world, rollDeg = 0) {
  if (!world || !world.length) return world;
  const th = Number(rollDeg) || 0;
  if (Math.abs(th) < 0.05) return world;
  const rad = th * RAD;
  const c = Math.cos(rad); const s = Math.sin(rad);
  // -th 회전: x' = x·cosθ + y·sinθ, y' = -x·sinθ + y·cosθ
  return world.map((p) => ({
    ...p,
    x: p.x * c + p.y * s,
    y: -p.x * s + p.y * c,
  }));
}

/* ───────────────────────── 화면 기준 자세 지표 (0점 테스트 기반) ───────────────────────── */

/**
 * 화면(카메라) 축 기준 자세 지표.
 *  - shoulderHorizontalDeg : 왼어깨−오른어깨 선이 화면 수평에서 기울어진 각(°), + = 이미지에서 왼어깨가 아래로(시계)
 *  - pelvisHorizontalDeg   : 왼골반−오른골반 선의 수평 기울기(°)
 *  - trunkVerticalDeg      : 골반중심→어깨중심 벡터가 화면 수직 위쪽에서 기울어진 각(°), + = 위가 화면 오른쪽
 *  - armHangL / armHangR   : 몸통 기준 어깨 외전(하수) 각(°) — 정면 평면 투영, 0° 이상(음수 없음)
 */
export function computePostureMetrics(world) {
  if (!world || world.length < 33) return null;
  const shL = world[11]; const shR = world[12]; const hipL = world[23]; const hipR = world[24];
  const shoulderHorizontalDeg = round1(Math.atan2(shL.y - shR.y, shL.x - shR.x) * DEG);
  const pelvisHorizontalDeg = round1(Math.atan2(hipL.y - hipR.y, hipL.x - hipR.x) * DEG);
  const midS = { x: (shL.x + shR.x) / 2, y: (shL.y + shR.y) / 2, z: (shL.z + shR.z) / 2 };
  const midH = { x: (hipL.x + hipR.x) / 2, y: (hipL.y + hipR.y) / 2, z: (hipL.z + hipR.z) / 2 };
  const up = norm(sub(midS, midH));
  let lateral = sub(hipL, hipR);
  lateral = norm(sub(lateral, mul(up, dot(lateral, up))));
  const forward = norm(cross(lateral, up));
  const down = mul(up, -1);
  const trunkVerticalDeg = round1(Math.atan2(up.x, -up.y) * DEG);
  const armHang = (shIdx, elIdx) => {
    const arm = norm(sub(world[elIdx], world[shIdx]));
    const armF = sub(arm, mul(forward, dot(arm, forward)));
    const l = len(armF);
    if (l < 0.15) return null;
    return round1(Math.acos(clamp(dot(mul(armF, 1 / l), down), -1, 1)) * DEG);
  };
  return {
    shoulderHorizontalDeg, pelvisHorizontalDeg, trunkVerticalDeg,
    armHangL: armHang(11, 13), armHangR: armHang(12, 14),
  };
}

/* ───────────────────────── 캘리브레이션 캡처 (rehabitation capture_calibration 영감) ───────────────────────── */

const REQUIRED_JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const HEAD_JOINTS = [7, 8];

/**
 * 정면 기준 자세 프레임들로 캘리브레이션 값을 만든다.
 * @param {Array<{world:any[], image?:any[]}|any[]>} frames  world 배열 또는 {world, image}
 */
export function captureCalibration(frames, { patientId = null } = {}) {
  const normFrames = (frames || []).map((f) => (Array.isArray(f) ? { world: f, image: null } : { world: f?.world || null, image: f?.image || null }))
    .filter((f) => f.world && f.world.length >= 33);
  const visOk = (w, idxs) => idxs.every((i) => (w[i]?.visibility ?? 1) >= 0.5);
  const valid = normFrames.filter((f) => visOk(f.world, REQUIRED_JOINTS));
  if (valid.length < 3) {
    return { ok: false, error: '자세가 충분히 인식되지 않았습니다. 전신이 화면에 들어오게 서서 다시 시도해 주세요.', frames: valid.length };
  }
  const worlds = valid.map((f) => f.world);
  const shoulders = worlds.map((w) => computePostureMetrics(w)?.shoulderHorizontalDeg);
  const pelvises = worlds.map((w) => computePostureMetrics(w)?.pelvisHorizontalDeg);
  const trunks = worlds.map((w) => computePostureMetrics(w)?.trunkVerticalDeg);
  const armsL = worlds.map((w) => computePostureMetrics(w)?.armHangL);
  const armsR = worlds.map((w) => computePostureMetrics(w)?.armHangR);
  const shDeg = round1(medianOf(shoulders) ?? 0);
  const pvDeg = round1(medianOf(pelvises) ?? 0);
  const trDeg = round1(medianOf(trunks) ?? 0);
  // 카메라 롤은 어깨선·골반선 기울기의 평균으로 추정 (한쪽 비대칭 자세의 영향 최소화)
  const cameraRollDeg = round1((shDeg + pvDeg) / 2);
  const trunkZeroDeg = round1(trDeg - cameraRollDeg);
  const segments = buildSegmentReference(worlds);

  // 가시성 · 전신 프레임 확인 (머리~발목)
  const headOk = valid.filter((f) => visOk(f.world, HEAD_JOINTS)).length / valid.length >= 0.8;
  const imgFrames = valid.map((f) => f.image).filter((img) => img && img.length >= 33);
  let inFrameOk = true; let inFrameRatio = null;
  if (imgFrames.length) {
    let okCount = 0;
    for (const img of imgFrames) {
      const headY = Math.min(img[0]?.y ?? 1, img[7]?.y ?? 1, img[8]?.y ?? 1);
      const ankleY = Math.max(img[27]?.y ?? 0, img[28]?.y ?? 0);
      const xs = [0, 7, 8, 11, 12, 23, 24, 27, 28].map((i) => img[i]?.x ?? 0.5);
      const xOk = xs.every((x) => x >= 0.01 && x <= 0.99);
      if (headY >= 0.01 && ankleY <= 0.99 && xOk) okCount += 1;
    }
    inFrameRatio = round2(okCount / imgFrames.length);
    inFrameOk = inFrameRatio >= 0.8;
  }
  const notes = [];
  if (!headOk) notes.push('머리(귀) 인식이 불안정합니다');
  if (!inFrameOk) notes.push('전신(머리~발목)이 화면 안에 모두 들어오지 않았습니다');
  const quality = headOk && inFrameOk ? 'good' : 'warn';

  return {
    ok: true,
    version: 1,
    patientId,
    capturedAt: new Date().toISOString(),
    frames: valid.length,
    cameraRollDeg,
    // 보정 전 원시 지표
    shoulderHorizontalDeg: shDeg,
    pelvisHorizontalDeg: pvDeg,
    trunkVerticalDeg: trDeg,
    // 보정 후 영점
    shoulderResidualDeg: round1(shDeg - cameraRollDeg),
    pelvisResidualDeg: round1(pvDeg - cameraRollDeg),
    trunkZeroDeg,
    armHangL: round1(medianOf(armsL) ?? 0),
    armHangR: round1(medianOf(armsR) ?? 0),
    segments,
    segmentRatios: segments?.ratios || null,
    visibility: {
      headOk, inFrameOk, inFrameRatio,
      armsOk: visOk(worlds[0], [11, 12, 13, 14, 15, 16]),
      legsOk: visOk(worlds[0], [23, 24, 25, 26, 27, 28]),
    },
    quality,
    notes,
  };
}

/** 캘리브레이션 요약 한 줄 (UI·CSV·PNG 공용) */
export function formatCalibrationSummary(cal) {
  if (!cal || cal.ok === false || cal.cameraRollDeg == null) return '미적용';
  const parts = [
    `롤 ${cal.cameraRollDeg > 0 ? '+' : ''}${cal.cameraRollDeg}°`,
    `체간 영점 ${cal.trunkZeroDeg > 0 ? '+' : ''}${cal.trunkZeroDeg}°`,
    `분절 기준 ${cal.segments?.count ?? 0}개`,
  ];
  return parts.join(' · ');
}

/* ───────────────────────── 0점 테스트 (실시간 영점 확인) ───────────────────────── */

/**
 * 현재 프레임의 0점 테스트 수치 — 보정 전(원시)과 캘리브레이션 적용 후(보정)를 모두 계산.
 * @param {any[]} world
 * @param {any|null} calibration  적용된 캘리브레이션 (없으면 roll 0 → 보정 전=보정 후)
 */
export function computeZeroPointMetrics(world, calibration = null) {
  if (!world || world.length < 33) return null;
  const before = computePostureMetrics(world);
  if (!before) return null;
  const roll = calibration?.cameraRollDeg || 0;
  const zeroT = calibration?.trunkZeroDeg || 0;
  // 보정: 프레임 회전(해부학 각도는 불변) + 체간 영점 오프셋
  const rw = applyCameraRoll(world, roll);
  const rolled = computePostureMetrics(rw);
  const after = {
    shoulderHorizontalDeg: rolled.shoulderHorizontalDeg,
    pelvisHorizontalDeg: rolled.pelvisHorizontalDeg,
    trunkVerticalDeg: round1(rolled.trunkVerticalDeg - zeroT),
    armHangL: rolled.armHangL,
    armHangR: rolled.armHangR,
  };
  const Z = QUALITY_CONFIG.zeroTest;
  const alignOk = (v) => v != null && Math.abs(v) <= Z.alignDeg;
  const armOk = (v) => v != null && v >= Z.armMinDeg - 0.01 && v <= Z.armMaxDeg;
  const checks = {
    shoulder: { key: 'shoulder', label: '어깨 수평', before: before.shoulderHorizontalDeg, after: after.shoulderHorizontalDeg, ok: alignOk(after.shoulderHorizontalDeg), unit: '°' },
    pelvis: { key: 'pelvis', label: '골반 수평', before: before.pelvisHorizontalDeg, after: after.pelvisHorizontalDeg, ok: alignOk(after.pelvisHorizontalDeg), unit: '°' },
    trunk: { key: 'trunk', label: '체간 수직축', before: before.trunkVerticalDeg, after: after.trunkVerticalDeg, ok: alignOk(after.trunkVerticalDeg), unit: '°' },
    armL: { key: 'armL', label: '왼팔 하수(어깨 외전)', before: before.armHangL, after: after.armHangL, ok: armOk(after.armHangL), unit: '°' },
    armR: { key: 'armR', label: '오른팔 하수(어깨 외전)', before: before.armHangR, after: after.armHangR, ok: armOk(after.armHangR), unit: '°' },
  };
  const list = Object.values(checks);
  const pass = list.every((c) => c.ok);
  return { before, after, checks, pass, verdict: pass ? '0점 테스트: 통과' : '0점 테스트: 확인 필요' };
}

/* ───────────────────────── 보상작용 감지 (rehabitation comp_* 영감) ───────────────────────── */

/**
 * 현재 프레임의 보상작용 플래그 검출.
 *  - 체간 기울기(baseline 대비 또는 캘리브레이션 체간 영점 기준)
 *  - 어깨 으쓱(중립 대비 해당 어깨 높이 상승 cm)
 *  - 골반 기울기(골반선의 전후 회전각)
 *  - 체간 회전(어깨선의 수평면 회전각)
 * 진단·치료 권고 표현 없이 객관적 관찰 수치만 문구화한다.
 */
export function detectCompensation(motionId, side, raw, baseline = null, calibration = null) {
  const cfg = COMPENSATION_GROUPS[motionId];
  if (!cfg || !raw) return [];
  const T = QUALITY_CONFIG.compensation;
  const flags = [];

  if (cfg.trunkLean) {
    let leanRight = null;
    if (calibration && calibration.trunkZeroDeg != null && raw.trunkVert != null) {
      leanRight = raw.trunkVert - calibration.trunkZeroDeg;
    } else if (raw.trunkLatL != null || raw.trunkLatR != null) {
      const l = raw.trunkLatL ?? 0; const r = raw.trunkLatR ?? 0;   // l>0 = 환자 왼쪽으로 기울
      leanRight = Math.abs(l) >= Math.abs(r) ? -l : r;             // r>0 = 환자 오른쪽으로 기울
    }
    if (leanRight != null && Math.abs(leanRight) >= T.trunkLeanDeg) {
      const v = round1(leanRight);
      flags.push({ type: 'trunk_lean', label: '체간 기울기', value: v, text: `체간 기울기 ${v > 0 ? '+' : ''}${v}°` });
    }
  }

  if (cfg.shoulderShrug && side && raw.shoulderHeight?.[side] != null) {
    const cur = raw.shoulderHeight[side];
    const base = baseline?.shoulderHeight?.[side];
    const shrug = base != null ? cur - base : 0;
    if (shrug >= T.shoulderShrugCm) {
      const v = round1(shrug);
      flags.push({ type: 'shoulder_shrug', label: '어깨 으쓱', value: v, text: `어깨 으쓱 +${v}cm` });
    }
  }

  if (cfg.pelvicTilt && raw.pelvicTilt != null && Math.abs(raw.pelvicTilt) >= T.pelvicTiltDeg) {
    const v = round1(raw.pelvicTilt);
    flags.push({ type: 'pelvic_tilt', label: '골반 기울기', value: v, text: `골반 기울기 ${v > 0 ? '+' : ''}${v}°` });
  }

  if (cfg.trunkRotation && raw.trunkRotation != null && Math.abs(raw.trunkRotation) >= T.trunkRotationDeg) {
    const v = round1(raw.trunkRotation);
    flags.push({ type: 'trunk_rotation', label: '체간 회전', value: v, text: `체간 회전 ${v > 0 ? '+' : ''}${v}°` });
  }
  return flags;
}

/** 프레임별 보상작용 플래그를 항목 단위로 병합 (연속 프레임 경고 → 하나의 이벤트) */
export function aggregateCompensations(compMap) {
  if (!compMap) return [];
  const out = [];
  for (const e of Object.values(compMap)) {
    if (!e || e.count < 3) continue;   // 순간적 1~2프레임 떨림은 무시
    out.push({ type: e.type, label: e.label, value: round1(e.peak), count: e.count, text: e.text });
  }
  return out;
}

/* ───────────────────────── 부드러움 지표 — SPARC · LDLJ (rehabitation clinical_metrics.py 이식) ───────────────────────── */

/** radix-2 FFT (in-place) — JS 표준에 FFT가 없어 직접 구현 */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const ang = -2 * Math.PI / size;
    const wr = Math.cos(ang); const wi = Math.sin(ang);
    for (let i = 0; i < n; i += size) {
      let cr = 1; let ci = 0;
      for (let k = 0; k < size / 2; k++) {
        const ur = re[i + k]; const ui = im[i + k];
        const vr = re[i + k + size / 2] * cr - im[i + k + size / 2] * ci;
        const vi = re[i + k + size / 2] * ci + im[i + k + size / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + size / 2] = ur - vr; im[i + k + size / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

const gradient = (arr, dt) => {
  const n = arr.length;
  const out = new Array(n).fill(0);
  if (n < 2) return out;
  for (let i = 1; i < n - 1; i++) out[i] = (arr[i + 1] - arr[i - 1]) / (2 * dt);
  out[0] = (arr[1] - arr[0]) / dt;
  out[n - 1] = (arr[n - 1] - arr[n - 2]) / dt;
  return out;
};

/** 균일 리샘플링 (rehabitation _resample_uniform) — 각도 시계열 → 등간격 표본 */
function resampleUniform(values, times, fs) {
  const n = values.length;
  if (n < 4) return null;
  const t0 = times[0]; const t1 = times[n - 1];
  const dur = t1 - t0;
  if (!(dur > 1e-6)) return null;
  const m = Math.max(8, Math.round(dur * fs));
  const grid = new Array(m);
  const out = new Array(m);
  let j = 0;
  for (let i = 0; i < m; i++) {
    const t = t0 + (dur * i) / (m - 1);
    while (j < n - 2 && times[j + 1] < t) j += 1;
    const tA = times[j]; const tB = times[j + 1];
    const w = tB > tA ? clamp((t - tA) / (tB - tA), 0, 1) : 0;
    out[i] = values[j] + (values[j + 1] - values[j]) * w;
    grid[i] = t;
  }
  return { signal: out, fs };
}

/** SPARC — 스펙트럼 호장 (Balasubramanian et al. 2015). 음수, 0에 가까울수록 매끄러움 */
export function sparc(speed, fs = 30, padLevel = 4, fc = 10.0, ampThreshold = 0.05) {
  const n0 = speed.length;
  if (n0 < 8 || !speed.some((v) => v > 0)) return null;
  const n = Math.pow(2, Math.ceil(Math.log2(n0)) + padLevel);
  const re = new Array(n).fill(0); const im = new Array(n).fill(0);
  for (let i = 0; i < n0; i++) re[i] = speed[i];
  fft(re, im);
  const mags = new Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const m = Math.hypot(re[i], im[i]);
    mags[i] = m; if (m > peak) peak = m;
  }
  if (!(peak > 0)) return null;
  const freqs = []; const mag = [];
  for (let i = 0; i < n; i++) {
    const f = (i * fs) / n;
    if (f > fc) break;
    freqs.push(f); mag.push(mags[i] / peak);
  }
  if (freqs.length < 3) return null;
  let lo = -1; let hi = -1;
  for (let i = 0; i < mag.length; i++) {
    if (mag[i] >= ampThreshold) { if (lo < 0) lo = i; hi = i; }
  }
  if (lo < 0 || hi - lo + 1 < 2) return null;
  const f = freqs.slice(lo, hi + 1); const m = mag.slice(lo, hi + 1);
  const span = f[f.length - 1] - f[0];
  if (!(span > 1e-9)) return null;
  let sum = 0;
  for (let i = 1; i < f.length; i++) {
    sum += Math.hypot((f[i] - f[i - 1]) / span, m[i] - m[i - 1]);
  }
  return -sum;
}

/** LDLJ — 로그 무차원 저크 (Melendez-Calderon et al.). 음수, 0에 가까울수록 매끄러움 */
export function ldlj(speed, fs = 30) {
  const n = speed.length;
  if (n < 8) return null;
  const dt = 1 / fs;
  const duration = n * dt;
  const peak = Math.max(...speed.map((v) => Math.abs(v)));
  if (!(peak > 1e-9) || !(duration > 1e-9)) return null;
  const jerk = gradient(speed, dt);
  let integral = 0;
  for (let i = 0; i < n - 1; i++) integral += ((jerk[i] * jerk[i] + jerk[i + 1] * jerk[i + 1]) / 2) * dt;
  if (!(integral > 0)) return null;
  const dimensionless = (Math.pow(duration, 3) / (peak * peak)) * integral;
  if (!(dimensionless > 0)) return null;
  return -Math.log(dimensionless);
}

/** SPARC 등급 — rehabitation sparc_band(-1.8 / -2.8) 기준, 한글 라벨 */
export function sparcGrade(value) {
  if (value == null || !Number.isFinite(value)) return null;
  if (value >= -1.8) return '매끄러움';
  if (value >= -2.8) return '보통';
  return '불규칙';
}

/**
 * tracking 구간 각도 시계열 [{t, a}] → 부드러움·최대 각속도.
 * 표본이 적으면(8개 미만 등) sparc/ldlj/grade = null → 화면에 '—' 처리.
 */
export function computeSmoothness(samples, fs = 30) {
  const clean = (samples || [])
    .map((s) => (Array.isArray(s) ? { t: Number(s[0]), a: Number(s[1]) } : { t: Number(s.t), a: Number(s.a) }))
    .filter((s) => Number.isFinite(s.t) && Number.isFinite(s.a))
    .sort((x, y) => x.t - y.t);
  const n = clean.length;
  if (n < 2) return { sparc: null, ldlj: null, grade: null, maxVelocity: null, n, duration: 0 };
  // 최대 각속도(°/s) — 중심 차분
  let maxVel = 0;
  for (let i = 0; i < n; i++) {
    const a = clean[Math.max(0, i - 1)]; const b = clean[Math.min(n - 1, i + 1)];
    const dt = b.t - a.t;
    if (dt > 1e-4) maxVel = Math.max(maxVel, Math.abs(b.a - a.a) / dt);
  }
  const res = resampleUniform(clean.map((s) => s.a), clean.map((s) => s.t), fs);
  if (!res || n < 8) {
    return { sparc: null, ldlj: null, grade: null, maxVelocity: round1(maxVel), n, duration: round2(clean[n - 1].t - clean[0].t) };
  }
  const speed = gradient(res.signal, 1 / res.fs).map((v) => Math.abs(v));
  const sp = sparc(speed, res.fs);
  const ld = ldlj(speed, res.fs);
  const spR = sp == null ? null : round2(sp);
  const ldR = ld == null ? null : round2(ld);
  return {
    sparc: spR, ldlj: ldR, grade: sparcGrade(spR),
    maxVelocity: round1(maxVel), n, duration: round2(clean[n - 1].t - clean[0].t),
  };
}
