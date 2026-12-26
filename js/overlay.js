// v1.5.0 — 스포츠·임상 분석 스타일 시각 오버레이
//  · 움직임선: 비측정 부위는 은은한 반투명 라인, 측정 관절 체인은 굵고 선명한 강조색(+흰 코어)
//  · 활성 관절의 최근 움직임 미니 궤적(트레일) — 약 0.95초 페이드아웃
//  · 측정 기준축(점선 + 한글 축 라벨) · 기준 벡터↔이동 벡터 각도 호(반투명 부채꼴)
//  · 관절명 pill 배지(겹침 회피 오프셋 · 회전/좌우 반전에서도 항상 정방향 텍스트)
//  · 관절 꼭짓점 옆 실시간 각도 배지(상태별 색: 대기/측정 중/최대 유지/기록/품질 주의/신뢰도 낮음) + 최고 도달 각도(Peak)
//  · 설정: overlayDetail(상세 오버레이) · overlayJointLabels(관절명 라벨) — 기본값 ON
//
// 기존 v1.4.0 오버레이(스켈레톤 + 관절점 + 저신뢰 빨간 빈 점)는 그대로 유지하고 그 위에 얹는다.

import { POSE_CONNECTIONS, SIDE_IDX } from './pose-engine.js';

const DEG = 180 / Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const FONT_STACK = '"Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';
const TRAIL_MS = 950;
const MEASURING_PHASES = ['armed', 'tracking', 'recorded'];

/* ───────────────────────── 동작별 오버레이 스펙 ───────────────────────── */

const AXIS_UP = { kind: 'axis', dir: 'up' };
const AXIS_DOWN = { kind: 'axis', dir: 'down' };

const ARM_SEGS = [['shoulder', 'elbow'], ['elbow', 'wrist']];
const ARM_LABELS = [['shoulder', '어깨'], ['elbow', '팔꿈치'], ['wrist', '손목']];
const LEG_SEGS = [['hip', 'knee'], ['knee', 'ankle']];
const LEG_LABELS = [['hip', '고관절'], ['knee', '무릎'], ['ankle', '발목']];

const armSpec = (o) => ({ segs: ARM_SEGS, labels: ARM_LABELS, trail: 'wrist', ...o });
const legSpec = (o) => ({ segs: LEG_SEGS, labels: LEG_LABELS, trail: 'ankle', ...o });
const trunkSpec = () => ({
  vertex: 'midHip', move: 'midShoulder', ref: AXIS_UP, refLabel: '수직축',
  segs: [['midHip', 'midShoulder']],
  labels: [['midHip', '골반'], ['midShoulder', '어깨'], ['trunkMid', '체간']],
  trail: 'midShoulder',
});
const cervicalSpec = () => ({
  vertex: 'midShoulder', move: 'midEar', ref: AXIS_UP, refLabel: '수직축',
  segs: [['midShoulder', 'midEar']],
  labels: [['midShoulder', '어깨'], ['cervicalMid', '경추']],
  trail: 'midEar',
});
const ELBOW_REF = { kind: 'extend', from: 'shoulder', to: 'elbow' };
const KNEE_REF = { kind: 'extend', from: 'hip', to: 'knee' };
const ANKLE_REF = { kind: 'perp', from: 'knee', to: 'ankle' };

/**
 * 동작별 오버레이 스펙.
 *  vertex  — 각도 꼭짓점 관절 키
 *  move    — 이동 벡터 끝 관절 키 (vertex → move 가 이동 벡터)
 *  ref     — 기준 벡터: axis(위/아래) · extend(from→to 연장선) · perp(분절 수직 = 중립 기준) · out(몸통 중심에서 바깥 = 수평축)
 *  refLabel— 기준축 한글 라벨
 *  segs    — 굵게 강조할 관절 체인 세그먼트
 *  labels  — 관절명 pill 배지 [관절 키, 한글명]
 *  trail   — 미니 궤적을 그릴 활성 관절 키
 *  arc     — 화면 평면에서 각도 호를 그릴 수 있는 동작인지(깊이축 회전인 어깨 수평내전·내/외회전은 false)
 */
export const OVERLAY_SPEC = {
  // ── 앞모습 ──
  shoulder_abduction: armSpec({ vertex: 'shoulder', move: 'elbow', ref: AXIS_DOWN, refLabel: '수직축' }),
  shoulder_adduction: armSpec({ vertex: 'shoulder', move: 'elbow', ref: { kind: 'out' }, refLabel: '수평축', arc: false }),
  elbow_carrying_angle: armSpec({ vertex: 'elbow', move: 'wrist', ref: ELBOW_REF, refLabel: '상완 연장선' }),
  shoulder_internal_rotation: armSpec({ vertex: 'elbow', move: 'wrist', ref: AXIS_UP, refLabel: '수직축', arc: false }),
  shoulder_external_rotation: armSpec({ vertex: 'elbow', move: 'wrist', ref: AXIS_UP, refLabel: '수직축', arc: false }),
  forearm_pronation: {
    vertex: 'wrist', move: 'thumb', ref: AXIS_UP, refLabel: '수직축',
    segs: [['elbow', 'wrist'], ['wrist', 'thumb']],
    labels: [['elbow', '팔꿈치'], ['wrist', '손목'], ['thumb', '엄지']],
    trail: 'thumb',
  },
  forearm_supination: {
    vertex: 'wrist', move: 'thumb', ref: AXIS_UP, refLabel: '수직축',
    segs: [['elbow', 'wrist'], ['wrist', 'thumb']],
    labels: [['elbow', '팔꿈치'], ['wrist', '손목'], ['thumb', '엄지']],
    trail: 'thumb',
  },
  hip_abduction: legSpec({ vertex: 'hip', move: 'knee', ref: AXIS_DOWN, refLabel: '수직축' }),
  hip_adduction: legSpec({ vertex: 'hip', move: 'knee', ref: AXIS_DOWN, refLabel: '수직축' }),
  trunk_lateral_flexion: trunkSpec(),
  // ── 옆모습 ──
  shoulder_flexion: armSpec({ vertex: 'shoulder', move: 'elbow', ref: AXIS_DOWN, refLabel: '수직축' }),
  shoulder_extension: armSpec({ vertex: 'shoulder', move: 'elbow', ref: AXIS_DOWN, refLabel: '수직축' }),
  elbow_flexion: armSpec({ vertex: 'elbow', move: 'wrist', ref: ELBOW_REF, refLabel: '상완 연장선' }),
  elbow_extension: armSpec({ vertex: 'elbow', move: 'wrist', ref: ELBOW_REF, refLabel: '상완 연장선' }),
  hip_flexion: legSpec({ vertex: 'hip', move: 'knee', ref: AXIS_DOWN, refLabel: '수직축' }),
  hip_extension: legSpec({ vertex: 'hip', move: 'knee', ref: AXIS_DOWN, refLabel: '수직축' }),
  knee_flexion: legSpec({ vertex: 'knee', move: 'ankle', ref: KNEE_REF, refLabel: '허벅지 연장선' }),
  knee_extension: legSpec({ vertex: 'knee', move: 'ankle', ref: KNEE_REF, refLabel: '허벅지 연장선' }),
  ankle_dorsiflexion: {
    vertex: 'ankle', move: 'foot', ref: ANKLE_REF, refLabel: '중립 기준선',
    segs: [['knee', 'ankle'], ['ankle', 'foot']],
    labels: [['knee', '무릎'], ['ankle', '발목'], ['foot', '발끝']],
    trail: 'foot',
  },
  ankle_plantarflexion: {
    vertex: 'ankle', move: 'foot', ref: ANKLE_REF, refLabel: '중립 기준선',
    segs: [['knee', 'ankle'], ['ankle', 'foot']],
    labels: [['knee', '무릎'], ['ankle', '발목'], ['foot', '발끝']],
    trail: 'foot',
  },
  trunk_flexion: trunkSpec(),
  trunk_extension: trunkSpec(),
  cervical_flexion: cervicalSpec(),
  cervical_extension: cervicalSpec(),
};

/* ───────────────────────── 상태 색 팔레트 ───────────────────────── */

export const OVERLAY_PALETTE = {
  ready: { key: 'ready', rgb: '56,189,248', line: '#38bdf8', fill: 'rgba(56,189,248,0.20)', ring: 'rgba(125,211,252,0.95)', valueText: '#e0f2fe', badgeLabel: '대기' },
  active: { key: 'active', rgb: '34,211,238', line: '#22d3ee', fill: 'rgba(34,211,238,0.22)', ring: 'rgba(103,232,249,0.98)', valueText: '#cffafe', badgeLabel: '측정 중' },
  hold: { key: 'hold', rgb: '52,211,153', line: '#34d399', fill: 'rgba(52,211,153,0.24)', ring: 'rgba(110,231,183,0.98)', valueText: '#a7f3d0', badgeLabel: '최대 유지' },
  recorded: { key: 'recorded', rgb: '52,211,153', line: '#34d399', fill: 'rgba(52,211,153,0.26)', ring: 'rgba(110,231,183,0.98)', valueText: '#a7f3d0', badgeLabel: '기록됨' },
  warn: { key: 'warn', rgb: '251,191,36', line: '#fbbf24', fill: 'rgba(251,191,36,0.22)', ring: 'rgba(253,224,71,0.98)', valueText: '#fde68a', badgeLabel: '품질 주의' },
  bad: { key: 'bad', rgb: '248,113,113', line: '#f87171', fill: 'rgba(248,113,113,0.22)', ring: 'rgba(252,165,165,0.98)', valueText: '#fecaca', badgeLabel: '신뢰도 낮음' },
};

/** 측정 단계·품질·유지 여부 → 팔레트 상태 키 */
export function resolveOverlayState({ phase = null, quality = 'good', hold = false } = {}) {
  if (quality === 'bad') return 'bad';
  if (quality === 'warn') return 'warn';
  if (phase === 'recorded') return 'recorded';
  if (phase === 'tracking' && hold) return 'hold';
  if (phase === 'armed' || phase === 'tracking') return 'active';
  return 'ready';
}

/* ───────────────────────── 기하 계산 ───────────────────────── */

const JOINT_IDX = {
  shoulder: { L: 11, R: 12 }, elbow: { L: 13, R: 14 }, wrist: { L: 15, R: 16 }, thumb: { L: 21, R: 22 },
  hip: { L: 23, R: 24 }, knee: { L: 25, R: 26 }, ankle: { L: 27, R: 28 }, foot: { L: 31, R: 32 }, ear: { L: 7, R: 8 },
};
const CENTER_JOINTS = { midShoulder: [11, 12], midHip: [23, 24], midEar: [7, 8] };

const sub2 = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const norm2 = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
const rot2 = (v, t) => ({ x: v.x * Math.cos(t) - v.y * Math.sin(t), y: v.x * Math.sin(t) + v.y * Math.cos(t) });

function buildNormPoints(image, side, visThreshold) {
  const vis = (i) => image[i] && (image[i].visibility ?? 1) >= visThreshold;
  const out = {};
  for (const [key, map] of Object.entries(JOINT_IDX)) {
    const i = side ? map[side] : null;
    if (i != null && vis(i)) out[key] = { x: image[i].x, y: image[i].y, idx: i };
  }
  for (const [key, [a, b]] of Object.entries(CENTER_JOINTS)) {
    if (vis(a) && vis(b)) out[key] = { x: (image[a].x + image[b].x) / 2, y: (image[a].y + image[b].y) / 2, idx: null };
  }
  if (out.midHip && out.midShoulder) out.trunkMid = { x: (out.midHip.x + out.midShoulder.x) / 2, y: (out.midHip.y + out.midShoulder.y) / 2, idx: null };
  if (out.midShoulder && out.midEar) out.cervicalMid = { x: (out.midShoulder.x + out.midEar.x) / 2, y: (out.midShoulder.y + out.midEar.y) / 2, idx: null };
  return out;
}

/**
 * 한 프레임의 화면 좌표(px) 기준 오버레이 기하를 계산한다.
 *  - 좌우 반전(mirrored)은 정규화 좌표를 뒤집어 화면 좌표로 매핑하므로, 모든 벡터·각도·텍스트 기준점이 화면과 일치한다.
 *  - 회전 보정(0/90/180/270)은 MediaPipe 입력 프레임 자체가 회전된 좌표계이므로 별도 보정 없이 같은 매핑을 쓴다(텍스트는 항상 정방향).
 */
export function computeOverlayGeometry(opts) {
  const { image, contentRect: rect, visThreshold = 0.5, mirrored = false, motionId = null, side = null, cw, ch } = opts || {};
  if (!image || image.length < 33 || !rect || !motionId) return null;
  const spec = OVERLAY_SPEC[motionId];
  if (!spec) return null;
  const W = cw || (rect.x * 2 + rect.w) || 1280;
  const H = ch || (rect.y * 2 + rect.h) || 720;
  const u = clamp(Math.min(W, H) / 720, 0.8, 1.45);

  const raw = buildNormPoints(image, side, visThreshold);
  const P = {};
  for (const [k, p] of Object.entries(raw)) {
    const nx = mirrored ? 1 - p.x : p.x;
    P[k] = { x: rect.x + nx * rect.w, y: rect.y + p.y * rect.h };
  }
  const v = P[spec.vertex]; const m = P[spec.move];
  if (!v || !m) return null;

  const moveDir = norm2(sub2(m, v));
  let refDir = null;
  const ref = spec.ref || AXIS_DOWN;
  if (ref.kind === 'axis') {
    refDir = ref.dir === 'up' ? { x: 0, y: -1 } : { x: 0, y: 1 };
  } else if (ref.kind === 'extend') {
    const a = P[ref.from]; const b = P[ref.to];
    if (!a || !b) return null;
    refDir = norm2(sub2(b, a));
  } else if (ref.kind === 'perp') {
    const a = P[ref.from]; const b = P[ref.to];
    if (!a || !b) return null;
    const d = norm2(sub2(b, a));
    const c1 = { x: -d.y, y: d.x }; const c2 = { x: d.y, y: -d.x };
    refDir = (c1.x * moveDir.x + c1.y * moveDir.y) >= (c2.x * moveDir.x + c2.y * moveDir.y) ? c1 : c2;
  } else if (ref.kind === 'out') {
    const sh = P.midShoulder;
    if (sh) { const d = sub2(v, sh); refDir = (Math.hypot(d.x, d.y) > 1) ? norm2(d) : { x: 1, y: 0 }; }
    else refDir = { x: 1, y: 0 };
  }
  if (!refDir) return null;

  const a0 = Math.atan2(refDir.y, refDir.x);
  const a1 = Math.atan2(moveDir.y, moveDir.x);
  let delta = a1 - a0;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta <= -Math.PI) delta += Math.PI * 2;
  const bisectorDir = rot2(refDir, delta / 2);

  const segLen = Math.hypot(m.x - v.x, m.y - v.y);
  const arcR = clamp(Math.max(segLen, 40 * u) * 0.42, 24 * u, 78 * u);
  const refLen = clamp(Math.max(arcR * 1.35, Math.min(segLen * 1.05, 200 * u)), 48 * u, 210 * u);

  const segs = [];
  const activeIndexPairs = new Set();
  const activeIndices = new Set();
  for (const [a, b] of spec.segs || []) {
    if (!P[a] || !P[b]) continue;
    segs.push({ a, b, p1: [P[a].x, P[a].y], p2: [P[b].x, P[b].y] });
    const ia = raw[a]?.idx ?? null; const ib = raw[b]?.idx ?? null;
    if (ia != null) activeIndices.add(ia);
    if (ib != null) activeIndices.add(ib);
    if (ia != null && ib != null) activeIndexPairs.add(`${Math.min(ia, ib)}-${Math.max(ia, ib)}`);
  }
  for (const [key] of spec.labels || []) {
    const idx = raw[key]?.idx;
    if (idx != null) activeIndices.add(idx);
  }

  const labels = [];
  for (const [key, text] of spec.labels || []) {
    if (!P[key]) continue;
    labels.push({ key, text, x: P[key].x, y: P[key].y, isVertex: key === spec.vertex, isMove: key === spec.move });
  }

  return {
    motionId, side, spec, u,
    points: P, vertex: { x: v.x, y: v.y, key: spec.vertex }, move: { x: m.x, y: m.y, key: spec.move },
    refDir, moveDir, refLabel: spec.refLabel || '기준선',
    a0, delta, angle2D: Math.abs(delta) * DEG, bisectorDir,
    arcEnabled: spec.arc !== false,
    arcR, refLen, refEnd: { x: v.x + refDir.x * refLen, y: v.y + refDir.y * refLen },
    segs, activeIndexPairs, activeIndices, labels,
    trail: P[spec.trail] || null,
  };
}

/* ───────────────────────── 미니 궤적(트레일) 상태 ───────────────────────── */

let trailState = { key: '', pts: [], cw: 0, ch: 0 };
export function resetOverlayTrail() { trailState = { key: '', pts: [], cw: 0, ch: 0 }; }

/* ───────────────────────── 캔버스 그리기 도우미 ───────────────────────── */

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function overlapPenalty(a, b, pad) {
  const ox = Math.min(a.x + a.w + pad, b.x + b.w) - Math.max(a.x - pad, b.x);
  const oy = Math.min(a.y + a.h + pad, b.y + b.h) - Math.max(a.y - pad, b.y);
  return (ox > 0 && oy > 0) ? ox * oy : 0;
}

function clampBox(box, cw, ch, safe) {
  const x = clamp(box.x, safe.left, Math.max(safe.left, cw - safe.right - box.w));
  const y = clamp(box.y, safe.top, Math.max(safe.top, ch - safe.bottom - box.h));
  return { x, y, w: box.w, h: box.h };
}

function drawAxis(ctx, geo, pal, u, placed, cw, ch, safe, stats) {
  const v = geo.vertex;
  const startD = 12 * u;
  const sx = v.x + geo.refDir.x * startD; const sy = v.y + geo.refDir.y * startD;
  const ex = v.x + geo.refDir.x * geo.refLen; const ey = v.y + geo.refDir.y * geo.refLen;
  ctx.save();
  ctx.lineCap = 'round';
  // 밝은 배경에서도 보이도록 다크 외곽 → 점선
  ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey);
  ctx.strokeStyle = 'rgba(2,6,23,0.50)'; ctx.lineWidth = Math.max(3.4, 4.0 * u); ctx.stroke();
  ctx.setLineDash([Math.max(5, 7 * u), Math.max(4, 5 * u)]);
  ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey);
  ctx.strokeStyle = 'rgba(241,245,249,0.92)'; ctx.lineWidth = Math.max(1.6, 1.9 * u); ctx.stroke();
  ctx.setLineDash([]);
  const t = 5.5 * u; const px = -geo.refDir.y; const py = geo.refDir.x;
  ctx.beginPath(); ctx.moveTo(ex - px * t, ey - py * t); ctx.lineTo(ex + px * t, ey + py * t);
  ctx.strokeStyle = 'rgba(241,245,249,0.95)'; ctx.lineWidth = Math.max(1.4, 1.7 * u); ctx.stroke();
  ctx.restore();

  const text = geo.refLabel;
  stats.axisLabel = text;
  const fs = Math.round(Math.max(10, 10.5 * u));
  ctx.save();
  ctx.font = `800 ${fs}px ${FONT_STACK}`;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  const tw = ctx.measureText(text).width;
  const padX = Math.max(5.5, 7 * u); const padY = Math.max(2.4, 3 * u);
  const bw = Math.ceil(tw + padX * 2);
  const bh = Math.ceil(fs * 1.25 + padY * 2);
  const cands = [
    [ex + geo.refDir.x * (7 * u) - bw / 2, ey + geo.refDir.y * (7 * u) - bh / 2],
    [ex - geo.refDir.y * (bh * 0.5 + 7 * u) - bw / 2, ey + geo.refDir.x * (bh * 0.5 + 7 * u) - bh / 2],
    [ex + geo.refDir.y * (bh * 0.5 + 7 * u) - bw / 2, ey - geo.refDir.x * (bh * 0.5 + 7 * u) - bh / 2],
    [ex - bw / 2, ey - bh - 6 * u],
    [ex - bw / 2, ey + 6 * u],
  ];
  let best = null; let bestPen = Infinity;
  for (const [cx, cy] of cands) {
    const box = clampBox({ x: cx, y: cy, w: bw, h: bh }, cw, ch, safe);
    const pen = placed.reduce((s, p) => s + overlapPenalty(box, p, 2 * u), 0);
    if (pen === 0) { best = box; break; }
    if (pen < bestPen) { bestPen = pen; best = box; }
  }
  placed.push(best);
  roundRectPath(ctx, best.x, best.y, best.w, best.h, best.h / 2);
  ctx.fillStyle = 'rgba(2,6,23,0.78)'; ctx.fill();
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(226,232,240,0.42)'; ctx.stroke();
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(text, best.x + padX, best.y + best.h / 2 + fs * 0.06);
  ctx.restore();
}

function drawArc(ctx, geo, pal, u, stats) {
  const v = geo.vertex; const r = geo.arcR;
  ctx.save();
  ctx.beginPath(); ctx.moveTo(v.x, v.y);
  ctx.arc(v.x, v.y, r, geo.a0, geo.a0 + geo.delta, geo.delta < 0);
  ctx.closePath();
  ctx.fillStyle = pal.fill; ctx.fill();
  ctx.beginPath(); ctx.arc(v.x, v.y, r, geo.a0, geo.a0 + geo.delta, geo.delta < 0);
  ctx.strokeStyle = 'rgba(2,6,23,0.55)'; ctx.lineWidth = Math.max(3.6, 4.4 * u); ctx.stroke();
  ctx.strokeStyle = pal.line; ctx.lineWidth = Math.max(1.9, 2.3 * u); ctx.stroke();
  for (const a of [geo.a0, geo.a0 + geo.delta]) {
    const c = Math.cos(a); const s = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(v.x + c * (r - 5 * u), v.y + s * (r - 5 * u));
    ctx.lineTo(v.x + c * (r + 5.5 * u), v.y + s * (r + 5.5 * u));
    ctx.strokeStyle = pal.line; ctx.lineWidth = Math.max(1.6, 1.9 * u); ctx.stroke();
  }
  ctx.restore();
  stats.arc = true;
}

function drawAngleBadge(ctx, geo, o) {
  const { angle, peak, pal, u, cw, ch, safe, avoid } = o;
  const hasVal = angle != null && Number.isFinite(Number(angle));
  const numTxt = hasVal ? String(Math.round(Number(angle))) : '—';
  const valueText = hasVal ? `${numTxt}°` : '—';
  const mainSize = Math.round(Math.max(20, 26 * u));
  const subSize = Math.round(Math.max(10.5, 11.5 * u));
  const stateSize = Math.round(Math.max(9.5, 10.5 * u));
  const stateLabel = pal.badgeLabel;
  const hasPeak = peak != null && Number.isFinite(Number(peak));
  const peakText = hasPeak ? `최고 ${Math.round(Number(peak))}°` : '';

  ctx.save();
  ctx.font = `800 ${mainSize}px ${FONT_STACK}`;
  const wMain = Math.max(ctx.measureText('188').width, ctx.measureText('-188').width, ctx.measureText('—').width) + ctx.measureText('°').width;
  ctx.font = `700 ${subSize}px ${FONT_STACK}`;
  const wPeak = hasPeak ? ctx.measureText(peakText).width : 0;
  ctx.font = `800 ${stateSize}px ${FONT_STACK}`;
  const wState = ctx.measureText(stateLabel).width + stateSize * 0.9;
  const padX = Math.max(8, 10.5 * u); const padY = Math.max(5.5, 7 * u);
  const stateH = Math.round(stateSize * 1.3);
  const mainH = Math.round(mainSize * 1.1);
  const subH = Math.round(subSize * 1.35);
  const bw = Math.ceil(Math.max(wMain, wPeak, wState) + padX * 2 + 5 * u);
  const bh = Math.ceil(padY * 2 + stateH + mainH + (hasPeak ? subH + 1 : 0));

  // 꼭짓점에서 부채꼴 바깥(각 이등분선의 반대) 방향으로 배치해 각도·팔다리를 가리지 않는다
  const dist = geo.arcR + 30 * u + Math.min(bw, bh) * 0.15;
  const cx = geo.vertex.x - geo.bisectorDir.x * dist;
  const cy = geo.vertex.y - geo.bisectorDir.y * dist;
  // 상단 가이드 카드(avoid)를 피하는 후보: 기본 → 가이드 아래 → 가이드 좌/우
  const cands = [{ x: cx - bw / 2, y: cy - bh / 2 }];
  if (avoid && avoid.length) {
    const bottom = Math.max(...avoid.map((a) => a.y + a.h));
    const left = Math.min(...avoid.map((a) => a.x));
    const right = Math.max(...avoid.map((a) => a.x + a.w));
    cands.push({ x: cx - bw / 2, y: bottom + 8 * u });
    cands.push({ x: cx - bw * 0.7, y: bottom + 8 * u });
    cands.push({ x: cx + bw * 0.2, y: bottom + 8 * u });
    cands.push({ x: left - 8 * u - bw, y: cy - bh / 2 });
    cands.push({ x: right + 8 * u, y: cy - bh / 2 });
  }
  cands.push({ x: cx - bw / 2, y: cy + bh * 0.35 });
  let box = null; let bestPen = Infinity;
  for (const c of cands) {
    const b = clampBox({ x: c.x, y: c.y, w: bw, h: bh }, cw, ch, safe);
    const pen = (avoid || []).reduce((s, a) => s + overlapPenalty(b, a, 3 * u), 0);
    if (pen === 0) { box = b; break; }
    if (pen < bestPen) { bestPen = pen; box = b; }
  }
  const x0 = box.x; const y0 = box.y;

  // 그림자 있는 다크 글래스 배경
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 12 * u; ctx.shadowOffsetY = 2 * u;
  roundRectPath(ctx, x0, y0, bw, bh, 10 * u);
  ctx.fillStyle = 'rgba(2,6,23,0.84)'; ctx.fill();
  ctx.restore();
  // 테두리(상태 색)
  roundRectPath(ctx, x0, y0, bw, bh, 10 * u);
  ctx.lineWidth = Math.max(1.4, 1.6 * u); ctx.strokeStyle = pal.ring; ctx.stroke();
  // 왼쪽 강조 바
  ctx.save();
  roundRectPath(ctx, x0, y0, bw, bh, 10 * u); ctx.clip();
  ctx.fillStyle = pal.line; ctx.fillRect(x0, y0, Math.max(3, 3.4 * u), bh);
  ctx.restore();

  ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  let cy0 = y0 + padY;
  // 상태 줄 — 상태 점 + 라벨
  ctx.font = `800 ${stateSize}px ${FONT_STACK}`;
  const dotR = Math.max(2.4, stateSize * 0.28);
  ctx.beginPath(); ctx.arc(x0 + padX + 4 * u + dotR, cy0 + stateSize * 0.66, dotR, 0, Math.PI * 2);
  ctx.fillStyle = pal.line; ctx.fill();
  ctx.fillStyle = pal.line;
  ctx.fillText(stateLabel, x0 + padX + 4 * u + dotR * 2 + 5 * u, cy0 + (stateH - stateSize * 1.3) / 2);
  cy0 += stateH;
  // 각도 숫자 + ° (숫자 왼쪽 기준 고정 위치 — 값이 바뀌어도 배지 폭이 흔들리지 않음)
  ctx.font = `800 ${mainSize}px ${FONT_STACK}`;
  ctx.textBaseline = 'alphabetic';
  const mainY = cy0 + mainH * 0.84;
  const tx = x0 + padX + 4 * u;
  ctx.fillStyle = pal.valueText;
  ctx.fillText(numTxt, tx, mainY);
  if (hasVal) {
    const nw = ctx.measureText(numTxt).width;
    ctx.fillStyle = pal.line;
    ctx.fillText('°', tx + nw + 1, mainY);
  }
  cy0 += mainH;
  if (hasPeak) {
    ctx.font = `700 ${subSize}px ${FONT_STACK}`;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(peakText, tx, cy0 + subH * 0.84);
  }
  ctx.restore();
  return { x: x0, y: y0, w: bw, h: bh, text: valueText };
}

function drawJointLabels(ctx, geo, o) {
  const { pal, u, cw, ch, safe, placed } = o;
  const fs = Math.round(Math.max(10.5, 11.5 * u));
  const padX = Math.max(5.5, 7 * u); const padY = Math.max(2.4, 3 * u);
  const dot = Math.max(4, fs * 0.42);
  const gap = Math.max(10, 13 * u);
  const far = Math.max(geo.arcR || 0, 34 * u) + gap * 0.8;
  const labels = geo.labels.slice().sort((a, b) => {
    const pa = a.isVertex ? 0 : a.isMove ? 1 : 2;
    const pb = b.isVertex ? 0 : b.isMove ? 1 : 2;
    return pa - pb;
  });
  const center = geo.points.midHip || geo.points.midShoulder || geo.vertex;
  let count = 0;
  ctx.save();
  ctx.font = `800 ${fs}px ${FONT_STACK}`;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  for (const lb of labels) {
    const tw = ctx.measureText(lb.text).width;
    const w = Math.ceil(tw + padX * 2 + dot + 4 * u);
    const h = Math.ceil(fs * 1.25 + padY * 2);
    const right = (lb.x - center.x) >= 0;
    const nearR = [
      [gap, -h / 2], [gap * 0.6, -h - gap * 0.5], [gap * 0.6, gap * 0.5],
      [-gap - w, -h / 2], [-w / 2, -h - gap], [-w / 2, gap],
      [gap * 1.2, -h * 1.35], [gap * 1.2, h * 0.5], [-gap * 1.2 - w, -h * 1.35], [-gap * 1.2 - w, h * 0.5],
    ].map(([ox, oy]) => (right ? [ox, oy] : [-ox - w, oy]));
    const farR = [
      [far, -h / 2], [-far - w, -h / 2], [-w / 2, -far - h], [-w / 2, far],
      [far * 0.72, -far * 0.72 - h], [far * 0.72, far * 0.72], [-far * 0.72 - w, -far * 0.72 - h], [-far * 0.72 - w, far * 0.72],
    ].map(([ox, oy]) => (right ? [ox, oy] : [-ox - w, oy]));
    // 꼭짓점 라벨은 각도 호 바깥(far)을 먼저 시도해 호와 겹치지 않게 한다
    const cands = lb.isVertex ? [...farR, ...nearR] : [...nearR, ...farR];
    let best = null; let bestPen = Infinity;
    for (const [ox, oy] of cands) {
      const box = clampBox({ x: lb.x + ox, y: lb.y + oy, w, h }, cw, ch, safe);
      let pen = placed.reduce((s, p) => s + overlapPenalty(box, p, 2.5 * u), 0);
      // 자기 관절점을 가리면 감점
      if (box.x <= lb.x && box.x + box.w >= lb.x && box.y <= lb.y && box.y + box.h >= lb.y) pen += w * h;
      if (pen === 0) { best = box; break; }
      if (pen < bestPen) { bestPen = pen; best = box; }
    }
    placed.push(best);
    const accent = lb.isVertex;
    roundRectPath(ctx, best.x, best.y, best.w, best.h, best.h / 2);
    ctx.fillStyle = 'rgba(2,6,23,0.80)'; ctx.fill();
    ctx.lineWidth = accent ? Math.max(1.4, 1.5 * u) : 1;
    ctx.strokeStyle = accent ? pal.ring : 'rgba(226,232,240,0.30)'; ctx.stroke();
    ctx.beginPath(); ctx.arc(best.x + padX + dot / 2, best.y + best.h / 2, dot / 2, 0, Math.PI * 2);
    ctx.fillStyle = accent ? pal.line : 'rgba(226,232,240,0.8)'; ctx.fill();
    ctx.fillStyle = accent ? '#ffffff' : '#e2e8f0';
    ctx.fillText(lb.text, best.x + padX + dot + 3.5 * u, best.y + best.h / 2 + fs * 0.06);
    count += 1;
  }
  ctx.restore();
  return count;
}

/* ───────────────────────── 메인 오버레이 ───────────────────────── */

/**
 * 캔버스에 스켈레톤·기준축·각도 호·관절명·각도 배지를 그린다.
 * 텍스트는 항상 캔버스 변환(DPR 스케일)만 적용된 정방향으로 그린다 — 회전·좌우 반전에서도 거꾸로/뒤집히지 않는다.
 */
export function drawPoseOverlay(ctx, opts) {
  const {
    cw, ch, image, contentRect, visThreshold = 0.5, showSkeleton = true,
    detail = true, jointLabels = true, mirrored = false, sim = false, mini = false,
    motionId = null, side = null, phase = null, angle = null, peak = null, hold = false,
    quality = 'good', now = (typeof performance !== 'undefined' ? performance.now() : 0),
    trailKey = '', safe = null, avoid = null,
  } = opts || {};

  ctx.clearRect(0, 0, cw, ch);

  if (sim) {
    // 가상 카메라 배경 (v1.4.0 유지)
    const g = ctx.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, '#10202c');
    g.addColorStop(0.65, '#16313f');
    g.addColorStop(1, '#0d1b24');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, ch * 0.9);
    ctx.lineTo(cw, ch * 0.9);
    ctx.stroke();
  }

  const stats = {
    lowVisCount: 0, drawn: 0, detail: false, labels: 0, angleText: null, angleValue: null,
    axisLabel: null, arc: false, trailPoints: 0, state: null, badge: false,
  };
  if (!image || !image.length || !contentRect) return stats;

  const rect = contentRect;
  const isLow = (i) => (image[i]?.visibility ?? 1) < visThreshold;
  const screen = image.map((p) => {
    const nx = mirrored ? 1 - p.x : p.x;
    return [rect.x + nx * rect.w, rect.y + p.y * rect.h];
  });

  const miniMode = !!mini || cw < 300 || ch < 190;
  const u = clamp(Math.min(cw, ch) / 720, 0.8, 1.45);
  const useDetail = !!detail && !miniMode;
  const stateKey = resolveOverlayState({ phase, quality, hold });
  const pal = OVERLAY_PALETTE[stateKey];
  stats.state = stateKey;

  const geo = useDetail ? computeOverlayGeometry({ image, contentRect: rect, visThreshold, mirrored, motionId, side, cw, ch }) : null;

  /* 1) 스켈레톤 — 비측정 부위 은은한 라인 / 측정 체인 굵은 강조 */
  if (showSkeleton) {
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const baseW = Math.max(1.7, 2.3 * u);
    ctx.beginPath();
    for (const [a, b] of POSE_CONNECTIONS) {
      if (isLow(a) || isLow(b)) continue;
      if (geo && geo.activeIndexPairs.has(`${Math.min(a, b)}-${Math.max(a, b)}`)) continue;
      ctx.moveTo(screen[a][0], screen[a][1]);
      ctx.lineTo(screen[b][0], screen[b][1]);
    }
    ctx.strokeStyle = 'rgba(2,6,23,0.42)'; ctx.lineWidth = baseW + 1.8; ctx.stroke();
    ctx.strokeStyle = 'rgba(226,232,240,0.32)'; ctx.lineWidth = baseW; ctx.stroke();

    if (geo && geo.segs.length) {
      const aw = Math.max(3.2, 4.6 * u);
      ctx.beginPath();
      for (const s of geo.segs) { ctx.moveTo(s.p1[0], s.p1[1]); ctx.lineTo(s.p2[0], s.p2[1]); }
      ctx.strokeStyle = 'rgba(2,6,23,0.72)'; ctx.lineWidth = aw + 2.8; ctx.stroke();
      ctx.strokeStyle = pal.line; ctx.lineWidth = aw; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = Math.max(1.1, aw * 0.32); ctx.stroke();
    }
    ctx.restore();
  }

  /* 2) 미니 궤적(트레일) — 최근 약 0.95초, 페이드아웃 */
  let trailCount = 0;
  if (geo && geo.trail && MEASURING_PHASES.includes(phase)) {
    const key = `${trailKey}|${mirrored ? 1 : 0}`;
    if (trailState.key !== key || Math.abs(trailState.cw - cw) > 1 || Math.abs(trailState.ch - ch) > 1) {
      trailState = { key, pts: [], cw, ch };
    }
    const pts = trailState.pts;
    const last = pts[pts.length - 1];
    const tx = geo.trail.x; const ty = geo.trail.y;
    if (!last || (now - last.t >= 12 && (Math.hypot(tx - last.x, ty - last.y) > 0.6 || now - last.t >= 60))) {
      pts.push({ x: tx, y: ty, t: now });
      if (pts.length > 36) pts.shift();
    }
    while (pts.length && now - pts[0].t > TRAIL_MS) pts.shift();
    trailCount = pts.length;
    if (pts.length > 1) {
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1]; const p1 = pts[i];
        const fade = clamp(1 - (now - p1.t) / TRAIL_MS, 0, 1);
        if (fade <= 0.02) continue;
        const a = Math.pow(fade, 1.25) * 0.78;
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y);
        ctx.strokeStyle = `rgba(${pal.rgb},${a.toFixed(3)})`;
        ctx.lineWidth = Math.max(1.1, (1.1 + 2.4 * fade) * u);
        ctx.stroke();
      }
      const headFade = clamp(1 - (now - pts[pts.length - 1].t) / TRAIL_MS, 0, 1);
      if (headFade > 0.05) {
        ctx.beginPath(); ctx.arc(pts[pts.length - 1].x, pts[pts.length - 1].y, 3.1 * u, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${pal.rgb},${(headFade * 0.9).toFixed(3)})`; ctx.fill();
      }
      ctx.restore();
    }
  } else if (trailState.pts.length) {
    trailState = { key: '', pts: [], cw, ch };
  }
  stats.trailPoints = trailCount;

  /* 3) 관절점 — 저신뢰 빨간 빈 점(v1.4.0 유지) · 활성 관절 링 · 일반 점 */
  const r = Math.max(3.8, Math.min(cw, ch) * 0.0078);
  const activeIdx = geo ? geo.activeIndices : null;
  for (let i = 0; i < image.length; i++) {
    const [x, y] = screen[i];
    if (isLow(i)) {
      stats.lowVisCount += 1;
      ctx.beginPath(); ctx.arc(x, y, r * 1.22, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0)'; ctx.fill();
      ctx.lineWidth = Math.max(2.0, r * 0.5); ctx.strokeStyle = '#ff2b2b'; ctx.stroke();
    } else if (activeIdx && activeIdx.has(i)) {
      ctx.beginPath(); ctx.arc(x, y, r * 1.7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(2,6,23,0.82)'; ctx.fill();
      ctx.lineWidth = Math.max(2.1, r * 0.42); ctx.strokeStyle = pal.line; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, r * 0.62, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff'; ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(x, y, r * 0.72, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fill();
      ctx.lineWidth = Math.max(1.4, r * 0.3); ctx.strokeStyle = 'rgba(10,60,60,0.9)'; ctx.stroke();
    }
  }
  stats.drawn = image.length;

  /* 4) 상세 오버레이 — 기준축 · 각도 호 · 각도 배지 · 관절명 */
  if (geo) {
    stats.detail = true;
    const safeBox = { top: safe?.top ?? 12, bottom: safe?.bottom ?? 16, left: safe?.left ?? 10, right: safe?.right ?? 10 };
    const avoidRects = Array.isArray(avoid) ? avoid : [];
    const placed = avoidRects.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }));
    drawAxis(ctx, geo, pal, u, placed, cw, ch, safeBox, stats);
    if (geo.arcEnabled && geo.angle2D >= 1.5) drawArc(ctx, geo, pal, u, stats);
    const badge = drawAngleBadge(ctx, geo, { angle, peak, pal, u, cw, ch, safe: safeBox, avoid: avoidRects });
    if (badge) {
      placed.push(badge);
      stats.angleText = badge.text;
      stats.angleValue = (angle != null && Number.isFinite(Number(angle))) ? Math.round(Number(angle)) : null;
      stats.badge = true;
    }
    if (jointLabels) stats.labels = drawJointLabels(ctx, geo, { pal, u, cw, ch, safe: safeBox, placed });
  }

  return stats;
}
