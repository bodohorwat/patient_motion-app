// 내보내기 — CSV(UTF-8 BOM, Google Sheets 시트 구조) · PNG(Canvas) · 공유 링크 · JSON 백업

import { VIEWS, SIDE_KO, AAOS_CITATION, CDC_CITATION } from './rom-data.js';
import { BALANCE_DISCLAIMER } from './analysis.js';
import { formatCalibrationSummary } from './quality.js';

export const CSV_BOM = '\uFEFF';

export function csvEscape(v) {
  if (v == null) return '';
  const s = String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(rows) {
  return CSV_BOM + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n') + '\r\n';
}

/* ───────────────────────── 파일명·다운로드 ───────────────────────── */

export function safeName(s) {
  return String(s || '환자').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 24) || '환자';
}

export function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

export function dateLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2500);
  return filename;
}

export function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
  return downloadBlob(filename, new Blob([text], { type: mime }));
}

/* ───────────────────────── CSV — Google Sheets 시트 구조 ───────────────────────── */

export const ROM_CSV_COLUMNS = [
  '기록ID', '평가일시', '환자명', '사번', '생년월일', '성별', '평가유형', '시점',
  '항목ID', '항목명', '영문명', '좌우', '측정값(°)', 'AAOS 정상 하한(°)', 'AAOS 정상 상한(°)',
  '정상 상한 대비 차이(°)', '상태', '부족률(%)', 'CDC 연령대', 'CDC 평균 참고치(°)', 'CDC 대비 차이(°)',
  '좌우 차이(°)', '이전 대비 변화(°)', '통증 유무', '통증 부위', 'VAS', '메모',
  // v1.4.0 — 움직임 품질 · 보상작용 · 캘리브레이션
  '보상작용 플래그', '보상작용 상세', '부드러움 등급', 'SPARC', 'LDLJ', '최대 각속도(°/s)', '움직임 샘플 수',
  '분절 이상 프레임', '캘리브레이션 적용', '캘리브레이션 요약',
];

export const BALANCE_CSV_COLUMNS = [
  '기록ID', '평가일시', '환자명', '사번', '생년월일', '성별', '평가유형', '측정발',
  '유지시간(초)', '유지율(%)', 'CoM 좌우(ML) 범위(mm)', 'CoM 전후(AP) 범위(mm)',
  'CoM 경로 길이(mm)', '평균 흔들림 속도(mm/s)', '스웨이 면적(mm²)', '밸런스 위험지수', '단계',
  '통증 유무', '통증 부위', 'VAS', '메모', '캘리브레이션 적용',
];

const SEX_KO = { M: '남', F: '여', other: '기타', unspecified: '미입력' };
const painLabel = (a) => (a.pain?.present === true ? '있음' : a.pain?.present === false ? '없음' : '미기록');

export function romCsvRows(assessment, patient, rows) {
  const out = [ROM_CSV_COLUMNS];
  const calApplied = assessment.calibration?.applied ? '적용됨' : '미적용';
  const calSummary = assessment.calibration?.applied ? formatCalibrationSummary(assessment.calibration) : '미적용';
  for (const r of rows) {
    const comps = r.compensations || [];
    const q = r.quality || null;
    out.push([
      assessment.id, dateLabel(assessment.createdAt), patient?.name || '', patient?.employeeId || '',
      patient?.birthDate || '', SEX_KO[patient?.sex || 'unspecified'] || '미입력', '관절가동범위(ROM)',
      VIEWS[r.view]?.nameKo || r.view, r.motionId, r.nameKo, r.nameEn, r.side ? SIDE_KO[r.side] : '—',
      r.skipped ? '' : r.value, r.aaosMin, r.aaosMax, r.diff ?? '', r.status, r.deficitPct ?? '',
      r.cdcBand || '', r.cdcAvg ?? '', r.cdcDiff ?? '',
      r.sideDiff ?? '', r.prevDiff ?? '', painLabel(assessment), assessment.pain?.location || '',
      assessment.pain?.vas ?? '', assessment.pain?.memo || '',
      // v1.4.0 — 품질·보상작용·캘리브레이션 (쉼표 없는 구분자 사용)
      r.skipped ? '' : comps.map((c) => c.label).join('; '),
      r.skipped ? '' : comps.map((c) => `${c.text} (프레임 ${c.count})`).join('; '),
      r.skipped || !q ? '' : (q.grade || ''),
      r.skipped || !q || q.sparc == null ? '' : q.sparc,
      r.skipped || !q || q.ldlj == null ? '' : q.ldlj,
      r.skipped || !q || q.maxVelocity == null ? '' : q.maxVelocity,
      r.skipped || !q || q.n == null ? '' : q.n,
      r.frames?.segOutliers ?? '',
      calApplied, calSummary,
    ]);
  }
  return out;
}

export function balanceCsvRows(assessment, patient) {
  const out = [BALANCE_CSV_COLUMNS];
  const b = assessment.balance;
  const calApplied = assessment.calibration?.applied ? '적용됨' : '미적용';
  for (const [ko, f] of [['오른발', b.right], ['왼발', b.left]]) {
    out.push([
      assessment.id, dateLabel(assessment.createdAt), patient?.name || '', patient?.employeeId || '',
      patient?.birthDate || '', SEX_KO[patient?.sex || 'unspecified'] || '미입력', '균형능력평가', ko,
      f.duration, f.completionPct, f.mlRange, f.apRange, f.pathLength, f.meanVelocity, f.swayArea,
      f.index, f.tier, painLabel(assessment), assessment.pain?.location || '', assessment.pain?.vas ?? '',
      assessment.pain?.memo || '', calApplied,
    ]);
  }
  return out;
}

export function csvFilename(assessment, patient) {
  const tag = assessment.type === 'rom' ? 'ROM' : '균형';
  return `환자동작평가_${tag}_${safeName(patient?.name)}_${stamp(new Date(assessment.createdAt || Date.now()))}.csv`;
}

/* ───────────────────────── Canvas 결과지 (PNG) ───────────────────────── */

const FONT = "'Noto Sans KR', 'Noto Sans CJK KR', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif";
const COLORS = {
  ink: '#0f172a', sub: '#475569', line: '#e2e8f0', primary: '#0d9488', primaryDark: '#0f766e',
  bg: '#ffffff', soft: '#f8fafc', good: '#059669', warn: '#d97706', bad: '#dc2626', purple: '#7c3aed',
  orange: '#d97706', teal: '#2563eb',
};

function roundRectPath(ctx, x, y, w, h, r = 10) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  let cur = '';
  for (const ch of String(text ?? '')) {
    if (ch === '\n') { lines.push(cur); cur = ''; continue; }
    const test = cur + ch;
    if (ctx.measureText(test).width > maxWidth && cur) { lines.push(cur); cur = ch; } else cur = test;
  }
  if (cur) lines.push(cur);
  return lines;
}

class Painter {
  constructor(width = 1240, pad = 60) {
    this.W = width; this.pad = pad;
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = 3800;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.fillStyle = COLORS.bg;
    this.ctx.fillRect(0, 0, width, 3800);
    this.ctx.textBaseline = 'alphabetic';
    this.y = 0;
    this.contentW = width - pad * 2;
  }

  setFont(size, weight = 400, color = COLORS.ink) {
    this.ctx.font = `${weight} ${size}px ${FONT}`;
    this.ctx.fillStyle = color;
  }

  band(title, rightText) {
    const h = 96;
    const g = this.ctx.createLinearGradient(0, 0, this.W, h);
    g.addColorStop(0, COLORS.primaryDark);
    g.addColorStop(1, COLORS.primary);
    this.ctx.fillStyle = g;
    this.ctx.fillRect(0, 0, this.W, h);
    this.setFont(34, 700, '#ffffff');
    this.ctx.fillText(title, this.pad, 60);
    this.setFont(16, 400, 'rgba(255,255,255,0.9)');
    this.ctx.textAlign = 'right';
    this.ctx.fillText(rightText || '', this.W - this.pad, 58);
    this.ctx.textAlign = 'left';
    this.y = h + 34;
  }

  text(str, size = 16, weight = 400, color = COLORS.ink, x = this.pad, dy = 0) {
    this.setFont(size, weight, color);
    this.ctx.fillText(str, x, this.y + dy);
    return this;
  }

  paragraph(str, { size = 15, weight = 400, color = COLORS.sub, lineH = 24, x = this.pad, maxW = this.contentW, gap = 8 } = {}) {
    this.setFont(size, weight, color);
    const lines = wrapLines(this.ctx, str, maxW);
    for (const ln of lines) { this.y += lineH; this.ctx.fillText(ln, x, this.y); }
    this.y += gap;
    return this;
  }

  sectionTitle(str) {
    this.y += 24;
    this.setFont(21, 700, COLORS.primaryDark);
    this.ctx.fillText(str, this.pad, this.y);
    this.y += 28;
    return this;
  }

  finish() {
    const h = Math.min(this.canvas.height, Math.max(200, this.y + 46));
    const out = document.createElement('canvas');
    out.width = this.W; out.height = h;
    out.getContext('2d').drawImage(this.canvas, 0, 0);
    return out;
  }
}

function statusColor(status) {
  if (status === '정상' || status === '유지' || status === '참고 이내') return COLORS.good;
  if (status === '증가') return COLORS.purple;
  if (status === '경계' || status === '참고 초과') return COLORS.warn;
  if (status === '건너뜀') return COLORS.sub;
  if (status === '심각' || status === '참고 크게 초과') return COLORS.bad;
  return COLORS.bad;
}

export function renderRomPngCanvas({ assessment, patient, rows }) {
  const p = new Painter(1240);
  p.band('관절가동범위(ROM) 평가 결과지', `평가일시 ${dateLabel(assessment.createdAt)}`);
  // 환자 정보
  p.setFont(17, 500, COLORS.ink);
  p.text(`환자 ${patient?.name || '-'}   ·   사번 ${patient?.employeeId || '-'}   ·   생년월일 ${patient?.birthDate || '-'}   ·   성별 ${SEX_KO[patient?.sex || 'unspecified']}   ·   시점 ${(assessment.views || []).map((v) => VIEWS[v]?.nameKo).join(' → ') || '-'}`, 17, 500);
  p.y += 14;
  p.setFont(13, 400, COLORS.sub);
  p.ctx.fillText('영상은 저장하지 않았으며, 각도 수치만 기록합니다. · AAOS 정상치와 CDC(연령·성별 평균, 근사 참고치)를 함께 표시', p.pad, p.y);
  p.y += 22;

  // v1.4.0 — 품질 요약 줄 (캘리브레이션 · 보상작용 · 품질 주의 · 부드러움 분포)
  {
    const cal = assessment.calibration;
    const calTxt = cal?.applied ? `캘리브레이션 적용됨 (${formatCalibrationSummary(cal)})` : '캘리브레이션 미적용';
    const measured = rows.filter((r) => !r.skipped);
    const compEvents = measured.reduce((s, r) => s + (r.compensations?.length || 0), 0);
    const compItems = measured.filter((r) => (r.compensations?.length || 0) > 0).length;
    const qCaution = measured.filter((r) => r.quality?.grade === '불규칙').length;
    const smooth = { 매끄러움: 0, 보통: 0, 불규칙: 0 };
    for (const r of measured) if (r.quality?.grade && smooth[r.quality.grade] != null) smooth[r.quality.grade] += 1;
    p.setFont(13, 700, COLORS.primaryDark);
    p.ctx.fillText(`${calTxt}   ·   보상작용 발생 ${compEvents}건(항목 ${compItems})   ·   품질 주의 ${qCaution}건   ·   부드러움 매끄러움 ${smooth.매끄러움} / 보통 ${smooth.보통} / 불규칙 ${smooth.불규칙}`, p.pad, p.y);
    p.y += 24;
  }

  // 표
  const cols = [
    { key: 'name', w: 250, label: '항목' }, { key: 'value', w: 70, label: '측정값' }, { key: 'aaos', w: 94, label: 'AAOS 정상' },
    { key: 'diff', w: 66, label: '차이' }, { key: 'status', w: 62, label: '상태' }, { key: 'pct', w: 66, label: '부족률' },
    { key: 'cdc', w: 128, label: 'CDC 참고치' }, { key: 'prev', w: 86, label: '이전 대비' },
    { key: 'quality', w: 112, label: '움직임 품질' }, { key: 'comp', w: 106, label: '보상작용' },
  ];
  const COMP_SHORT = { trunk_lean: '기울기', shoulder_shrug: '으쓱', pelvic_tilt: '골반', trunk_rotation: '회전' };
  const rowH = 38;
  const drawHeader = () => {
    roundRectPath(p.ctx, p.pad, p.y, p.contentW, rowH, 8);
    p.ctx.fillStyle = '#f1f5f9'; p.ctx.fill();
    let x = p.pad;
    p.setFont(13, 700, COLORS.primaryDark);
    for (const c of cols) { p.ctx.fillText(c.label, x + 8, p.y + 25); x += c.w; }
    p.y += rowH;
  };
  drawHeader();
  rows.forEach((r, i) => {
    if (i % 2 === 1) { p.ctx.fillStyle = COLORS.soft; p.ctx.fillRect(p.pad, p.y, p.contentW, rowH); }
    let x = p.pad;
    const cell = (c, txt, color = COLORS.ink, weight = 400, align = 'left', size = 14) => {
      p.setFont(size, weight, color);
      p.ctx.textAlign = align;
      p.ctx.fillText(txt, align === 'right' ? x + c.w - 10 : x + 8, p.y + 25);
      p.ctx.textAlign = 'left';
      x += c.w;
    };
    cell(cols[0], `${r.nameKo}${r.side ? ` · ${SIDE_KO[r.side]}` : ''}`, COLORS.ink, 500);
    cell(cols[1], r.skipped ? '—' : `${r.value}°`, r.skipped ? COLORS.sub : COLORS.ink, 700, 'right');
    cell(cols[2], `${r.aaosMin} ~ ${r.aaosMax}°`, COLORS.sub, 400, 'right');
    cell(cols[3], r.skipped ? '—' : `${r.diff > 0 ? '+' : ''}${r.diff}°`, r.skipped ? COLORS.sub : r.diff < 0 ? COLORS.bad : r.diff > 0 ? COLORS.purple : COLORS.sub, 500, 'right');
    cell(cols[4], r.status, statusColor(r.status), 700);
    cell(cols[5], r.skipped ? '—' : `${r.deficitPct}%`, (r.deficitPct ?? 0) >= 20 ? COLORS.bad : COLORS.sub, 500, 'right');
    cell(cols[6], r.cdcAvg != null ? `${r.cdcAvg}° (${r.cdcBand || ''})` : '—', COLORS.sub, 400, 'right');
    cell(cols[7], r.skipped ? '—' : r.prevDiff == null ? '첫 평가' : `${r.prevDiff > 0 ? '+' : ''}${r.prevDiff}°`, COLORS.sub, 400, 'right');
    const qd = r.skipped ? null : r.quality;
    const qTxt = qd?.grade ? `${qd.grade}${qd.sparc != null ? ` (${qd.sparc})` : ''}` : '—';
    cell(cols[8], qTxt, qd?.grade === '불규칙' ? COLORS.warn : qd?.grade === '매끄러움' ? COLORS.good : COLORS.sub, 600, 'left', 12);
    const comps = r.skipped ? [] : (r.compensations || []);
    const cTxt = comps.length ? comps.map((c) => `⚠${COMP_SHORT[c.type] || c.label}`).join(' ') : '—';
    cell(cols[9], cTxt, comps.length ? COLORS.warn : COLORS.sub, comps.length ? 700 : 400, 'left', 12);
    p.y += rowH;
    p.ctx.strokeStyle = COLORS.line; p.ctx.lineWidth = 1;
    p.ctx.beginPath(); p.ctx.moveTo(p.pad, p.y); p.ctx.lineTo(p.pad + p.contentW, p.y); p.ctx.stroke();
  });
  p.y += 20;

  // v1.4.0 — 움직임 품질 · 보상작용 상세 (관찰 수치만)
  {
    const details = rows.filter((r) => !r.skipped && (r.quality?.n != null || (r.compensations || []).length || r.frames?.segOutliers));
    if (details.length) {
      p.sectionTitle('움직임 품질 · 보상작용 상세 (관찰 수치)');
      for (const r of details) {
        const parts = [];
        const q = r.quality;
        if (q?.grade) parts.push(`부드러움 ${q.grade}${q.sparc != null ? ` (SPARC ${q.sparc}${q.ldlj != null ? `, LDLJ ${q.ldlj}` : ''})` : ''}`);
        else parts.push('부드러움 —');
        if (q?.maxVelocity != null) parts.push(`최대 각속도 ${q.maxVelocity}°/s`);
        if ((r.compensations || []).length) parts.push(`보상작용 ${r.compensations.map((c) => `${c.text} ×${c.count}프레임`).join(', ')}`);
        else parts.push('보상작용 없음');
        if (r.frames?.segOutliers) parts.push(`분절 이상 제외 ${r.frames.segOutliers}프레임`);
        p.paragraph(`· ${r.nameKo}${r.side ? ` · ${SIDE_KO[r.side]}` : ''} — ${parts.join(' · ')}`, { size: 12.5, color: COLORS.ink, lineH: 18, gap: 1 });
      }
      p.y += 8;
    }
  }
  p.y += 10;

  // 통증
  const pain = assessment.pain || {};
  roundRectPath(p.ctx, p.pad, p.y, p.contentW, 62, 10);
  p.ctx.fillStyle = COLORS.soft; p.ctx.fill();
  p.setFont(16, 600, COLORS.ink);
  const painTxt = `통증 여부: ${painLabel(assessment)}` + (pain.present ? `   ·   부위: ${pain.location || '-'}   ·   VAS: ${pain.vas ?? '-'} / 10` : '');
  p.ctx.fillText(painTxt, p.pad + 18, p.y + 26);
  p.setFont(13, 400, COLORS.sub);
  p.ctx.fillText(`메모: ${pain.memo || '-'}`, p.pad + 18, p.y + 49);
  p.y += 86;

  p.paragraph('참고: AAOS 정상 가동범위(1965) 기준의 정상 상한과의 차이입니다. 차이 − 는 정상 상한보다 작음(제한), + 는 큼(증가)을 뜻합니다. 부족률(%) = 정상 상한 대비 부족 비율. 표준 고니오미터 측정 오차는 약 ±5°로 알려져 있습니다. CDC 값은 수동 관절가동범위 연령·성별 평균의 근사 참고치이며 신전 항목은 절대값으로 비교합니다.', { size: 13, color: COLORS.sub, lineH: 20 });
  p.paragraph('면책: 본 결과지는 카메라 자세 추정 기반의 객관적 측정 수치 기록이며, 의학적 진단이나 치료 권고가 아닙니다. 임상 판단의 보조 자료로만 사용해 주세요.', { size: 13, weight: 600, color: COLORS.ink, lineH: 20 });
  p.paragraph('출처: ' + AAOS_CITATION + ' · ' + CDC_CITATION + ' · 부드러움: SPARC(Balasubramanian et al., 2015) · LDLJ · 보상작용은 화면·기준 자세 기준의 관찰 수치입니다.', { size: 12, color: COLORS.sub, lineH: 18 });
  return p.finish();
}

export function renderBalancePngCanvas({ assessment, patient, balance }) {
  const b = balance || assessment.balance;
  const p = new Painter(1240);
  p.band('균형능력평가 결과지', `평가일시 ${dateLabel(assessment.createdAt)}`);
  p.text(`환자 ${patient?.name || '-'}   ·   사번 ${patient?.employeeId || '-'}   ·   생년월일 ${patient?.birthDate || '-'}   ·   성별 ${SEX_KO[patient?.sex || 'unspecified']}`, 17, 500);
  p.y += 14;
  p.setFont(13, 400, COLORS.sub);
  p.ctx.fillText('오른발·왼발 외발서기 각 10초 · 무게중심(CoM) 앞뒤/좌우 움직임(mm) 기반 · 영상은 저장하지 않습니다', p.pad, p.y);
  p.y += 30;

  // 종합 위험지수 카드
  roundRectPath(p.ctx, p.pad, p.y, 360, 120, 14);
  p.ctx.fillStyle = '#f0fdfa'; p.ctx.fill();
  p.ctx.strokeStyle = COLORS.line; p.ctx.stroke();
  p.setFont(15, 600, COLORS.sub);
  p.ctx.fillText('종합 밸런스 위험지수 (높은 발 기준)', p.pad + 20, p.y + 30);
  p.setFont(46, 800, statusColor(b.tier));
  p.ctx.fillText(`${b.overallIndex}`, p.pad + 20, p.y + 86);
  p.setFont(18, 500, COLORS.sub);
  p.ctx.fillText('/ 100', p.pad + 20 + (String(b.overallIndex).length * 28) + 12, p.y + 86);
  p.setFont(22, 800, statusColor(b.tier));
  p.ctx.fillText(`${b.tier} 단계`, p.pad + 232, p.y + 86);

  // 두 발 요약 카드
  const cardW = 320; const cardX = p.pad + 386;
  [['오른발', b.right], ['왼발', b.left]].forEach(([ko, f], i) => {
    const x = cardX + i * (cardW + 16);
    roundRectPath(p.ctx, x, p.y, cardW, 120, 14);
    p.ctx.fillStyle = COLORS.soft; p.ctx.fill();
    p.ctx.strokeStyle = COLORS.line; p.ctx.stroke();
    p.setFont(16, 700, COLORS.ink);
    p.ctx.fillText(`${ko}`, x + 18, p.y + 28);
    p.setFont(26, 800, statusColor(f.tier));
    p.ctx.fillText(`${f.index}점 · ${f.tier}`, x + 18, p.y + 66);
    p.setFont(13, 400, COLORS.sub);
    p.ctx.fillText(`유지 ${f.duration.toFixed(1)}초 · ML ${f.mlRange.toFixed(1)}mm · AP ${f.apRange.toFixed(1)}mm`, x + 18, p.y + 96);
  });
  p.y += 150;

  // 좌우 비교 그래프 (가로 막대)
  p.sectionTitle('좌우 균형 비교 그래프');
  const metrics = [
    ['밸런스 위험지수', b.right.index, b.left.index, '점', (v) => `${v}`],
    ['좌우(ML) 흔들림 범위', b.right.mlRange, b.left.mlRange, 'mm', (v) => v.toFixed(1)],
    ['전후(AP) 흔들림 범위', b.right.apRange, b.left.apRange, 'mm', (v) => v.toFixed(1)],
    ['평균 흔들림 속도', b.right.meanVelocity, b.left.meanVelocity, 'mm/s', (v) => v.toFixed(1)],
    ['유지 시간', b.right.duration, b.left.duration, '초', (v) => v.toFixed(1)],
  ];
  const barX = p.pad + 250; const barW = 560;
  for (const [name, rv, lv, unit, fmt] of metrics) {
    const maxV = Math.max(rv, lv, 1) * 1.15;
    p.setFont(15, 500, COLORS.ink);
    p.ctx.fillText(name, p.pad, p.y + 22);
    // 오른발
    p.ctx.fillStyle = COLORS.orange;
    roundRectPath(p.ctx, barX, p.y + 4, Math.max(3, (rv / maxV) * barW), 16, 5); p.ctx.fill();
    p.setFont(13, 600, COLORS.ink);
    p.ctx.fillText(`오른발 ${fmt(rv)}${unit}`, barX + Math.max(3, (rv / maxV) * barW) + 10, p.y + 17);
    // 왼발
    p.ctx.fillStyle = COLORS.teal;
    roundRectPath(p.ctx, barX, p.y + 26, Math.max(3, (lv / maxV) * barW), 16, 5); p.ctx.fill();
    p.ctx.fillStyle = COLORS.ink;
    p.ctx.fillText(`왼발 ${fmt(lv)}${unit}`, barX + Math.max(3, (lv / maxV) * barW) + 10, p.y + 39);
    p.y += 54;
  }
  p.y += 10;

  // 무게중심 흔들림 궤적 (2개)
  p.sectionTitle('무게중심(CoM) 흔들림 궤적 — 좌우(ML) × 전후(AP), mm');
  const trajR = b.trajectories?.right || []; const trajL = b.trajectories?.left || [];
  const boxW = 500; const boxH = 230;
  [['오른발', trajR, COLORS.orange], ['왼발', trajL, COLORS.teal]].forEach(([ko, tr, color], i) => {
    const x0 = p.pad + i * (boxW + 60); const y0 = p.y;
    roundRectPath(p.ctx, x0, y0, boxW, boxH, 12);
    p.ctx.fillStyle = '#f8fafc'; p.ctx.fill(); p.ctx.strokeStyle = COLORS.line; p.ctx.stroke();
    p.setFont(14, 700, COLORS.ink);
    p.ctx.fillText(`${ko} 궤적`, x0 + 14, y0 + 24);
    let maxAbs = 5;
    for (const s of tr) maxAbs = Math.max(maxAbs, Math.abs(s[1]), Math.abs(s[2]));
    maxAbs *= 1.15;
    const cx = x0 + boxW / 2; const cy = y0 + boxH / 2 + 12; const scale = (Math.min(boxW, boxH - 30) / 2 - 18) / maxAbs;
    p.ctx.strokeStyle = '#e2e8f0'; p.ctx.lineWidth = 1;
    p.ctx.beginPath(); p.ctx.moveTo(x0 + 14, cy); p.ctx.lineTo(x0 + boxW - 14, cy); p.ctx.stroke();
    p.ctx.beginPath(); p.ctx.moveTo(cx, y0 + 34); p.ctx.lineTo(cx, y0 + boxH - 10); p.ctx.stroke();
    p.ctx.fillStyle = 'rgba(0,0,0,0.35)'; p.setFont(11, 400, COLORS.sub);
    p.ctx.fillText('±' + maxAbs.toFixed(0) + 'mm', x0 + boxW - 64, cy - 6);
    p.ctx.strokeStyle = color; p.ctx.lineWidth = 2; p.ctx.beginPath();
    tr.forEach((s, idx) => {
      const px = cx + s[1] * scale; const py = cy - s[2] * scale;
      if (idx === 0) p.ctx.moveTo(px, py); else p.ctx.lineTo(px, py);
    });
    p.ctx.stroke();
    if (tr.length) {
      const last = tr[tr.length - 1];
      p.ctx.fillStyle = color; p.ctx.beginPath(); p.ctx.arc(cx + last[1] * scale, cy - last[2] * scale, 4, 0, Math.PI * 2); p.ctx.fill();
    }
  });
  p.y += boxH + 30;

  // TOP3
  p.sectionTitle('위험순위 TOP 3');
  for (const t of b.top3 || []) {
    roundRectPath(p.ctx, p.pad, p.y, p.contentW, 52, 10);
    p.ctx.fillStyle = t.rank === 1 ? '#fff7ed' : COLORS.soft; p.ctx.fill();
    p.setFont(20, 800, t.rank === 1 ? COLORS.bad : COLORS.warn);
    p.ctx.fillText(`${t.rank}`, p.pad + 16, p.y + 34);
    p.setFont(15, 700, COLORS.ink);
    p.ctx.fillText(t.label, p.pad + 48, p.y + 23);
    p.setFont(13, 400, COLORS.sub);
    p.ctx.fillText(`${t.valueText} — ${t.detail}`, p.pad + 48, p.y + 43);
    p.setFont(18, 800, COLORS.ink); p.ctx.textAlign = 'right';
    p.ctx.fillText(`위험도 ${t.score}`, p.pad + p.contentW - 16, p.y + 33);
    p.ctx.textAlign = 'left';
    p.y += 60;
  }
  p.y += 6;

  // 항목별 상세
  p.sectionTitle('항목별 상세');
  const tcols = [{ w: 340, l: '지표' }, { w: 120, l: '오른발' }, { w: 120, l: '왼발' }, { w: 230, l: '참고 기준' }, { w: 100, l: '오른발 판정' }, { w: 100, l: '왼발 판정' }];
  roundRectPath(p.ctx, p.pad, p.y, p.contentW, 36, 8);
  p.ctx.fillStyle = '#f1f5f9'; p.ctx.fill();
  { let x = p.pad; p.setFont(13, 700, COLORS.primaryDark); for (const c of tcols) { p.ctx.fillText(c.l, x + 8, p.y + 24); x += c.w; } }
  p.y += 36;
  for (const d of b.detailRows || []) {
    let x = p.pad;
    const put = (c, txt, color = COLORS.ink, w = 400) => { p.setFont(13, w, color); p.ctx.fillText(txt, x + 8, p.y + 23); x += c.w; };
    const fv = (v) => (d.decimals === 0 ? String(Math.round(Number(v))) : Number(v).toFixed(d.decimals ?? 1));
    put(tcols[0], `${d.name} (${d.unit})`, COLORS.ink, 500);
    put(tcols[1], fv(d.right), COLORS.ink, 600);
    put(tcols[2], fv(d.left), COLORS.ink, 600);
    put(tcols[3], d.ref, COLORS.sub);
    put(tcols[4], d.rightStatus, statusColor(d.rightStatus), 600);
    put(tcols[5], d.leftStatus, statusColor(d.leftStatus), 600);
    p.y += 32;
    p.ctx.strokeStyle = COLORS.line; p.ctx.lineWidth = 1;
    p.ctx.beginPath(); p.ctx.moveTo(p.pad, p.y); p.ctx.lineTo(p.pad + p.contentW, p.y); p.ctx.stroke();
  }
  p.y += 20;

  // 결과 해석
  p.sectionTitle('결과 해석 (수치 서술)');
  for (const line of b.interpretation || []) p.paragraph('· ' + line, { size: 14, color: COLORS.ink, lineH: 22, gap: 6 });
  p.y += 6;

  // 영향 요인
  p.sectionTitle('영향을 주는 요인');
  const half = Math.ceil((b.factors || []).length / 2);
  const colW = p.contentW / 2 - 14;
  const yStart = p.y;
  let yLeft = yStart; let yRight = yStart;
  (b.factors || []).forEach((f, i) => {
    const isLeft = i < half;
    const x = isLeft ? p.pad : p.pad + colW + 28;
    let y = isLeft ? yLeft : yRight;
    y += 20;
    p.setFont(14, 700, COLORS.primaryDark); p.ctx.fillText(`· ${f.name}`, x, y);
    p.setFont(12.5, 400, COLORS.sub);
    const lines = wrapLines(p.ctx, f.desc, colW - 12);
    lines.forEach((ln) => { y += 17; p.ctx.fillText(ln, x + 10, y); });
    y += 12;
    if (isLeft) yLeft = y; else yRight = y;
  });
  p.y = Math.max(yLeft, yRight) + 12;

  // 면책
  roundRectPath(p.ctx, p.pad, p.y, p.contentW, 76, 10);
  p.ctx.fillStyle = '#fffbeb'; p.ctx.fill(); p.ctx.strokeStyle = '#fde68a'; p.ctx.stroke();
  p.setFont(13, 600, '#78350f');
  const dl = wrapLines(p.ctx, '면책: ' + BALANCE_DISCLAIMER, p.contentW - 32);
  dl.slice(0, 3).forEach((ln, i) => p.ctx.fillText(ln, p.pad + 16, p.y + 26 + i * 19));
  p.y += 96;
  p.paragraph('참고: 위험지수 = 유지 시간 부족(35%) + 좌우(ML) 흔들림(25%) + 전후(AP) 흔들림(20%) + 평균 흔들림 속도(20%)의 0–100점 합산. 유지 <30 · 경계 30–59 · 심각 ≥60. 참고 기준(mm 등)은 일반 성인 문헌의 대략적 범위를 바탕으로 한 앱 내부 참고값이며, 카메라 자세 추정 기반의 근사치입니다.', { size: 12, color: COLORS.sub, lineH: 18 });
  return p.finish();
}

export function canvasToPngBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

/* ───────────────────────── 공유 링크 ───────────────────────── */

export function encodeShare(summary) {
  const bytes = new TextEncoder().encode(JSON.stringify(summary));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeShare(str) {
  try {
    const b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; }
}

export function buildShareLink(summary) {
  const token = encodeShare(summary);
  return `${location.origin}${location.pathname}${location.search}#share=${token}`;
}

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fallthrough */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}
