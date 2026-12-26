// 환자 동작 평가 앱 — 화면 전환·환자 관리·측정 세션·결과지·내보내기

import {
  APP_NAME, APP_VERSION, APP_TAG, SCHEMA_VERSION, MIN_SUPPORTED_SCHEMA, REFERENCE_VERSION,
  MIGRATIONS, APP_RELEASES, STORAGE_MODES, DEFAULT_SETTINGS, MODEL_INFO,
} from './constants.js';
import {
  VIEWS, MOTIONS, CDC_REFERENCE, CDC_CITATION, AAOS_CITATION, buildTasks, countMeasuredItems,
  formatGuide, SIDE_KO, SIDE_EN, listMotionsForView, getCdcReference, cdcAgeBand,
} from './rom-data.js';
import { Store, uid, nowIso } from './store.js';
import { AudioFx } from './audio.js';
import {
  computeRaw, computeAngle, buildBaselineFromFrames, simulatePose, simulateBalancePose, computeCenterOfMass,
  computeContainRect, PoseFilter, createPoseLandmarker, startCamera, stopStream, listVideoInputs,
} from './pose-engine.js';
import {
  drawPoseOverlay, computeOverlayGeometry, resetOverlayTrail, resolveOverlayState, OVERLAY_SPEC, OVERLAY_PALETTE,
} from './overlay.js';
import {
  buildRomRows, summarizeRom, buildBalanceResult, computeFootMetrics, downsampleTrajectory, buildShareSummary,
} from './analysis.js';
import {
  QUALITY_CONFIG, applyCameraRoll, buildSegmentReference, evaluateSegmentQuality, captureCalibration,
  computeZeroPointMetrics, computePostureMetrics, detectCompensation, aggregateCompensations,
  computeSmoothness, formatCalibrationSummary, segmentLengths, sparcGrade,
} from './quality.js';

const fmtNum = (v, d = 1) => (d === 0 ? String(Math.round(Number(v))) : Number(v).toFixed(d));
import * as X from './exporter.js';

/* ───────────────────────── 상태 ───────────────────────── */
const app = {
  store: null, audio: null,
  settings: { ...DEFAULT_SETTINGS },
  patients: [], assessments: [],
  selectedPatientId: null,
  screen: 'home',
  setup: null,       // { type, patientId, views }
  session: null,
  sessionToken: 0,
  result: null,      // { assessment, patient, prev, rows, balance, selectedForRemeasure }
  cameraList: [],
  focusNote: '',
  lastAnnouncement: null,
  lastExport: null,
  lastShareLink: null,
  ready: false,
  calibrations: {},   // v1.4.0 — 환자별 캘리브레이션(롤·체간 영점·분절 기준 길이), meta 'calibrations'에 영구 저장
  calibration: null,
  calibMode: null,    // v1.4.0 — 캘리브레이션 모드/0점 테스트 상태
  qualityScratch: {},
};
window.__app = app;

const viewerState = {
  running: false, rafId: 0, stream: null, landmarker: null, landmarkerModel: null,
  filter: new PoseFilter(), lastVideoTime: -1, fps: 0, lastFrameTick: 0, ms: 0,
  frame: null, vw: 1280, vh: 720, camW: 0, camH: 0, source: 'sim', modelName: '',
  lastSimAt: 0, contentRect: null, overlayStats: { lowVisCount: 0, drawn: 0 }, lowVisCount: 0,
  rotCanvas: null, rotCtx: null, detectInput: 'video', lastDetectAt: 0,
};
app.viewer = viewerState;

const HOLD_MS = 1000;
const AUTO_ADVANCE_MS = 1000;   // 캡처 후 확인 대기(약 1초) 뒤 다음 동작 자동 진행
const ROM_MEDIAN_WINDOW = 5;    // 단일 프레임 스파이크 완화용 최근 프레임 수
const AUTO_COOLDOWN_DEFAULT = 1500;  // 자동 진행 시 안정 대기 게이트 최소 쿨다운(ms)
const GATE_EXTRA_WAIT_MS = 4000;     // 기본 자세 복귀가 확인되지 않으면 이만큼 더 기다린 뒤 시작
const ROM_HOLD_MEDIAN_N = 5;         // 정지(최대) 구간 최근 3~5프레임 중앙값으로 최종 기록
const ROM_EXTREME_TOL = 3;           // 극값 주변 정지 프레임으로 인정하는 각도(°)
const CAMERA_ROTATIONS = [0, 90, 180, 270];
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round1 = (v) => Math.round(v * 10) / 10;
const SEX_KO = { M: '남', F: '여', other: '기타', unspecified: '미입력' };
const REASON_KO = { auto: '자동 백업', manual: '수동', 'pre-migration': '마이그레이션 전', 'pre-import': '복원 전', 'pre-restore': '복원 전' };

/* v1.4.0 — 캘리브레이션 조회·메타 */
function calibrationFor(patientId) {
  return patientId ? (app.calibrations?.[patientId] || null) : null;
}
function activeCalibration(patientId = null) {
  const pid = patientId || app.session?.patientId || app.calibMode?.patientId || app.setup?.patientId
    || app.result?.assessment?.patientId || app.selectedPatientId;
  return calibrationFor(pid);
}
function calibrationMeta(cal) {
  if (!cal || cal.ok === false || cal.cameraRollDeg == null) return { applied: false };
  return {
    applied: true, appliedAt: cal.appliedAt || null, capturedAt: cal.capturedAt || null,
    cameraRollDeg: cal.cameraRollDeg,
    shoulderHorizontalDeg: cal.shoulderHorizontalDeg ?? null, pelvisHorizontalDeg: cal.pelvisHorizontalDeg ?? null,
    trunkZeroDeg: cal.trunkZeroDeg, armHangL: cal.armHangL ?? null, armHangR: cal.armHangR ?? null,
    segments: cal.segments || null, segmentRatios: cal.segmentRatios || null,
    quality: cal.quality || null, frames: cal.frames || null,
  };
}

function emptyPain() { return { present: null, location: '', vas: null, memo: '' }; }

function ageFromBirth(bd) {
  if (!bd) return null;
  const b = new Date(bd + 'T00:00:00');
  if (isNaN(b.getTime())) return null;
  const now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) a -= 1;
  return a;
}

function dateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}

/* ───────────────────────── 토스트 · 모달 ───────────────────────── */
function toast(msg, kind = '', ms = 2800) {
  const root = $('#toastRoot');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

function openModal(html, { wide = false, onMount } = {}) {
  const root = $('#modalRoot');
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  root.appendChild(wrap);
  wrap.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', () => wrap.remove()));
  if (onMount) onMount(wrap);
  return wrap;
}

function closeModal(el) {
  if (!el) { document.querySelector('#modalRoot .modal-backdrop:last-child')?.remove(); return; }
  if (el.classList?.contains('modal-backdrop')) el.remove();
  else el.closest?.('.modal-backdrop')?.remove();
}

function confirmModal({ title, body, confirmLabel = '확인', cancelLabel = '취소', danger = false, onConfirm }) {
  openModal(`<h3>${esc(title)}</h3><div class="modal-body"><p>${body}</p></div>
    <div class="modal-actions"><button type="button" class="btn ghost" data-modal-close>${esc(cancelLabel)}</button>
    <button type="button" class="btn ${danger ? 'danger' : 'primary'}" id="btnModalConfirm">${esc(confirmLabel)}</button></div>`, {
    onMount(wrap) {
      wrap.querySelector('#btnModalConfirm').addEventListener('click', () => { wrap.remove(); onConfirm?.(); });
    },
  });
}

/* ───────────────────────── 부팅 · 데이터 ───────────────────────── */
async function reloadData() {
  app.patients = await app.store.getAllPatients();
  app.assessments = await app.store.getAllAssessments();
}

function renderHeader() {
  const badge = $('#appVersionBadge');
  if (badge) {
    badge.textContent = `v${APP_VERSION} · schema v${SCHEMA_VERSION}`;
    badge.title = `버전 · 업데이트 이력 보기 (현재 v${APP_VERSION})`;
  }
  $('#storageModeChip').textContent = STORAGE_MODES[app.settings.storageMode].label;
}

/* ───────────────────────── 버전 · 업데이트 이력 ───────────────────────── */
function openVersionModal() {
  // 최신 날짜 → 최신 버전 순으로 정렬해 렌더링
  const releases = [...APP_RELEASES].sort((a, b) => {
    const d = String(b.date || '').localeCompare(String(a.date || ''));
    return d !== 0 ? d : String(b.version || '').localeCompare(String(a.version || ''), undefined, { numeric: true });
  });
  const items = releases.map((r) => {
    const current = r.version === APP_VERSION;
    const tag = r.tag
      ? `<span class="release-tag">${esc(r.tag)}</span>`
      : '<span class="release-tag none">태그 없음</span>';
    return `<li class="release-item${current ? ' current' : ''}" data-release-version="${esc(r.version)}">
        <div class="release-top">
          <span class="release-ver">v${esc(r.version)}</span>${tag}${current ? '<span class="release-current">현재 버전</span>' : ''}
          <span class="release-date">${esc(r.date || '-')}</span>
        </div>
        ${r.title ? `<div class="release-title">${esc(r.title)}</div>` : ''}
        <div class="release-note">${esc(r.note || '')}</div>
        ${r.commit ? `<div class="release-commit">커밋 ${esc(r.commit)}</div>` : ''}
      </li>`;
  }).join('');
  openModal(`<div class="version-modal" id="versionModal">
      <h3>버전 · 업데이트 이력</h3>
      <div class="modal-body">
        <div class="ver-hero">
          <div><div class="ver-hero-label">현재 앱 버전</div><div class="ver-hero-value">v${esc(APP_VERSION)} <span>(${esc(APP_TAG)})</span></div></div>
          <div><div class="ver-hero-label">데이터 스키마</div><div class="ver-hero-value">v${SCHEMA_VERSION}</div></div>
          <div><div class="ver-hero-label">참고 기준표</div><div class="ver-hero-value">${esc(REFERENCE_VERSION)}</div></div>
        </div>
        <ol class="release-list">${items}</ol>
        <p class="muted small" style="margin-top:12px">모든 업데이트는 <b>CHANGELOG.md</b>와 이 목록(<b>js/constants.js</b>의 APP_RELEASES)에 함께 누적 기록합니다.</p>
      </div>
      <div class="modal-actions"><button type="button" class="btn primary" data-modal-close>닫기</button></div>
    </div>`, { wide: true });
}

function showScreen(name) {
  app.screen = name;
  document.body.dataset.screen = name;
  $('#screenHome').classList.toggle('hidden', name !== 'home');
  $('#screenSetup').classList.toggle('hidden', name !== 'setup');
  $('#screenResult').classList.toggle('hidden', name !== 'result');
}

function renderHome() {
  renderHeader();
  renderPatientPanel();
  renderDataPanel();
  showScreen('home');
}

/* ───────────────────────── 환자 패널 ───────────────────────── */
function assessmentSummary(a) {
  const patient = app.patients.find((p) => p.id === a.patientId) || null;
  if (a.type === 'rom') {
    const rows = buildRomRows(a, patient, null);
    const s = summarizeRom(rows);
    const views = (a.views || []).map((v) => VIEWS[v]?.nameKo || v).join('→');
    return `${views ? views + ' · ' : ''}총 ${s.total}항목 · 정상 ${s.normal} · 제한 ${s.limited} · 증가 ${s.increased}${s.skipped ? ` · 건너뜀 ${s.skipped}` : ''}`;
  }
  const b = a.balance;
  if (!b) return '결과 없음';
  return `종합 위험지수 ${b.overallIndex}점 (${b.tier}) · 오른발 ${b.right?.index ?? '—'} / 왼발 ${b.left?.index ?? '—'}`;
}

function renderPatientPanel() {
  const q = ($('#patientSearch')?.value || '').trim().toLowerCase();
  const patients = app.patients;
  const filtered = patients.filter((p) => !q || (p.name || '').toLowerCase().includes(q) || (p.employeeId || '').toLowerCase().includes(q));
  const sel = patients.find((p) => p.id === app.selectedPatientId) || null;

  const box = $('#selectedPatientBox');
  if (!sel) {
    box.className = 'selected-patient none';
    box.innerHTML = '평가할 환자를 선택하거나 <b>＋ 새 환자 등록</b>으로 추가하세요. 환자를 선택한 뒤 <b>1번 관절가동범위</b> 또는 <b>2번 균형능력평가</b>를 누릅니다.';
  } else {
    const age = ageFromBirth(sel.birthDate);
    box.className = 'selected-patient';
    box.innerHTML = `<span class="sp-name">${esc(sel.name)}</span>
      <span class="muted">사번 ${esc(sel.employeeId || '-')}</span>
      <span class="muted">생년월일 ${esc(sel.birthDate || '-')}${age != null ? ` (${age}세)` : ''}</span>
      <span class="muted">성별 ${SEX_KO[sel.sex] || '미입력'}</span>
      <span class="chip">선택됨</span>
      <button id="btnUnselectPatient" class="btn ghost small-btn" type="button">선택 해제</button>`;
    $('#btnUnselectPatient').addEventListener('click', () => { app.selectedPatientId = null; renderPatientPanel(); });
  }

  const list = $('#patientList');
  if (!patients.length) {
    list.innerHTML = '<div class="empty-state">등록된 환자가 없습니다. "＋ 새 환자 등록"으로 첫 환자를 등록하세요.</div>';
  } else if (!filtered.length) {
    list.innerHTML = '<div class="empty-state">검색 결과가 없습니다.</div>';
  } else {
    list.innerHTML = filtered.map((p) => {
      const mine = app.assessments.filter((a) => a.patientId === p.id);
      const last = mine[0]?.createdAt;
      const age = ageFromBirth(p.birthDate);
      return `<div class="patient-row ${p.id === app.selectedPatientId ? 'selected' : ''}" data-patient-id="${p.id}" role="button" tabindex="0">
        <span class="pr-name">${esc(p.name)}</span>
        <span class="pr-meta">사번 ${esc(p.employeeId || '-')} · ${esc(p.birthDate || '-')}${age != null ? ` (${age}세)` : ''} · ${SEX_KO[p.sex] || '미입력'}</span>
        <span class="pr-right">
          <span class="pr-meta">평가 ${mine.length}회${last ? ` · 최근 ${dateShort(last)}` : ''}</span>
          <button class="btn ghost small-btn btn-edit-patient" data-edit-id="${p.id}" type="button">수정</button>
          <button class="btn ghost small-btn btn-del-patient" data-del-id="${p.id}" type="button">삭제</button>
        </span></div>`;
    }).join('');
    list.querySelectorAll('.patient-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.btn-edit-patient') || e.target.closest('.btn-del-patient')) return;
        app.selectedPatientId = row.dataset.patientId;
        renderPatientPanel();
      });
    });
    list.querySelectorAll('.btn-edit-patient').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      openPatientModal(app.patients.find((p) => p.id === b.dataset.editId));
    }));
    list.querySelectorAll('.btn-del-patient').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const p = app.patients.find((x) => x.id === b.dataset.delId);
      const n = app.assessments.filter((a) => a.patientId === p.id).length;
      confirmModal({
        title: '환자 삭제', body: `‘${esc(p.name)}’ 환자와 측정 기록 ${n}건을 삭제할까요? 되돌리려면 백업 스냅샷으로 복원해야 합니다.`,
        confirmLabel: '삭제', danger: true,
        onConfirm: async () => {
          await app.store.deletePatient(p.id);
          if (app.selectedPatientId === p.id) app.selectedPatientId = null;
          await app.store.createSnapshot('manual', '환자 삭제 후 자동 보관');
          await reloadData(); renderPatientPanel(); renderDataPanel();
          toast('환자가 삭제되었습니다.', 'ok');
        },
      });
    }));
  }
  renderHistory();
}

function renderHistory() {
  const host = $('#patientHistory');
  const sel = app.patients.find((p) => p.id === app.selectedPatientId);
  if (!sel) { host.innerHTML = ''; return; }
  const list = app.assessments.filter((a) => a.patientId === sel.id);
  host.innerHTML = `<div class="patient-history"><h3>${esc(sel.name)} 님 측정 이력 (${list.length})</h3>${
    list.length ? list.map((a) => `<div class="history-row" data-assess-id="${a.id}">
        <span class="h-date">${X.dateLabel(a.createdAt)}</span>
        <span class="h-type">${a.type === 'rom' ? 'ROM' : '균형'}</span>
        <span class="h-sum">${esc(assessmentSummary(a))}</span>
        <span class="h-actions">
          <button class="btn small-btn" type="button" data-open-assess="${a.id}">결과지 보기</button>
          <button class="btn ghost small-btn" type="button" data-del-assess="${a.id}">삭제</button>
        </span></div>`).join('')
      : '<div class="empty-state">아직 평가 기록이 없습니다. 위의 1번 또는 2번을 눌러 첫 측정을 시작하세요.</div>'
  }</div>`;
  host.querySelectorAll('[data-open-assess]').forEach((b) => b.addEventListener('click', () => openResult(b.dataset.openAssess)));
  host.querySelectorAll('[data-del-assess]').forEach((b) => b.addEventListener('click', () => {
    const a = app.assessments.find((x) => x.id === b.dataset.delAssess);
    confirmModal({
      title: '평가 기록 삭제', body: `${X.dateLabel(a.createdAt)} ${a.type === 'rom' ? '관절가동범위' : '균형능력'} 기록을 삭제할까요?`,
      confirmLabel: '삭제', danger: true,
      onConfirm: async () => {
        await app.store.deleteAssessment(a.id);
        await app.store.createSnapshot('manual', '평가 기록 삭제 후 자동 보관');
        await reloadData(); renderPatientPanel(); renderDataPanel();
        toast('기록이 삭제되었습니다.', 'ok');
      },
    });
  }));
}

/* ── 생년월일: 6/8자리 자동변환 + 년·월·일 롤(발) 선택기 ── */
const DOB_WHEEL_ITEM_H = 40;
function dobLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  return `${Number(m[1])}년 ${m[2]}월 ${m[3]}일`;
}
function validateDobIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return { ok: false, error: '생년월일 형식이 올바르지 않습니다. 예: 790726 또는 1979-07-26' };
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  const thisYear = new Date().getFullYear();
  if (y < 1900 || y > thisYear) return { ok: false, error: `생년월일 연도는 1900년 ~ ${thisYear}년 범위여야 합니다.` };
  const dt = new Date(y, mo - 1, d);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
    return { ok: false, error: '존재하지 않는 날짜입니다. 월·일을 확인해 주세요.' };
  }
  if (dt.getTime() > Date.now()) return { ok: false, error: '미래 날짜는 생년월일로 입력할 수 없습니다.' };
  return { ok: true, iso: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}
/** 6자리(예 790726 → 1979-07-26), 8자리(19790726), YYYY-MM-DD 입력을 받아 검증·변환 */
function parseDobInput(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return { ok: true, iso: '' };
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return validateDobIso(str);
  const digits = str.replace(/\D/g, '');
  if (digits.length === 8) return validateDobIso(`${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`);
  if (digits.length === 6) {
    const yy = Number(digits.slice(0, 2));
    const nowYY = new Date().getFullYear() % 100;
    const year = yy <= nowYY ? 2000 + yy : 1900 + yy;
    return validateDobIso(`${year}-${digits.slice(2, 4)}-${digits.slice(4, 6)}`);
  }
  return { ok: false, error: '생년월일은 6자리(예: 790726) 또는 8자리(예: 19790726), 또는 1979-07-26 형식으로 입력해 주세요.' };
}

/** 년·월·일 롤(휠) 피커 — scroll-snap 드럼 + ▲/▼ 버튼 + 항목 탭 */
function openDobPicker(initialIso, onConfirm) {
  const valid = validateDobIso(initialIso);
  const base = valid.ok && valid.iso ? valid.iso : '1990-01-01';
  const [by, bm, bd] = base.split('-').map(Number);
  const thisYear = new Date().getFullYear();
  const sel = { year: by, month: bm, day: bd };
  const years = []; for (let y = thisYear; y >= 1900; y--) years.push(y);
  const months = Array.from({ length: 12 }, (_, i) => i + 1);
  const daysIn = (y, m) => new Date(y, m, 0).getDate();
  const wrap = document.createElement('div');
  wrap.className = 'dob-sheet-backdrop';
  wrap.id = 'dobPicker';
  wrap.innerHTML = `<div class="dob-sheet" role="dialog" aria-modal="true" aria-label="생년월일 롤 선택">
      <div class="dob-sheet-head"><div><h3>생년월일 선택</h3><span class="dob-sheet-sub">년 · 월 · 일을 위아래로 넘기거나 ▲▼로 고르세요</span></div>
        <button type="button" class="dob-close" id="dobPickerClose" aria-label="닫기">✕</button></div>
      <div class="dob-wheels">
        ${[['year', '년'], ['month', '월'], ['day', '일']].map(([unit, ko]) => `
          <div class="dob-wheel-wrap" data-unit="${unit}">
            <button type="button" class="dob-step" data-unit="${unit}" data-dir="-1" aria-label="${ko} 이전">▲</button>
            <div class="dob-wheel" data-unit="${unit}" role="listbox" aria-label="${ko}" tabindex="0"></div>
            <button type="button" class="dob-step" data-unit="${unit}" data-dir="1" aria-label="${ko} 다음">▼</button>
            <div class="dob-wheel-band" aria-hidden="true"></div>
          </div>`).join('')}
      </div>
      <div class="dob-preview" id="dobPreview"></div>
      <div class="modal-actions"><button type="button" class="btn ghost" id="dobPickerCancel">취소</button>
        <button type="button" class="btn primary" id="dobPickerConfirm">확인</button></div>
    </div>`;
  document.getElementById('modalRoot').appendChild(wrap);
  const wheelEl = (unit) => wrap.querySelector(`.dob-wheel[data-unit="${unit}"]`);
  const itemsFor = (unit) => (unit === 'year' ? years : unit === 'month' ? months : Array.from({ length: daysIn(sel.year, sel.month) }, (_, i) => i + 1));
  const fmtVal = (unit, v) => (unit === 'year' ? `${v}년` : `${String(v).padStart(2, '0')}${unit === 'month' ? '월' : '일'}`);
  const isoNow = () => `${sel.year}-${String(sel.month).padStart(2, '0')}-${String(sel.day).padStart(2, '0')}`;
  const updatePreview = () => { wrap.querySelector('#dobPreview').textContent = dobLabel(isoNow()); };
  let suppress = false;
  const clampDay = () => { const maxD = daysIn(sel.year, sel.month); if (sel.day > maxD) sel.day = maxD; };
  const render = (scrollUnits = []) => {
    for (const unit of ['year', 'month', 'day']) {
      const wheel = wheelEl(unit);
      const vals = itemsFor(unit);
      const prevTop = wheel.scrollTop;
      wheel.innerHTML = vals.map((v) => `<div class="dob-item${v === sel[unit] ? ' sel' : ''}" role="option" data-unit="${unit}" data-value="${v}" aria-selected="${v === sel[unit]}">${fmtVal(unit, v)}</div>`).join('');
      if (scrollUnits.includes(unit)) {
        const idx = Math.max(0, vals.indexOf(sel[unit]));
        suppress = true;
        wheel.scrollTop = idx * DOB_WHEEL_ITEM_H;
        setTimeout(() => { suppress = false; }, 140);
      } else {
        wheel.scrollTop = prevTop;
      }
    }
    updatePreview();
  };
  ['year', 'month', 'day'].forEach((unit) => {
    const wheel = wheelEl(unit);
    let timer = 0;
    wheel.addEventListener('scroll', () => {
      if (suppress) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const vals = itemsFor(unit);
        const idx = Math.max(0, Math.min(vals.length - 1, Math.round(wheel.scrollTop / DOB_WHEEL_ITEM_H)));
        const v = vals[idx];
        if (v !== sel[unit]) {
          sel[unit] = v;
          if (unit !== 'day') clampDay();
          render(unit !== 'day' ? ['day'] : []);
        }
      }, 90);
    });
    wheel.addEventListener('click', (e) => {
      const item = e.target.closest('.dob-item');
      if (!item) return;
      sel[unit] = Number(item.dataset.value);
      if (unit !== 'day') clampDay();
      render(unit === 'day' ? [unit] : [unit, 'day']);
    });
  });
  wrap.querySelectorAll('.dob-step').forEach((b) => b.addEventListener('click', () => {
    const unit = b.dataset.unit; const dir = Number(b.dataset.dir);
    const vals = itemsFor(unit);
    const i = vals.indexOf(sel[unit]);
    sel[unit] = vals[Math.max(0, Math.min(vals.length - 1, i + dir))];
    if (unit !== 'day') clampDay();
    render(unit === 'day' ? [unit] : [unit, 'day']);
  }));
  const close = () => wrap.remove();
  wrap.querySelector('#dobPickerClose').addEventListener('click', close);
  wrap.querySelector('#dobPickerCancel').addEventListener('click', close);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('#dobPickerConfirm').addEventListener('click', () => {
    const iso = isoNow();
    close();
    onConfirm?.(iso);
  });
  render(['year', 'month', 'day']);
  return wrap;
}

function openPatientModal(existing = null) {
  const p = existing || {};
  openModal(`<h3>${existing ? '환자 정보 수정' : '새 환자 등록'}</h3>
    <div class="modal-body">
      <p class="muted small">환자 식별 정보는 이 기기에만 저장되며, 카메라 영상은 저장하지 않습니다.</p>
      <div class="form-grid">
        <label class="form-field">이름 *<input class="input" id="pfName" type="text" value="${esc(p.name || '')}" placeholder="예: 홍길동" autocomplete="off"></label>
        <label class="form-field">사번 *<input class="input" id="pfEmployeeId" type="text" value="${esc(p.employeeId || '')}" placeholder="예: PT-0231" autocomplete="off"></label>
        <label class="form-field full dob-field">생년월일
          <div class="dob-row">
            <input class="input" id="pfBirthDate" type="text" inputmode="numeric" value="${esc(p.birthDate || '')}" placeholder="790726 또는 19790726" autocomplete="off" aria-label="생년월일 6자리 또는 8자리 숫자">
            <button type="button" class="btn small-btn dob-open-btn" id="btnDobPicker">달력/롤 선택</button>
          </div>
          <span class="dob-pretty" id="pfDobPretty">${p.birthDate ? dobLabel(p.birthDate) : '6자리 숫자(예: 790726) 입력 시 1979년 07월 26일로 자동 변환'}</span>
          <span class="form-error" id="pfDobError"></span>
        </label>
        <label class="form-field">성별
          <select class="input" id="pfSex">
            <option value="M" ${p.sex === 'M' ? 'selected' : ''}>남</option>
            <option value="F" ${p.sex === 'F' ? 'selected' : ''}>여</option>
            <option value="other" ${p.sex === 'other' ? 'selected' : ''}>기타</option>
            <option value="unspecified" ${!p.sex || p.sex === 'unspecified' ? 'selected' : ''}>미입력</option>
          </select></label>
      </div>
      <div class="form-error" id="pfError"></div>
    </div>
    <div class="modal-actions"><button type="button" class="btn ghost" data-modal-close>취소</button>
    <button type="button" class="btn primary" id="btnSavePatient">저장</button></div>`, {
    onMount(wrap) {
      const dobInput = wrap.querySelector('#pfBirthDate');
      const dobPretty = wrap.querySelector('#pfDobPretty');
      const dobErr = wrap.querySelector('#pfDobError');
      const showPretty = (iso) => { dobPretty.textContent = iso ? dobLabel(iso) : '6자리 숫자(예: 790726) 입력 시 1979년 07월 26일로 자동 변환'; };
      const commitDob = () => {
        const r = parseDobInput(dobInput.value);
        if (!r.ok) { dobErr.textContent = r.error; return false; }
        dobErr.textContent = '';
        if (r.iso) dobInput.value = r.iso;
        showPretty(r.iso);
        return true;
      };
      dobInput.addEventListener('blur', () => { commitDob(); });
      dobInput.addEventListener('change', () => { commitDob(); });
      dobInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commitDob(); } });
      dobInput.addEventListener('input', () => {
        const v = dobInput.value.trim();
        if (/^\d{6}$/.test(v) || /^\d{8}$/.test(v) || /^\d{4}-\d{2}-\d{2}$/.test(v)) commitDob();
        else if (!v) { dobErr.textContent = ''; showPretty(''); }
      });
      wrap.querySelector('#btnDobPicker').addEventListener('click', () => {
        const cur = parseDobInput(dobInput.value);
        openDobPicker(cur.ok ? cur.iso : '', (iso) => { dobErr.textContent = ''; dobInput.value = iso; showPretty(iso); });
      });
      wrap.querySelector('#btnSavePatient').addEventListener('click', async () => {
        const name = wrap.querySelector('#pfName').value.trim();
        const employeeId = wrap.querySelector('#pfEmployeeId').value.trim();
        const err = wrap.querySelector('#pfError');
        if (!name) { err.textContent = '이름을 입력해 주세요.'; return; }
        if (!employeeId) { err.textContent = '사번을 입력해 주세요.'; return; }
        const dobRes = parseDobInput(dobInput.value);
        if (!dobRes.ok) { err.textContent = dobRes.error; return; }
        const dup = app.patients.find((x) => x.employeeId === employeeId && x.id !== p.id);
        if (dup) { err.textContent = `같은 사번(${employeeId})의 환자가 이미 있습니다: ${dup.name}`; return; }
        const saved = await app.store.savePatient({
          ...(existing || {}),
          name, employeeId,
          birthDate: dobRes.iso,
          sex: wrap.querySelector('#pfSex').value,
        });
        wrap.remove();
        app.selectedPatientId = saved.id;
        await reloadData(); renderPatientPanel(); renderDataPanel();
        toast(existing ? '환자 정보가 수정되었습니다.' : '환자가 등록되었습니다.', 'ok');
      });
    },
  });
}

/* ───────────────────────── 데이터 패널 ───────────────────────── */
async function renderDataPanel() {
  const snaps = await app.store.listSnapshots();
  const log = app.store.migrationLog || [];
  const body = $('#dataPanelBody');
  const kind = app.store.storageKind === 'indexeddb' ? 'IndexedDB' : 'localStorage(폴백)';
  body.innerHTML = `<div class="data-grid">
    <div class="data-card">
      <h4>저장 상태</h4>
      <div class="small">저장 엔진: <b>${kind}</b> · 스키마 <b>v${SCHEMA_VERSION}</b> · 앱 <b>v${APP_VERSION}</b> (${APP_TAG})</div>
      <div class="small">환자 <b>${app.patients.length}</b>명 · 평가 <b>${app.assessments.length}</b>건 · 스냅샷 <b>${snaps.length}</b>개</div>
      <div class="btn-row">
        <button class="btn small-btn" id="btnManualSnapshot" type="button">지금 스냅샷 만들기</button>
        <button class="btn small-btn" id="btnExportAllCsv" type="button">전체 기록 CSV</button>
        <button class="btn small-btn" id="btnVersionHistory" type="button">버전 이력</button>
      </div>
      <div class="mig-log">비파괴 마이그레이션 기록: ${log.length ? log.map((l) => `v${l.from}→v${l.to} ${esc(l.name)}`).join(' / ') : '없음 (초기 설치 v' + SCHEMA_VERSION + ')'}<br>롤백: 이전 앱 버전은 README의 Git 태그 절차로 되돌릴 수 있고, 데이터는 schemaVersion 마이그레이션 또는 JSON 백업 복원으로 유지됩니다.</div>
    </div>
    <div class="data-card">
      <h4>JSON 전체 백업 / 복원</h4>
      <div class="small muted">환자·측정 이력·설정 전체를 하나의 JSON 파일로 저장합니다. 구버전 백업(schemaVersion 1·2)도 복원 시 자동으로 마이그레이션됩니다.</div>
      <div class="btn-row">
        <button class="btn primary small-btn" id="btnBackupJson" type="button">JSON 백업 다운로드</button>
        <button class="btn small-btn" id="btnRestoreJson" type="button">JSON 복원</button>
        <input type="file" id="inputRestoreJson" accept=".json,application/json" class="hidden">
      </div>
    </div>
    <div class="data-card">
      <h4>저장 모드</h4>
      <div class="mode-toggle" id="storageModeToggle">
        <button type="button" data-mode="owner" class="${app.settings.storageMode === 'owner' ? 'active' : ''}">본인용</button>
        <button type="button" data-mode="share" class="${app.settings.storageMode === 'share' ? 'active' : ''}">공유용</button>
      </div>
      <div class="small muted" style="margin-top:6px">${esc(STORAGE_MODES[app.settings.storageMode].detail)}</div>
    </div>
    <div class="data-card">
      <h4>자동 백업 스냅샷 (${snaps.length})</h4>
      <div class="snap-list" id="snapshotList">${snaps.length ? snaps.slice(0, 8).map((s) => `<div class="snap-row"><span>${X.dateLabel(s.createdAt)}</span><span class="muted">${REASON_KO[s.reason] || s.reason} · ${s.counts.patients}명/${s.counts.assessments}건 · v${s.schemaVersion}</span><button class="btn small-btn" type="button" data-restore-snap="${s.id}">복원</button></div>`).join('') : '<span class="muted small">스냅샷이 없습니다.</span>'}</div>
    </div>
  </div>`;

  $('#btnManualSnapshot').addEventListener('click', async () => {
    await app.store.createSnapshot('manual', '수동 스냅샷');
    await renderDataPanel();
    toast('스냅샷을 만들었습니다.', 'ok');
  });
  $('#btnExportAllCsv').addEventListener('click', exportAllCsv);
  $('#btnVersionHistory')?.addEventListener('click', openVersionModal);
  $('#btnBackupJson').addEventListener('click', exportJsonBackup);
  $('#btnRestoreJson').addEventListener('click', () => $('#inputRestoreJson').click());
  $('#inputRestoreJson').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) await handleRestoreFile(f);
  });
  $$('#storageModeToggle button').forEach((b) => b.addEventListener('click', async () => {
    app.settings = await app.store.setSetting('storageMode', b.dataset.mode);
    renderHeader(); renderDataPanel();
    toast(`저장 모드: ${STORAGE_MODES[b.dataset.mode].label}`, 'ok');
  }));
  body.querySelectorAll('[data-restore-snap]').forEach((b) => b.addEventListener('click', () => {
    const snap = snaps.find((s) => s.id === b.dataset.restoreSnap);
    confirmModal({
      title: '스냅샷으로 복원', body: `${X.dateLabel(snap.createdAt)} 스냅샷(${snap.counts.patients}명 / ${snap.counts.assessments}건)으로 현재 데이터를 되돌릴까요? 복원 전 현재 상태는 자동 스냅샷으로 먼저 보관됩니다.`,
      confirmLabel: '복원',
      onConfirm: async () => {
        try {
          const res = await app.store.restoreSnapshot(snap.id);
          await reloadData(); renderHome();
          toast(`스냅샷 복원 완료 (v${res.fromVersion}→v${res.applied.length ? SCHEMA_VERSION : res.fromVersion})`, 'ok', 3400);
        } catch (e) { toast('복원 실패: ' + e.message, 'err', 4000); }
      },
    });
  }));
}

async function exportJsonBackup() {
  const bundle = await app.store.exportBundle();
  const fn = `환자동작평가_백업_v${APP_VERSION}_${X.stamp()}.json`;
  const text = JSON.stringify(bundle, null, 2);
  X.downloadText(fn, text, 'application/json');
  app.lastExport = { type: 'json', filename: fn, at: Date.now(), bytes: new Blob([text]).size };
  showExportDone('JSON 전체 백업', fn, new Blob([text]).size);
}

function buildAllCsv() {
  const cols = ['기록ID', '평가일시', '환자명', '사번', '생년월일', '성별', '평가유형', '구분', '항목', '좌우', '측정값', '단위', '정상 하한', '정상 상한', '정상 상한 대비 차이', '상태', '부족률(%)', 'CDC 참고치(°)', '좌우 차이(°)', '이전 대비 변화(°)', '통증 유무', '통증 부위', 'VAS', '메모'];
  const rows = [cols];
  const painLabel = (a) => (a.pain?.present === true ? '있음' : a.pain?.present === false ? '없음' : '미기록');
  for (const a of app.assessments) {
    const p = app.patients.find((x) => x.id === a.patientId) || {};
    if (a.type === 'rom') {
      const prev = findPreviousAssessment(a);
      for (const r of buildRomRows(a, p, prev)) {
        rows.push([a.id, X.dateLabel(a.createdAt), p.name || '', p.employeeId || '', p.birthDate || '', SEX_KO[p.sex] || '미입력', '관절가동범위(ROM)', VIEWS[r.view]?.nameKo || r.view, r.nameKo, r.side ? SIDE_KO[r.side] : '—', r.skipped ? '' : r.value, '°', r.aaosMin, r.aaosMax, r.diff ?? '', r.status, r.deficitPct ?? '', r.cdcAvg ?? '', r.sideDiff ?? '', r.prevDiff ?? '', painLabel(a), a.pain?.location || '', a.pain?.vas ?? '', a.pain?.memo || '']);
      }
    } else if (a.type === 'balance' && a.balance) {
      for (const [ko, f] of [['오른발', a.balance.right], ['왼발', a.balance.left]]) {
        rows.push([a.id, X.dateLabel(a.createdAt), p.name || '', p.employeeId || '', p.birthDate || '', SEX_KO[p.sex] || '미입력', '균형능력평가', ko, '밸런스 위험지수', '—', f.index, '점', '', '', '', f.tier, '', '', '', '', painLabel(a), a.pain?.location || '', a.pain?.vas ?? '', a.pain?.memo || '']);
      }
    }
  }
  return rows;
}

function exportAllCsv() {
  const rows = buildAllCsv();
  const fn = `환자동작평가_전체기록_${X.stamp()}.csv`;
  const csv = X.toCsv(rows);
  X.downloadText(fn, csv, 'text/csv;charset=utf-8');
  app.lastExport = { type: 'csv-all', filename: fn, at: Date.now(), bytes: new Blob([csv]).size, bom: csv.charCodeAt(0) === 0xFEFF };
  showExportDone('전체 기록 CSV (UTF-8 BOM)', fn, new Blob([csv]).size);
}

function showExportDone(kind, filename, size) {
  openModal(`<h3>내보내기 완료 — ${esc(kind)}</h3>
    <div class="modal-body">
      <div class="info-box">저장 위치: <b>브라우저 기본 다운로드 폴더</b> (PC·휴대폰의 ‘다운로드’ 폴더)<br>파일명: <b id="exportFilename">${esc(filename)}</b>${size ? `<br>크기: ${Math.max(1, Math.round(size / 1024))} KB` : ''}</div>
      <p class="muted small" style="margin-top:8px">파일이 보이지 않으면 브라우저의 다운로드 목록(오른쪽 위 ↓ 또는 공유 시트)을 확인해 주세요.</p>
    </div>
    <div class="modal-actions"><button type="button" class="btn primary" data-modal-close>확인</button></div>`);
}

async function handleRestoreFile(file) {
  try {
    const text = await file.text();
    const bundle = JSON.parse(text);
    const fromV = Number(bundle.schemaVersion);
    if (!Number.isFinite(fromV) || fromV < MIN_SUPPORTED_SCHEMA || fromV > SCHEMA_VERSION) {
      throw new Error(`지원하지 않는 스키마 버전입니다: ${bundle.schemaVersion ?? '없음'} (지원 v${MIN_SUPPORTED_SCHEMA}~v${SCHEMA_VERSION})`);
    }
    openModal(`<h3>JSON 백업 복원</h3><div class="modal-body">
      <div class="info-box">파일: <b>${esc(file.name)}</b><br>스키마 v${fromV}${fromV < SCHEMA_VERSION ? ` → v${SCHEMA_VERSION} 자동 마이그레이션` : ''} · 앱 v${esc(bundle.appVersion || '-')}<br>환자 <b>${bundle.patients?.length || 0}명</b> · 평가 <b>${bundle.assessments?.length || 0}건</b> · 내보낸 시각 ${esc(bundle.exportedAt || '-')}</div>
      <p class="muted small">복원 전에 현재 데이터를 자동 스냅샷으로 먼저 보관합니다. ‘병합 복원’은 같은 ID를 더 최신 updatedAt 기준으로 갱신합니다.</p></div>
      <div class="modal-actions"><button type="button" class="btn ghost" data-modal-close>취소</button>
      <button type="button" class="btn" id="btnImportMerge">병합 복원</button>
      <button type="button" class="btn primary" id="btnImportReplace">전체 교체</button></div>`, {
      onMount(wrap) {
        const doImport = async (mode) => {
          try {
            const res = await app.store.importBundle(bundle, { mode });
            wrap.remove();
            await reloadData(); renderHome();
            openModal(`<h3>복원 완료</h3><div class="modal-body"><div class="info-box">${mode === 'replace' ? '전체 교체' : '병합'} 복원 완료<br>추가 <b>${res.added}</b>건 · 갱신 <b>${res.updated}</b>건${res.migratedFrom ? `<br>마이그레이션: v${res.migratedFrom} → v${res.toVersion} (${res.applied.map((a) => esc(a.name)).join(', ')})` : ''}</div></div>
              <div class="modal-actions"><button type="button" class="btn primary" data-modal-close>확인</button></div>`);
          } catch (e) { toast('복원 실패: ' + e.message, 'err', 4000); }
        };
        wrap.querySelector('#btnImportMerge').addEventListener('click', () => doImport('merge'));
        wrap.querySelector('#btnImportReplace').addEventListener('click', () => doImport('replace'));
      },
    });
  } catch (e) {
    toast('백업 파일을 읽을 수 없습니다: ' + e.message, 'err', 4200);
  }
}

/* ───────────────────────── 설정 ───────────────────────── */
function settingsHtml(prefix) {
  const s = app.settings;
  return `
    <div class="set-group"><span>모델 선택 (MediaPipe Pose Landmarker)</span>
      <div class="radio-inline">
        <label><input type="radio" name="${prefix}model" data-setting="model" value="heavy" ${s.model === 'heavy' ? 'checked' : ''}> Heavy (정밀 · 기본)</label>
        <label><input type="radio" name="${prefix}model" data-setting="model" value="full" ${s.model === 'full' ? 'checked' : ''}> Full (경량 · 느린 기기)</label>
      </div>
      <div class="set-note">${esc(MODEL_INFO[s.model].note)}</div>
    </div>
    <div class="set-group"><span>카메라</span>
      <select data-setting="cameraId" id="${prefix}cameraSelect"><option value="">기본 카메라</option>${(app.cameraList || []).map((c) => `<option value="${esc(c.deviceId)}" ${s.cameraId === c.deviceId ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
      <div class="focus-note">${esc(app.focusNote || '초점 고정: 카메라 시작 시 자동으로 focusMode: manual 적용을 시도합니다. 미지원 기기는 안내가 표시됩니다.')}</div>
    </div>
    <div class="set-row"><label class="set-label">카메라 회전 보정</label>
      <select data-setting="cameraRotation" id="${prefix}cameraRotation">
        ${CAMERA_ROTATIONS.map((r) => `<option value="${r}" ${Number(s.cameraRotation) === r ? 'selected' : ''}>${r}°${r === 0 ? ' (정방향)' : ''}</option>`).join('')}
      </select></div>
    <div class="set-note">세로로(90° 틀어져) 설치된 USB 카메라(예: 모티피지오)는 <b>90° 또는 270°</b>로 회전하면 화면·자세 인식이 함께 보정됩니다. 측정 화면 상단의 <b>↻</b> 버튼으로 90°씩 바꿀 수 있습니다.</div>
    <div class="set-row"><label class="set-label">좌우 반전</label><input type="checkbox" data-setting="mirror" ${s.mirror ? 'checked' : ''}></div>
    <div class="set-row"><label class="set-label">상세 오버레이 (움직임선·기준축·각도 호·궤적·각도 배지)</label><input type="checkbox" data-setting="overlayDetail" ${s.overlayDetail !== false ? 'checked' : ''}></div>
    <div class="set-row"><label class="set-label">관절명 라벨 표시 (어깨·팔꿈치·무릎 등)</label><input type="checkbox" data-setting="overlayJointLabels" ${s.overlayJointLabels !== false ? 'checked' : ''}></div>
    <div class="set-row"><label class="set-label">음성 안내 (한국어 TTS)</label><input type="checkbox" data-setting="voice" ${s.voice ? 'checked' : ''}></div>
    <div class="set-row"><label class="set-label">시뮬레이션(데모) 모드</label><input type="checkbox" data-setting="simulation" ${s.simulation ? 'checked' : ''}></div>
    <div class="set-row"><label class="set-label">캡처 후 다음 동작 자동 측정 시작</label><input type="checkbox" data-setting="autoAdvanceMeasure" ${s.autoAdvanceMeasure ? 'checked' : ''}></div>
    <div class="set-row"><label class="set-label">저장 모드</label>
      <select data-setting="storageMode"><option value="owner" ${s.storageMode === 'owner' ? 'selected' : ''}>본인용 (IndexedDB + 스냅샷)</option><option value="share" ${s.storageMode === 'share' ? 'selected' : ''}>공유용 (이 기기 브라우저에만)</option></select></div>
    <div class="set-note">블루투스 리모컨 / 키보드 셔터: PC(키보드)·안드로이드에서는 측정 화면에서 <b>Enter · Space</b>(키보드형 블루투스 리모컨 포함)로 ‘시작’을 누를 수 있습니다. iPhone Safari는 OS 제약으로 볼륨 셔터 리모컨을 지원하지 않습니다.</div>
    <div class="set-note">신뢰도(visibility) &lt; ${s.visibilityThreshold} 관절점은 빨간 빈 점으로 표시하고 각도 계산에서 제외 · 좌표 스무딩 One Euro Filter · 3D 월드 랜드마크 각도 계산 · 영상은 저장하지 않습니다.</div>
    <div class="set-note">v1.5.0 오버레이: 굵은 강조선=현재 측정 관절 체인 · 점선=기준축 · 반투명 부채꼴=각도 호 · 미니 궤적=활성 관절의 최근 움직임(약 1초) · 색=측정 상태(파랑=대기·측정 중, 초록=최대 유지·기록, 주황=품질 주의, 빨강=신뢰도 낮음).</div>`;
}

async function setSetting(key, val) {
  app.settings = await app.store.setSetting(key, val);
  if (key === 'simulation' && $('#setupSimToggle')) $('#setupSimToggle').checked = !!val;
  if (key === 'demoSpeed' && $('#setupDemoSpeed')) $('#setupDemoSpeed').value = String(val);
}

function bindSettings(container) {
  if (!container || container.__bound) return;
  container.__bound = true;
  container.addEventListener('change', async (e) => {
    const el = e.target.closest('[data-setting]');
    if (!el) return;
    const key = el.dataset.setting;
    const val = el.type === 'checkbox' ? el.checked : (key === 'cameraRotation' ? normalizeCameraRotation(el.value) : el.value);
    await setSetting(key, val);
    container.querySelectorAll(`[data-setting="${key}"]`).forEach((x) => {
      if (x === el) return;
      if (x.type === 'checkbox') x.checked = !!val;
      else if (x.type === 'radio') x.checked = (x.value === String(val));
      else x.value = val;
    });
    if (key === 'model') {
      const note = container.querySelector('.set-note');
      if (note) note.textContent = MODEL_INFO[app.settings.model].note;
      $('#hudModel').textContent = viewerState.source === 'sim' ? `${MODEL_INFO[app.settings.model].name} (시뮬레이션)` : MODEL_INFO[app.settings.model].name;
    }
    if (key === 'voice') app.audio.setVoice(!!val);
    if (key === 'storageMode') { renderHeader(); if (app.screen === 'home') renderDataPanel(); }
    if (key === 'cameraRotation') applyCameraRotation(val);
    if ((key === 'model' || key === 'cameraId') && viewerState.running && viewerState.source === 'camera') {
      await restartViewerSource();
    }
  });
}

async function openSettingsModal() {
  try { app.cameraList = await listVideoInputs(); } catch { app.cameraList = []; }
  openModal(`<h3>설정</h3>
    <div class="modal-body">
      <div class="settings-body settings-light" id="settingsModalBody">${settingsHtml('sm_')}</div>
      <div class="info-box">앱 버전 v${APP_VERSION} (${APP_TAG}) · 스키마 v${SCHEMA_VERSION} · 저장 엔진 ${app.store.storageKind} · 저장 모드 ${esc(STORAGE_MODES[app.settings.storageMode].label)} · 기준표 ${REFERENCE_VERSION}</div>
    </div>
    <div class="modal-actions"><button type="button" class="btn primary" data-modal-close>닫기</button></div>`, {
    wide: true,
    onMount(wrap) { bindSettings(wrap.querySelector('#settingsModalBody')); },
  });
}

/* ───────────────────────── 준비 화면 ───────────────────────── */
function startSetup(type) {
  const patient = app.patients.find((p) => p.id === app.selectedPatientId);
  if (!patient) {
    toast('먼저 환자를 선택하거나 새로 등록해 주세요.', 'warn', 3000);
    $('#patientPanel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  app.setup = { type, patientId: patient.id, views: type === 'rom' ? ['front'] : ['front'] };
  renderSetup();
  showScreen('setup');
  window.scrollTo({ top: 0 });
}

function viewModeOf(views) {
  if (views.length === 2) return 'both';
  return views[0];
}

function renderSetup() {
  const s = app.setup;
  const patient = app.patients.find((p) => p.id === s.patientId);
  $('#setupTitle').textContent = s.type === 'rom' ? '1번 관절가동범위 — 측정 준비' : '2번 균형능력평가 — 측정 준비';
  $('#setupPatientName').textContent = `환자: ${patient.name} (사번 ${patient.employeeId})${patient.birthDate ? ` · ${patient.birthDate}` : ''}`;
  const opts = $('#setupOptions');
  if (s.type === 'rom') {
    const vm = viewModeOf(s.views);
    opts.innerHTML = `<div class="radio-cards" id="viewRadios">
        <label class="radio-card"><input type="radio" name="romView" value="front" ${vm === 'front' ? 'checked' : ''}><div><b>앞모습 (${countMeasuredItems(['front'])}개 측정값)</b><span class="desc">팔꿈치 운반각, 어깨 외전·내전, 어깨 내·외회전, 전완 회내·회외, 고관절 외·내전, 체간 측굴 — 좌우 분리</span></div></label>
        <label class="radio-card"><input type="radio" name="romView" value="side" ${vm === 'side' ? 'checked' : ''}><div><b>옆모습 (${countMeasuredItems(['side'])}개 측정값)</b><span class="desc">어깨 굴곡·신전, 팔꿈치 굴곡·신전, 고관절 굴곡·신전, 무릎 굴곡·신전, 발목 배측·족저굴곡, 체간 굴곡·신전, 경추 굴곡·신전 — 좌우 분리</span></div></label>
        <label class="radio-card"><input type="radio" name="romView" value="both" ${vm === 'both' ? 'checked' : ''}><div><b>앞모습 → 옆모습 전체 (${countMeasuredItems(['front', 'side'])}개 측정값)</b><span class="desc">앞모습을 마친 뒤 옆모습으로 이어서 진행합니다. (기준 자세 등록 2회)</span></div></label>
      </div>
      <div class="order-preview" id="orderPreview"></div>`;
    $$('input[name=romView]', opts).forEach((r) => r.addEventListener('change', () => {
      s.views = r.value === 'both' ? ['front', 'side'] : [r.value];
      updateOrderPreview();
    }));
    updateOrderPreview();
  } else {
    opts.innerHTML = `<ul class="check-list" style="margin-bottom:10px">
        <li>오른발 외발서기 — 10초 (3·2·1 카운트다운 후 시작)</li>
        <li>왼발 외발서기 — 10초</li>
        <li>무게중심(CoM) 앞뒤·좌우 움직임(mm) · 유지 시간 · 흔들림 속도 기록</li>
        <li>밸런스 위험지수(유지·경계·심각) · 위험순위 TOP3 · 좌우 비교 그래프 결과지</li>
      </ul>
      <p class="muted small">발을 바닥에서 떼고 한 발로 서서 유지합니다. 반대쪽 발이 바닥에 닿으면 그 시점까지의 시간으로 기록합니다. 측정 중에는 화면·음성으로 남은 시간을 안내합니다.</p>`;
  }
  $('#setupChecklist').innerHTML = [
    '카메라 1대 — 골반 높이에 설치',
    '머리부터 발끝까지 전신이 들어오는 거리 (약 2~3 m)',
    '바닥에 발 위치 표시 금지 — 자연스러운 서기 자세',
    '밝은 조명 · 카메라가 흔들리지 않게 고정',
    '화면에는 환자 한 명만 서 있게',
  ].map((t) => `<li>${t}</li>`).join('');
  $('#setupFocusNote').textContent = '초점 고정: 실제 카메라 모드에서 시작 시 focusMode: manual 적용을 자동 시도하고, 지원하지 않는 기기는 화면에 안내를 표시합니다.';
  $('#setupSimToggle').checked = !!app.settings.simulation;
  $('#setupDemoSpeed').value = String(app.settings.demoSpeed || 1);
  renderSetupCalibSummary();
}

function updateOrderPreview() {
  const host = $('#orderPreview');
  if (!host) return;
  const views = app.setup.views;
  let html = '';
  for (const v of views) {
    const motions = listMotionsForView(v);
    html += `<div class="op-view">${VIEWS[v].nameKo} — ${VIEWS[v].setupHint}</div>`;
    let idx = 1;
    html += `<div><span class="op-item">준비 자세</span>`;
    for (const m of motions) {
      if (m.bilateral) html += `<span class="op-item">${idx++}. ${esc(m.nameKo)} (왼쪽→오른쪽)</span>`;
      else html += `<span class="op-item">${idx++}. ${esc(m.nameKo)}</span>`;
    }
    html += '</div>';
  }
  host.innerHTML = html;
}

/* ════════════════════════ 뷰어 (소스 · 루프 · 오버레이) ════════════════════════ */

function setViewerMini(mini) {
  const v = $('#viewer');
  const btn = $('#btnViewerSize');
  v.classList.toggle('full', !mini);
  v.classList.toggle('mini', mini);
  btn.setAttribute('aria-label', mini ? '뷰어 전체화면' : '뷰어 최소화');
  btn.textContent = mini ? '▴ 전체화면' : '▾ 최소화';
  if (mini) $('#settingsOverlay').classList.add('hidden');
  app.viewerMini = mini;
  requestAnimationFrame(() => drawViewer());
}

function closeAssessScreen() {
  $('#assessScreen').classList.add('hidden');
  $('#settingsOverlay').classList.add('hidden');
  setViewerMini(false);
  hideCountdown(); hideRecordedToast();
}

function stopViewerLoop() {
  viewerState.running = false;
  if (viewerState.rafId) cancelAnimationFrame(viewerState.rafId);
  viewerState.rafId = 0;
  clearTimeout(app._autoStartTimer);
  clearTimeout(app._autoArmTimer);
  clearTimeout(app._advanceTimer);
  stopStream(viewerState.stream); viewerState.stream = null;
  const v = $('#video');
  try { v.srcObject = null; } catch { /* noop */ }
  v.classList.remove('mirror', 'offscreen');
  $('#videoCanvas')?.classList.add('hidden');
}

function setHudSim(sim) {
  $('#hudSimBadge').classList.toggle('hidden', !sim);
}

function updateFocusNote(text) {
  app.focusNote = text;
  const el = $('#viewerSettingsBody .focus-note');
  if (el) el.textContent = text;
}

function showCameraFailure(msg) {
  const token = app.sessionToken;
  openModal(`<h3>카메라를 시작할 수 없습니다</h3>
    <div class="modal-body"><p>${esc(msg)}</p>
      <p class="muted small">카메라가 없는 환경에서는 <b>시뮬레이션(데모) 모드</b>로 전환해 동일한 측정 흐름·결과지·내보내기를 그대로 확인할 수 있습니다.</p></div>
    <div class="modal-actions">
      <button type="button" class="btn ghost" id="btnCamFailAbort">측정 중단</button>
      <button type="button" class="btn primary" id="btnCamFailSim">시뮬레이션 모드로 계속</button>
    </div>`, {
    onMount(wrap) {
      wrap.querySelector('#btnCamFailAbort').addEventListener('click', () => { wrap.remove(); abortAssessment(true); });
      wrap.querySelector('#btnCamFailSim').addEventListener('click', async () => {
        wrap.remove();
        await setSetting('simulation', true);
        if (app.sessionToken !== token || !app.session) return;
        await startViewerSource(token);
        if (app.sessionToken === token && viewerState.running) beginSessionIfReady();
      });
    },
  });
}

/* ── 카메라 회전 보정 (0°/90°/180°/270°) ── */
function normalizeCameraRotation(v) {
  const n = Math.round(Number(v) / 90) * 90;
  const norm = ((n % 360) + 360) % 360;
  return CAMERA_ROTATIONS.includes(norm) ? norm : 0;
}
function currentCameraRotation() { return normalizeCameraRotation(app.settings.cameraRotation); }
function cameraDimsForRotation() {
  const rot = currentCameraRotation();
  const w = viewerState.camW || viewerState.vw || 1280;
  const h = viewerState.camH || viewerState.vh || 720;
  return (rot === 90 || rot === 270) ? { w: h, h: w } : { w, h };
}
function syncRotationUI() {
  const rot = currentCameraRotation();
  const btn = $('#btnQuickRotate');
  if (btn) {
    btn.textContent = `↻ ${rot}°`;
    btn.classList.toggle('active', rot !== 0);
    btn.title = `카메라 회전 보정 ${rot}° — 누르면 90°씩 돌립니다`;
  }
  $$('[data-setting="cameraRotation"]').forEach((sel) => { if (sel.tagName === 'SELECT') sel.value = String(rot); });
}
/** 회전 설정 반영 — 좌표계·표시 크기 갱신 + 스무딩 필터 초기화 */
function applyCameraRotation(deg) {
  const rot = normalizeCameraRotation(deg);
  const d = cameraDimsForRotation();
  viewerState.vw = d.w; viewerState.vh = d.h;
  viewerState.filter.reset();
  viewerState.lastVideoTime = -1;
  syncRotationUI();
  return rot;
}
async function setCameraRotation(deg, { silent = false } = {}) {
  const rot = normalizeCameraRotation(deg);
  // 연속 클릭 시에도 바로 다음 각도가 계산되도록 메모리 상태를 먼저 갱신한 뒤 저장한다
  app.settings = { ...app.settings, cameraRotation: rot };
  applyCameraRotation(rot);
  app.settings = await app.store.setSetting('cameraRotation', rot);
  if (!silent) toast(`카메라 회전 보정 ${rot}°`, '', 1400);
  return rot;
}
async function cycleCameraRotation() {
  const next = (currentCameraRotation() + 90) % 360;
  return setCameraRotation(next);
}

/** 회전된 프레임을 오프스크린 캔버스에 그려 MediaPipe detectForVideo 입력으로 돌려준다 (90°/270°는 가로·세로 교환) */
function drawRotatedSourceFrame(video) {
  const rot = currentCameraRotation();
  const sw = video.videoWidth || viewerState.camW || 1280;
  const sh = video.videoHeight || viewerState.camH || 720;
  const swap = rot === 90 || rot === 270;
  const dw = swap ? sh : sw;
  const dh = swap ? sw : sh;
  if (!viewerState.rotCanvas) {
    viewerState.rotCanvas = document.createElement('canvas');
    viewerState.rotCanvas.id = 'rotateCanvas';
    viewerState.rotCanvas.className = 'offscreen-rotate';
    viewerState.rotCanvas.setAttribute('aria-hidden', 'true');
    viewerState.rotCtx = viewerState.rotCanvas.getContext('2d');
  }
  const c = viewerState.rotCanvas;
  if (c.width !== dw || c.height !== dh) { c.width = dw; c.height = dh; }
  const ctx = viewerState.rotCtx;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, dw, dh);
  if (rot === 90) { ctx.translate(dw, 0); ctx.rotate(Math.PI / 2); }
  else if (rot === 180) { ctx.translate(dw, dh); ctx.rotate(Math.PI); }
  else if (rot === 270) { ctx.translate(0, dh); ctx.rotate(-Math.PI / 2); }
  if (ctx.imageSmoothingEnabled) ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, 0, 0, sw, sh);
  ctx.restore();
  return c;
}

async function startViewerSource(token) {
  stopViewerLoop();
  const sim = !!app.settings.simulation;
  viewerState.source = sim ? 'sim' : 'camera';
  viewerState.filter.reset();
  viewerState.frame = null;
  viewerState.fps = 0; viewerState.ms = 0; viewerState.lastVideoTime = -1; viewerState.lastFrameTick = 0; viewerState.lastSimAt = 0;
  viewerState.lowVisCount = 0;
  viewerState.detected = false;
  viewerState.detectInput = 'video';
  syncRotationUI();
  const model = MODEL_INFO[app.settings.model] || MODEL_INFO.heavy;
  setHudSim(sim);

  if (sim) {
    viewerState.modelName = `${model.name} (시뮬레이션)`;
    $('#hudModel').textContent = viewerState.modelName;
    $('#video').classList.add('hidden');
    $('#hudFocusBadge').classList.add('hidden');
    $('#hudFps').textContent = 'FPS 0.0';
    $('#hudMs').textContent = '0.0 ms';
  } else {
    $('#video').classList.remove('hidden');
    $('#hudModel').textContent = `${model.name} 로딩…`;
    setGuideStatus('자세 인식 모델과 카메라를 준비하는 중…', '');
    try {
      if (!viewerState.landmarker || viewerState.landmarkerModel !== app.settings.model) {
        try { viewerState.landmarker?.close?.(); } catch { /* noop */ }
        viewerState.landmarker = await createPoseLandmarker(app.settings.model);
        viewerState.landmarkerModel = app.settings.model;
      }
    } catch (e) {
      console.error('[viewer] 모델 로드 실패', e);
      showCameraFailure(`자세 인식 모델을 불러오지 못했습니다: ${e?.message || e}`);
      return;
    }
    if (app.sessionToken !== token || (!app.session && !app.calibMode?.active)) return;
    const res = await startCamera($('#video'), { deviceId: app.settings.cameraId });
    if (app.sessionToken !== token || (!app.session && !app.calibMode?.active)) { stopStream(res.stream); return; }
    if (!res.ok) { showCameraFailure(res.focusDetail || '카메라를 시작할 수 없습니다.'); return; }
    viewerState.stream = res.stream;
    viewerState.camW = res.width || 1280; viewerState.camH = res.height || 720;
    const dims = cameraDimsForRotation();
    viewerState.vw = dims.w; viewerState.vh = dims.h;
    viewerState.modelName = model.name;
    $('#hudModel').textContent = model.name;
    const badge = $('#hudFocusBadge');
    if (res.focus === 'applied') { badge.textContent = '초점 고정'; badge.classList.remove('hidden'); }
    else badge.classList.add('hidden');
    updateFocusNote(res.focusDetail);
    await app.store.setSetting('focusModeTried', res.focus);
    try { app.cameraList = await listVideoInputs(); } catch { /* noop */ }
  }
  viewerState.running = true;
  viewerState.rafId = requestAnimationFrame(viewerLoop);
}

async function restartViewerSource() {
  const token = app.sessionToken;
  const s = app.session;
  await startViewerSource(token);
  if (app.session === s && s && s.phase === 'guide' && viewerState.running) {
    setStartButton('시작', false);
  }
}

function updateFps(now) {
  if (viewerState.lastFrameTick) {
    const dt = now - viewerState.lastFrameTick;
    if (dt > 4 && dt < 2000) {
      const inst = 1000 / dt;
      viewerState.fps = viewerState.fps ? viewerState.fps * 0.85 + inst * 0.15 : inst;
    }
  }
  viewerState.lastFrameTick = now;
}

function viewerLoop(now) {
  if (!viewerState.running) return;
  viewerState.rafId = requestAnimationFrame(viewerLoop);
  let processedFrame = false;
  let detected = false;
  if (viewerState.source === 'sim') {
    if (now - viewerState.lastSimAt >= 33) {
      viewerState.lastSimAt = now;
      const t0 = performance.now();
      const frame = buildSimFrame(now);
      const dt = performance.now() - t0;
      viewerState.ms = viewerState.ms ? viewerState.ms * 0.85 + dt * 0.15 : dt;
      registerFrame(frame, now);
      processedFrame = true; detected = true;
    }
  } else {
    const v = $('#video');
    if (v.readyState >= 2 && v.currentTime !== viewerState.lastVideoTime && viewerState.landmarker) {
      viewerState.lastVideoTime = v.currentTime;
      const t0 = performance.now();
      let res = null;
      const rot = currentCameraRotation();
      let detectEl = v;
      if (rot !== 0) {
        try { detectEl = drawRotatedSourceFrame(v); viewerState.detectInput = 'canvas'; } catch (e) { detectEl = v; viewerState.detectInput = 'video'; }
      } else {
        viewerState.detectInput = 'video';
      }
      try { res = viewerState.landmarker.detectForVideo(detectEl, now); } catch (e) { if (!viewerState._detectWarned) { viewerState._detectWarned = true; console.warn('[viewer] detectForVideo 오류', e); } }
      viewerState.lastDetectAt = now;
      const ms = performance.now() - t0;
      viewerState.ms = viewerState.ms ? viewerState.ms * 0.85 + ms * 0.15 : ms;
      processedFrame = true;
      const lm = res?.landmarks?.[0]; const wl = res?.worldLandmarks?.[0];
      if (lm && wl) { registerFrame({ image: lm, world: wl }, now); detected = true; }
      else { viewerState.frame = null; viewerState.currentValue = null; const live = $('#liveAngle'); if (live) live.textContent = '—'; }
    }
  }
  if (processedFrame) updateFps(now);
  viewerState.detected = detected;
  const det = $('#hudDetect');
  if (det) { det.classList.toggle('hidden', !viewerState.running); det.textContent = detected ? '자세 감지됨' : '자세 없음'; det.classList.toggle('ok', detected); }
  drawViewer();
  $('#hudFps').textContent = `FPS ${viewerState.fps.toFixed(1)}`;
  $('#hudMs').textContent = `${viewerState.ms.toFixed(1)} ms`;
}

function registerFrame(frame, now) {
  const tSec = now / 1000;
  const filtered = viewerState.filter.filter(frame, tSec);
  viewerState.frame = filtered;
  handlePoseFrame(now, filtered);
}

/* v1.5.0 — 오버레이 HUD 도우미: 현재 측정 항목의 기존 기록값 · 참고치 문구 · 가이드 실시간 각도/최고/참고 */
function lastRecordedFor(s, motionId, side) {
  if (!s || !Array.isArray(s.results) || !motionId) return null;
  for (let i = s.results.length - 1; i >= 0; i--) {
    const r = s.results[i];
    if (r.motionId === motionId && (r.side || null) === (side || null)) return r;
  }
  return null;
}
function referenceTextFor(motion, patient) {
  if (!motion) return '—';
  let t = `${motion.aaos[0]}–${motion.aaos[1]}°`;
  try {
    const cdc = getCdcReference(motion, patient || currentPatient());
    if (cdc && cdc.avg != null) t += ` · CDC ${cdc.avg}°`;
  } catch { /* noop */ }
  return t;
}
function updateLiveHud(s, motion, target, value) {
  const live = $('#liveAngle');
  if (live) live.textContent = value == null ? '—' : `${Math.round(value)}°`;
  const peakEl = $('#livePeak');
  if (peakEl) {
    let peak = null;
    if (s?.phase === 'recorded') {
      const rr = lastRecordedFor(s, target?.motionId || motion?.id, target?.side || null);
      peak = rr?.value ?? null;
    } else if (s?.phase === 'tracking' && s.extreme != null && Number.isFinite(s.extreme)) {
      peak = Math.round(s.extreme);
    }
    peakEl.textContent = peak == null ? '—' : `${peak}°`;
  }
  const refEl = $('#liveRef');
  if (refEl) refEl.textContent = motion ? referenceTextFor(motion, currentPatient()) : '—';
}

function drawViewer(nowOverride) {
  const viewerEl = $('#viewer');
  const canvas = $('#overlay');
  const cw = viewerEl.clientWidth; const ch = viewerEl.clientHeight;
  if (!cw || !ch) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pw = Math.round(cw * dpr); const ph = Math.round(ch * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw; canvas.height = ph;
    canvas.style.width = cw + 'px'; canvas.style.height = ch + 'px';
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const rect = computeContainRect(cw, ch, viewerState.vw, viewerState.vh);
  viewerState.contentRect = rect;
  // 회전 보정: 회전된 오프스크린 캔버스 프레임을 화면용 캔버스에 같은 contentRect 로 그린다
  const isCam = viewerState.source === 'camera';
  const rot = currentCameraRotation();
  const useFeedCanvas = isCam && rot !== 0;
  const feed = $('#videoCanvas');
  const v = $('#video');
  if (feed) {
    feed.classList.toggle('hidden', !useFeedCanvas);
    feed.classList.toggle('mirror', !!app.settings.mirror && isCam);
    if (useFeedCanvas) {
      if (feed.width !== pw || feed.height !== ph) {
        feed.width = pw; feed.height = ph;
        feed.style.width = cw + 'px'; feed.style.height = ch + 'px';
      }
      const fctx = feed.getContext('2d');
      fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fctx.clearRect(0, 0, cw, ch);
      if (viewerState.rotCanvas) fctx.drawImage(viewerState.rotCanvas, rect.x, rect.y, rect.w, rect.h);
    }
  }
  const s = app.session;
  const now = nowOverride != null ? nowOverride : performance.now();
  const t = s?.type === 'rom' ? s.tasks?.[s.taskIndex] : null;
  const target = t?.kind === 'measure' ? (t.targets?.[s.targetIndex] || t.targets?.[0]) : null;
  const motionId = target?.motionId || null;
  const motion = motionId ? MOTIONS[motionId] : null;
  const phase = s?.type === 'rom' ? s.phase : null;
  // v1.5.0 — 각도 배지·최고 도달 각도·상태 색
  const rec = (phase === 'recorded' && motion) ? lastRecordedFor(s, motionId, target?.side || null) : null;
  let displayValue = null;
  if (rec) displayValue = rec.value;
  else if (phase && s && s.currentValue != null && Number.isFinite(s.currentValue)) displayValue = s.currentValue;
  let peak = null;
  if (rec) peak = rec.value;
  else if (phase === 'tracking' && s && s.extreme != null && Number.isFinite(s.extreme)) peak = Math.round(s.extreme);
  const hold = !!(phase === 'tracking' && s && s.lastImprove && (now - s.lastImprove) >= HOLD_MS * 0.35);
  const quality = s?.qualityState === '분절 길이 이상' ? 'bad' : s?.qualityState === '흔들림 주의' ? 'warn' : 'good';
  const isMini = viewerEl.classList.contains('mini');
  // v1.5.0 — 측정 중에는 안내 오버레이를 상단 컴팩트 모드로 접어 오버레이 시야를 확보
  const guideEl = $('#guideOverlay');
  const compact = !!(guideEl && s && s.type === 'rom' && t && t.kind === 'measure' && ['armed', 'tracking', 'recorded', 'gate'].includes(s.phase));
  if (guideEl) guideEl.classList.toggle('compact', compact);
  // 컴팩트 가이드 카드 영역을 오버레이 배지·라벨이 피하도록 사각형 캐시 (상태 변경·리사이즈 때마다 갱신)
  let avoid = [];
  if (compact && guideEl && !isMini) {
    const key = `${cw}x${ch}|${s.taskIndex}|${s.targetIndex}|${($('#guideStatus')?.textContent || '').length}`;
    if (viewerState._avoidKey !== key || !viewerState._avoid) {
      const gr = guideEl.getBoundingClientRect(); const vr = viewerEl.getBoundingClientRect();
      viewerState._avoidKey = key;
      viewerState._avoid = gr.width ? [{ x: gr.left - vr.left, y: gr.top - vr.top, w: gr.width, h: gr.height }] : [];
    }
    avoid = viewerState._avoid;
  } else if (viewerState._avoid && viewerState._avoid.length) {
    viewerState._avoidKey = null; viewerState._avoid = [];
  }
  const stats = drawPoseOverlay(ctx, {
    cw, ch, image: viewerState.frame?.image || null, contentRect: rect,
    visThreshold: app.settings.visibilityThreshold,
    showSkeleton: app.settings.showSkeleton,
    detail: app.settings.overlayDetail !== false,
    jointLabels: app.settings.overlayJointLabels !== false,
    mirrored: !!app.settings.mirror,
    sim: viewerState.source === 'sim',
    mini: isMini,
    motionId,
    side: target?.side || null,
    view: t?.view || null,
    phase,
    angle: displayValue,
    peak,
    hold,
    quality,
    now,
    trailKey: s && t ? `${s.startedAt || ''}|${s.taskIndex}|${s.targetIndex}|${motionId || ''}|${target?.side || 'N'}` : '',
    safe: { top: cw < 640 ? 104 : 56, bottom: cw < 640 ? 78 : 70, left: 10, right: 10 },
    avoid,
  });
  viewerState.overlayStats = stats;
  viewerState.lowVisCount = stats.lowVisCount;
  v.classList.toggle('mirror', !!app.settings.mirror && isCam && !useFeedCanvas);
  v.classList.toggle('offscreen', useFeedCanvas);
}

/* ── 시뮬레이션 프레임 ── */
function buildSimFrame(now) {
  const s = app.session;
  if (app.calibMode?.active) return simulatePose('front', null, null, 0);
  if (!s) return simulatePose('front', null, null, 0);
  if (s.type === 'rom') return simRomFrame(now, s);
  return simBalanceFrame(now, s);
}

function simRomFrame(now, s) {
  const t = s.tasks[s.taskIndex];
  if (!t) return simulatePose('front', null, null, 0);
  const view = t.view;
  if (t.kind === 'calibrate') return simulatePose(view, null, null, 0);
  const target = t.targets[s.targetIndex] || t.targets[0];
  const motion = MOTIONS[target.motionId];
  const targetVal = motion.sim[target.side || 'L'];
  if (s.phase === 'guide' || s.phase === 'idle' || s.phase === 'gate') return simulatePose(view, target.motionId, target.side, 0);
  const speed = Math.max(1, app.settings.demoSpeed || 1);
  const ease = (x) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
  const elapsed = Math.max(0, now - s.phaseStart);
  const rampMove = 800 / speed; const rampFlex = 450 / speed;
  let param;
  if (motion.track === 'min') {
    if (elapsed < rampFlex) param = 30 * ease(elapsed / rampFlex);
    else if (elapsed < rampFlex + rampMove) param = 30 + (targetVal - 30) * ease((elapsed - rampFlex) / rampMove);
    else param = targetVal;
  } else if (elapsed < rampMove) {
    param = targetVal * ease(elapsed / rampMove);
  } else {
    param = targetVal;
  }
  return simulatePose(view, target.motionId, target.side, param);
}

function balanceSway(foot, t) {
  const p = foot === 'right'
    ? { ml: 6.6, ap: 4.3, f1: 0.21, f2: 0.58, p1: 0.4, p2: 1.3, f3: 1.1 }
    : { ml: 10.6, ap: 6.2, f1: 0.27, f2: 0.66, p1: 2.1, p2: 0.3, f3: 1.35 };
  const w = 2 * Math.PI;
  const ml = p.ml * Math.sin(w * p.f1 * t + p.p1) + 0.30 * p.ml * Math.sin(w * p.f2 * t + p.p2) + 0.10 * p.ml * Math.sin(w * p.f3 * t + 0.7);
  const ap = p.ap * Math.sin(w * p.f1 * 0.9 * t + p.p1 * 1.6) + 0.28 * p.ap * Math.sin(w * p.f2 * 0.95 * t + p.p2 + 1.1) + 0.10 * p.ap * Math.sin(w * p.f3 * 0.9 * t + 2.0);
  return { ml, ap };
}

function simBalanceFrame(now, s) {
  const foot = s.feet[s.footIndex]?.foot;
  if (s.phase === 'stance') {
    const tSec = Math.min(12, Math.max(0, (now - s.phaseStart) / 1000));
    const sw = balanceSway(foot, tSec);
    return simulateBalancePose(foot, sw.ml, sw.ap);
  }
  if (s.phase === 'guide' || s.phase === 'countdown' || s.phase === 'transition' || s.phase === 'idle') {
    return simulateBalancePose(foot || null, 0, 0);
  }
  return simulateBalancePose(null, 0, 0);
}

/* ── 뷰어 오버레이 조작 ── */
let bigNoticeTimer = 0;
function showBigNotice(text, ms = 900, isStart = false) {
  const el = $('#countdown');
  el.textContent = text;
  el.classList.remove('hidden');
  el.classList.toggle('start', isStart);
  clearTimeout(bigNoticeTimer);
  bigNoticeTimer = setTimeout(() => { el.classList.add('hidden'); el.classList.remove('start'); }, ms);
}
function showCountdown(text, isStart = false) {
  const el = $('#countdown');
  el.textContent = text;
  el.classList.remove('hidden');
  el.classList.toggle('start', isStart);
}
function hideCountdown() {
  clearTimeout(bigNoticeTimer);
  const el = $('#countdown');
  el.classList.add('hidden'); el.classList.remove('start');
}
let recToastTimer = 0;
function showRecordedToast(text) {
  const el = $('#recordedToast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(recToastTimer);
  recToastTimer = setTimeout(() => el.classList.add('hidden'), 1300);
}
function hideRecordedToast() {
  clearTimeout(recToastTimer);
  $('#recordedToast').classList.add('hidden');
}
function setGuideStatus(text, kind = '') {
  const el = $('#guideStatus');
  if (!el) return;
  el.textContent = text || '';
  el.className = `guide-status ${kind}`;
}
function setStartButton(label, disabled) {
  const b = $('#btnStartMotion');
  if (!b) return;
  b.textContent = label;
  b.disabled = !!disabled;
}

/* ── ← 이전 재측정 · 자동 연속 측정 · 원격 셔터 도우미 ── */
function lastRecordedInView(s) {
  const t = s?.tasks?.[s.taskIndex];
  if (!t) return null;
  for (let i = s.results.length - 1; i >= 0; i--) {
    if (s.results[i].view === t.view) return s.results[i];
  }
  return null;
}

function findTargetPos(s, motionId, side) {
  for (let ti = 0; ti < s.tasks.length; ti++) {
    const targets = s.tasks[ti].targets || [];
    for (let gi = 0; gi < targets.length; gi++) {
      if (targets[gi].motionId === motionId && (targets[gi].side || null) === (side || null)) return { taskIndex: ti, targetIndex: gi };
    }
  }
  return null;
}

function updatePrevButton() {
  const btn = $('#btnPrevMotion');
  if (!btn) return;
  const s = app.session;
  if (!s || s.type !== 'rom') { btn.disabled = true; btn.hidden = !!s; btn.title = ''; updateNextButton(); return; }
  btn.hidden = false;
  const t = s.tasks[s.taskIndex];
  const phaseOk = !!s.phase && !['idle', 'calibrating', 'done'].includes(s.phase);
  const last = phaseOk ? lastRecordedInView(s) : null;
  const can = !!t && !!last;
  btn.disabled = !can;
  if (can) {
    const m = MOTIONS[last.motionId];
    const label = `${m?.nameKo || last.motionId}${last.side ? ` · ${SIDE_KO[last.side]}` : ''}`;
    btn.title = `이전 항목 재측정 — ${label} (기존 ${last.value}°)`;
  } else {
    btn.title = '이전 항목 재측정 (첫 항목에서는 사용할 수 없습니다)';
  }
  updateNextButton();
}

/** 하단 `다음 →` (건너뛰기) 버튼 상태 — ROM 측정 항목에서만 활성, 기준 자세 등록 중에는 비활성 */
function updateNextButton() {
  const btn = $('#btnNextMotion');
  if (!btn) return;
  const s = app.session;
  if (!s || s.type !== 'rom') { btn.disabled = true; btn.hidden = !!s; btn.title = ''; return; }
  btn.hidden = false;
  const t = s.tasks[s.taskIndex];
  const can = !!t && t.kind === 'measure' && !['idle', 'calibrating', 'done'].includes(s.phase);
  btn.disabled = !can;
  const tg = can ? t.targets[s.targetIndex] : null;
  const m = tg ? MOTIONS[tg.motionId] : null;
  btn.title = can
    ? `현재 항목 건너뛰기 — ${m?.nameKo || ''}${tg?.side ? ` · ${SIDE_KO[tg.side]}` : ''}`
    : '건너뛸 수 있는 측정 항목이 아닙니다';
}

/** `다음 →` — 현재 항목을 미측정(건너뜀)으로 표시하고 바로 다음 항목으로 이동 */
function skipCurrentTarget() {
  const s = app.session;
  if (!s || s.type !== 'rom') return;
  const t = s.tasks[s.taskIndex];
  if (!t || t.kind !== 'measure') return;
  if (['idle', 'calibrating', 'done'].includes(s.phase)) return;
  const tg = t.targets[s.targetIndex];
  if (!tg) return;
  const m = MOTIONS[tg.motionId];
  const label = `${m?.nameKo || tg.motionId}${tg.side ? ` · ${SIDE_KO[tg.side]}` : ''}`;
  clearTimeout(app._advanceTimer); clearTimeout(app._autoArmTimer); clearTimeout(app._autoStartTimer);
  app.audio.stopSpeech();
  // 같은 항목의 기존 기록(재측정 중 건너뛰기 포함)을 지우고 '건너뜀' 항목으로 남긴다
  for (let i = s.results.length - 1; i >= 0; i--) {
    if (s.results[i].motionId === tg.motionId && (s.results[i].side || null) === (tg.side || null)) { s.results.splice(i, 1); break; }
  }
  s.results.push({ motionId: tg.motionId, side: tg.side || null, view: t.view, value: null, skipped: true, recordedAt: nowIso() });
  // 건너뛴 직후에는 연속 자동으로 바로 시작하지 않고 안내 후 사용자가 누를 때까지 대기
  s.autoChain = false;
  s.userStartedMeasure = false;
  s.reMeasureNotice = `이전 항목 건너뜀(${label})`;
  s.phase = 'guide'; s.phaseStart = performance.now();
  s.currentValue = null; s.valueWindow = []; s.extreme = null; s.extremeWindow = [];
  app.audio.beep(520, 0.08);
  toast(`건너뜀 — ${label}`, '', 1800);
  advanceTarget();
}

function previousRomTarget() {
  const s = app.session;
  if (!s || s.type !== 'rom') return;
  if (['idle', 'calibrating', 'done'].includes(s.phase)) return;
  const last = lastRecordedInView(s);
  if (!last) return;
  const pos = findTargetPos(s, last.motionId, last.side);
  if (!pos) return;
  clearTimeout(app._advanceTimer); clearTimeout(app._autoArmTimer); clearTimeout(app._autoStartTimer);
  // 같은 motionId+side 의 마지막 저장값 제거(덮어쓰기 준비)
  for (let i = s.results.length - 1; i >= 0; i--) {
    if (s.results[i].motionId === last.motionId && (s.results[i].side || null) === (last.side || null)) { s.results.splice(i, 1); break; }
  }
  const motion = MOTIONS[last.motionId];
  const label = `${motion?.nameKo || last.motionId}${last.side ? ` · ${SIDE_KO[last.side]}` : ''}`;
  s.taskIndex = pos.taskIndex; s.targetIndex = pos.targetIndex;
  s.autoChain = false;
  s.reMeasureNotice = `이전 항목 재측정 — ${label} (기존 ${last.value}°)`;
  if (app.settings.autoAdvanceMeasure) s.userStartedMeasure = true;
  app.audio.beep(880, 0.08);
  toast(`이전 항목 재측정 — ${label}`, '', 2200);
  beginTask();
}

function peekNextTarget(s, t) {
  if (s.targetIndex + 1 < t.targets.length) return { task: t, target: t.targets[s.targetIndex + 1] };
  const nt = s.tasks[s.taskIndex + 1];
  if (!nt) return null;
  return { task: nt, target: nt.targets?.[0] || null };
}

function shouldAutoArm(s, t) {
  if (!app.settings.autoAdvanceMeasure) return false;
  if (!t || t.kind !== 'measure') return false;
  return !!(s.autoChain || s.userStartedMeasure);
}

function medianOfWindow(vals) {
  const a = vals.slice().sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

/** 단일 프레임 스파이크 완화 — 최근 5프레임 중앙값 (최대값 정확도는 유지)
 *  v1.4.0 — 급변 각속도 이상치 Reject (Sports2D Hampel 후처리 발상): 직전 허용값 대비
 *  각속도 상한(기본 1200°/s)을 넘는 1프레임 폭주(예: 80° 점프)는 거부하고 직전 안정값을 유지한다. */
function smoothRomValue(s, rawValue, now = performance.now()) {
  if (rawValue == null || !Number.isFinite(rawValue)) return null;
  if (!Array.isArray(s.valueWindow)) s.valueWindow = [];
  const last = s.valueWindow.length ? s.valueWindow[s.valueWindow.length - 1] : null;
  const prevT = s.lastAcceptedAt;
  if (last != null && prevT != null) {
    const dtRaw = (now - prevT) / 1000;
    const dt = Math.min(0.2, Math.max(1 / 30, dtRaw));
    const rate = Math.abs(rawValue - last) / dt;
    if (dtRaw > 0 && rate > QUALITY_CONFIG.maxAngleRateDegPerSec) {
      s.angleRejects = (s.angleRejects || 0) + 1;
      s.lastRejected = { raw: round1(rawValue), rate: round1(rate), at: now };
      return medianOfWindow(s.valueWindow);
    }
  }
  s.valueWindow.push(rawValue);
  if (s.valueWindow.length > ROM_MEDIAN_WINDOW) s.valueWindow.shift();
  s.lastAcceptedAt = now;
  return medianOfWindow(s.valueWindow);
}

const SHUTTER_KEYS = ['Enter', 'Space', ' ', 'AudioVolumeUp', 'VolumeUp', 'MediaTrackNext'];
/** 블루투스 리모컨·키보드 셔터 — 측정 화면에서 현재 상태가 ‘안내(guide)’이면 시작을 누른 것과 같게 동작 */
function handleShutterKey(e) {
  if (app.calibMode?.active) return;
  const s = app.session;
  if (!s) return;
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (!SHUTTER_KEYS.includes(e.key)) return;
  const tgt = e.target;
  if (tgt?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (document.querySelector('#modalRoot .modal-backdrop')) return;
  const overlay = $('#settingsOverlay');
  if (overlay && !overlay.classList.contains('hidden')) return;
  if ($('#assessScreen')?.classList.contains('hidden')) return;
  const btnTarget = tgt?.closest?.('button, a, [role="button"]');
  if (btnTarget && btnTarget.id !== 'btnStartMotion' && btnTarget.id !== 'btnPrevMotion') return;
  if (s.phase !== 'guide') return;
  e.preventDefault();
  app.audio.unlock();
  startCurrentTask('remote');
}

/* ════════════════════════ ROM 세션 ════════════════════════ */

function startAssessment() {
  const s = app.setup;
  if (!s) return;
  app.audio.unlock();
  if (s.type === 'rom') {
    app.session = {
      type: 'rom', mode: 'new', patientId: s.patientId, views: [...s.views],
      tasks: buildTasks(s.views), taskIndex: 0, targetIndex: 0,
      results: [], baselines: {}, phase: 'idle', phaseStart: 0, startedAt: nowIso(),
      currentValue: null, calibFrames: [], startValue: null, extreme: null, lastImprove: 0, trackingStartAt: 0,
      valueWindow: [], extremeWindow: [], userStartedMeasure: false, autoChain: false, reMeasureNotice: null,
    };
  } else {
    app.session = {
      type: 'balance', mode: 'new', patientId: s.patientId, views: ['front'],
      feet: [{ foot: 'right', label: '오른발' }, { foot: 'left', label: '왼발' }],
      footIndex: 0, feetResults: {}, phase: 'idle', phaseStart: 0, startedAt: nowIso(),
      traj: [], refCom: null, footDownSince: null, lastSampleAt: 0,
    };
  }
  enterAssessScreenAndStart();
}

async function enterAssessScreenAndStart() {
  app.sessionToken = (app.sessionToken || 0) + 1;
  const token = app.sessionToken;
  $('#assessScreen').classList.remove('hidden');
  setViewerMini(false);
  $('#settingsOverlay').classList.add('hidden');
  hideRecordedToast(); hideCountdown();
  const toastRoot = $('#toastRoot');
  if (toastRoot) toastRoot.innerHTML = '';
  app.result && (app.result.selectedForRemeasure = app.result.selectedForRemeasure || new Set());
  const scroller = $('#sessionPanel');
  if (scroller) scroller.scrollTop = 0;
  renderSessionPanel();
  setStartButton('준비 중…', true);
  await startViewerSource(token);
  if (app.sessionToken !== token || !app.session) return;
  if (viewerState.running) beginSessionIfReady();
}

function beginSessionIfReady() {
  const s = app.session;
  if (!s) return;
  if (s.type === 'rom') beginTask();
  else beginBalanceFoot();
}

/* ── v1.4.0 캘리브레이션 모드 · 0점 테스트 UI ── */
function renderSetupCalibSummary() {
  const chip = $('#setupCalibChip'); const txt = $('#setupCalibSummary');
  if (!chip || !txt) return;
  const pid = app.setup?.patientId || app.selectedPatientId;
  const cal = calibrationFor(pid);
  app.calibration = cal;
  if (cal && cal.cameraRollDeg != null) {
    chip.textContent = '적용됨';
    chip.classList.add('applied');
    const when = cal.capturedAt ? new Date(cal.capturedAt).toLocaleString('ko-KR') : '-';
    txt.textContent = `캘리브레이션 적용됨 — ${formatCalibrationSummary(cal)} · 가시성 ${cal.quality === 'good' ? '양호' : '주의'} (${when} 캡처)`;
  } else {
    chip.textContent = '미적용';
    chip.classList.remove('applied');
    txt.textContent = '정면 차렷 자세를 짧게 캡처해 카메라 수평 기울기(롤)·체간 영점·환자 분절 기준 길이를 저장합니다. 선택 사항이며, 적용하지 않아도 그대로 측정할 수 있습니다.';
  }
}

function buildCalibResultHtml(res) {
  if (!res || res.ok === false) return `<div class="calib-error">${esc(res?.error || '캡처를 완료하지 못했습니다.')}</div>`;
  const qOk = res.quality === 'good';
  const seg = res.segments || {};
  const sgn = (v) => `${v > 0 ? '+' : ''}${v}°`;
  const row = (k, v, cls = '') => `<div class="calib-row ${cls}"><span>${k}</span><b>${v}</b></div>`;
  const cm = (m) => (m == null ? '—' : `${Math.round(m * 100)}cm`);
  return `<div class="calib-result-head"><b>캡처 결과</b><span class="quality-badge ${qOk ? 'q-good' : 'q-mid'}" id="calibQualityBadge">전신 가시성 ${qOk ? '양호' : '주의'}</span></div>
    ${res.notes?.length ? `<div class="calib-notes">⚠ ${res.notes.map(esc).join(' · ')}</div>` : ''}
    <div class="calib-grid">
      ${row('카메라/어깨 수평 기울기 (롤)', sgn(res.cameraRollDeg))}
      ${row('어깨 수평 (보정 전)', sgn(res.shoulderHorizontalDeg))}
      ${row('골반 수평 (보정 전)', sgn(res.pelvisHorizontalDeg))}
      ${row('체간 영점 (보정 후)', sgn(res.trunkZeroDeg))}
      ${row('왼팔 하수 (어깨 외전)', `${res.armHangL}°`)}
      ${row('오른팔 하수 (어깨 외전)', `${res.armHangR}°`)}
      ${row('기준 분절 길이 (위팔)', `${cm(seg.upperArmL)} / ${cm(seg.upperArmR)}`)}
      ${row('기준 분절 길이 (허벅지)', `${cm(seg.thighL)} / ${cm(seg.thighR)}`)}
      ${row('좌우 비율 (위팔 · 허벅지)', `${res.segmentRatios?.upperArmLR ?? '—'} · ${res.segmentRatios?.thighLR ?? '—'}`)}
      ${row('전신 가시성 (머리~발목)', `${res.visibility?.headOk ? '머리 양호' : '머리 주의'} · ${res.visibility?.inFrameOk ? '전신 프레임 안' : '전신 밖'} (${res.frames}프레임)`)}
    </div>`;
}

function renderCalibOverlay() {
  const m = app.calibMode;
  if (!m) return;
  const status = $('#calibStatus'); const bar = $('#calibMeterBar');
  const resultEl = $('#calibResult'); const applyRow = $('#calibApplyRow');
  const retake = $('#btnCalibRetake'); const captureBtn = $('#btnCalibCapture');
  if (!status) return;
  if (m.phase === 'waiting') {
    status.textContent = m.statusText || '편하게 선 자세로 서 주세요. 약 2초 안정되면 자동으로 캡처됩니다.';
    captureBtn.classList.remove('hidden');
    retake.classList.add('hidden');
    resultEl.classList.add('hidden');
    applyRow.classList.add('hidden');
    bar.style.width = `${Math.max(0, Math.min(100, Math.round((m.stableMs / QUALITY_CONFIG.calibrationStableMs) * 100)))}%`;
  } else if (m.phase === 'captured') {
    status.textContent = m.result?.ok
      ? (m.appliedNow ? '캘리브레이션이 적용되었습니다. 아래 0점 테스트로 영점을 확인하세요.' : '기준 자세가 캡처되었습니다. 적용하거나 다시 측정하세요.')
      : (m.result?.error || '다시 시도해 주세요.');
    captureBtn.classList.add('hidden');
    retake.classList.remove('hidden');
    resultEl.classList.remove('hidden');
    resultEl.innerHTML = buildCalibResultHtml(m.result);
    applyRow.classList.toggle('hidden', !m.result?.ok);
    bar.style.width = '100%';
  }
  const zeroEl = $('#calibZero');
  if (zeroEl) zeroEl.classList.toggle('hidden', !m.zeroActive);
}

function renderZeroTable(z) {
  const table = $('#zeroTable'); const verdict = $('#zeroVerdict');
  if (!table || !verdict) return;
  if (!z) {
    verdict.textContent = '—'; verdict.className = 'zero-verdict';
    table.innerHTML = '<div class="zero-wait">자세를 인식하는 중… 차렷 자세로 서 주세요.</div>';
    return;
  }
  verdict.textContent = z.verdict;
  verdict.className = `zero-verdict ${z.pass ? 'pass' : 'check'}`;
  const fmt = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}°`);
  const rows = Object.values(z.checks).map((c) => `<div class="zero-row" data-zero="${c.key}">
      <span class="zr-label">${c.label}</span>
      <span class="zr-before">보정 전 <b>${fmt(c.before)}</b></span>
      <span class="zr-arrow">→</span>
      <span class="zr-after">보정 후 <b>${fmt(c.after)}</b></span>
      <span class="quality-badge ${c.ok ? 'q-good' : 'q-bad'}">${c.ok ? '양호' : '보정 필요'}</span>
    </div>`).join('');
  table.innerHTML = `<div class="zero-head-row"><span>항목</span><span>보정 전</span><span></span><span>보정 후</span><span>판정</span></div>${rows}`;
}

function handleCalibFrame(now, fr) {
  const m = app.calibMode;
  if (!m || !m.active || !fr?.world) return;
  const segRef = (m.zeroApplied ? m.appliedCal?.segments : null) || null;
  const segEval = segRef ? evaluateSegmentQuality(fr.world, segRef) : { ok: true };
  // 0점 테스트는 적용 후(또는 이미 적용된 환자) 언제든 실시간 갱신
  if (m.zeroActive) {
    const cal = m.zeroApplied ? m.appliedCal : null;
    const z = computeZeroPointMetrics(fr.world, cal);
    m.zero = z;
    if (now - (m.lastZeroUiAt || 0) >= 150) {
      m.lastZeroUiAt = now;
      renderZeroTable(z);
    }
  }
  if (m.phase === 'waiting') {
    const w = fr.world;
    const visOk = [11, 12, 23, 24, 27, 28].every((i) => (w[i]?.visibility ?? 1) >= 0.5);
    if (visOk) {
      if (!m.stableSince) m.stableSince = now;
      m.frames.push({ world: w, image: fr.image || null });
      if (m.frames.length > 400) m.frames.shift();
      m.stableMs = now - m.stableSince;
      if (m.stableMs >= QUALITY_CONFIG.calibrationStableMs) captureCalibNow();
    } else {
      m.stableSince = 0; m.frames = []; m.stableMs = 0;
    }
    updateQualityBadge(null, segEval);
    if (now - (m.lastUiAt || 0) >= 120) {
      m.lastUiAt = now;
      const remain = Math.max(0, (QUALITY_CONFIG.calibrationStableMs - m.stableMs) / 1000);
      m.statusText = visOk
        ? `자세를 인식했습니다. 그대로 서 있으면 약 ${remain.toFixed(1)}초 뒤 자동 캡처됩니다.`
        : '전신이 보이도록 서 주세요. 머리부터 발목까지 화면에 들어와야 합니다.';
      renderCalibOverlay();
    }
    return;
  }
}

function captureCalibNow() {
  const m = app.calibMode;
  if (!m || m.phase !== 'waiting') return;
  if (m.frames.length < 3) {
    m.result = { ok: false, error: '자세가 충분히 인식되지 않았습니다. 전신이 화면에 들어오게 서서 다시 시도해 주세요.' };
    m.phase = 'captured';
    renderCalibOverlay();
    return;
  }
  const res = captureCalibration(m.frames.slice(), { patientId: m.patientId });
  m.result = res;
  m.phase = 'captured';
  m.zeroActive = false;
  m.zero = null;
  m.appliedNow = false;
  app.audio?.beep?.(880, 0.08);
  renderCalibOverlay();
  renderZeroTable(null);
}

function retakeCalib() {
  const m = app.calibMode;
  if (!m) return;
  m.phase = 'waiting'; m.frames = []; m.stableSince = 0; m.stableMs = 0; m.statusText = '';
  m.result = null; m.zeroActive = false; m.zero = null; m.appliedNow = false;
  renderCalibOverlay();
  renderZeroTable(null);
}

async function applyCalib() {
  const m = app.calibMode;
  if (!m || !m.result?.ok) return;
  const res = { ...m.result, ok: true, appliedAt: nowIso() };
  app.calibrations = { ...(app.calibrations || {}), [m.patientId]: res };
  await app.store.setMeta('calibrations', app.calibrations);
  m.appliedCal = res;
  m.zeroApplied = true;
  m.zeroActive = true;
  m.appliedNow = true;
  app.calibration = res;
  renderCalibOverlay();
  renderZeroTable(null);
  renderSetupCalibSummary();
  toast('캘리브레이션 적용됨 — 0점 테스트로 영점을 확인하세요.', 'ok', 2600);
}

async function resetCalib() {
  const m = app.calibMode;
  const pid = m?.patientId || app.session?.patientId || app.setup?.patientId || app.selectedPatientId;
  if (pid) {
    const next = { ...(app.calibrations || {}) };
    delete next[pid];
    app.calibrations = next;
    await app.store.setMeta('calibrations', app.calibrations);
  }
  if (m) { m.appliedCal = null; m.zeroApplied = false; m.zeroActive = !!m.result?.ok; m.appliedNow = false; }
  app.calibration = calibrationFor(pid);
  renderCalibOverlay();
  renderZeroTable(null);
  renderSetupCalibSummary();
  toast('캘리브레이션을 기본값(미적용)으로 초기화했습니다.', 'ok', 2400);
}

function toggleZeroTest() {
  const m = app.calibMode;
  if (!m) return;
  m.zeroActive = !m.zeroActive;
  m.zero = null;
  renderCalibOverlay();
  renderZeroTable(null);
}

async function openCalibrationMode(source = 'setup') {
  if (app.calibMode?.active) return;
  const s = app.session;
  const pid = s?.patientId || app.setup?.patientId || app.selectedPatientId;
  if (!pid) { toast('먼저 환자를 선택해 주세요.', 'warn'); return; }
  app.audio?.unlock?.();
  const existing = calibrationFor(pid);
  const m = {
    active: true, source: s ? 'hud' : 'setup', patientId: pid,
    phase: 'waiting', frames: [], stableSince: 0, stableMs: 0, lastUiAt: 0, lastZeroUiAt: 0,
    statusText: '', result: null, zeroActive: !!existing, zero: null,
    zeroApplied: !!existing, appliedCal: existing || null, prevSessionPhase: s?.phase || null,
  };
  app.calibMode = m;
  if (s) {
    // 측정 중 열기: 프레임을 캘리브레이션으로 돌리고 자동 진행·타이머 정지
    clearTimeout(app._autoStartTimer); clearTimeout(app._autoArmTimer); clearTimeout(app._advanceTimer);
    app.audio.stopSpeech();
  } else {
    app.sessionToken = (app.sessionToken || 0) + 1;
    m.token = app.sessionToken;
    $('#assessScreen').classList.remove('hidden');
    setViewerMini(false);
    $('#settingsOverlay').classList.add('hidden');
    hideRecordedToast(); hideCountdown();
    app.qualityScratch = {};
    await startViewerSource(m.token);
    if (app.sessionToken !== m.token || app.calibMode !== m) return;
  }
  $('#guideOverlay').classList.add('hidden');
  $('#assessControls').classList.add('hidden');
  $('#compChips')?.classList.add('hidden');
  $('#calibOverlay').classList.remove('hidden');
  renderCalibOverlay();
  renderZeroTable(null);
}

function closeCalibrationMode() {
  const m = app.calibMode;
  if (!m) return;
  app.calibMode = null;
  $('#calibOverlay').classList.add('hidden');
  $('#guideOverlay').classList.remove('hidden');
  $('#assessControls').classList.remove('hidden');
  $('#hudQuality')?.classList.add('hidden');
  $('#compChips')?.classList.add('hidden');
  lastChipText = '__reset__';
  const s = app.session;
  if (!s) {
    app.sessionToken = (app.sessionToken || 0) + 1;
    stopViewerLoop();
    $('#assessScreen').classList.add('hidden');
    renderSetupCalibSummary();
    return;
  }
  // 측정 중이었으면 현재 단계 안내부터 다시 시작 (일시정지 경과 시간으로 인한 오작동 방지)
  viewerState.filter.reset();
  if (s.type === 'rom') beginTask(); else beginBalanceFoot();
  renderSetupCalibSummary();
}

function currentPatient() {
  return app.patients.find((p) => p.id === (app.session?.patientId || app.result?.assessment?.patientId)) || null;
}

function speakTextFor(t, motion, side) {
  if (t.kind === 'calibrate') return t.guide;
  return `${side ? SIDE_KO[side] + ' ' : ''}${motion.nameKo}. ${formatGuide(motion, side)}`;
}

function beginTask() {
  const s = app.session;
  const t = s.tasks[s.taskIndex];
  if (!t) return;
  clearTimeout(app._autoStartTimer);
  clearTimeout(app._autoArmTimer);
  s.phase = 'guide'; s.phaseStart = performance.now();
  s.startValue = null; s.extreme = null; s.currentValue = null; s.valueWindow = []; s.extremeWindow = [];
  setStartButton('시작', false);
  hideRecordedToast(); hideCountdown();
  renderGuide();
  renderSessionPanel();
  if (t.kind === 'calibrate') {
    // 뷰 전환·기준 자세 등록 단계 — 자동 연속 측정을 멈추고 안내 후 대기
    s.userStartedMeasure = false;
    s.autoChain = false;
    s.reMeasureNotice = null;
    app.audio.speak(t.guide);
    setGuideStatus('안내를 듣고 준비되면 아래 ‘시작’을 누르세요.');
    updatePrevButton();
    if (app.settings.simulation && app.settings.demoAutoStart) scheduleAutoStart();
    return;
  }
  const tg = t.targets[s.targetIndex];
  const m = MOTIONS[tg.motionId];
  if (shouldAutoArm(s, t)) {
    // 이전 동작이 자동 완료로 넘어왔거나 이미 세션에서 ‘시작’을 눌렀으면 안내 직후 자동으로 armed 진입
    setGuideStatus(s.reMeasureNotice || '다음 동작을 자동으로 시작합니다', 'ok');
    updatePrevButton();
    startCurrentTask('auto');
    return;
  }
  app.audio.speak(speakTextFor(t, m, tg.side));
  setGuideStatus(s.reMeasureNotice || '안내를 듣고 준비되면 아래 ‘시작’을 누르세요.');
  updatePrevButton();
  if (app.settings.simulation && app.settings.demoAutoStart) scheduleAutoStart();
}

function beginTarget() {
  beginTask();
}

function scheduleAutoStart() {
  clearTimeout(app._autoStartTimer);
  const token = app.sessionToken;
  app._autoStartTimer = setTimeout(() => {
    if (app.sessionToken !== token) return;
    const s = app.session;
    if (!s || s.phase !== 'guide') return;
    if (!(app.settings.simulation && app.settings.demoAutoStart)) return;
    startCurrentTask();
  }, 360);
}

function renderGuide() {
  const s = app.session;
  const t = s.tasks[s.taskIndex];
  if (!t) return;
  const total = s.tasks.length;
  const stepEl = $('#guideStep');
  stepEl.textContent = `${s.taskIndex + 1} / ${total} · ${VIEWS[t.view].nameKo}${t.kind === 'calibrate' ? ' · 기준 자세' : ''}`;
  if (t.kind === 'calibrate') {
    $('#guideTitle').textContent = '준비 자세';
    $('#guideSub').textContent = `${VIEWS[t.view].nameKo} · 기준 자세 등록`;
    $('#guideText').textContent = t.guide;
    $('#guideTip').textContent = t.detail;
    $('#guideLive').classList.add('hidden');
  } else {
    const tg = t.targets[s.targetIndex];
    const m = MOTIONS[tg.motionId];
    $('#guideTitle').textContent = t.isGroup ? `${t.title}` : `${m.nameKo}${tg.side ? ` · ${SIDE_KO[tg.side]}` : ''}`;
    $('#guideSub').textContent = t.isGroup
      ? `${m.nameKo} · ${VIEWS[t.view].nameKo}`
      : `${VIEWS[t.view].nameKo} · ${m.nameEn}${tg.side ? ` ${SIDE_EN[tg.side]}` : ''}`;
    $('#guideText').textContent = formatGuide(m, tg.side);
    const sideHint = t.view === 'side' && tg.side ? ' · 옆모습: 측정할 쪽이 카메라를 향하게' : '';
    $('#guideTip').textContent = `기준 ${m.aaosNote} · ${m.tip}${sideHint}`;
    $('#guideLive').classList.remove('hidden');
    updateLiveHud(s, m, tg, null);
  }
}

function startCurrentTask(source = 'user') {
  const s = app.session;
  if (!s) return;
  app.audio.unlock();
  if (s.type === 'balance') { startBalanceFlow(); return; }
  const t = s.tasks[s.taskIndex];
  if (!t || s.phase !== 'guide') return;
  clearTimeout(app._autoStartTimer);
  clearTimeout(app._autoArmTimer);
  if (t.kind === 'calibrate') {
    s.phase = 'calibrating'; s.phaseStart = performance.now(); s.calibFrames = [];
    // 이전 뷰·동작 자세의 스무딩 잔상이 기준 자세 평균을 오염시키지 않도록 필터 초기화
    viewerState.filter.reset();
    app.audio.speak('기준 자세를 등록합니다. 그 자세 그대로 서 계세요.');
    setGuideStatus('기준 자세를 등록하는 중… 잠시 그대로 서 주세요.', 'ok');
    setStartButton('등록 중…', true);
    showBigNotice('기준 자세', 800, false);
  } else {
    s.userStartedMeasure = true;
    s.autoChain = false;
    const tg = t.targets[s.targetIndex];
    const m = MOTIONS[tg.motionId];
    s.valueWindow = []; s.extremeWindow = [];
    // v1.4.0 — 항목별 품질·보상작용·부드러움 수집 상태 초기화
    s.lastAcceptedAt = null; s.trackSeries = []; s.compMap = {}; s.trackFrames = 0;
    s.segOutliersItem = 0; s.angleRejects = 0; s._recentSeg = [];
    // 직전 동작 자세의 스무딩 잔상이 새 동작 시작값(startValue)을 오염시키지 않도록 필터 초기화
    viewerState.filter.reset();
    const label = `${tg.side ? `${SIDE_KO[tg.side]} ` : ''}${m.nameKo}`;
    if (source === 'auto') {
      // 안정 대기 게이트 — 최소 쿨다운(autoCooldownMs) + 기본 자세 복귀가 확인돼야 움직임 감지 시작
      s.phase = 'gate'; s.phaseStart = performance.now(); s.startValue = null; s.extreme = null;
      app.audio.speak(`${label}. 준비`);
      showBigNotice('안정 대기', 1000, false);
      setGuideStatus('안정 대기 — 기본 자세로 돌아가 잠시 기다리면 시작합니다.', '');
      setStartButton('준비 중…', true);
    } else {
      s.phase = 'armed'; s.phaseStart = performance.now(); s.startValue = null; s.extreme = null;
      app.audio.speak('시작');
      app.lastAnnouncement = { text: '시작', at: Date.now() };
      showBigNotice('시작!', 900, true);
      setGuideStatus(s.reMeasureNotice ? `${s.reMeasureNotice} · 움직임을 감지하고 있습니다…` : '움직임을 감지하고 있습니다…', s.reMeasureNotice ? 'ok' : '');
      setStartButton('측정 중…', true);
    }
  }
  updatePrevButton();
}

/* ── v1.4.0 품질 배지 · 보상작용 칩 도우미 ── */
function updateQualityBadge(stateObj, segEval, rawValue = undefined) {
  const el = $('#hudQuality');
  if (!el) return;
  const st = stateObj || app.qualityScratch;
  if (!st) return;
  if (!Array.isArray(st._recentSeg)) st._recentSeg = [];
  st._recentSeg.push(segEval?.ok === false ? 1 : 0);
  if (st._recentSeg.length > 30) st._recentSeg.shift();
  const rate = st._recentSeg.reduce((a, b) => a + b, 0) / Math.max(1, st._recentSeg.length);
  let label = '인식 양호'; let ok = true;
  if (segEval?.ok === false) { label = '분절 길이 이상'; ok = false; }
  else if (rate >= 0.2 || rawValue === null) { label = '흔들림 주의'; ok = false; }
  el.classList.remove('hidden');
  el.textContent = label;
  el.classList.toggle('ok', ok);
  el.classList.toggle('warn', !ok);
  if (stateObj) stateObj.qualityState = label;
}

function collectCompensations(s, flags) {
  if (!s.compMap) s.compMap = {};
  s.trackFrames = (s.trackFrames || 0) + 1;
  for (const f of flags || []) {
    const e = s.compMap[f.type] || (s.compMap[f.type] = { type: f.type, label: f.label, count: 0, peak: f.value, text: f.text });
    e.count += 1;
    if (Math.abs(f.value) >= Math.abs(e.peak)) { e.peak = f.value; e.text = f.text; }
  }
}

let lastChipText = '';
function showCompChips(flags) {
  const el = $('#compChips');
  if (!el) return;
  const arr = (flags || []).map((f) => f.text);
  const key = arr.join('|');
  if (key === lastChipText) return;
  lastChipText = key;
  if (!arr.length) { el.innerHTML = ''; el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.innerHTML = arr.map((t) => `<span class="comp-chip">⚠ ${esc(t)}</span>`).join('');
}

function handlePoseFrame(now, fr) {
  if (app.calibMode?.active) { handleCalibFrame(now, fr); return; }
  const s = app.session;
  if (!s) return;
  if (s.type === 'rom') {
    const t = s.tasks[s.taskIndex];
    if (!t) return;
    if (t.kind === 'calibrate') {
      updateQualityBadge(s, { ok: true });
      if (s.phase === 'calibrating') {
        s.calibFrames.push(fr.world);
        if (now - s.phaseStart >= 900) finishCalibration(now);
      }
      return;
    }
    const target = t.targets[s.targetIndex];
    const motion = MOTIONS[target.motionId];
    const baseline = s.baselines[t.view] || null;
    const cal = calibrationFor(s.patientId);
    // v1.4.0 — 카메라 롤 보정(프레임 강체 회전): 해부학 각도는 불변, 화면 기준 지표만 보정
    const world = cal?.cameraRollDeg ? applyCameraRoll(fr.world, cal.cameraRollDeg) : fr.world;
    // v1.4.0 — 분절 길이 일관성 게이트 (Sports2D 영감): 기준 대비 벗어난 프레임은 측정에서 제외
    const segRef = cal?.segments || baseline?.segments || null;
    const segEval = segRef ? evaluateSegmentQuality(world, segRef) : { ok: true, flagged: [], maxDevPct: 0 };
    if (!segEval.ok) {
      if (s.phase === 'tracking') s.segOutliersItem = (s.segOutliersItem || 0) + 1;
      updateQualityBadge(s, segEval);
      s.lastSegOutlier = segEval.flagged;
      showCompChips([]);
      return;
    }
    const raw = computeRaw(world, baseline, app.settings.visibilityThreshold);
    const rawValue = computeAngle(motion, target.side, raw, baseline);
    const value = smoothRomValue(s, rawValue, now);
    s.currentValue = value;
    s.lastRaw = raw;
    s.lastRawValue = rawValue;
    updateQualityBadge(s, segEval, rawValue);
    updateLiveHud(s, motion, target, value);
    // v1.4.0 — 보상작용 감지 (rehabitation 영감): tracking 중 프레임 플래그를 항목 단위로 병합
    if (s.phase === 'tracking' && baseline) {
      const flags = detectCompensation(target.motionId, target.side, raw, baseline, cal);
      collectCompensations(s, flags);
      showCompChips(flags);
    } else if (s.phase !== 'tracking') {
      showCompChips([]);
    }
    processRomValue(now, value, motion, target, s, t);
  } else if (s.type === 'balance') {
    if (s.phase === 'stance') processBalanceFrame(now, fr);
  }
}

function finishCalibration(now) {
  const s = app.session;
  const t = s.tasks[s.taskIndex];
  const frames = s.calibFrames.splice(0);
  const baseline = buildBaselineFromFrames(frames);
  if (!baseline || frames.length < 3) {
    s.phase = 'guide';
    setGuideStatus('관절점 신뢰도가 낮아 기준 자세를 등록하지 못했습니다. 전신이 보이게 조정한 뒤 다시 시작해 주세요.', 'warn');
    setStartButton('시작', false);
    if (app.settings.simulation && app.settings.demoAutoStart) scheduleAutoStart();
    return;
  }
  s.baselines[t.view] = baseline;
  baseline.segments = buildSegmentReference(frames);   // v1.4.0 — 뷰별 분절 기준 길이 (개인 기준)
  s.phase = 'recorded'; s.phaseStart = now;
  app.audio.beep(1040, 0.14);
  app.audio.flash('#e6fffa', 240);
  showRecordedToast(`${VIEWS[t.view].nameKo} 기준 자세 등록 완료`);
  setGuideStatus('기준 자세가 등록되었습니다.', 'ok');
  setStartButton('등록 완료', true);
  renderSessionPanel();
  const token = app.sessionToken;
  clearTimeout(app._advanceTimer);
  app._advanceTimer = setTimeout(() => {
    if (app.session !== s || app.sessionToken !== token) return;
    s.taskIndex += 1; s.targetIndex = 0;
    if (s.taskIndex >= s.tasks.length) finishSession(); else beginTask();
  }, 550);
}

function processRomValue(now, value, motion, target, s, t) {
  // 안정 대기 게이트 — 자동 진행 직후 최소 쿨다운 + 기본 자세(0° 근처) 복귀 확인 뒤에만 움직임 감지 시작
  if (s.phase === 'gate') {
    const cooldown = Math.max(0, Number(app.settings.autoCooldownMs) || AUTO_COOLDOWN_DEFAULT);
    const elapsed = now - s.phaseStart;
    if (elapsed < cooldown) return;
    const tol = Math.max(12, (motion.minMove || 10) * 1.2);
    const lowOk = motion.staticOk ? true : (value == null || Math.abs(value) <= tol);
    if (!lowOk && elapsed < cooldown + GATE_EXTRA_WAIT_MS) return;
    s.phase = 'armed'; s.phaseStart = now; s.startValue = null; s.extreme = null; s.valueWindow = []; s.extremeWindow = [];
    s.lastAcceptedAt = null; s.trackSeries = []; s.compMap = {}; s.trackFrames = 0;
    s.segOutliersItem = 0; s.angleRejects = 0; s._recentSeg = [];
    app.audio.beep(880, 0.06);
    app.lastAnnouncement = { text: '시작', at: Date.now() };
    showBigNotice('시작!', 900, true);
    app.audio.speak('시작');
    setGuideStatus(s.reMeasureNotice ? `${s.reMeasureNotice} · 움직임을 감지하고 있습니다…` : '움직임을 감지하고 있습니다…', s.reMeasureNotice ? 'ok' : '');
    setStartButton('측정 중…', true);
    updatePrevButton();
    return;
  }
  if (s.phase === 'armed') {
    if (now - s.phaseStart > 25000) {
      s.phase = 'guide';
      s.valueWindow = [];
      setGuideStatus('움직임이 감지되지 않았습니다. 자세를 확인한 뒤 다시 ‘시작’을 누르거나, 통증 등으로 어렵다면 ‘다음 →’으로 건너뛰세요.', 'warn');
      setStartButton('시작', false);
      updatePrevButton();
      if (app.settings.simulation && app.settings.demoAutoStart) scheduleAutoStart();
      return;
    }
    if (value == null) return;
    if (s.startValue == null) s.startValue = value;
    const span = Math.abs(motion.aaos[1] - motion.aaos[0]) || 20;
    // 동작별 유의미한 최소 움직임(minMove) — 흔들림만으로 시작→정지→캡처되는 헛찍힘 방지
    const startTh = motion.staticOk ? 2 : (motion.minMove != null ? motion.minMove : (motion.track === 'min' ? 8 : Math.max(8, Math.min(20, span * 0.1))));
    let moved;
    if (motion.track === 'min') moved = (value - s.startValue) >= startTh;
    else if (motion.staticOk) moved = value >= 2;
    else moved = (value - s.startValue) >= startTh;
    if (moved) {
      s.phase = 'tracking'; s.trackingStartAt = now;
      s.extreme = value; s.lastImprove = now; s.extremeWindow = [value];
      // v1.4.0 — 부드러움(SPARC/LDLJ) 계산용 각도 시계열 시작 (시작값 → 현재값)
      s.trackSeries = [];
      if (s.startValue != null && Number.isFinite(s.startValue)) s.trackSeries.push({ t: 0, a: s.startValue });
      s.trackSeries.push({ t: 0.02, a: value });
      setGuideStatus('최대 자세에서 약 1초 정지하면 자동으로 기록됩니다.', 'ok');
      setStartButton('측정 중…', true);
    }
    return;
  }
  if (s.phase === 'tracking') {
    if (value != null) {
      // v1.4.0 — 부드러움·최대 각속도용 시계열 표본
      if (!Array.isArray(s.trackSeries)) s.trackSeries = [];
      const tt = (now - s.trackingStartAt) / 1000;
      if (!s.trackSeries.length || tt > s.trackSeries[s.trackSeries.length - 1].t + 0.001) {
        s.trackSeries.push({ t: Math.round(tt * 1000) / 1000, a: value });
      }
      const isMin = motion.track === 'min';
      const improved = isMin ? value < s.extreme - 0.25 : value > s.extreme + 0.25;
      if (improved) {
        s.extreme = value; s.lastImprove = now;
        s.extremeWindow = [value];
      } else if (Math.abs(value - s.extreme) <= ROM_EXTREME_TOL) {
        // 실제 도달해 정지한 구간의 최근 프레임을 모아 중앙값으로 기록(단일 프레임 스파이크 차단)
        if (!Array.isArray(s.extremeWindow)) s.extremeWindow = [s.extreme];
        s.extremeWindow.push(value);
        while (s.extremeWindow.length > ROM_HOLD_MEDIAN_N) s.extremeWindow.shift();
      }
    }
    // 저신뢰(wrist 등)로 value 가 null 이어도 정지 시간이 충분히 지났으면 보유한 최대 구간으로 기록한다
    const stable = now - s.lastImprove;
    if (s.extreme != null && stable >= HOLD_MS && now - s.trackingStartAt >= HOLD_MS) {
      recordRomValue(now, motion, target, t, s);
    }
  }
}

/** 최대(또는 최소) 구간 중앙값 — 최근 3~5프레임 창이 비어 있으면 극값을 그대로 사용 */
function pickHoldMedian(windowVals, extreme) {
  const vals = (Array.isArray(windowVals) && windowVals.length ? windowVals : [extreme]).filter((v) => v != null && Number.isFinite(v));
  if (!vals.length) return extreme;
  return medianOfWindow(vals.slice(-ROM_HOLD_MEDIAN_N));
}

function recordRomValue(now, motion, target, t, s) {
  const rounded = Math.round(pickHoldMedian(s.extremeWindow, s.extreme));
  // v1.4.0 — 보상작용 플래그·부드러움 지표·프레임 통계를 항목에 함께 기록
  const compensations = aggregateCompensations(s.compMap);
  const smooth = computeSmoothness(s.trackSeries || []);
  const quality = {
    grade: smooth.grade, gradeLabel: smooth.grade || '—',
    sparc: smooth.sparc, ldlj: smooth.ldlj, maxVelocity: smooth.maxVelocity,
    n: smooth.n, duration: smooth.duration,
  };
  s.results.push({
    motionId: target.motionId, side: target.side || null, view: t.view, value: rounded, recordedAt: nowIso(),
    compensations, quality,
    frames: { total: s.trackFrames || 0, segOutliers: s.segOutliersItem || 0, angleRejects: s.angleRejects || 0 },
  });
  s.phase = 'recorded'; s.phaseStart = now;
  s.reMeasureNotice = null;
  showCompChips([]);
  app.audio.shutter();
  app.audio.flash('#ffffff', 420);
  const label = `${motion.nameKo}${target.side ? ` · ${SIDE_KO[target.side]}` : ''}`;
  showRecordedToast(`기록 ${label} — ${rounded}°`);
  const nextInfo = peekNextTarget(s, t);
  const autoNext = !!app.settings.autoAdvanceMeasure && !!nextInfo && nextInfo.task?.kind === 'measure';
  s.autoChain = autoNext;
  setGuideStatus(`기록되었습니다: ${rounded}°${autoNext ? ' · 잠시 후 다음 동작을 자동으로 시작합니다' : ''}`, 'ok');
  if (autoNext) app.audio.speak('기록 완료');
  setStartButton('기록 완료', true);
  updateLiveHud(s, motion, target, s.currentValue != null ? s.currentValue : rounded);
  const live = $('#liveAngle'); if (live) live.textContent = `${rounded}°`;
  const peakEl = $('#livePeak'); if (peakEl) peakEl.textContent = `${rounded}°`;
  renderSessionPanel();
  const token = app.sessionToken;
  clearTimeout(app._advanceTimer);
  app._advanceTimer = setTimeout(() => {
    if (app.session !== s || app.sessionToken !== token) return;
    advanceTarget();
  }, autoNext ? AUTO_ADVANCE_MS : 650);
}

function advanceTarget() {
  const s = app.session;
  if (!s) return;
  const t = s.tasks[s.taskIndex];
  if (s.targetIndex + 1 < t.targets.length) {
    s.targetIndex += 1;
    beginTarget();
    return;
  }
  s.taskIndex += 1; s.targetIndex = 0;
  if (s.taskIndex >= s.tasks.length) { finishSession(); return; }
  beginTask();
}

/* ════════════════════════ 균형 세션 ════════════════════════ */

function beginBalanceFoot() {
  const s = app.session;
  s.phase = 'guide'; s.phaseStart = performance.now();
  s.traj = []; s.refCom = null; s.footDownSince = null; s.lastSampleAt = 0;
  const f = s.feet[s.footIndex];
  hideRecordedToast();
  showCountdownForGuide(f);
  setStartButton('시작', false);
  renderSessionPanel();
  app.audio.speak(`${f.label}로 서 주세요. 반대쪽 발을 바닥에서 떼고, 준비되면 시작을 눌러 주세요. 10초 동안 유지합니다.`);
  setGuideStatus('준비되면 아래 ‘시작’을 누르세요.');
  if (app.settings.simulation && app.settings.demoAutoStart) scheduleAutoStart();
}

function showCountdownForGuide(f) {
  $('#guideStep').textContent = `${app.session.footIndex + 1} / ${app.session.feet.length} · 외발서기`;
  $('#guideTitle').textContent = `${f.label} 외발서기 (10초)`;
  $('#guideSub').textContent = `${f.label}로 서기 · 반대쪽 발은 바닥에서 떼기`;
  $('#guideText').textContent = `${f.label}로 서서 반대쪽 발을 바닥에서 떼고, 흔들리지 않게 최대 10초 동안 유지해 주세요.`;
  $('#guideTip').textContent = '‘시작’을 누르면 3·2·1 카운트다운 후 측정이 시작됩니다 · 반대쪽 발이 바닥에 닿으면 그 시점까지 기록';
  $('#guideText').classList.remove('hidden');
  $('#guideTip').classList.remove('hidden');
  $('#guideSub').classList.remove('hidden');
  $('#guideLive').classList.add('hidden');
  hideCountdown();
}

function startBalanceFlow() {
  const s = app.session;
  if (!s || s.phase !== 'guide') return;
  app.audio.unlock();
  clearTimeout(app._autoStartTimer);
  s.phase = 'countdown'; s.phaseStart = performance.now();
  const token = app.sessionToken;
  let n = 3;
  const tick = () => {
    if (app.session !== s || app.sessionToken !== token) return;
    if (n > 0) {
      showCountdown(String(n));
      app.audio.beep(660, 0.12);
      app.audio.speak(['삼', '이', '일'][3 - n]);
      setGuideStatus(`카운트다운 ${n}…`, 'ok');
      n -= 1;
      setTimeout(tick, 750);
    } else {
      showCountdown('시작!', true);
      setTimeout(() => { if (app.session === s && s.phase === 'stance') showCountdown('10.0'); }, 620);
      app.audio.beep(990, 0.2);
      app.audio.speak('시작');
      app.lastAnnouncement = { text: '시작', at: Date.now() };
      s.phase = 'stance'; s.phaseStart = performance.now();
      s.traj = []; s.refCom = null; s.footDownSince = null; s.lastSampleAt = 0;
      $('#guideText').classList.add('hidden'); $('#guideTip').classList.add('hidden'); $('#guideSub').classList.add('hidden');
      setGuideStatus('외발서기 유지 중…', 'ok');
      setStartButton('측정 중…', true);
      renderSessionPanel();
    }
  };
  tick();
}

function processBalanceFrame(now, fr) {
  const s = app.session;
  const f = s.feet[s.footIndex];
  const elapsed = (now - s.phaseStart) / 1000;
  if (elapsed >= 10) { endBalanceStance(10); return; }
  const com = computeCenterOfMass(fr.world, app.settings.visibilityThreshold);
  if (com) {
    if (!s.refCom) s.refCom = { x: com.x, z: com.z };
    const ml = (com.x - s.refCom.x) * 1000;
    const ap = (com.z - s.refCom.z) * 1000;
    if (now - s.lastSampleAt >= 33) {
      s.traj.push([Math.round(elapsed * 100) / 100, Math.round(ml * 10) / 10, Math.round(ap * 10) / 10]);
      s.lastSampleAt = now;
    }
  }
  if (viewerState.source === 'camera' && fr.image) {
    const stanceIdx = f.foot === 'right' ? 28 : 27;
    const liftedIdx = f.foot === 'right' ? 27 : 28;
    const sy = fr.image[stanceIdx]?.y; const ly = fr.image[liftedIdx]?.y;
    if (sy != null && ly != null) {
      if (ly > sy - 0.055) {
        if (!s.footDownSince) s.footDownSince = now;
        if (now - s.footDownSince > 350) {
          setGuideStatus('발이 바닥에 닿아 측정을 종료했습니다.', 'warn');
          endBalanceStance(elapsed);
          return;
        }
      } else s.footDownSince = null;
    }
  }
  const remain = Math.max(0, 10 - elapsed);
  showCountdown(remain.toFixed(1));
  setGuideStatus(`외발서기 유지 중… 남은 시간 ${remain.toFixed(1)}초`, 'ok');
}

function endBalanceStance(duration) {
  const s = app.session;
  if (!s || s.phase !== 'stance') return;
  s.phase = 'transition';
  app.audio.beep(1040, 0.18);
  const f = s.feet[s.footIndex];
  const dur = Math.round(Math.min(10, Math.max(0, duration)) * 100) / 100;
  s.feetResults[f.foot] = { duration: dur, trajectory: s.traj.slice() };
  hideCountdown();
  showRecordedToast(`${f.label} 기록 완료 — ${dur.toFixed(1)}초`);
  setGuideStatus(`${f.label} 기록 완료: ${dur.toFixed(1)}초`, 'ok');
  renderSessionPanel();
  const token = app.sessionToken;
  setTimeout(() => {
    if (app.session !== s || app.sessionToken !== token) return;
    if (s.footIndex + 1 < s.feet.length) { s.footIndex += 1; beginBalanceFoot(); }
    else finishSession();
  }, 1000);
}

/* ════════════════════════ 세션 패널 (최소화 시 보임) ════════════════════════ */

function renderSessionPanel() {
  const s = app.session;
  const panel = $('#sessionPanel');
  if (!s || !panel) return;
  const patient = app.patients.find((p) => p.id === s.patientId);
  if (s.type === 'rom') {
    const t = s.tasks[s.taskIndex];
    const total = s.tasks.length;
    const resMap = new Map(s.results.map((r) => [`${r.motionId}__${r.side || 'N'}`, r]));
    let items = '';
    for (const task of s.tasks) {
      const isCurrentTask = task === t;
      if (task.kind === 'calibrate') {
        items += `<li class="task-item ${s.baselines[task.view] ? 'done' : 'ready'} ${isCurrentTask && !task.targets.length && task.kind === 'calibrate' ? 'current' : ''}"><span class="ti-name">${VIEWS[task.view].nameKo} · 준비 자세</span><span class="ti-val">${s.baselines[task.view] ? '기준 등록' : '—'}</span></li>`;
        continue;
      }
      for (const tg of task.targets) {
        const key = `${tg.motionId}__${tg.side || 'N'}`;
        const m = MOTIONS[tg.motionId];
        const isCur = isCurrentTask && (task.isGroup || task.targets[s.targetIndex] === tg);
        const res = resMap.get(key);
        const val = res ? res.value : undefined;
        const skipped = !!res?.skipped;
        items += `<li class="task-item ${res ? 'done' : ''} ${skipped ? 'skipped' : ''} ${isCur ? 'current' : ''}"><span class="ti-name">${m.nameKo}${tg.side ? ` · ${SIDE_KO[tg.side]}` : ''}</span><span class="ti-val">${skipped ? '건너뜀' : val != null ? `${val}°` : '—'}</span></li>`;
      }
    }
    const curTitle = t ? (t.kind === 'calibrate' ? `${VIEWS[t.view].nameKo} · 준비 자세` : t.isGroup ? t.title : `${t.title}${t.side ? ` · ${SIDE_KO[t.side]}` : ''}`) : '';
    panel.innerHTML = `<div class="sp-head"><span class="chip">환자 ${esc(patient?.name || '')}</span><h2>관절가동범위 측정${s.mode === 'remeasure' ? ' (재측정)' : ''}</h2><span class="chip">${calibrationFor(s.patientId) ? '캘리 적용됨' : '캘리 미적용'}</span></div>
      <div class="sp-progress">단계 ${s.taskIndex + 1} / ${total} · ${esc(curTitle)} · 기록 ${s.results.length}개 · 품질: ${esc(s.qualityState || '—')}</div>
      <p class="sp-note">뷰어가 최소화되었습니다. 우측 하단 뷰어의 ‘▴ 전체화면’을 누르면 다시 크게 볼 수 있습니다.</p>
      <ol class="task-list">${items}</ol>`;
  } else {
    const f = s.feet[s.footIndex];
    const rows = s.feet.map((ft, i) => {
      const r = s.feetResults[ft.foot];
      const cur = i === s.footIndex && s.phase !== 'transition' && s.phase !== 'done';
      return `<li class="task-item ${r ? 'done' : ''} ${cur ? 'current' : ''}"><span class="ti-name">${ft.label} 외발서기 (10초)</span><span class="ti-val">${r ? `${r.duration.toFixed(1)}초` : '—'}</span></li>`;
    }).join('');
    panel.innerHTML = `<div class="sp-head"><span class="chip">환자 ${esc(patient?.name || '')}</span><h2>균형능력평가</h2></div>
      <div class="sp-progress">${f.label} · ${s.feet.length}번 중 ${s.footIndex + 1}번째 · 상태: ${esc(s.phase)}</div>
      <p class="sp-note">뷰어가 최소화되었습니다. 우측 하단 뷰어의 ‘▴ 전체화면’을 누르면 다시 크게 볼 수 있습니다.</p>
      <ol class="task-list">${rows}</ol>`;
  }
  updatePrevButton();
}

/* ════════════════════════ 세션 종료 · 저장 ════════════════════════ */

async function finishSession() {
  const s = app.session;
  if (!s) return;
  const token = app.sessionToken;
  s.phase = 'done';
  hideCountdown(); hideRecordedToast();
  stopViewerLoop();
  let saved;
  if (s.type === 'rom') {
    if (s.mode === 'remeasure') {
      const base = app.result.assessment;
      base.items = base.items.map((it) => {
        const nv = s.results.find((r) => r.motionId === it.motionId && (r.side || null) === (it.side || null));
        if (!nv) return it;
        if (nv.skipped) {
          base.editHistory = [...(base.editHistory || []), { at: nowIso(), type: 'skip', rowId: `${it.motionId}__${it.side || 'N'}`, from: it.value, to: null }];
          return { ...it, value: null, skipped: true, recordedAt: nv.recordedAt, editedAt: nowIso() };
        }
        base.editHistory = [...(base.editHistory || []), { at: nowIso(), type: 'remeasure', rowId: `${it.motionId}__${it.side || 'N'}`, from: it.value, to: nv.value }];
        return { ...it, value: nv.value, skipped: false, recordedAt: nv.recordedAt, editedAt: nowIso(), compensations: nv.compensations || [], quality: nv.quality || it.quality || null, frames: nv.frames || null };
      });
      base.updatedAt = nowIso();
      base.calibration = calibrationMeta(calibrationFor(base.patientId));
      {
        const part = app.patients.find((x) => x.id === base.patientId) || null;
        const sum = summarizeRom(buildRomRows(base, part, null));
        base.qualitySummary = { compensationItems: sum.compensationItems, compensationEvents: sum.compensationEvents, qualityCaution: sum.qualityCaution, smoothCounts: sum.smoothCounts };
      }
      saved = await app.store.saveAssessment(base);
      app.session = null;
      closeAssessScreen();
      await reloadData();
      openResult(saved.id);
      toast('재측정 완료 — 선택 항목 값이 갱신되었습니다.', 'ok');
      app.audio.speak('재측정이 완료되었습니다.');
      app.audio.flash('#d6fff2', 420);
      return;
    }
    const assessment = {
      type: 'rom', patientId: s.patientId, views: [...new Set(s.tasks.map((t) => t.view))],
      items: s.results.slice(), pain: emptyPain(), editHistory: [],
      calibration: calibrationMeta(calibrationFor(s.patientId)),
      schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION,
    };
    {
      const part = app.patients.find((p) => p.id === s.patientId) || null;
      const sum = summarizeRom(buildRomRows(assessment, part, null));
      assessment.qualitySummary = { compensationItems: sum.compensationItems, compensationEvents: sum.compensationEvents, qualityCaution: sum.qualityCaution, smoothCounts: sum.smoothCounts };
    }
    saved = await app.store.saveAssessment(assessment);
  } else {
    const right = s.feetResults.right || { duration: 0, trajectory: [] };
    const left = s.feetResults.left || { duration: 0, trajectory: [] };
    const result = buildBalanceResult(right, left);
    const balance = {
      ...result,
      duration: { right: right.duration, left: left.duration },
      trajectories: {
        right: downsampleTrajectory(right.trajectory, 80),
        left: downsampleTrajectory(left.trajectory, 80),
      },
    };
    const assessment = {
      type: 'balance', patientId: s.patientId, views: ['front'], items: [],
      pain: emptyPain(), editHistory: [], balance,
      calibration: calibrationMeta(calibrationFor(s.patientId)),
      schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION,
    };
    saved = await app.store.saveAssessment(assessment);
  }
  app.session = null;
  closeAssessScreen();
  await reloadData();
  openResult(saved.id);
  app.audio.speak('측정이 완료되었습니다.');
  app.audio.flash('#d6fff2', 420);
  if (typeof app.onSessionFinished === 'function') app.onSessionFinished(saved);
}

async function abortAssessment(skipConfirm = false) {
  const s = app.session;
  if (!s) return;
  const doAbort = () => {
    app.sessionToken = (app.sessionToken || 0) + 1;
    clearTimeout(app._autoStartTimer);
    clearTimeout(app._autoArmTimer);
    clearTimeout(app._advanceTimer);
    app.session = null;
    stopViewerLoop();
    closeAssessScreen();
    updatePrevButton();
    app.audio.stopSpeech();
    if (app.result?.assessment) { showScreen('result'); renderResultScreen(); } else { showScreen(app.setup ? 'setup' : 'home'); }
  };
  if (skipConfirm) { doAbort(); return; }
  confirmModal({
    title: '측정을 중단할까요?',
    body: s.mode === 'remeasure' ? '이번 재측정에서 새로 기록한 값은 버려지고 기존 값이 유지됩니다.' : '지금까지 기록한 값은 저장되지 않습니다.',
    confirmLabel: '중단', cancelLabel: '계속 측정', danger: true,
    onConfirm: doAbort,
  });
}

/* ════════════════════════ 결과지 ════════════════════════ */

function findPreviousAssessment(assessment) {
  const older = app.assessments.filter((a) => a.patientId === assessment.patientId && a.type === assessment.type && a.id !== assessment.id && (a.createdAt || '') < (assessment.createdAt || ''));
  older.sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));
  return older[0] || null;
}

function rebuildBalanceFromAssessment(a) {
  const b = a.balance;
  if (!b) return null;
  return buildBalanceResult(
    { duration: b.duration?.right ?? b.right?.duration ?? 0, trajectory: b.trajectories?.right || [] },
    { duration: b.duration?.left ?? b.left?.duration ?? 0, trajectory: b.trajectories?.left || [] },
  );
}

function openResult(assessmentId) {
  const assessment = app.assessments.find((a) => a.id === assessmentId);
  if (!assessment) return;
  const patient = app.patients.find((p) => p.id === assessment.patientId) || null;
  const prev = findPreviousAssessment(assessment);
  const selected = new Set();
  app.result = {
    assessment, patient, prev, rows: null, balance: null,
    selectedForRemeasure: selected,
  };
  showScreen('result');
  renderResultScreen();
}

function painCardHtml(assessment) {
  const p = assessment.pain || {};
  const on = p.present === true;
  return `<section class="pain-card" id="painCard">
    <h3>통증 확인 (측정 후 치료사가 기록)</h3>
    <div class="pain-row">
      <label class="pain-radio"><input type="radio" name="painPresent" value="yes" ${on ? 'checked' : ''}> 통증 있음</label>
      <label class="pain-radio"><input type="radio" name="painPresent" value="no" ${p.present === false ? 'checked' : ''}> 통증 없음</label>
      <span class="muted small">통증 여부·부위·VAS를 별도로 기록합니다. 진단·치료 권고 표현은 사용하지 않습니다.</span>
      <span class="pain-saved" id="painSaved"></span>
    </div>
    <div class="pain-fields ${on ? '' : 'hidden'}" id="painFields">
      <label>부위 <input type="text" id="painLocation" class="input" value="${esc(p.location || '')}" placeholder="예: 오른쪽 앞어깨"></label>
      <label>VAS <input type="number" id="painVas" class="input" min="0" max="10" step="1" value="${p.vas ?? ''}" placeholder="0–10"> / 10</label>
      <label>메모 <input type="text" id="painMemo" class="input" value="${esc(p.memo || '')}" placeholder="예: 통증 유발 동작·양상"></label>
      <button type="button" class="btn small-btn" id="btnSavePain">통증 기록 저장</button>
    </div>
  </section>`;
}

function qualityCellHtml(r) {
  if (r.skipped) return '—';
  const q = r.quality;
  if (!q || (!q.grade && q.maxVelocity == null)) return '<span class="muted">—</span>';
  if (!q.grade) {
    return `<span class="muted">—</span>${q.maxVelocity != null ? `<span class="item-view"> 최대 ${q.maxVelocity}°/s</span>` : ''}`;
  }
  const cls = q.grade === '불규칙' ? 'q-bad' : q.grade === '매끄러움' ? 'q-good' : 'q-mid';
  return `<span class="quality-badge ${cls}">${esc(q.grade)}</span>${q.sparc != null ? `<span class="item-view"> SPARC ${q.sparc} · 최대 ${q.maxVelocity ?? '—'}°/s</span>` : ''}`;
}

function compCellHtml(r) {
  if (r.skipped) return '—';
  const comps = r.compensations || [];
  if (!comps.length) return '<span class="muted">—</span>';
  return comps.map((c) => `<span class="comp-badge">⚠ ${esc(c.text)}</span>`).join(' ');
}

function romQualityPanelHtml(R, sum) {
  const { assessment, rows } = R;
  const cal = assessment.calibration;
  const calLine = cal?.applied ? `적용됨 — ${esc(formatCalibrationSummary(cal))}` : '미적용';
  const measured = rows.filter((r) => !r.skipped);
  const detailRows = measured.filter((r) => (r.quality && (r.quality.grade || r.quality.maxVelocity != null))
    || (r.compensations || []).length || r.frames?.segOutliers || r.frames?.angleRejects);
  const badgeCls = (g) => (g === '불규칙' ? 'q-bad' : g === '매끄러움' ? 'q-good' : 'q-mid');
  const body = detailRows.map((r) => {
    const q = r.quality || {};
    const comps = r.compensations || [];
    return `<tr data-quality-row="${r.rowId}">
      <td><span class="item-name">${esc(r.nameKo)}${r.side ? `<span class="side-chip">${SIDE_KO[r.side]}</span>` : ''}</span></td>
      <td>${q.grade ? `<span class="quality-badge ${badgeCls(q.grade)}">${esc(q.grade)}</span>` : '—'}</td>
      <td class="num">${q.sparc != null ? q.sparc : '—'}</td>
      <td class="num">${q.ldlj != null ? q.ldlj : '—'}</td>
      <td class="num">${q.maxVelocity != null ? `${q.maxVelocity}°/s` : '—'}</td>
      <td class="num">${q.n != null ? q.n : '—'}</td>
      <td>${comps.length ? comps.map((c) => `<span class="comp-badge">⚠ ${esc(c.text)} <span class="muted">×${c.count}프레임</span></span>`).join(' ') : '<span class="muted">없음</span>'}</td>
      <td class="num">${r.frames?.segOutliers ?? 0} / ${r.frames?.angleRejects ?? 0}</td>
    </tr>`;
  }).join('');
  return `<section class="result-panel" id="romQualityPanel">
    <h3>움직임 품질 · 보상작용 관찰</h3>
    <div class="quality-summary">
      <span class="sum-chip" id="qualityCalChip">캘리브레이션: ${calLine}</span>
      <span class="sum-chip ${sum.compensationEvents ? 'warn' : ''}">보상작용 발생 ${sum.compensationEvents}건 (항목 ${sum.compensationItems})</span>
      <span class="sum-chip ${sum.qualityCaution ? 'warn' : ''}">품질 주의 ${sum.qualityCaution}건</span>
      <span class="sum-chip">부드러움 매끄러움 ${sum.smoothCounts.매끄러움} · 보통 ${sum.smoothCounts.보통} · 불규칙 ${sum.smoothCounts.불규칙}</span>
    </div>
    ${detailRows.length ? `<div class="table-wrap"><table class="result-table" id="romQualityTable" style="min-width:920px">
      <thead><tr><th>항목</th><th>부드러움</th><th class="num">SPARC</th><th class="num">LDLJ</th><th class="num">최대 각속도</th><th class="num">표본 수</th><th>보상작용 (관찰)</th><th class="num">분절 이상 / 급변 제외</th></tr></thead>
      <tbody>${body}</tbody></table></div>` : '<p class="muted small">기록된 품질 · 보상작용 지표가 없습니다.</p>'}
    <p class="footnote">· 부드러움 등급은 SPARC(스펙트럼 호장, Balasubramanian 등 2015) 기준 매끄러움(≥ −1.8) / 보통(≥ −2.8) / 불규칙이며, 표본이 적으면 ‘—’로 표시합니다. LDLJ는 로그 무차원 저크입니다.
      · 보상작용은 화면 · 기준 자세 기준으로 측정 중 관찰된 수치(체간 기울기 · 어깨 으쓱 · 골반 기울기 · 체간 회전)만 기록하며, 진단이나 치료 권고가 아닙니다. · 최대 각속도 · SPARC는 임상 참고용 지표입니다.</p>
  </section>`;
}

function romResultHtml(R) {
  const { assessment, patient, prev, rows } = R;
  const sum = summarizeRom(rows);
  const viewsLabel = (assessment.views || []).map((v) => VIEWS[v]?.nameKo || v).join(' → ');
  const age = ageFromBirth(patient?.birthDate);
  const selected = R.selectedForRemeasure || new Set();
  const badge = (st, pct) => (st === '건너뜀' ? 'status-skipped' : st === '정상' ? 'status-normal' : st === '증가' ? 'status-increase' : (pct >= 50 ? 'status-limit' : 'status-warn'));
  const rowsHtml = rows.map((r) => {
    const skipped = !!r.skipped;
    const diffCls = skipped ? 'diff-zero' : r.diff < 0 ? 'diff-neg' : r.diff > 0 ? 'diff-pos' : 'diff-zero';
    const diffTxt = skipped ? '—' : `${r.diff > 0 ? '+' : ''}${r.diff}°`;
    const valueCell = skipped
      ? '<span class="value-skipped">—</span>'
      : `<button type="button" class="value-btn ${r.editedAt ? 'edited' : ''}" data-edit-row="${r.rowId}" title="눌러서 최대값 수정">${r.value}°</button>`;
    return `<tr data-row-id="${r.rowId}" class="${selected.has(r.rowId) ? 'selected-row' : ''}${skipped ? ' skipped-row' : ''}">
      <td class="no-print col-check"><input type="checkbox" class="remeasure-check" data-row-id="${r.rowId}" ${selected.has(r.rowId) ? 'checked' : ''} aria-label="재측정 선택 ${esc(r.nameKo)}"></td>
      <td><span class="item-name">${esc(r.nameKo)}${r.side ? `<span class="side-chip">${SIDE_KO[r.side]}</span>` : ''}</span><span class="item-view">${VIEWS[r.view]?.nameKo || r.view} · ${esc(r.nameEn)}</span></td>
      <td class="num">${valueCell}</td>
      <td class="num">${r.aaosMin} ~ ${r.aaosMax}°</td>
      <td class="num ${diffCls}">${diffTxt}</td>
      <td><span class="status-badge ${badge(r.status, r.deficitPct)}">${r.status}</span></td>
      <td class="num">${skipped ? '—' : `${r.deficitPct}%`}</td>
      <td class="num">${r.cdcAvg != null ? `${r.cdcAvg}° <span class="item-view">(${r.cdcBand})</span>` : '—'}</td>
      <td class="num">${r.cdcDiff != null ? `${r.cdcDiff > 0 ? '+' : ''}${r.cdcDiff}°` : '—'}</td>
      <td class="num">${r.sideDiff != null ? `${r.sideDiff}°` : '—'}</td>
      <td class="num">${skipped ? '—' : r.prevDiff != null ? `${r.prevDiff > 0 ? '+' : ''}${r.prevDiff}°` : (prev ? '—' : '첫 평가')}</td>
      <td class="quality-cell">${qualityCellHtml(r)}</td>
      <td class="comp-cell">${compCellHtml(r)}</td>
    </tr>`;
  }).join('');

  return `<div class="result-title-row">
      <div><h2>관절가동범위(ROM) 평가 결과지</h2>
        <p class="result-sub">${X.dateLabel(assessment.createdAt)} · ${esc(viewsLabel)} · ${rows.length}개 측정값${prev ? ` · 이전 평가 ${X.dateLabel(prev.createdAt)} 대비` : ' · 첫 평가'}</p></div>
      <span class="chip video-none">🎥 영상 미저장 · 각도 수치만 저장</span>
    </div>
    <div class="patient-card">
      <span>환자 <b>${esc(patient?.name || '-')}</b></span>
      <span>사번 <b>${esc(patient?.employeeId || '-')}</b></span>
      <span>생년월일 <b>${esc(patient?.birthDate || '-')}</b>${age != null ? ` (${age}세)` : ''}</span>
      <span>성별 <b>${SEX_KO[patient?.sex] || '미입력'}</b></span>
      <span>기록 시각 <b>${X.dateLabel(assessment.createdAt)}</b></span>
    </div>
    <div class="summary-chips">
      <span class="sum-chip">총 ${sum.total}항목</span>
      <span class="sum-chip good">정상 ${sum.normal}</span>
      <span class="sum-chip limit">제한 ${sum.limited}</span>
      <span class="sum-chip increase">증가 ${sum.increased}</span>
      ${sum.skipped ? `<span class="sum-chip warn">건너뜀 ${sum.skipped}</span>` : ''}
      <span class="sum-chip">최대 좌우 차이 ${sum.maxSideDiff}°</span>
      <span class="sum-chip ${sum.compensationEvents ? 'warn' : ''}" id="chipCompensation">보상작용 ${sum.compensationEvents}건</span>
      <span class="sum-chip ${sum.qualityCaution ? 'warn' : ''}" id="chipQualityCaution">품질 주의 ${sum.qualityCaution}건</span>
      <span class="sum-chip" id="chipCalibration">캘리브레이션 ${assessment.calibration?.applied ? '적용됨' : '미적용'}</span>
      <span class="sum-chip" id="chipSmoothness">부드러움 매끄러움 ${sum.smoothCounts.매끄러움} · 보통 ${sum.smoothCounts.보통} · 불규칙 ${sum.smoothCounts.불규칙}</span>
    </div>
    <div class="table-wrap">
      <table class="result-table" id="romResultTable">
        <thead><tr>
          <th class="no-print col-check"><input type="checkbox" id="checkAllRemeasure" aria-label="전체 선택"></th>
          <th>항목</th><th class="num">측정값</th><th class="num">AAOS 정상</th><th class="num">차이</th><th>제한·증가</th><th class="num">부족률</th><th class="num">CDC 참고치</th><th class="num">CDC 대비</th><th class="num">좌우 차이</th><th class="num">이전 대비</th><th>움직임 품질</th><th>보상작용</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <p class="footnote">· <b>측정값</b> 버튼을 누르면 최대값을 직접 수정할 수 있습니다. 왼쪽 체크박스로 재측정할 항목을 고른 뒤 아래 ‘선택 항목 재측정’을 누르세요.
      · <b>건너뜀</b>은 통증 등으로 움직이지 못해 측정하지 않고 넘긴 항목입니다. 체크박스로 선택해 언제든 다시 잴 수 있습니다.
      · 차이(−)는 AAOS 정상 상한보다 작음(제한 방향), (+)는 큼(증가)입니다. 부족률(%) = 정상 상한 대비 부족 비율.
      · <b>상태</b>: 굴곡·외전형은 부족률 20% 초과 시 ‘제한’, 정상 상한 초과 시 ‘증가’, 그 외 ‘정상’. 신전 항목은 신전 부족 5° 초과 시 ‘제한’, 정상 허용 과신전을 넘으면 ‘증가’.</p>
    ${romQualityPanelHtml(R, sum)}
    ${painCardHtml(assessment)}
    <div class="disclaimer"><b>면책:</b> 본 결과지는 카메라 자세 추정 기반의 <b>객관적 측정 수치 기록</b>이며, 의학적 진단이나 치료 권고가 아닙니다. 표준 고니오미터 측정 오차는 약 ±5°로 알려져 있고 카메라 자세 추정 오차가 더해질 수 있으므로 임상 판단의 보조 자료로만 사용해 주세요.</div>
    <p class="source-note">출처: ${AAOS_CITATION} · ${CDC_CITATION}. CDC 값은 수동 관절가동범위의 연령·성별 평균(근사 참고치, 70세 이상은 45–69 값 사용)이며 신전 항목은 절대값으로 비교합니다. 이전 대비·좌우 차이는 같은 측정 조건끼리 비교합니다.</p>`;
}

function balanceStatusClass(st) {
  if (st === '정상' || st === '유지' || st === '참고 이내') return 'status-normal';
  if (st === '경계' || st === '참고 초과') return 'status-warn';
  if (st === '심각' || st === '참고 크게 초과') return 'status-limit';
  return 'status-normal';
}

function balanceCompareSvg(b) {
  const rows = [
    { label: '밸런스 위험지수', r: b.right.index, l: b.left.index, max: 100, fmt: (v) => `${v}점` },
    { label: '좌우(ML) 흔들림', r: b.right.mlRange, l: b.left.mlRange, max: b.refs.mlRange * 2, fmt: (v) => `${v.toFixed(1)}mm` },
    { label: '전후(AP) 흔들림', r: b.right.apRange, l: b.left.apRange, max: b.refs.apRange * 2, fmt: (v) => `${v.toFixed(1)}mm` },
    { label: '평균 흔들림 속도', r: b.right.meanVelocity, l: b.left.meanVelocity, max: b.refs.meanVelocity * 2, fmt: (v) => `${v.toFixed(1)}mm/s` },
    { label: '유지 시간', r: b.right.duration, l: b.left.duration, max: 10, fmt: (v) => `${v.toFixed(1)}초` },
  ];
  const W = 860; const rowH = 54; const top = 34; const barX = 190; const barW = 430;
  let out = `<svg class="balance-chart" viewBox="0 0 ${W} ${top + rows.length * rowH + 8}" role="img" aria-label="좌우 균형 비교 그래프">`;
  out += `<g font-size="13" font-weight="700"><rect x="560" y="6" width="12" height="12" rx="3" fill="#d97706"/><text x="578" y="17" fill="#0f172a">오른발</text><rect x="650" y="6" width="12" height="12" rx="3" fill="#2563eb"/><text x="668" y="17" fill="#0f172a">왼발</text></g>`;
  rows.forEach((row, i) => {
    const y = top + i * rowH;
    const wr = Math.max(2, Math.min(1, row.r / row.max) * barW);
    const wl = Math.max(2, Math.min(1, row.l / row.max) * barW);
    out += `<text x="10" y="${y + 26}" font-size="14" font-weight="600" fill="#0f172a">${row.label}</text>`;
    out += `<rect x="${barX}" y="${y + 8}" width="${wr.toFixed(1)}" height="16" rx="5" fill="#d97706"/><text x="${barX + wr + 8}" y="${y + 21}" font-size="12.5" font-weight="700" fill="#0f172a">오른발 ${row.fmt(row.r)}</text>`;
    out += `<rect x="${barX}" y="${y + 28}" width="${wl.toFixed(1)}" height="16" rx="5" fill="#2563eb"/><text x="${barX + wl + 8}" y="${y + 41}" font-size="12.5" font-weight="700" fill="#0f172a">왼발 ${row.fmt(row.l)}</text>`;
  });
  out += '</svg>';
  return out;
}

function balanceResultHtml(R) {
  const { assessment, patient, prev } = R;
  const b = R.balance;
  const tierCls = b.tierKey === 'maintain' ? 'tier-maintain' : b.tierKey === 'caution' ? 'tier-caution' : 'tier-severe';
  const cards = [['오른발', b.right], ['왼발', b.left]].map(([ko, f]) => `<div class="foot-card">
      <h3>${ko} 외발서기</h3>
      <div class="fc-index">${f.index}<span style="font-size:15px;color:#475569;font-weight:700"> / 100</span></div>
      <span class="ic-tier ${f.tierKey === 'maintain' ? 'tier-maintain' : f.tierKey === 'caution' ? 'tier-caution' : 'tier-severe'}">${f.tier} 단계</span>
      <div class="fc-stats">유지 시간 <b>${f.duration.toFixed(1)}초</b> (${f.completionPct}%)<br>
        무게중심 좌우(ML) 범위 <b>${f.mlRange.toFixed(1)} mm</b> · 전후(AP) 범위 <b>${f.apRange.toFixed(1)} mm</b><br>
        평균 흔들림 속도 <b>${f.meanVelocity.toFixed(1)} mm/s</b> · 경로 ${f.pathLength.toFixed(0)} mm · 스웨이 면적 ${f.swayArea.toFixed(0)} mm²</div>
    </div>`).join('');
  const detailRows = b.detailRows.map((d) => `<tr>
      <td>${esc(d.name)} <span class="item-view">(${d.unit})</span></td>
      <td class="num"><b>${fmtNum(d.right, d.decimals)}</b></td><td class="num"><b>${fmtNum(d.left, d.decimals)}</b></td>
      <td class="num">${esc(d.ref)}</td>
      <td><span class="status-badge ${balanceStatusClass(d.rightStatus)}">${d.rightStatus}</span></td>
      <td><span class="status-badge ${balanceStatusClass(d.leftStatus)}">${d.leftStatus}</span></td>
    </tr>`).join('');
  const top3 = (b.top3 || []).map((t) => `<div class="top3-item rank-${t.rank}">
      <span class="t3-rank">${t.rank}</span>
      <div><div class="t3-label">${esc(t.label)}</div><div class="t3-detail">${esc(t.valueText)} — ${esc(t.detail)}</div></div>
      <span class="t3-score">위험도 ${t.score}</span>
    </div>`).join('');
  const traj = assessment.balance?.trajectories || {};
  const age = ageFromBirth(patient?.birthDate);
  return `<div class="result-title-row">
      <div><h2>균형능력평가 결과지</h2>
        <p class="result-sub">${X.dateLabel(assessment.createdAt)} · 오른발·왼발 외발서기 각 10초 · 무게중심(CoM) 앞뒤/좌우 움직임(mm)${prev ? ` · 이전 평가 ${X.dateLabel(prev.createdAt)}` : ''}</p></div>
      <span class="chip video-none">🎥 영상 미저장 · 균형 수치만 저장</span>
    </div>
    <div class="patient-card">
      <span>환자 <b>${esc(patient?.name || '-')}</b></span>
      <span>사번 <b>${esc(patient?.employeeId || '-')}</b></span>
      <span>생년월일 <b>${esc(patient?.birthDate || '-')}</b>${age != null ? ` (${age}세)` : ''}</span>
      <span>성별 <b>${SEX_KO[patient?.sex] || '미입력'}</b></span>
      <span>기록 시각 <b>${X.dateLabel(assessment.createdAt)}</b></span>
    </div>

    <div class="balance-hero">
      <div class="index-card">
        <div class="ic-label">종합 밸런스 위험지수 (높은 발 기준)</div>
        <div class="ic-score" id="overallRiskScore">${b.overallIndex}<small>/ 100</small></div>
        <span class="ic-tier ${tierCls}" id="overallRiskTier">${b.tier} 단계</span>
        <div class="ic-note">유지 &lt; ${b.tiers.maintain} · 경계 ${b.tiers.maintain}–${b.tiers.caution - 1} · 심각 ≥ ${b.tiers.caution}<br>유지 시간 부족(35%) + 좌우(ML) 흔들림(25%) + 전후(AP) 흔들림(20%) + 평균 흔들림 속도(20%)</div>
      </div>
      <div class="feet-cards">${cards}</div>
    </div>

    <section class="result-panel">
      <h3>좌우 균형 비교 그래프</h3>
      <div class="balance-chart-wrap" id="balanceChart">${balanceCompareSvg(b)}</div>
    </section>

    <section class="result-panel">
      <h3>무게중심(CoM) 흔들림 궤적 — 좌우(ML) × 전후(AP), mm</h3>
      <div class="traj-grid">
        <div class="traj-box"><h4>오른발 궤적</h4><canvas id="trajRightChart" width="640" height="300"></canvas></div>
        <div class="traj-box"><h4>왼발 궤적</h4><canvas id="trajLeftChart" width="640" height="300"></canvas></div>
      </div>
    </section>

    <section class="result-panel">
      <h3>위험순위 TOP 3</h3>
      <div class="top3-list">${top3}</div>
    </section>

    <section class="result-panel">
      <h3>항목별 상세</h3>
      <div class="table-wrap">
        <table class="result-table" id="balanceDetailTable" style="min-width:760px">
          <thead><tr><th>지표</th><th class="num">오른발</th><th class="num">왼발</th><th class="num">참고 기준</th><th>오른발 판정</th><th>왼발 판정</th></tr></thead>
          <tbody>${detailRows}</tbody>
        </table>
      </div>
    </section>

    <section class="result-panel">
      <h3>결과 해석 (수치 서술)</h3>
      <ul class="interp-list" id="balanceInterpretation">${(b.interpretation || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    </section>

    <section class="result-panel">
      <h3>영향을 주는 요인</h3>
      <div class="factor-grid">${(b.factors || []).map((f) => `<div class="factor-item"><b>${esc(f.name)}</b>${esc(f.desc)}</div>`).join('')}</div>
    </section>

    ${painCardHtml(assessment)}
    <div class="disclaimer" id="balanceDisclaimer"><b>면책:</b> ${esc(b.disclaimer)}</div>
    <p class="source-note">참고 기준(mm·mm/s 등)은 일반 성인 문헌의 대략적 범위를 바탕으로 한 앱 내부 참고값이며, 무게중심은 인체 분절 질량 가중 근사 CoM(미디어파이프 3D 월드 랜드마크, m→mm)으로 계산했습니다. 카메라 자세 추정 오차가 포함될 수 있습니다.</p>
    <input type="hidden" id="trajData" value="">`;
}

function drawTrajectoryChart(canvas, traj, color, label) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width; const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, W, H);
  let maxAbs = 5;
  for (const s of traj || []) maxAbs = Math.max(maxAbs, Math.abs(s[1]), Math.abs(s[2]));
  maxAbs *= 1.18;
  const cx = W / 2; const cy = H / 2; const scale = (Math.min(W, H - 20) / 2 - 24) / maxAbs;
  // 축
  ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(20, cy); ctx.lineTo(W - 20, cy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, 14); ctx.lineTo(cx, H - 14); ctx.stroke();
  ctx.fillStyle = '#64748b'; ctx.font = '600 13px "Noto Sans KR", sans-serif';
  ctx.fillText('좌우(ML) →', W - 92, cy - 8);
  ctx.fillText('전후(AP) ↑', cx + 8, 26);
  ctx.fillText(`±${maxAbs.toFixed(0)} mm`, W - 84, cy + 20);
  if (!traj || !traj.length) { ctx.fillText('궤적 데이터 없음', cx - 40, cy + 44); return; }
  ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
  ctx.beginPath();
  traj.forEach((s, i) => {
    const px = cx + s[1] * scale; const py = cy - s[2] * scale;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.stroke();
  const last = traj[traj.length - 1];
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(cx + last[1] * scale, cy - last[2] * scale, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#0f172a'; ctx.font = '700 14px "Noto Sans KR", sans-serif';
  ctx.fillText(label || '', 14, 22);
}

function drawBalanceCharts(R) {
  const traj = R.assessment.balance?.trajectories || {};
  drawTrajectoryChart($('#trajRightChart'), traj.right || [], '#d97706', '오른발');
  drawTrajectoryChart($('#trajLeftChart'), traj.left || [], '#2563eb', '왼발');
}

function renderResultScreen() {
  const R = app.result;
  if (!R) return;
  const { assessment, patient } = R;
  const sheet = $('#resultSheet');
  if (assessment.type === 'rom') {
    R.rows = buildRomRows(assessment, patient, R.prev);
    $('#resultHeadTitle').textContent = '관절가동범위 평가 결과지';
    sheet.innerHTML = romResultHtml(R);
    $('#btnRemeasure').classList.remove('hidden');
  } else {
    R.balance = rebuildBalanceFromAssessment(assessment) || R.balance;
    $('#resultHeadTitle').textContent = '균형능력평가 결과지';
    sheet.innerHTML = balanceResultHtml(R);
    drawBalanceCharts(R);
    $('#btnRemeasure').classList.add('hidden');
  }
  document.body.dataset.resultType = assessment.type;
  bindResultEvents();
  updateRemeasureButton();
  window.scrollTo({ top: 0 });
}

function updateRemeasureButton() {
  const R = app.result;
  const n = R?.selectedForRemeasure?.size || 0;
  const btn = $('#btnRemeasure');
  if (!btn) return;
  btn.disabled = n === 0;
  btn.textContent = n ? `선택 항목 재측정 (${n})` : '선택 항목 재측정';
}

function bindResultEvents() {
  const R = app.result;
  if (!R) return;
  $$('#resultSheet [data-edit-row]').forEach((btn) => btn.addEventListener('click', () => openEditModal(btn.dataset.editRow)));
  $$('#resultSheet .remeasure-check').forEach((cb) => cb.addEventListener('change', () => {
    const id = cb.dataset.rowId;
    if (cb.checked) R.selectedForRemeasure.add(id); else R.selectedForRemeasure.delete(id);
    cb.closest('tr')?.classList.toggle('selected-row', cb.checked);
    updateRemeasureButton();
  }));
  const checkAll = $('#checkAllRemeasure');
  if (checkAll) checkAll.addEventListener('change', () => {
    $$('#resultSheet .remeasure-check').forEach((cb) => {
      cb.checked = checkAll.checked;
      const id = cb.dataset.rowId;
      if (checkAll.checked) R.selectedForRemeasure.add(id); else R.selectedForRemeasure.delete(id);
      cb.closest('tr')?.classList.toggle('selected-row', cb.checked);
    });
    updateRemeasureButton();
  });
  $$('#painCard input[name=painPresent]').forEach((r) => r.addEventListener('change', () => {
    const on = document.querySelector('#painCard input[name=painPresent]:checked')?.value === 'yes';
    $('#painFields')?.classList.toggle('hidden', !on);
    savePain();
  }));
  $('#btnSavePain')?.addEventListener('click', () => savePain());
}

async function savePain() {
  const R = app.result;
  if (!R) return;
  const a = R.assessment;
  const checked = document.querySelector('#painCard input[name=painPresent]:checked');
  const p = { ...(a.pain || emptyPain()) };
  p.present = checked ? checked.value === 'yes' : null;
  if (p.present) {
    p.location = $('#painLocation')?.value || '';
    const vas = $('#painVas')?.value;
    p.vas = vas === '' || vas == null ? null : Math.max(0, Math.min(10, Number(vas)));
    p.memo = $('#painMemo')?.value || '';
  }
  a.pain = p;
  a.updatedAt = nowIso();
  await app.store.saveAssessment(a, { snapshot: false });
  const idx = app.assessments.findIndex((x) => x.id === a.id);
  if (idx >= 0) app.assessments[idx] = a;
  const el = $('#painSaved');
  if (el) { el.textContent = '저장됨'; setTimeout(() => { if (el) el.textContent = ''; }, 1800); }
}

function openEditModal(rowId) {
  const R = app.result;
  const row = R.rows?.find((r) => r.rowId === rowId);
  if (!row) return;
  const motion = MOTIONS[row.motionId];
  openModal(`<h3>최대값 수정 — ${esc(row.nameKo)}${row.side ? ` · ${SIDE_KO[row.side]}` : ''}</h3>
    <div class="modal-body">
      <p class="muted">측정 최대값을 직접 고칠 수 있습니다. 정상 참고 ${row.aaosMin} ~ ${row.aaosMax}°${motion.track === 'min' ? ' · +: 신전 부족 / −: 과신전' : ''}.</p>
      <div class="edit-row">
        <button type="button" class="step-btn" data-step="-5">−5</button>
        <button type="button" class="step-btn" data-step="-1">−1</button>
        <input type="number" id="editValueInput" value="${row.value}" step="1" min="-90" max="360">
        <button type="button" class="step-btn" data-step="1">+1</button>
        <button type="button" class="step-btn" data-step="5">+5</button>
        <span class="muted">°</span>
      </div>
      <div class="form-error" id="editError"></div>
    </div>
    <div class="modal-actions"><button type="button" class="btn ghost" data-modal-close>취소</button>
    <button type="button" class="btn primary" id="btnEditSave">저장</button></div>`, {
    onMount(wrap) {
      wrap.querySelectorAll('.step-btn').forEach((b) => b.addEventListener('click', () => {
        const inp = wrap.querySelector('#editValueInput');
        inp.value = String((Number(inp.value) || 0) + Number(b.dataset.step));
      }));
      wrap.querySelector('#btnEditSave').addEventListener('click', async () => {
        const v = Number(wrap.querySelector('#editValueInput').value);
        if (!Number.isFinite(v) || v < -90 || v > 360) { wrap.querySelector('#editError').textContent = '값을 확인해 주세요 (−90 ~ 360).'; return; }
        await applyRowEdit(row, Math.round(v * 10) / 10);
        wrap.remove();
      });
      wrap.querySelector('#editValueInput').focus?.();
    },
  });
}

async function applyRowEdit(row, newValue) {
  const R = app.result;
  const a = R.assessment;
  const item = a.items.find((it) => it.motionId === row.motionId && (it.side || null) === row.side);
  if (!item) return;
  const from = item.value;
  item.value = newValue;
  item.editedAt = nowIso();
  a.editHistory = [...(a.editHistory || []), { at: nowIso(), type: 'edit', rowId: row.rowId, from, to: newValue }];
  a.updatedAt = nowIso();
  await app.store.saveAssessment(a, { snapshot: false });
  const idx = app.assessments.findIndex((x) => x.id === a.id);
  if (idx >= 0) app.assessments[idx] = a;
  toast(`${row.nameKo}${row.side ? ` · ${SIDE_KO[row.side]}` : ''} 값을 ${from}° → ${newValue}° 로 수정했습니다.`, 'ok');
  renderResultScreen();
}

async function startRemeasure() {
  const R = app.result;
  if (!R || R.assessment.type !== 'rom') return;
  const ids = [...R.selectedForRemeasure];
  if (!ids.length) { toast('재측정할 항목을 체크해 주세요.', 'warn'); return; }
  const rowsSel = R.rows.filter((r) => ids.includes(r.rowId));
  const viewsNeeded = [...new Set(rowsSel.map((r) => r.view))].sort((x) => (x === 'front' ? -1 : 1));
  const tasks = [];
  for (const view of viewsNeeded) {
    tasks.push({
      id: `ready_${view}`, kind: 'calibrate', view, title: '준비 자세',
      guide: VIEWS[view].ready.guide, detail: '재측정 기준 자세를 다시 등록합니다. 같은 자세로 서 주세요.', targets: [],
    });
    for (const r of rowsSel.filter((x) => x.view === view)) {
      const m = MOTIONS[r.motionId];
      tasks.push({
        id: `${r.motionId}_${r.side || 'F'}`, kind: 'measure', view, title: m.nameKo, side: r.side,
        subtitle: `${VIEWS[view].nameKo} · ${m.nameEn}`, targets: [{ motionId: r.motionId, side: r.side }],
      });
    }
  }
  app.session = {
    type: 'rom', mode: 'remeasure', patientId: R.assessment.patientId, views: viewsNeeded,
    tasks, taskIndex: 0, targetIndex: 0, results: [], baselines: {}, phase: 'idle', phaseStart: 0,
    startedAt: nowIso(), currentValue: null, calibFrames: [], startValue: null, extreme: null, lastImprove: 0, trackingStartAt: 0,
    valueWindow: [], extremeWindow: [], userStartedMeasure: false, autoChain: false, reMeasureNotice: null,
    lastAcceptedAt: null, trackSeries: [], compMap: {}, trackFrames: 0, segOutliersItem: 0, angleRejects: 0, _recentSeg: [],
  };
  app.audio.unlock();
  await enterAssessScreenAndStart();
}

/* ── 결과지 내보내기 ── */
function toggleExportMenu(show) {
  const m = $('#exportMenu');
  if (!m) return;
  m.classList.toggle('hidden', show === undefined ? !m.classList.contains('hidden') : !show);
}

async function exportResultPdf() {
  const R = app.result;
  if (!R) return;
  toggleExportMenu(false);
  app.lastExport = { type: 'pdf', at: Date.now(), author: 'window.print' };
  toast('인쇄 창이 열립니다 — 대상에서 ‘PDF로 저장’을 선택하세요. 저장 위치·파일명은 인쇄 창에서 지정합니다.', '', 3600);
  try { window.print(); } catch (e) { console.warn('[export] print 실패', e); }
}

async function exportResultPng() {
  const R = app.result;
  if (!R) return;
  toggleExportMenu(false);
  const { assessment, patient } = R;
  let canvas; let fn;
  if (assessment.type === 'rom') {
    R.rows = buildRomRows(assessment, patient, R.prev);
    canvas = X.renderRomPngCanvas({ assessment, patient, rows: R.rows });
    fn = `ROM_결과지_${X.safeName(patient?.name)}_${X.stamp(new Date(assessment.createdAt || Date.now()))}.png`;
  } else {
    const b = R.balance || rebuildBalanceFromAssessment(assessment);
    const bal = { ...b, trajectories: assessment.balance?.trajectories || {}, duration: assessment.balance?.duration || {} };
    canvas = X.renderBalancePngCanvas({ assessment, patient, balance: bal });
    fn = `균형_결과지_${X.safeName(patient?.name)}_${X.stamp(new Date(assessment.createdAt || Date.now()))}.png`;
  }
  const blob = await X.canvasToPngBlob(canvas);
  X.downloadBlob(fn, blob);
  app.lastExport = { type: 'png', filename: fn, at: Date.now(), bytes: blob.size, w: canvas.width, h: canvas.height };
  showExportDone('이미지 저장 (PNG)', fn, blob.size);
}

async function exportResultCsv() {
  const R = app.result;
  if (!R) return;
  const { assessment, patient } = R;
  let rows; let fn;
  if (assessment.type === 'rom') {
    R.rows = buildRomRows(assessment, patient, R.prev);
    rows = X.romCsvRows(assessment, patient, R.rows);
    fn = X.csvFilename(assessment, patient);
  } else {
    rows = X.balanceCsvRows(assessment, patient);
    fn = X.csvFilename(assessment, patient);
  }
  const csv = X.toCsv(rows);
  X.downloadText(fn, csv, 'text/csv;charset=utf-8');
  const bytes = new Blob([csv]).size;
  app.lastExport = { type: 'csv', filename: fn, at: Date.now(), bytes, bom: csv.charCodeAt(0) === 0xFEFF, rows: rows.length };
  showExportDone('CSV 저장 (Google Sheets용 · UTF-8 BOM)', fn, bytes);
}

async function exportResultLink() {
  const R = app.result;
  if (!R) return;
  toggleExportMenu(false);
  const summary = buildShareSummary(R.assessment, R.patient);
  const link = X.buildShareLink(summary);
  app.lastShareLink = link;
  app.lastExport = { type: 'link', at: Date.now() };
  const ok = await X.copyText(link);
  openModal(`<h3>공유 링크 ${ok ? '복사 완료' : '생성 완료'}</h3>
    <div class="modal-body">
      <p class="muted small">이 링크에는 영상이 포함되지 않으며 <b>수치 요약만</b> 주소에 담깁니다. 서버에 업로드되지 않습니다.</p>
      <input class="share-link-input" id="shareLinkInput" readonly value="${esc(link)}">
      <div class="form-error">${ok ? '클립보드에 복사되었습니다.' : '클립보드 복사가 차단되었습니다. 아래 입력창의 링크를 직접 복사해 주세요.'}</div>
    </div>
    <div class="modal-actions"><button type="button" class="btn ghost" data-modal-close>닫기</button>
    <button type="button" class="btn primary" id="btnCopyLinkAgain">다시 복사</button></div>`, {
    wide: true,
    onMount(wrap) {
      wrap.querySelector('#btnCopyLinkAgain').addEventListener('click', async () => {
        const ok2 = await X.copyText(link);
        toast(ok2 ? '링크를 다시 복사했습니다.' : '복사가 차단되었습니다. 입력창을 길게 눌러 복사해 주세요.', ok2 ? 'ok' : 'warn');
      });
    },
  });
}

/* ════════════════════════ 공유 링크 보기 ════════════════════════ */

function showShareView(summary) {
  const isRom = summary.type === 'rom';
  let body = '';
  if (isRom) {
    body = `<div class="share-view">
      <div class="share-head"><span class="chip">관절가동범위(ROM)</span><span class="muted small">${X.dateLabel(summary.at)}</span></div>
      <div class="patient-card"><span>환자 <b>${esc(summary.name || '-')}</b></span><span>사번 <b>${esc(summary.employeeId || '-')}</b></span></div>
      <table class="share-table"><thead><tr><th>항목</th><th>좌우</th><th class="num">측정값</th><th class="num">AAOS 정상</th><th>상태</th><th class="num">부족률</th></tr></thead><tbody>
        ${(summary.rows || []).map((r) => `<tr><td>${esc(r.m)}</td><td>${r.s ? SIDE_KO[r.s] : '—'}</td><td class="num"><b>${r.val == null ? '—' : `${r.val}°`}</b></td><td class="num">0 ~ ${r.max}°</td><td>${esc(r.st)}</td><td class="num">${r.pct == null ? '—' : `${r.pct}%`}</td></tr>`).join('')}
      </tbody></table></div>`;
  } else if (summary.balance) {
    const b = summary.balance;
    body = `<div class="share-view">
      <div class="share-head"><span class="chip">균형능력평가</span><span class="muted small">${X.dateLabel(summary.at)}</span></div>
      <div class="patient-card"><span>환자 <b>${esc(summary.name || '-')}</b></span><span>사번 <b>${esc(summary.employeeId || '-')}</b></span></div>
      <div class="info-box">종합 밸런스 위험지수 <b>${b.idx} / 100 · ${esc(b.tier)} 단계</b><br>오른발 ${b.r.index}점 (${esc(b.r.tier)}) · 왼발 ${b.l.index}점 (${esc(b.l.tier)})</div>
      <h3 style="margin-top:12px">위험순위 TOP 3</h3>
      <ol>${(b.top3 || []).map((t) => `<li><b>${esc(t.label)}</b> — ${esc(t.valueText)} (위험도 ${t.score})</li>`).join('')}</ol></div>`;
  }
  openModal(`<h3>공유된 평가 요약</h3>
    <div class="modal-body">${body}
      <p class="muted small" style="margin-top:10px">이 링크는 서버 없이 주소에 담긴 수치 요약만 표시하며 영상은 포함되지 않습니다.</p></div>
    <div class="modal-actions"><button type="button" class="btn primary" id="btnShareClose">닫기</button></div>`, {
    wide: true,
    onMount(wrap) {
      wrap.querySelector('#btnShareClose').addEventListener('click', () => {
        wrap.remove();
        try { history.replaceState(null, '', location.pathname + location.search); } catch { /* noop */ }
      });
    },
  });
  app.shareSummary = summary;
}

function checkShareHash() {
  const h = location.hash || '';
  if (!h.startsWith('#share=')) return false;
  const summary = X.decodeShare(h.slice('#share='.length));
  if (!summary) { toast('공유 링크를 해석할 수 없습니다.', 'err'); return false; }
  showShareView(summary);
  return true;
}

/* ════════════════════════ 전역 이벤트 · 시작 ════════════════════════ */

function bindGlobalEvents() {
  $('#btnModeRom').addEventListener('click', () => { app.audio.unlock(); startSetup('rom'); });
  $('#btnModeBalance').addEventListener('click', () => { app.audio.unlock(); startSetup('balance'); });
  $('#patientSearch').addEventListener('input', () => renderPatientPanel());
  $('#btnNewPatient').addEventListener('click', () => openPatientModal(null));
  $('#btnNavHome').addEventListener('click', () => {
    if (app.session) { abortAssessment(); return; }
    renderHome();
  });
  $('#btnOpenBackup').addEventListener('click', () => {
    if (app.screen !== 'home') renderHome();
    $('#dataPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#btnOpenSettings').addEventListener('click', openSettingsModal);
  $('#appVersionBadge')?.addEventListener('click', openVersionModal);
  $('#btnSetupBack').addEventListener('click', () => { renderHome(); });
  $('#setupSimToggle').addEventListener('change', async (e) => { await setSetting('simulation', e.target.checked); });
  $('#setupDemoSpeed').addEventListener('change', async (e) => { await setSetting('demoSpeed', Number(e.target.value) || 1); });
  $('#btnSetupStart').addEventListener('click', startAssessment);

  // 뷰어
  $('#btnStartMotion').addEventListener('click', () => { app.audio.unlock(); startCurrentTask(); });
  $('#btnPrevMotion')?.addEventListener('click', () => { app.audio.unlock(); previousRomTarget(); });
  $('#btnNextMotion')?.addEventListener('click', () => { app.audio.unlock(); skipCurrentTarget(); });
  $('#btnQuickRotate')?.addEventListener('click', () => { app.audio.unlock(); cycleCameraRotation(); });
  // v1.4.0 — 캘리브레이션 모드 · 0점 테스트
  $('#btnCalibOpenSetup')?.addEventListener('click', () => openCalibrationMode('setup'));
  $('#btnCalibOpenHud')?.addEventListener('click', () => openCalibrationMode('hud'));
  $('#btnCalibClose')?.addEventListener('click', closeCalibrationMode);
  $('#btnCalibCapture')?.addEventListener('click', captureCalibNow);
  $('#btnCalibRetake')?.addEventListener('click', retakeCalib);
  $('#btnCalibApply')?.addEventListener('click', applyCalib);
  $('#btnCalibReset')?.addEventListener('click', resetCalib);
  $('#btnCalibZero')?.addEventListener('click', toggleZeroTest);
  $('#btnViewerSize').addEventListener('click', () => setViewerMini(!$('#viewer').classList.contains('mini')));
  $('#btnViewerSettings').addEventListener('click', async () => {
    const panel = $('#settingsOverlay');
    const willOpen = panel.classList.contains('hidden');
    if (willOpen) {
      try { app.cameraList = await listVideoInputs(); } catch { app.cameraList = []; }
      $('#viewerSettingsBody').innerHTML = settingsHtml('vs_');
    }
    panel.classList.toggle('hidden', !willOpen);
  });
  $('#btnCloseViewerSettings').addEventListener('click', () => $('#settingsOverlay').classList.add('hidden'));
  $('#btnAbortAssess').addEventListener('click', () => abortAssessment());

  // 결과지
  $('#btnResultBack').addEventListener('click', () => { renderHome(); });
  $('#btnResultCsv').addEventListener('click', exportResultCsv);
  $('#btnRemeasure').addEventListener('click', startRemeasure);
  $('#btnExportPdf').addEventListener('click', exportResultPdf);
  $('#btnExportMenu').addEventListener('click', (e) => { e.stopPropagation(); toggleExportMenu(); });
  $('#btnExportPng').addEventListener('click', exportResultPng);
  $('#btnExportLink').addEventListener('click', exportResultLink);
  document.addEventListener('click', (e) => { if (!e.target.closest('#exportSplit')) toggleExportMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { toggleExportMenu(false); $('#settingsOverlay').classList.add('hidden'); document.querySelectorAll('.dob-sheet-backdrop').forEach((el) => el.remove()); }
  });
  document.addEventListener('keydown', handleShutterKey);
  window.addEventListener('hashchange', () => { if (location.hash.startsWith('#share=')) checkShareHash(); });
}

async function boot() {
  try {
    app.store = await new Store().init();
    app.settings = await app.store.getSettings();
    app.calibrations = (await app.store.getMeta('calibrations')) || {};
    app.calibration = calibrationFor(app.selectedPatientId);
    app.audio = new AudioFx();
    app.audio.setVoice(!!app.settings.voice);
    app.audio.attachFlash(document.getElementById('flash'));
    await reloadData();
    renderHeader();
    syncRotationUI();
    renderHome();
    bindGlobalEvents();
    bindSettings($('#viewerSettingsBody'));
    checkShareHash();
  } catch (e) {
    console.error('[boot] 초기화 실패', e);
    const root = document.getElementById('toastRoot');
    if (root) root.innerHTML = `<div class="toast err">초기화 오류: ${esc(e?.message || e)}</div>`;
  }
  app.ready = true;
  window.dispatchEvent(new CustomEvent('pma-ready'));
}

// 테스트·디버깅용 공개 API
Object.assign(app, {
  // 상태·기능
  renderHome, startSetup, startAssessment, openResult, renderResultScreen, openEditModal, applyRowEdit,
  startRemeasure, savePain, abortAssessment, exportResultPdf, exportResultPng, exportResultCsv, exportResultLink,
  showExportDone, openSettingsModal, settingsHtml, setViewerMini, checkShareHash, showShareView, openVersionModal,
  startCurrentTask, beginTask, finishSession, handlePoseFrame, drawViewer, buildSimFrame,
  previousRomTarget, updatePrevButton, updateNextButton, skipCurrentTarget, handleShutterKey, smoothRomValue, lastRecordedInView, pickHoldMedian,
  setCameraRotation, cycleCameraRotation, applyCameraRotation, currentCameraRotation, drawRotatedSourceFrame,
  parseDobInput, dobLabel, openDobPicker,
  // v1.4.0 — 캘리브레이션 · 0점 테스트 · 움직임 품질
  openCalibrationMode, closeCalibrationMode, captureCalibNow, retakeCalib, applyCalib, resetCalib, toggleZeroTest,
  renderSetupCalibSummary, calibrationFor, calibrationMeta, activeCalibration,
  captureCalibration, computeZeroPointMetrics, computePostureMetrics, applyCameraRoll, detectCompensation, aggregateCompensations,
  computeSmoothness, evaluateSegmentQuality, buildSegmentReference, segmentLengths, formatCalibrationSummary,
  sparcGrade, QUALITY_CONFIG,
  // v1.5.0 — 시각 오버레이(움직임선·기준축·각도 호·관절명·각도 배지)
  drawPoseOverlay, computeOverlayGeometry, resetOverlayTrail, resolveOverlayState, OVERLAY_SPEC, OVERLAY_PALETTE,
  referenceTextFor, lastRecordedFor, updateLiveHud,
  // 계산·검증 유틸
  computeRaw, computeAngle, buildBaselineFromFrames, simulatePose, simulateBalancePose, computeCenterOfMass,
  buildRomRows, buildBalanceResult, computeFootMetrics, buildShareSummary, computeContainRect,
  findPreviousAssessment, buildAllCsv, exportAllCsv, handleRestoreFile, loadState: reloadData,
  constants: { APP_VERSION, APP_TAG, SCHEMA_VERSION, REFERENCE_VERSION, MIGRATIONS, APP_RELEASES },
});

boot();

// 일부 브라우저(사파리 등)에서 voice 목록 비동기 로딩 대비
try { if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { try { app.audio?._pickVoice(); } catch { /* noop */ } }; } catch { /* noop */ }
