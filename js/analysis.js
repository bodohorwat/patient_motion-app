// 결과 계산 — 관절가동범위(ROM) 행 · 균형능력평가 지표/위험지수/TOP3/해석

import {
  MOTIONS, VIEWS, getCdcReference, AAOS_CITATION, CDC_CITATION, SIDE_KO,
} from './rom-data.js';

const round1 = (v) => Math.round(v * 10) / 10;
const round0 = (v) => Math.round(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ───────────────────────── ROM 결과 행 ───────────────────────── */

export function computeRomStatus(motion, value) {
  const [lo, hi] = motion.aaos;
  const isLagTrack = motion.track === 'min';
  const isBand = !!motion.band;   // 정상이 '범위 밴드'(예: 운반각 5~20°)인 항목
  let status;
  let deficitDeg; let excessDeg; let deficitPct;
  if (isLagTrack) {
    // 신전 항목: + = 신전 부족(제한), − = 과신전(증가)
    deficitDeg = Math.max(0, value - hi);
    excessDeg = Math.max(0, lo - value);
    const base = Math.abs(lo) || 5;
    deficitPct = round1(clamp((deficitDeg / base) * 100, 0, 100));
    if (deficitDeg > 5) status = '제한';
    else if (excessDeg > 0) status = '증가';
    else status = '정상';
  } else if (isBand) {
    deficitDeg = Math.max(0, lo - value);
    excessDeg = Math.max(0, value - hi);
    deficitPct = round1(clamp((deficitDeg / (hi || 1)) * 100, 0, 100));
    if (value > hi) status = '증가';
    else if (value < lo) status = '제한';
    else status = '정상';
  } else {
    // 굴곡·외전·회전형: 정상 상한 대비 부족률이 20%를 넘는 경우를 '제한'으로 표시
    deficitDeg = Math.max(0, hi - value);
    excessDeg = Math.max(0, value - hi);
    deficitPct = hi > 0 ? round1(clamp((deficitDeg / hi) * 100, 0, 100)) : 0;
    if (value > hi) status = '증가';
    else if (deficitPct > 20) status = '제한';
    else status = '정상';
  }
  return {
    status, deficitDeg: round1(deficitDeg), excessDeg: round1(excessDeg), deficitPct,
    diff: round1(value - hi),
  };
}

/**
 * 평가 기록의 items → 결과 행 배열 (좌우 차이·이전 회차 변화·CDC 참고치 포함)
 * @param {any} assessment  type='rom'
 * @param {any} patient
 * @param {any|null} prevAssessment  같은 환자의 직전 ROM 평가(없으면 null)
 */
export function buildRomRows(assessment, patient, prevAssessment = null) {
  const items = Array.isArray(assessment.items) ? assessment.items : [];
  const rows = items.map((it) => {
    const motion = MOTIONS[it.motionId];
    if (!motion) return null;
    const skipped = it.skipped === true || it.value == null || it.value === '';
    const value = skipped ? null : Number(it.value);
    const st = skipped
      ? { status: '건너뜀', deficitDeg: null, excessDeg: null, deficitPct: null, diff: null }
      : computeRomStatus(motion, value);
    const cdc = getCdcReference(motion, patient);
    let cdcDiff = null;
    if (!skipped && cdc && cdc.avg != null) {
      cdcDiff = round1((motion.cdcAbs ? Math.abs(value) : value) - cdc.avg);
    }
    let prevValue = null; let prevDiff = null; let prevDate = null;
    if (prevAssessment && !skipped) {
      const p = (prevAssessment.items || []).find((x) => x.motionId === it.motionId && (x.side || null) === (it.side || null));
      if (p && p.value != null) {
        prevValue = Number(p.value);
        prevDiff = round1(value - prevValue);
        prevDate = prevAssessment.createdAt || null;
      }
    }
    return {
      rowId: `${it.motionId}__${it.side || 'N'}`,
      motionId: it.motionId, side: it.side || null, view: it.view || motion.view,
      nameKo: motion.nameKo, nameEn: motion.nameEn,
      skipped,
      value,
      aaosMin: motion.aaos[0], aaosMax: motion.aaos[1], aaosNote: motion.aaosNote,
      ...st,
      cdcAvg: cdc?.avg ?? null, cdcBand: cdc?.band ?? null, cdcNote: cdc?.note ?? null,
      cdcAbsCompare: !!motion.cdcAbs, cdcDiff,
      prevValue, prevDiff, prevDate,
      oppositeValue: null, sideDiff: null,
      editedAt: it.editedAt || null,
      note: it.note || '',
      // v1.4.0 — 움직임 품질 · 보상작용 · 프레임 통계 (기존 기록에는 없으므로 빈 값으로 안전 처리)
      compensations: Array.isArray(it.compensations) ? it.compensations : [],
      quality: it.quality && it.quality.grade ? it.quality : (it.quality || null),
      frames: it.frames || null,
    };
  }).filter(Boolean);

  // 좌우 차이
  const byMotion = new Map();
  for (const r of rows) {
    if (!r.side || r.skipped) continue;
    if (!byMotion.has(r.motionId)) byMotion.set(r.motionId, {});
    byMotion.get(r.motionId)[r.side] = r;
  }
  for (const pair of byMotion.values()) {
    if (pair.L && pair.R) {
      const d = round1(Math.abs(pair.L.value - pair.R.value));
      pair.L.sideDiff = d; pair.L.oppositeValue = pair.R.value;
      pair.R.sideDiff = d; pair.R.oppositeValue = pair.L.value;
    }
  }
  // 표시 순서: 입력(측정) 순서 유지
  return rows;
}

export function summarizeRom(rows) {
  const total = rows.length;
  const skipped = rows.filter((r) => r.skipped).length;
  const normal = rows.filter((r) => r.status === '정상').length;
  const limited = rows.filter((r) => r.status === '제한').length;
  const increased = rows.filter((r) => r.status === '증가').length;
  const maxSideDiff = rows.reduce((m, r) => (r.sideDiff != null && r.sideDiff > m ? r.sideDiff : m), 0);
  // v1.4.0 — 움직임 품질 요약 (보상작용 발생 건수 · 품질 주의 건수 · 부드러움 등급 분포)
  const measured = rows.filter((r) => !r.skipped);
  const compRows = measured.filter((r) => (r.compensations || []).length > 0);
  const compensationItems = compRows.length;
  const compensationEvents = measured.reduce((s, r) => s + (r.compensations || []).length, 0);
  const qualityCaution = measured.filter((r) => r.quality?.grade === '불규칙').length;
  const smoothCounts = { 매끄러움: 0, 보통: 0, 불규칙: 0, 없음: 0 };
  for (const r of measured) {
    const g = r.quality?.grade;
    if (g && smoothCounts[g] != null) smoothCounts[g] += 1;
    else smoothCounts['없음'] += 1;
  }
  return {
    total, skipped, normal, limited, increased, maxSideDiff,
    compensationItems, compensationEvents, qualityCaution, smoothCounts,
  };
}

/* ───────────────────────── 균형능력평가 ───────────────────────── */

export const BALANCE_CONFIG = {
  stanceSec: 10,
  maxRounds: 2,
  refs: {
    mlRange: 20,        // mm — 참고 범위(앱 내부 참고값)
    apRange: 15,        // mm
    meanVelocity: 8,    // mm/s
    swayArea: 400,      // mm²
  },
  weights: { duration: 0.35, ml: 0.25, ap: 0.20, vel: 0.20 },
  tiers: { maintain: 30, caution: 60 },
  tierLabels: { maintain: '유지', caution: '경계', severe: '심각' },
};

export const BALANCE_FACTORS = [
  { name: '시각', desc: '시야·시력 저하, 어지럼증은 무게중심 흔들림을 키울 수 있습니다.' },
  { name: '전정기능', desc: '내이 평형기관의 상태는 자세 유지와 흔들림에 영향을 줍니다.' },
  { name: '고유수용감각', desc: '발목·관절의 위치 감각은 균형 조절의 핵심 입력입니다.' },
  { name: '발목 가동범위·근력', desc: '발목 전략(발목을 짚어 균형을 잡는 움직임)에 제한이 있으면 흔들림이 커질 수 있습니다.' },
  { name: '하지 근력·관절 상태', desc: '무릎·고관절의 근력, 통증, 관절 가동범위 제한이 영향을 줍니다.' },
  { name: '피로', desc: '피로 상태에서는 흔들림과 유지 시간이 달라질 수 있습니다.' },
  { name: '환경', desc: '바닥 재질, 신발(맨발/착화), 조명, 주변 소음이 영향을 줍니다.' },
  { name: '심리·주의 요인', desc: '긴장, 주의 집중, 검사에 대한 이해도가 결과에 영향을 줍니다.' },
];

export const BALANCE_DISCLAIMER = '본 결과는 물리치료 평가의 참고용 수치(무게중심 흔들림과 유지 시간의 객관적 기록)이며, 의학적 진단이나 치료 권고가 아닙니다. 측정값은 카메라 자세 추정 기반의 근사치이므로 임상 판단의 보조 자료로만 사용해 주세요.';

/** 10초 궤적에서 지표 계산 — trajectory: [{t(sec), ml(mm), ap(mm)}] */
export function computeFootMetrics(trajectory, durationSec) {
  const traj = (trajectory || []).filter((p) => p && Number.isFinite(p.ml) && Number.isFinite(p.ap));
  const dur = Math.max(0, Math.min(BALANCE_CONFIG.stanceSec, Number(durationSec) || 0));
  let mlRange = 0; let apRange = 0;
  if (traj.length) {
    let minMl = Infinity; let maxMl = -Infinity; let minAp = Infinity; let maxAp = -Infinity;
    for (const p of traj) {
      minMl = Math.min(minMl, p.ml); maxMl = Math.max(maxMl, p.ml);
      minAp = Math.min(minAp, p.ap); maxAp = Math.max(maxAp, p.ap);
    }
    mlRange = maxMl - minMl; apRange = maxAp - minAp;
  }
  let pathLength = 0;
  for (let i = 1; i < traj.length; i++) {
    pathLength += Math.hypot(traj[i].ml - traj[i - 1].ml, traj[i].ap - traj[i - 1].ap);
  }
  const meanVelocity = dur > 0 ? pathLength / dur : 0;

  // 95% 신뢰 타원 근사 면적
  let swayArea = 0;
  if (traj.length > 3) {
    const n = traj.length;
    const mx = traj.reduce((s, p) => s + p.ml, 0) / n;
    const my = traj.reduce((s, p) => s + p.ap, 0) / n;
    let sxx = 0; let syy = 0; let sxy = 0;
    for (const p of traj) {
      const dx = p.ml - mx; const dy = p.ap - my;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    sxx /= n; syy /= n; sxy /= n;
    const det = Math.max(0, sxx * syy - sxy * sxy);
    swayArea = Math.PI * 5.991 * Math.sqrt(det);
  }
  const completionPct = round1((dur / BALANCE_CONFIG.stanceSec) * 100);
  const m = {
    duration: round1(dur), completionPct,
    mlRange: round1(mlRange), apRange: round1(apRange),
    pathLength: round1(pathLength), meanVelocity: round1(meanVelocity), swayArea: round1(swayArea),
    samples: traj.length,
  };
  return { ...m, ...computeRiskIndex(m) };
}

export function computeRiskIndex(m) {
  const C = BALANCE_CONFIG;
  const durScore = clamp((1 - m.duration / C.stanceSec) * 100, 0, 100);
  const mlScore = clamp((m.mlRange / (C.refs.mlRange * 2)) * 100, 0, 100);
  const apScore = clamp((m.apRange / (C.refs.apRange * 2)) * 100, 0, 100);
  const velScore = clamp((m.meanVelocity / (C.refs.meanVelocity * 2)) * 100, 0, 100);
  const w = C.weights;
  const index = round0(w.duration * durScore + w.ml * mlScore + w.ap * apScore + w.vel * velScore);
  let tier = '유지'; let tierKey = 'maintain';
  if (index >= C.tiers.caution) { tier = '심각'; tierKey = 'severe'; }
  else if (index >= C.tiers.maintain) { tier = '경계'; tierKey = 'caution'; }
  return { index, tier, tierKey, subscores: { durScore: round0(durScore), mlScore: round0(mlScore), apScore: round0(apScore), velScore: round0(velScore) } };
}

/** 궤적을 최대 maxPoints 개로 다운샘플(저장용) */
export function downsampleTrajectory(points, maxPoints = 60) {
  if (!points || points.length <= maxPoints) return points || [];
  const step = (points.length - 1) / (maxPoints - 1);
  const out = [];
  for (let i = 0; i < maxPoints; i++) out.push(points[Math.round(i * step)]);
  return out;
}

/**
 * 오른발·왼발 결과를 합쳐 결과지 모델을 만든다.
 * @param {{duration:number, trajectory:number[][]}} right  trajectory: [[t, ml, ap], ...]
 * @param {{duration:number, trajectory:number[][]}} left
 */
export function buildBalanceResult(right, left) {
  const toObjs = (rows) => (rows || []).map((r) => (Array.isArray(r) ? { t: r[0], ml: r[1], ap: r[2] } : r));
  const fr = computeFootMetrics(toObjs(right?.trajectory), right?.duration);
  const fl = computeFootMetrics(toObjs(left?.trajectory), left?.duration);
  const feet = { right: fr, left: fl };
  const overallIndex = Math.max(fr.index, fl.index);
  const tierKey = overallIndex >= BALANCE_CONFIG.tiers.caution ? 'severe'
    : overallIndex >= BALANCE_CONFIG.tiers.maintain ? 'caution' : 'maintain';
  const tier = BALANCE_CONFIG.tierLabels[tierKey];

  // 위험 요인 후보 → TOP3
  const C = BALANCE_CONFIG;
  const cands = [];
  const addFoot = (footKo, f) => {
    if (f.subscores.durScore > 2) {
      cands.push({
        label: `${footKo} · 유지 시간 부족`, foot: footKo, score: f.subscores.durScore,
        valueText: `${f.duration.toFixed(1)}초 / 10초 (${f.completionPct}%)`,
        detail: f.duration < C.stanceSec ? `10초 중 ${round1(C.stanceSec - f.duration)}초 부족` : '10초 유지',
      });
    }
    cands.push({
      label: `${footKo} · 좌우(ML) 무게중심 흔들림`, foot: footKo, score: f.subscores.mlScore,
      valueText: `${f.mlRange.toFixed(1)} mm (참고 ≤ ${C.refs.mlRange} mm)`,
      detail: f.mlRange > C.refs.mlRange ? `참고 기준 대비 +${round1(f.mlRange - C.refs.mlRange)} mm` : '참고 기준 이내',
    });
    cands.push({
      label: `${footKo} · 전후(AP) 무게중심 흔들림`, foot: footKo, score: f.subscores.apScore,
      valueText: `${f.apRange.toFixed(1)} mm (참고 ≤ ${C.refs.apRange} mm)`,
      detail: f.apRange > C.refs.apRange ? `참고 기준 대비 +${round1(f.apRange - C.refs.apRange)} mm` : '참고 기준 이내',
    });
    cands.push({
      label: `${footKo} · 평균 흔들림 속도`, foot: footKo, score: f.subscores.velScore,
      valueText: `${f.meanVelocity.toFixed(1)} mm/s (참고 ≤ ${C.refs.meanVelocity} mm/s)`,
      detail: f.meanVelocity > C.refs.meanVelocity ? `참고 기준 대비 +${round1(f.meanVelocity - C.refs.meanVelocity)} mm/s` : '참고 기준 이내',
    });
  };
  addFoot('오른발', fr);
  addFoot('왼발', fl);
  const asymScore = clamp((Math.abs(fr.index - fl.index) / 40) * 100, 0, 100);
  if (asymScore > 2) {
    cands.push({
      label: '좌우 발 비대칭 (위험지수 차이)', foot: '좌우 비교', score: round0(asymScore),
      valueText: `오른발 ${fr.index}점 · 왼발 ${fl.index}점 (차이 ${Math.abs(fr.index - fl.index)}점)`,
      detail: '두 발의 위험지수 차이가 클수록 한쪽 지지 능력의 차이가 큰 것으로 해석됩니다(참고 지표).',
    });
  }
  cands.sort((a, b) => b.score - a.score);
  const top3 = cands.slice(0, 3).map((c, i) => ({ rank: i + 1, ...c, score: round0(c.score) }));

  // 해석 문장 (수치 서술만 — 진단·치료 권고 없음)
  const descFoot = (ko, f) => `${ko}: 유지 시간 ${f.duration.toFixed(1)}초(${f.completionPct}%), 무게중심 좌우 범위 ${f.mlRange.toFixed(1)} mm · 전후 범위 ${f.apRange.toFixed(1)} mm, 평균 흔들림 속도 ${f.meanVelocity.toFixed(1)} mm/s, 스웨이 면적 ${round0(f.swayArea)} mm². 밸런스 위험지수 ${f.index}점 → ${f.tier} 단계.`;
  const interpretation = [
    descFoot('오른발', fr),
    descFoot('왼발', fl),
    `좌우 비교: 위험지수 차이 ${Math.abs(fr.index - fl.index)}점(오른발 ${fr.index}점, 왼발 ${fl.index}점), 좌우(ML) 흔들림 범위 차이 ${round1(Math.abs(fr.mlRange - fl.mlRange))} mm.`,
    `종합 위험지수(높은 발 기준): ${overallIndex}점 → ${tier} 단계. 단계 구분 — 유지(< ${C.tiers.maintain}), 경계(${C.tiers.maintain}–${C.tiers.caution - 1}), 심각(≥ ${C.tiers.caution}).`,
  ];

  const detailRows = [
    { key: 'duration', name: '유지 시간', unit: '초', ref: `${C.stanceSec}초`, right: fr.duration, left: fl.duration, decimals: 1 },
    { key: 'mlRange', name: '무게중심 좌우(ML) 범위', unit: 'mm', ref: `≤ ${C.refs.mlRange}`, right: fr.mlRange, left: fl.mlRange, decimals: 1 },
    { key: 'apRange', name: '무게중심 전후(AP) 범위', unit: 'mm', ref: `≤ ${C.refs.apRange}`, right: fr.apRange, left: fl.apRange, decimals: 1 },
    { key: 'meanVelocity', name: '평균 흔들림 속도', unit: 'mm/s', ref: `≤ ${C.refs.meanVelocity}`, right: fr.meanVelocity, left: fl.meanVelocity, decimals: 1 },
    { key: 'pathLength', name: '무게중심 경로 길이', unit: 'mm', ref: '—', right: fr.pathLength, left: fl.pathLength, decimals: 0 },
    { key: 'swayArea', name: '스웨이 면적(95% 타원 근사)', unit: 'mm²', ref: `≤ ${C.refs.swayArea}`, right: fr.swayArea, left: fl.swayArea, decimals: 0 },
    { key: 'index', name: '밸런스 위험지수', unit: '점', ref: '유지 <30 · 경계 30–59 · 심각 ≥60', right: fr.index, left: fl.index, decimals: 0 },
  ].map((d) => ({
    ...d,
    rightStatus: statusForBalanceKey(d.key, fr),
    leftStatus: statusForBalanceKey(d.key, fl),
  }));

  return {
    right: fr, left: fl, feet, overallIndex, tier, tierKey, top3, interpretation, detailRows,
    factors: BALANCE_FACTORS, disclaimer: BALANCE_DISCLAIMER,
    refs: C.refs, tiers: C.tiers,
  };
}

function statusForBalanceKey(key, f) {
  const C = BALANCE_CONFIG;
  if (key === 'index') return f.tier;
  if (key === 'duration') return f.duration >= C.stanceSec ? '유지' : f.duration >= 7 ? '경계' : '심각';
  const ref = C.refs[key];
  if (ref == null) return '기록';
  if (f[key] <= ref) return '참고 이내';
  return f[key] <= ref * 1.5 ? '참고 초과' : '참고 크게 초과';
}

/* ───────────────────────── 공유 링크 요약 ───────────────────────── */

export function buildShareSummary(assessment, patient) {
  const base = {
    v: 1,
    type: assessment.type,
    at: assessment.createdAt,
    name: patient?.name || '',
    employeeId: patient?.employeeId || '',
  };
  if (assessment.type === 'rom') {
    const rows = buildRomRows(assessment, patient, null);
    base.rows = rows.map((r) => ({
      m: r.nameKo, s: r.side || '', val: r.skipped ? null : r.value, max: r.aaosMax, st: r.status, pct: r.deficitPct,
    }));
  } else if (assessment.type === 'balance' && assessment.balance) {
    const b = assessment.balance;
    base.balance = {
      r: b.right, l: b.left, idx: b.overallIndex, tier: b.tier, top3: b.top3.map((t) => ({ label: t.label, valueText: t.valueText, score: t.score })),
    };
  }
  return base;
}
