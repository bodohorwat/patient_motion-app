// 환자 동작 평가 앱 — 버전·스키마 상수
// (이 파일은 빌드 없이 바로 실행되는 ES Module을 전제로 합니다.)
// 버전을 올릴 때: APP_VERSION · APP_TAG · APP_RELEASES(맨 위) → CHANGELOG.md → README.md → git 태그

export const APP_NAME = '환자 동작 평가';
export const APP_VERSION = '1.5.0';
export const APP_TAG = 'v1.5.0';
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
    version: '1.5.0', tag: 'v1.5.0', date: '2026-12-27', commit: null,
    title: '스포츠·임상 분석 스타일 시각 오버레이 — 움직임선 강조 · 기준축 점선 · 각도 호 · 관절명 · 실시간 각도 배지',
    note: 'v1.4.0 기능·로직·저장 스키마는 그대로 유지. 전신 스켈레톤을 은은한 반투명 라인으로 낮추고 현재 측정 관절 체인(어깨–팔꿈치–손목 등)을 굵고 선명한 강조색+흰 코어로 표시, 활성 관절의 최근 움직임 미니 궤적(약 0.95초 페이드아웃), 동작별 기준축(수직축·수평축·상완/허벅지 연장선·중립 기준선)을 점선과 한글 축 라벨로 표시, 기준 벡터와 이동 벡터 사이 반투명 각도 호(부채꼴), 관절명 한글 pill 배지(겹침 회피 오프셋 · 회전/좌우 반전에서도 항상 정방향 텍스트), 관절 꼭짓점 옆 실시간 각도 배지(고정폭 숫자, 상태별 색: 대기·측정 중·최대 유지·기록·품질 주의·신뢰도 낮음)와 최고 도달 각도(Peak), 가이드 HUD에 최고·참고치(AAOS/CDC) 미니 표시, 측정 중 가이드 오버레이를 상단 컴팩트 모드로 접어 시야 확보, 설정에 상세 오버레이·관절명 라벨 ON/OFF(기본 ON) 추가.',
  },
  {
    version: '1.4.0', tag: 'v1.4.0', date: '2026-12-24', commit: null,
    title: '캘리브레이션 모드 · 0점 테스트 · 분절 길이 이상치 게이트 · 보상작용 감지 · 움직임 부드러움(SPARC/LDLJ)',
    note: '오픈소스 davidpagnon/Sports2D(BSD 3-Clause)·23f3002138/rehabitation(MIT)의 알고리즘을 참고·이식(THIRD_PARTY_NOTICES.md). 측정 전·중 언제든 여는 캘리브레이션 모드(정면 기준 자세 약 2초 안정 후 자동/수동 캡처 → 카메라 롤·체간 영점·분절 기준 길이·전신 가시성 저장, 적용/다시 측정/초기화), 실시간 0점 테스트(어깨·골반 수평, 체간 수직축, 왼·오른팔 하수 보정 전/후와 ±5° 합격 배지, 음수 없음 확인), 분절 길이 일관성 게이트(개인 기준 대비 0.72~1.32배 벗어난 프레임 제외 + 인식 양호/흔들림 주의/분절 길이 이상 배지), 보상작용 감지(체간 기울기·어깨 으쓱·골반 기울기·체간 회전 → 화면 경고 칩·결과지·CSV·PNG 기록), 움직임 부드러움(SPARC·LDLJ·최대 각속도, 매끄러움/보통/불규칙 등급), 급변 각속도 이상치 Reject(1200°/s 초과 1프레임 점프 차단). 카메라 롤은 프레임 강체 회전으로만 적용해 어깨 외전 절대각은 그대로 유지(음수 없음).',
  },
  {
    version: '1.3.0', tag: 'v1.3.0', date: '2026-12-24', commit: null,
    title: '카메라 회전 보정 · 오른쪽 어깨 내회전 수정 · 다음 건너뛰기 · 헛찍힘 방지 · 생년월일 롤 피커',
    note: '세로(90°)로 설치한 USB 카메라(모티피지오)용 회전 보정 0°/90°/180°/270°(오프스크린 캔버스 회전 프레임을 MediaPipe 입력으로 전달, 화면·스켈레톤·가이드 동일 좌표계, HUD 간편 ↻ 버튼), 어깨 내·외회전 각도 계산을 위팔 축 수직 평면 투영으로 개선하고 팔 들기 허용 범위를 45°~135°로 완화(좌우 대칭 양수 검증) 및 저신뢰로 인한 무한 대기 제거, 하단 다음 → 건너뛰기 버튼과 결과지 건너뜀 배지, 안정 대기 게이트(1.5초 쿨다운 + 기본 자세 복귀 확인)·동작별 최소 움직임 상향·실제 최대 구간 최근 5프레임 중앙값 기록, 회원 생년월일 6/8자리 자동변환(790726 → 1979-07-26)과 년·월·일 롤(휠) 피커.',
  },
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
  autoCooldownMs: 1500,    // 자동 진행 시 안정 대기 게이트 최소 쿨다운(ms)
  cameraRotation: 0,       // 카메라 회전 보정 (°) — 0/90/180/270 (세로로 설치된 USB 카메라 대응)
  storageMode: 'owner',    // 'owner' | 'share'
  visibilityThreshold: 0.5, // 신뢰도(visibility) 이 값 미만은 빨간 빈 점 + 각도 계산 제외
  showSkeleton: true,
  overlayDetail: true,      // v1.5.0 — 상세 오버레이(움직임선 강조·기준축·각도 호·궤적·각도 배지) 기본 ON
  overlayJointLabels: true, // v1.5.0 — 관절명 pill 라벨 표시 기본 ON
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
