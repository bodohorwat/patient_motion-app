// 환자 동작 평가 앱 — 버전·스키마 상수
// (이 파일은 빌드 없이 바로 실행되는 ES Module을 전제로 합니다.)
// 버전을 올릴 때: APP_VERSION · APP_TAG · APP_RELEASES(맨 위) → CHANGELOG.md → README.md → git 태그

export const APP_NAME = '환자 동작 평가';
export const APP_VERSION = '1.2.0';
export const APP_TAG = 'v1.2.0';
export const SCHEMA_VERSION = 3;          // IndexedDB / 백업 JSON 스키마 버전
export const MIN_SUPPORTED_SCHEMA = 1;    // 복원 시 마이그레이션으로 받아들일 수 있는 최소 버전
export const REFERENCE_VERSION = '2026-12-23';

// 스키마 변경 이력 (비파괴 마이그레이션 단계)
export const MIGRATIONS = [
  {
    version: 1,
    name: '초기 스키마',
    date: '2026-12-01',
    detail: 'patients(환자) · assessments(평가 기록) 저장소와 기본 필드를 생성',
  },
  {
    version: 2,
    name: '통증·균형 필드 추가',
    date: '2026-12-15',
    detail: 'assessments 에 통증(pain) 객체와 균형(balance) 분석 결과 구조를 비파괴적으로 추가',
  },
  {
    version: 3,
    name: '스냅샷·설정·마이그레이션 기록',
    date: '2026-12-23',
    detail: 'snapshots · settings · meta 저장소 추가, 항목 수정 이력(editHistory) 필드 추가',
  },
];

// 앱 릴리스 이력 — 새 버전을 낼 때마다 여기와 CHANGELOG.md에 함께 누적 기록합니다.
// (최신 버전이 위에 오도록 정렬 — 버전 이력 모달에서 그대로 렌더링)
// tag: nil이면 Git 태그 없이 커밋으로만 배포된 중간 패치입니다.
export const APP_RELEASES = [
  {
    version: '1.2.0', tag: 'v1.2.0', date: '2026-12-24', commit: null,
    title: '연속 자동 측정 · ← 이전 재측정 · 어깨 외전 각도 버그 수정 · 원격 셔터',
    note: '캡처 후 약 1초 뒤 다음 동작을 자동으로 시작하는 연속 자동 측정(설정에서 끄기 가능), 측정 화면 하단 ← 이전 버튼(직전 항목 재측정), 어깨 외전·굴곡의 기준값 단순 차감 제거(0° 기준 절대각·정면 평면 투영, 0~180° 보정), 기준 자세 저신뢰 프레임 제외 및 5프레임 중앙값 스파이크 완화, Enter·Space 등 블루투스 리모컨/키보드 셔터 입력.',
  },
  {
    version: '1.1.0', tag: 'v1.1.0', date: '2026-12-24', commit: null,
    title: 'UI·색상 디자인 업그레이드 · 버전 기록 체계 정비',
    note: '모던 클리니컬 슬레이트·틸 팔레트, 홈 시작 카드 아이콘·계층 개선, 측정 오버레이 다크 글래스 패널, 결과지 상태 배지 대비 강화, 상단 버전 칩 → 버전·업데이트 이력 모달, CHANGELOG.md 신설. 각도 계산 로직·측정 동작 목록은 변경 없음.',
  },
  {
    version: '1.0.1', tag: null, date: '2026-12-24', commit: '87a7eb4',
    title: '앞모습 측정 순서 변경',
    note: '앞모습 측정 순서의 첫 항목을 팔꿈치 운반각으로 변경(어깨 외전·내전은 이후 순서 유지). Git 태그 없이 커밋으로만 배포된 중간 패치.',
  },
  {
    version: '1.0.0', tag: 'v1.0.0', date: '2026-12-24', commit: 'b844216',
    title: '첫 정식 버전',
    note: 'ROM(앞/옆모습) · 균형능력평가 · 결과지 · 내보내기 · 백업/복원 첫 정식 버전.',
  },
];

// 저장 모드
export const STORAGE_MODES = {
  owner: {
    id: 'owner',
    label: '본인용 · 이 기기 저장',
    detail: '이 기기의 IndexedDB에 환자·측정 데이터를 저장하고 자동 백업 스냅샷을 함께 보관합니다. 서버로 전송되는 데이터는 없습니다.',
  },
  share: {
    id: 'share',
    label: '공유용 · 이 기기 브라우저에만 저장',
    detail: '서버 없이 각자 기기의 브라우저(IndexedDB/localStorage)에만 저장합니다. 기기끼리 자동 동기화되지 않으므로 JSON 백업으로 옮겨 주세요.',
  },
};

// 기본 설정
export const DEFAULT_SETTINGS = {
  model: 'heavy',          // 'heavy' (기본) | 'full'
  mirror: false,           // 좌우 반전
  cameraId: '',            // 선호 카메라 deviceId
  voice: true,             // TTS 음성 안내 On/Off
  simulation: false,       // 시뮬레이션(데모) 모드 — 기본은 실제 카메라
  demoSpeed: 1,            // 데모 모드 진행 속도 배수
  demoAutoStart: true,     // 데모 모드에서 '시작' 자동 진행
  autoAdvanceMeasure: true, // 캡처 후 다음 동작 자동 측정 시작 (연속 자동 측정, 기본 ON)
  storageMode: 'owner',    // 'owner' | 'share'
  visibilityThreshold: 0.5, // 신뢰도(visibility) 이 값 미만은 빨간 빈 점 + 각도 계산 제외
  showSkeleton: true,
  focusModeTried: null,    // 'applied' | 'unsupported' | null
};

export const MODEL_INFO = {
  heavy: {
    id: 'heavy',
    name: 'Pose Landmarker Heavy',
    file: 'assets/models/pose_landmarker_heavy.task',
    label: 'Heavy (정밀 · 기본)',
    note: '정밀 모델. 느린 기기에서는 Full 모델로 전환하세요.',
  },
  full: {
    id: 'full',
    name: 'Pose Landmarker Full',
    file: 'assets/models/pose_landmarker_full.task',
    label: 'Full (경량 · 느린 기기용)',
    note: '경량 모델. 처리 속도가 빠르지만 정밀도는 Heavy보다 낮습니다.',
  },
};
