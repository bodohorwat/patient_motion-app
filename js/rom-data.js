// 관절가동범위(ROM) 측정 항목 정의 — 순서·정상 참고치·안내 문구
// 출처:
//  - AAOS: American Academy of Orthopaedic Surgeons, Joint Motion: Method of Measuring and Recording (1965)
//  - CDC : Soucie JM et al., Range of motion measurements: reference values and a database for comparison studies.
//          Haemophilia 2011;17(3):500-507 (미국 CDC 정상 관절가동범위 연구, 수동 관절가동범위 평균). 앱에는 근사 참고치로 탑재.

export const VIEWS = {
  front: {
    id: 'front',
    nameKo: '앞모습',
    nameEn: 'Front View',
    orderLabel: '앞모습',
    setupHint: '카메라 정면을 향해 서 주세요. 전신이 화면에 들어와야 합니다.',
    ready: {
      title: '준비 자세',
      guide: '카메라 앞에 자연스럽게 서 주세요. 팔은 몸 옆에 편안히 두고, 정면을 바라보세요. 기준 자세를 등록한 뒤 측정을 시작합니다.',
      detail: '바닥에 발 위치 표시를 하지 않고 편안히 선 자세로 기준을 잡습니다.',
    },
  },
  side: {
    id: 'side',
    nameKo: '옆모습',
    nameEn: 'Side View',
    orderLabel: '옆모습',
    setupHint: '옆모습: 측정할 쪽이 카메라 쪽을 향하도록 서 주세요. 전신이 화면에 들어와야 합니다.',
    ready: {
      title: '준비 자세',
      guide: '몸을 옆으로 돌려 서 주세요. 측정할 쪽이 카메라 쪽을 향하게 하고, 팔은 몸 옆에 편안히 두세요. 기준 자세를 등록한 뒤 측정을 시작합니다.',
      detail: '옆모습 기준 자세를 등록합니다. 좌우를 측정할 때는 해당 쪽이 카메라를 향하게 서 주세요.',
    },
  },
};

// CDC 연령·성별 평균 참고치(수동 관절가동범위, 근사 참고치)
// 값: { F: 여성, M: 남성 } — 단위 도(°)
// 출처: Soucie et al. (2011) Table 3 및 부록 표 — 9–19 / 20–44 / 45–69 세.
// 70세 이상은 CDC에 측정값이 없어 45–69 값을 참고용으로 사용합니다.
export const CDC_REFERENCE = {
  '9-19': {
    shoulder_flex: { F: 171.8, M: 170.9 },
    elbow_flex: { F: 149.7, M: 148.3 },
    elbow_ext: { F: 6.4, M: 5.3 },
    pronation: { F: 81.2, M: 79.8 },
    supination: { F: 90.0, M: 87.8 },
    hip_flex: { F: 134.9, M: 135.2 },
    hip_ext: { F: 20.5, M: 18.2 },
    knee_flex: { F: 142.3, M: 142.2 },
    knee_ext: { F: 2.4, M: 1.8 },
    ankle_df: { F: 17.3, M: 16.3 },
    ankle_pf: { F: 57.3, M: 52.8 },
  },
  '20-44': {
    shoulder_flex: { F: 172.0, M: 168.8 },
    elbow_flex: { F: 150.0, M: 144.6 },
    elbow_ext: { F: 4.7, M: 0.8 },
    pronation: { F: 82.0, M: 76.9 },
    supination: { F: 90.6, M: 85.0 },
    hip_flex: { F: 133.8, M: 130.4 },
    hip_ext: { F: 18.1, M: 17.4 },
    knee_flex: { F: 141.9, M: 137.7 },
    knee_ext: { F: 1.6, M: 1.0 },
    ankle_df: { F: 13.8, M: 12.7 },
    ankle_pf: { F: 62.1, M: 54.6 },
  },
  '45-69': {
    shoulder_flex: { F: 168.1, M: 164.0 },
    elbow_flex: { F: 148.3, M: 143.5 },
    elbow_ext: { F: 3.6, M: -0.7 },
    pronation: { F: 80.8, M: 77.7 },
    supination: { F: 87.2, M: 82.4 },
    hip_flex: { F: 130.8, M: 127.2 },
    hip_ext: { F: 16.7, M: 13.5 },
    knee_flex: { F: 137.8, M: 132.9 },
    knee_ext: { F: 1.2, M: 0.5 },
    ankle_df: { F: 11.6, M: 11.9 },
    ankle_pf: { F: 56.5, M: 49.4 },
  },
};

export const CDC_CITATION = 'CDC 정상 관절가동범위 연구 — Soucie JM et al., Haemophilia 2011;17(3):500–507 (연령·성별 평균, 수동 관절가동범위, 근사 참고치)';
export const AAOS_CITATION = 'AAOS, Joint Motion: Method of Measuring and Recording (1965) 정상 가동범위';

// side: 'L' | 'R' | null(좌우 구분 없는 몸통·경추)
// track: 'max' (기본) | 'min' (신전 항목: 신전 부족 +, 과신전 −)
// cdcKey: CDC_REFERENCE 항목 키 (없으면 null)
export const MOTIONS = {
  // ───────────── 앞모습 (Front View) ─────────────
  shoulder_abduction: {
    id: 'shoulder_abduction', view: 'front', order: 2,
    nameKo: '어깨 외전', nameEn: 'Shoulder Abduction', bilateral: true,
    aaos: [0, 180], aaosNote: 'AAOS 0–180°', cdcKey: null,
    measure: 'shoulderElev', track: 'max',
    minMove: 20,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 170, R: 140 },
    guide: '팔을 몸 옆에 두고, {side} 팔을 옆으로 천천히 최대한 올려 주세요. 팔꿈치는 펴 주세요.',
    tip: '견갑 거상·몸통 기울임 없이',
    valueRange: [-30, 200],
  },
  shoulder_adduction: {
    id: 'shoulder_adduction', view: 'front', order: 3,
    nameKo: '어깨 내전', nameEn: 'Shoulder Horizontal Adduction', bilateral: true,
    aaos: [0, 130], aaosNote: 'AAOS 수평내전 0–130° · 팔을 몸 앞으로 가로질러 반대쪽 어깨 방향으로', cdcKey: null,
    measure: 'shoulderHoriz', track: 'max',
    minMove: 20,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 129, R: 118 },
    guide: '팔을 옆으로 90도 든 뒤, 몸 앞을 가로질러 반대쪽 어깨 방향으로 {side} 팔을 최대한 보내 주세요.',
    tip: '몸통 회전 없이 팔만 가로질러',
    valueRange: [-10, 180],
  },
  elbow_carrying_angle: {
    id: 'elbow_carrying_angle', view: 'front', order: 1,
    nameKo: '팔꿈치 운반각', nameEn: 'Elbow Carrying Angle', bilateral: true,
    aaos: [5, 20], aaosNote: '임상 참고 5–15°(AAOS 원표 없음, 출처별 5–20°)', cdcKey: null,
    measure: 'carrying', track: 'max', staticOk: true, band: true,
    minMove: 2,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 13, R: 12 },
    guide: '{side} 팔을 몸 옆에 펴고 손바닥을 앞으로 향하게 한 뒤, 팔꿈치를 편 자세를 그대로 유지해 주세요.',
    tip: '팔을 자연스럽게 펴고 손바닥 정면',
    valueRange: [-10, 45],
  },
  shoulder_internal_rotation: {
    id: 'shoulder_internal_rotation', view: 'front', order: 4,
    nameKo: '어깨 내회전', nameEn: 'Shoulder Internal Rotation', bilateral: true,
    aaos: [0, 70], aaosNote: 'AAOS 0–70° · 팔꿈치 90° 굴곡 자세', cdcKey: null,
    measure: 'shoulderRot', track: 'max', sign: -1,
    minMove: 15,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 69, R: 62 },
    guide: '{side} 팔을 옆으로 90도 들고 팔꿈치를 90도로 굽힌 뒤, 아래팔을 아래(몸 쪽)로 최대한 천천히 돌려 주세요.',
    tip: '팔꿈치 90° 굴곡 자세 유지 · 위팔은 90° 외전 유지',
    valueRange: [-20, 110],
  },
  shoulder_external_rotation: {
    id: 'shoulder_external_rotation', view: 'front', order: 5,
    nameKo: '어깨 외회전', nameEn: 'Shoulder External Rotation', bilateral: true,
    aaos: [0, 90], aaosNote: 'AAOS 0–90° · 팔꿈치 90° 굴곡 자세', cdcKey: null,
    measure: 'shoulderRot', track: 'max', sign: 1,
    minMove: 15,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 88, R: 68 },
    guide: '{side} 팔을 옆으로 90도 들고 팔꿈치를 90도로 굽힌 뒤, 아래팔을 위로 최대한 천천히 돌려 주세요.',
    tip: '팔꿈치 90° 굴곡 자세 유지 · 위팔은 90° 외전 유지',
    valueRange: [-20, 110],
  },
  forearm_pronation: {
    id: 'forearm_pronation', view: 'front', order: 6,
    nameKo: '전완 회내', nameEn: 'Forearm Pronation', bilateral: true,
    aaos: [0, 80], aaosNote: 'AAOS 0–80° · 팔꿈치 90° 굴곡 · 엄지·손목 기준', cdcKey: 'pronation',
    measure: 'forearmRot', track: 'max', sign: -1,
    minMove: 15,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 80, R: 77 },
    guide: '팔꿈치를 90도로 굽혀 몸에 붙이고, {side} 엄지를 안쪽(몸 쪽)으로 돌려 손바닥이 아래로 가게 최대한 돌려 주세요.',
    tip: '팔꿈치 90° 굴곡 · 위팔은 몸에 고정 · 엄지·손목 기준',
    valueRange: [-20, 110],
  },
  forearm_supination: {
    id: 'forearm_supination', view: 'front', order: 7,
    nameKo: '전완 회외', nameEn: 'Forearm Supination', bilateral: true,
    aaos: [0, 80], aaosNote: 'AAOS 0–80° · 팔꿈치 90° 굴곡 · 엄지·손목 기준', cdcKey: 'supination',
    measure: 'forearmRot', track: 'max', sign: 1,
    minMove: 15,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 79, R: 75 },
    guide: '팔꿈치를 90도로 굽혀 몸에 붙이고, {side} 엄지를 바깥쪽으로 돌려 손바닥이 위로 가게 최대한 돌려 주세요.',
    tip: '팔꿈치 90° 굴곡 · 위팔은 몸에 고정 · 엄지·손목 기준',
    valueRange: [-20, 110],
  },
  hip_abduction: {
    id: 'hip_abduction', view: 'front', order: 8,
    nameKo: '고관절 외전', nameEn: 'Hip Abduction', bilateral: true,
    aaos: [0, 45], aaosNote: 'AAOS 0–45°', cdcKey: null,
    measure: 'hipAb', track: 'max', sign: 1,
    minMove: 12,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 44, R: 41 },
    guide: '몸통을 똑바로 유지한 채 {side} 다리를 옆으로 천천히 최대한 벌려 주세요.',
    tip: '골반 기울임 없이 · 다리는 펴서',
    valueRange: [-20, 70],
  },
  hip_adduction: {
    id: 'hip_adduction', view: 'front', order: 9,
    nameKo: '고관절 내전', nameEn: 'Hip Adduction', bilateral: true,
    aaos: [0, 30], aaosNote: 'AAOS 0–30°', cdcKey: null,
    measure: 'hipAb', track: 'max', sign: -1,
    minMove: 12,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 29, R: 27 },
    guide: '{side} 다리를 몸 앞을 가로질러 안쪽(반대쪽 다리 쪽)으로 최대한 가져가 주세요.',
    tip: '몸통 회전 없이 다리만 안쪽으로',
    valueRange: [-20, 60],
  },
  trunk_lateral_flexion: {
    id: 'trunk_lateral_flexion', view: 'front', order: 10,
    nameKo: '체간 측굴', nameEn: 'Trunk Lateral Flexion', bilateral: true,
    aaos: [0, 30], aaosNote: 'AAOS 흉요추 측굴 0–30°', cdcKey: null,
    measure: 'trunkLat', track: 'max', sign: 1,
    minMove: 8,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 28, R: 29 },
    guide: '골반을 고정한 채 상체를 {side} 쪽으로 곧게 최대한 기울여 주세요.',
    tip: '골반·무릎 고정 · 상체만 옆으로',
    valueRange: [-15, 60],
  },

  // ───────────── 옆모습 (Side View) ─────────────
  shoulder_flexion: {
    id: 'shoulder_flexion', view: 'side', order: 11,
    nameKo: '어깨 굴곡', nameEn: 'Shoulder Flexion', bilateral: true,
    aaos: [0, 180], aaosNote: 'AAOS 0–180°', cdcKey: 'shoulder_flex',
    measure: 'shoulderElev', track: 'max',
    minMove: 20,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 171, R: 141 },
    guide: '팔을 몸 옆에 두고, {side} 팔을 앞으로 천천히 최대한 들어 올려 주세요. 팔꿈치는 펴 주세요.',
    tip: '몸통 젖힘 없이 팔만 앞으로',
    valueRange: [-30, 200],
  },
  shoulder_extension: {
    id: 'shoulder_extension', view: 'side', order: 12,
    nameKo: '어깨 신전', nameEn: 'Shoulder Extension', bilateral: true,
    aaos: [0, 60], aaosNote: 'AAOS 0–60°', cdcKey: null,
    measure: 'shoulderSag', track: 'max', sign: -1,
    minMove: 12,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 58, R: 50 },
    guide: '{side} 팔을 뒤로 천천히 최대한 펴 올려 주세요. 팔꿈치는 펴 주세요.',
    tip: '몸통 앞으로 기울임 없이',
    valueRange: [-20, 90],
  },
  elbow_flexion: {
    id: 'elbow_flexion', view: 'side', order: 13,
    nameKo: '팔꿈치 굴곡', nameEn: 'Elbow Flexion', bilateral: true,
    aaos: [0, 150], aaosNote: 'AAOS 0–150°', cdcKey: 'elbow_flex',
    measure: 'elbowSag', track: 'max', sign: 1,
    minMove: 15,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 149, R: 144 },
    guide: '{side} 팔꿈치를 굽혀 손을 어깨 쪽으로 최대한 가져가 주세요.',
    tip: '위팔은 몸 옆에 고정',
    valueRange: [-20, 170],
  },
  elbow_extension: {
    id: 'elbow_extension', view: 'side', order: 14,
    nameKo: '팔꿈치 신전', nameEn: 'Elbow Extension', bilateral: true,
    aaos: [-5, 0], aaosNote: 'AAOS 0° (정상 변이 과신전 −5~0°) · +: 신전 부족, −: 과신전', cdcKey: 'elbow_ext', cdcAbs: true,
    measure: 'elbowSag', track: 'min', sign: 1,
    minMove: 8,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: -1, R: 2 },
    guide: '{side} 팔꿈치를 굽혔다가 최대한 펴 주세요.',
    tip: '굽혔다가 최대한 펴기',
    valueRange: [-40, 90],
  },
  hip_flexion: {
    id: 'hip_flexion', view: 'side', order: 15,
    nameKo: '고관절 굴곡', nameEn: 'Hip Flexion', bilateral: true,
    aaos: [0, 120], aaosNote: 'AAOS 0–120°', cdcKey: 'hip_flex',
    measure: 'hipSag', track: 'max', sign: 1,
    minMove: 15,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 119, R: 115 },
    guide: '무릎을 편 채 {side} 다리를 앞으로 천천히 최대한 들어 올려 주세요.',
    tip: '골반 후방경사 없이',
    valueRange: [-20, 150],
  },
  hip_extension: {
    id: 'hip_extension', view: 'side', order: 16,
    nameKo: '고관절 신전', nameEn: 'Hip Extension', bilateral: true,
    aaos: [0, 30], aaosNote: 'AAOS 0–30°', cdcKey: 'hip_ext',
    measure: 'hipSag', track: 'max', sign: -1,
    minMove: 10,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 27, R: 19 },
    guide: '{side} 다리를 뒤로 천천히 최대한 펴 올려 주세요. 몸통은 똑바로 유지해 주세요.',
    tip: '몸통 앞으로 숙이지 않게',
    valueRange: [-20, 50],
  },
  knee_flexion: {
    id: 'knee_flexion', view: 'side', order: 17,
    nameKo: '무릎 굴곡', nameEn: 'Knee Flexion', bilateral: true,
    aaos: [0, 135], aaosNote: 'AAOS 0–135°', cdcKey: 'knee_flex',
    measure: 'kneeSag', track: 'max', sign: -1,
    minMove: 20,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 134, R: 129 },
    guide: '{side} 무릎을 굽혀 발뒤꿈치를 엉덩이 쪽으로 최대한 가져가 주세요.',
    tip: '허벅지는 수직으로 유지',
    valueRange: [-20, 160],
  },
  knee_extension: {
    id: 'knee_extension', view: 'side', order: 18,
    nameKo: '무릎 신전', nameEn: 'Knee Extension', bilateral: true,
    aaos: [-10, 0], aaosNote: 'AAOS 0° (정상 변이 과신전 −10~0°) · +: 신전 부족, −: 과신전', cdcKey: 'knee_ext', cdcAbs: true,
    measure: 'kneeSag', track: 'min', sign: 1,
    minMove: 8,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: -4, R: 8 },
    guide: '{side} 무릎을 굽혔다가 최대한 펴 주세요.',
    tip: '굽혔다가 최대한 펴기',
    valueRange: [-40, 90],
  },
  ankle_dorsiflexion: {
    id: 'ankle_dorsiflexion', view: 'side', order: 19,
    nameKo: '발목 배측굴곡', nameEn: 'Ankle Dorsiflexion', bilateral: true,
    aaos: [0, 20], aaosNote: 'AAOS 0–20° (비체중부하)', cdcKey: 'ankle_df',
    measure: 'ankleSag', track: 'max', sign: 1,
    minMove: 8,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 19, R: 15 },
    guide: '{side} 발끝을 위로(몸 쪽으로) 최대한 당겨 올려 주세요. 무릎은 펴 주세요.',
    tip: '발이 안쪽·바깥쪽으로 돌아가지 않게',
    valueRange: [-15, 45],
  },
  ankle_plantarflexion: {
    id: 'ankle_plantarflexion', view: 'side', order: 20,
    nameKo: '발목 족저굴곡', nameEn: 'Ankle Plantarflexion', bilateral: true,
    aaos: [0, 50], aaosNote: 'AAOS 0–50°', cdcKey: 'ankle_pf',
    measure: 'ankleSag', track: 'max', sign: -1,
    minMove: 12,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 49, R: 44 },
    guide: '{side} 발끝을 아래로 최대한 내려 주세요.',
    tip: '무릎을 굽히지 않게',
    valueRange: [-15, 80],
  },
  trunk_flexion: {
    id: 'trunk_flexion', view: 'side', order: 21,
    nameKo: '체간 굴곡', nameEn: 'Trunk Flexion', bilateral: false,
    aaos: [0, 80], aaosNote: 'AAOS 흉요추 굴곡 0–80°', cdcKey: null,
    measure: 'trunkSag', track: 'max', sign: 1,
    minMove: 15,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 76, R: 76 },
    guide: '무릎을 편 채 상체를 앞으로 천천히 최대한 숙여 주세요.',
    tip: '무릎 신전 유지 · 골반 전방경사 주의',
    valueRange: [-15, 110],
  },
  trunk_extension: {
    id: 'trunk_extension', view: 'side', order: 22,
    nameKo: '체간 신전', nameEn: 'Trunk Extension', bilateral: false,
    aaos: [0, 25], aaosNote: 'AAOS 흉요추 신전 0–25°', cdcKey: null,
    measure: 'trunkSag', track: 'max', sign: -1,
    minMove: 8,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 23, R: 23 },
    guide: '상체를 뒤로 천천히 최대한 젖혀 주세요. 균형을 잘 잡아 주세요.',
    tip: '무릎 굽힘 없이 · 균형 유지',
    valueRange: [-15, 60],
  },
  cervical_flexion: {
    id: 'cervical_flexion', view: 'side', order: 23,
    nameKo: '경추 굴곡', nameEn: 'Cervical Flexion', bilateral: false,
    aaos: [0, 45], aaosNote: 'AAOS 경추 굴곡 0–45°', cdcKey: null,
    measure: 'cervicalSag', track: 'max', sign: 1,
    minMove: 10,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 42, R: 42 },
    guide: '고개를 천천히 앞으로 최대한 숙여 주세요. 턱을 가슴 쪽으로 가깝게.',
    tip: '어깨는 고정 · 목만 움직임',
    valueRange: [-20, 70],
  },
  cervical_extension: {
    id: 'cervical_extension', view: 'side', order: 24,
    nameKo: '경추 신전', nameEn: 'Cervical Extension', bilateral: false,
    aaos: [0, 45], aaosNote: 'AAOS 경추 신전 0–45°', cdcKey: null,
    measure: 'cervicalSag', track: 'max', sign: -1,
    minMove: 10,     // 유의미한 최소 움직임(°) — 이 각도 이상 실제로 움직여야 측정 시작
    sim: { L: 40, R: 40 },
    guide: '고개를 천천히 뒤로 최대한 젖혀 주세요.',
    tip: '어깨는 고정 · 목만 움직임',
    valueRange: [-20, 70],
  },
};

// 측정 순서 (브리프의 순서를 그대로 따름)
export const FRONT_ORDER = [
  { motion: 'elbow_carrying_angle' },
  { motion: 'shoulder_abduction' },
  { motion: 'shoulder_adduction' },
  { motion: 'shoulder_internal_rotation' },
  { motion: 'shoulder_external_rotation' },
  { motion: 'forearm_pronation' },
  { motion: 'forearm_supination' },
  { motion: 'hip_abduction' },
  { motion: 'hip_adduction' },
  { motion: 'trunk_lateral_flexion' },
];

export const SIDE_ORDER = [
  { motion: 'shoulder_flexion' },
  { motion: 'shoulder_extension' },
  { motion: 'elbow_flexion' },
  { motion: 'elbow_extension' },
  { motion: 'hip_flexion' },
  { motion: 'hip_extension' },
  { motion: 'knee_flexion' },
  { motion: 'knee_extension' },
  { motion: 'ankle_dorsiflexion' },
  { motion: 'ankle_plantarflexion' },
  { motion: 'trunk_flexion' },
  { motion: 'trunk_extension' },
  { group: 'cervical', motions: ['cervical_flexion', 'cervical_extension'] },
];

export const SIDE_ORDER_SIDES = ['L', 'R'];
export const SIDE_KO = { L: '왼쪽', R: '오른쪽' };
export const SIDE_EN = { L: 'Left', R: 'Right' };

/** 텍스트 안내 문구에서 {side} 자리를 채운다 */
export function formatGuide(motion, side) {
  const ko = side ? SIDE_KO[side] : '';
  return motion.guide.replace(/\{side\}/g, ko);
}

/**
 * 선택한 뷰 목록으로 측정 태스크(단계) 배열을 만든다.
 * 태스크 = 한 번에 안내하는 단위. 대부분 1개 측정값, 경추는 굴곡→신전 2개 값을 한 단계로 묶는다.
 */
export function buildTasks(views) {
  const tasks = [];
  for (const viewId of views) {
    const view = VIEWS[viewId];
    if (!view) continue;
    tasks.push({
      id: `ready_${viewId}`,
      kind: 'calibrate',
      view: viewId,
      title: '준비 자세',
      subtitle: `${view.nameKo} · 기준 자세 등록`,
      guide: view.ready.guide,
      detail: view.ready.detail,
      targets: [],
    });
    const order = viewId === 'front' ? FRONT_ORDER : SIDE_ORDER;
    for (const entry of order) {
      if (entry.group === 'cervical') {
        tasks.push({
          id: `cervical_${viewId}`,
          kind: 'measure',
          view: viewId,
          title: '경추 굴곡·신전',
          subtitle: `${view.nameKo}`,
          isGroup: true,
          targets: entry.motions.map((motionId) => ({ motionId, side: null })),
        });
      } else {
        const motion = MOTIONS[entry.motion];
        if (motion.bilateral) {
          for (const side of SIDE_ORDER_SIDES) {
            tasks.push({
              id: `${entry.motion}_${side}`,
              kind: 'measure',
              view: viewId,
              title: motion.nameKo,
              side,
              subtitle: `${SIDE_KO[side]} · ${motion.nameEn} ${SIDE_EN[side]}`,
              targets: [{ motionId: entry.motion, side }],
            });
          }
        } else {
          tasks.push({
            id: `${entry.motion}`,
            kind: 'measure',
            view: viewId,
            title: motion.nameKo,
            side: null,
            subtitle: `${view.nameKo} · ${motion.nameEn}`,
            targets: [{ motionId: entry.motion, side: null }],
          });
        }
      }
    }
  }
  return tasks;
}

/** 뷰별 측정 개수(요약용) */
export function countMeasuredItems(views) {
  let n = 0;
  for (const v of views) {
    for (const t of buildTasks([v])) {
      if (t.kind === 'measure') n += t.targets.length;
    }
  }
  return n;
}

/** 환자 생년월일 → CDC 연령대 */
export function cdcAgeBand(birthDate, at = new Date()) {
  if (!birthDate) return null;
  const b = new Date(birthDate + 'T00:00:00');
  if (isNaN(b.getTime())) return null;
  let age = at.getFullYear() - b.getFullYear();
  const m = at.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && at.getDate() < b.getDate())) age -= 1;
  if (age < 20) return { band: '9-19', age, note: age < 9 ? '9세 미만 — CDC 9–19 참고치를 대신 사용' : null };
  if (age <= 44) return { band: '20-44', age, note: null };
  return { band: '45-69', age, note: age >= 70 ? '70세 이상 — CDC에 측정값이 없어 45–69 참고치를 대신 사용' : null };
}

/** CDC 참고치 조회 */
export function getCdcReference(motion, patient, at = new Date()) {
  if (!motion.cdcKey) return null;
  const ab = cdcAgeBand(patient?.birthDate, at);
  if (!ab) return { avg: null, band: null, note: '생년월일 미입력 — CDC 참고치 없음' };
  const row = CDC_REFERENCE[ab.band]?.[motion.cdcKey];
  if (!row) return null;
  const sex = patient?.sex;
  let avg;
  let sexNote = null;
  if (sex === 'M' || sex === 'F') avg = row[sex];
  else {
    avg = Math.round(((row.F + row.M) / 2) * 10) / 10;
    sexNote = '성별 미입력 — 남녀 평균 사용';
  }
  return { avg, band: ab.band, age: ab.age, note: ab.note || sexNote, isApprox: true };
}

export function listMotionsForView(viewId) {
  const order = viewId === 'front' ? FRONT_ORDER : SIDE_ORDER;
  const out = [];
  for (const entry of order) {
    if (entry.group === 'cervical') {
      for (const m of entry.motions) out.push(MOTIONS[m]);
    } else out.push(MOTIONS[entry.motion]);
  }
  return out;
}
