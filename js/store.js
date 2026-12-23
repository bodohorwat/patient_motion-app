// 로컬 저장소 — IndexedDB(주) / localStorage(폴백)
// · schemaVersion + 비파괴 마이그레이션 + 자동 백업 스냅샷 + JSON 전체 백업/복원

import {
  APP_VERSION, SCHEMA_VERSION, MIN_SUPPORTED_SCHEMA, REFERENCE_VERSION, MIGRATIONS, DEFAULT_SETTINGS,
} from './constants.js';

const DB_NAME = 'patient-motion-app';
const STORES = ['patients', 'assessments', 'settings', 'meta', 'snapshots'];
const LS_PREFIX = 'pma:';

export function uid(prefix = 'id') {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${t}${r}`;
}

export function nowIso() {
  return new Date().toISOString();
}

/* ───────────────────────── 스키마 마이그레이션(순수 함수) ───────────────────────── */

/**
 * 데이터 스키마 버전을 현재(SCHEMA_VERSION)까지 올린다. 기존 데이터는 보존한다.
 * @param {{patients: any[], assessments: any[]}} data
 * @param {number} fromVersion
 */
export function migrateData(data, fromVersion) {
  const out = {
    patients: Array.isArray(data.patients) ? data.patients.map((p) => ({ ...p })) : [],
    assessments: Array.isArray(data.assessments) ? data.assessments.map((a) => ({ ...a })) : [],
  };
  const applied = [];
  let v = Number(fromVersion) || 1;
  const start = v;

  if (v < 2) {
    out.assessments = out.assessments.map((a) => ({
      ...a,
      views: a.views || (a.type === 'rom' ? [a.view || 'front'] : []),
      items: Array.isArray(a.items) ? a.items : [],
      pain: a.pain ?? { present: null, location: '', vas: null, memo: '' },
      balance: a.balance ?? null,
    }));
    out.patients = out.patients.map((p) => ({ ...p, sex: p.sex || 'unspecified' }));
    applied.push({ from: 1, to: 2, name: MIGRATIONS[1].name });
    v = 2;
  }
  if (v < 3) {
    out.assessments = out.assessments.map((a) => ({
      ...a,
      editHistory: Array.isArray(a.editHistory) ? a.editHistory : [],
      schemaVersion: 3,
    }));
    out.patients = out.patients.map((p) => ({ ...p, archived: !!p.archived }));
    applied.push({ from: 2, to: 3, name: MIGRATIONS[2].name });
    v = 3;
  }
  return { data: out, fromVersion: start, toVersion: v, applied };
}

/* ───────────────────────── IndexedDB 어댑터 ───────────────────────── */

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
  });
}

class IdbAdapter {
  constructor(db) {
    this.db = db;
    this.kind = 'indexeddb';
  }

  async getAll(store) {
    const tx = this.db.transaction(store, 'readonly');
    return reqP(tx.objectStore(store).getAll());
  }

  async get(store, key) {
    const tx = this.db.transaction(store, 'readonly');
    return reqP(tx.objectStore(store).get(key));
  }

  async put(store, value) {
    const tx = this.db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    await txDone(tx);
    return value;
  }

  async bulkPut(store, values) {
    const tx = this.db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    for (const v of values) os.put(v);
    await txDone(tx);
  }

  async remove(store, key) {
    const tx = this.db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    await txDone(tx);
  }

  async clear(store) {
    const tx = this.db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    await txDone(tx);
  }
}

class LocalStorageAdapter {
  constructor() {
    this.kind = 'localstorage';
    this.key = (store) => LS_PREFIX + store;
  }

  _read(store) {
    try {
      return JSON.parse(localStorage.getItem(this.key(store)) || '{}');
    } catch {
      return {};
    }
  }

  _write(store, obj) {
    localStorage.setItem(this.key(store), JSON.stringify(obj));
  }

  async getAll(store) {
    return Object.values(this._read(store));
  }

  async get(store, key) {
    const all = this._read(store);
    return all[key];
  }

  async put(store, value) {
    const all = this._read(store);
    const key = store === 'settings' || store === 'meta' ? value.key : value.id;
    all[key] = value;
    this._write(store, all);
    return value;
  }

  async bulkPut(store, values) {
    const all = this._read(store);
    for (const v of values) {
      const key = store === 'settings' || store === 'meta' ? v.key : v.id;
      all[key] = v;
    }
    this._write(store, all);
  }

  async remove(store, key) {
    const all = this._read(store);
    delete all[key];
    this._write(store, all);
  }

  async clear(store) {
    this._write(store, {});
  }
}

function openIndexedDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) {
      reject(new Error('IndexedDB 미지원'));
      return;
    }
    const req = indexedDB.open(DB_NAME, SCHEMA_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('patients')) {
        const s = db.createObjectStore('patients', { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('assessments')) {
        const s = db.createObjectStore('assessments', { keyPath: 'id' });
        s.createIndex('patientId', 'patientId');
        s.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('snapshots')) {
        const s = db.createObjectStore('snapshots', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
      }
      // 이전 버전에서 올라오는 경우 기존 patients/assessments 는 그대로 둔다(비파괴).
      db.__upgradedFrom = ev.oldVersion;
    };
    req.onsuccess = () => resolve({ db: req.result, upgradedFrom: req.result.__upgradedFrom || 0 });
    req.onerror = () => reject(req.error);
  });
}

/* ───────────────────────── Store ───────────────────────── */

export class Store {
  constructor() {
    this.adapter = null;
    this.migrationLog = [];
    this.schemaVersion = SCHEMA_VERSION;
    this.storageKind = 'unknown';
    this._settingsCache = null;
  }

  async init() {
    let upgradedFrom = 0;
    try {
      const { db, upgradedFrom: from } = await openIndexedDb();
      upgradedFrom = from;
      this.adapter = new IdbAdapter(db);
      this.storageKind = 'indexeddb';
    } catch (e) {
      console.warn('[store] IndexedDB 사용 불가 — localStorage로 대체합니다.', e);
      this.adapter = new LocalStorageAdapter();
      this.storageKind = 'localstorage';
    }
    await this._ensureMigrations(upgradedFrom);
    return this;
  }

  async _ensureMigrations(upgradedFrom) {
    let metaVersion = await this.getMeta('schemaVersion');
    const patients = await this.adapter.getAll('patients');
    const assessments = await this.adapter.getAll('assessments');
    const hasData = patients.length > 0 || assessments.length > 0;

    if (metaVersion == null) {
      // 기존에 데이터가 있으면 최소 v1로 간주, 비어 있으면 신규 설치
      metaVersion = hasData ? Math.max(1, upgradedFrom || 1) : SCHEMA_VERSION;
      if (!hasData) {
        await this.setMeta('schemaVersion', SCHEMA_VERSION);
        await this.setMeta('migrationLog', []);
        await this.setMeta('initializedAt', nowIso());
        this.schemaVersion = SCHEMA_VERSION;
        this.migrationLog = [];
        return;
      }
    }

    const log = (await this.getMeta('migrationLog')) || [];
    if (metaVersion < SCHEMA_VERSION) {
      if (hasData) await this.createSnapshot('pre-migration', `v${metaVersion} → v${SCHEMA_VERSION} 마이그레이션 전 자동 백업`);
      const { data, applied } = migrateData({ patients, assessments }, metaVersion);
      await this.adapter.bulkPut('patients', data.patients);
      await this.adapter.bulkPut('assessments', data.assessments);
      for (const a of applied) {
        log.push({ ...a, at: nowIso(), appVersion: APP_VERSION });
      }
      await this.setMeta('migrationLog', log);
      await this.setMeta('schemaVersion', SCHEMA_VERSION);
      metaVersion = SCHEMA_VERSION;
    }
    this.schemaVersion = metaVersion;
    this.migrationLog = log;
  }

  /* ── meta ── */
  async getMeta(key) {
    const row = await this.adapter.get('meta', key);
    return row ? row.value : undefined;
  }

  async setMeta(key, value) {
    await this.adapter.put('meta', { key, value });
  }

  /* ── patients ── */
  async getAllPatients() {
    const rows = await this.adapter.getAll('patients');
    return rows.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  async savePatient(input) {
    const t = nowIso();
    const patient = {
      ...input,
      id: input.id || uid('pt'),
      createdAt: input.createdAt || t,
      updatedAt: t,
    };
    await this.adapter.put('patients', patient);
    return patient;
  }

  async deletePatient(id) {
    const assessments = await this.getAssessments(id);
    for (const a of assessments) await this.adapter.remove('assessments', a.id);
    await this.adapter.remove('patients', id);
  }

  /* ── assessments ── */
  async getAllAssessments() {
    const rows = await this.adapter.getAll('assessments');
    return rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async getAssessments(patientId) {
    const all = await this.getAllAssessments();
    return all.filter((a) => a.patientId === patientId);
  }

  async saveAssessment(input, { snapshot = true } = {}) {
    const t = nowIso();
    const a = { ...input, id: input.id || uid('as'), createdAt: input.createdAt || t, updatedAt: t };
    await this.adapter.put('assessments', a);
    if (snapshot) await this.createSnapshot('auto', '평가 저장 후 자동 백업');
    return a;
  }

  async deleteAssessment(id) {
    await this.adapter.remove('assessments', id);
  }

  /* ── settings ── */
  async getSettings() {
    if (this._settingsCache) return { ...this._settingsCache };
    const rows = await this.adapter.getAll('settings');
    const map = {};
    for (const r of rows) map[r.key] = r.value;
    this._settingsCache = { ...DEFAULT_SETTINGS, ...map };
    return { ...this._settingsCache };
  }

  async setSetting(key, value) {
    const cur = await this.getSettings();
    cur[key] = value;
    this._settingsCache = cur;
    await this.adapter.put('settings', { key, value });
    return cur;
  }

  /* ── snapshots ── */
  async listSnapshots() {
    const rows = await this.adapter.getAll('snapshots');
    return rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async createSnapshot(reason = 'manual', note = '') {
    const [patients, assessments] = await Promise.all([
      this.adapter.getAll('patients'), this.adapter.getAll('assessments'),
    ]);
    const payload = {
      schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION, referenceVersion: REFERENCE_VERSION,
      exportedAt: nowIso(), patients, assessments, settings: await this.getSettings(),
    };
    const snap = {
      id: uid('snap'), createdAt: nowIso(), reason, note,
      schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION,
      counts: { patients: patients.length, assessments: assessments.length },
      payload,
    };
    await this.adapter.put('snapshots', snap);
    await this._pruneSnapshots();
    return snap;
  }

  async _pruneSnapshots() {
    const snaps = await this.listSnapshots();
    const auto = snaps.filter((s) => s.reason === 'auto');
    const keepAuto = 5;
    for (let i = keepAuto; i < auto.length; i++) {
      await this.adapter.remove('snapshots', auto[i].id);
    }
  }

  async restoreSnapshot(id) {
    const snap = await this.adapter.get('snapshots', id);
    if (!snap) throw new Error('스냅샷을 찾을 수 없습니다.');
    await this.createSnapshot('pre-restore', `스냅샷(${snap.createdAt}) 복원 전 자동 백업`);
    const { data, applied, fromVersion } = migrateData(
      snap.payload || { patients: [], assessments: [] },
      snap.schemaVersion || snap.payload?.schemaVersion || 1,
    );
    await this._replaceData(data);
    if (applied.length) {
      const log = (await this.getMeta('migrationLog')) || [];
      for (const a of applied) log.push({ ...a, at: nowIso(), appVersion: APP_VERSION, source: 'snapshot-restore' });
      await this.setMeta('migrationLog', log);
      this.migrationLog = log;
    }
    return { restored: snap, applied, fromVersion };
  }

  async _replaceData(data) {
    await this.adapter.clear('patients');
    await this.adapter.clear('assessments');
    await this.adapter.bulkPut('patients', data.patients || []);
    await this.adapter.bulkPut('assessments', data.assessments || []);
  }

  /* ── 전체 백업 / 복원 ── */
  async exportBundle() {
    const [patients, assessments, settings] = await Promise.all([
      this.adapter.getAll('patients'), this.adapter.getAll('assessments'), this.getSettings(),
    ]);
    return {
      app: 'patient-motion-app',
      appVersion: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      referenceVersion: REFERENCE_VERSION,
      exportedAt: nowIso(),
      patients, assessments, settings,
      meta: {
        migrationLog: this.migrationLog,
        storageKind: this.storageKind,
      },
    };
  }

  /**
   * JSON 백업 복원. 구버전 schemaVersion 은 마이그레이션 후 합친다.
   * @param {any} bundle
   * @param {{mode?: 'merge'|'replace'}} opts
   */
  async importBundle(bundle, { mode = 'merge' } = {}) {
    if (!bundle || typeof bundle !== 'object') throw new Error('백업 파일 형식이 올바르지 않습니다.');
    const fromVersion = Number(bundle.schemaVersion);
    if (!Number.isFinite(fromVersion) || fromVersion < MIN_SUPPORTED_SCHEMA || fromVersion > SCHEMA_VERSION) {
      throw new Error(`지원하지 않는 백업 스키마 버전입니다: ${bundle.schemaVersion ?? '없음'} (지원 v${MIN_SUPPORTED_SCHEMA}~v${SCHEMA_VERSION})`);
    }
    if (!Array.isArray(bundle.patients) && !Array.isArray(bundle.assessments)) {
      throw new Error('백업 파일에 patients / assessments 배열이 없습니다.');
    }
    await this.createSnapshot('pre-import', 'JSON 백업 복원 전 자동 백업');
    const { data, applied } = migrateData(
      { patients: bundle.patients || [], assessments: bundle.assessments || [] },
      fromVersion,
    );

    let added = 0; let updated = 0;
    if (mode === 'replace') {
      added = (data.patients?.length || 0) + (data.assessments?.length || 0);
      await this._replaceData(data);
    } else {
      for (const p of data.patients) {
        const cur = await this.adapter.get('patients', p.id);
        if (cur) {
          if ((p.updatedAt || '') >= (cur.updatedAt || '')) { await this.adapter.put('patients', p); updated += 1; }
        } else { await this.adapter.put('patients', p); added += 1; }
      }
      for (const a of data.assessments) {
        const cur = await this.adapter.get('assessments', a.id);
        if (cur) {
          if ((a.updatedAt || '') >= (cur.updatedAt || '')) { await this.adapter.put('assessments', a); updated += 1; }
        } else { await this.adapter.put('assessments', a); added += 1; }
      }
      if (mode === 'merge' && bundle.settings && fromVersion === SCHEMA_VERSION) {
        // 설정은 현재 기기 값을 우선(비어 있는 항목만 채움)
        const cur = await this.getSettings();
        const mergedSettings = { ...bundle.settings, ...cur };
        for (const [k, v] of Object.entries(mergedSettings)) {
          if (cur[k] === undefined) await this.setSetting(k, v);
        }
      }
    }
    if (applied.length) {
      const log = (await this.getMeta('migrationLog')) || [];
      for (const a of applied) log.push({ ...a, at: nowIso(), appVersion: APP_VERSION, source: 'json-import' });
      await this.setMeta('migrationLog', log);
      this.migrationLog = log;
    }
    return { added, updated, migratedFrom: applied.length ? fromVersion : null, toVersion: SCHEMA_VERSION, applied };
  }
}
