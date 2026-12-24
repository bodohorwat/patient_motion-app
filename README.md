# 환자 동작 평가 앱 (Patient Motion Assessment App) — v1.2.0

물리치료사가 본인에게 오는 환자의 **관절가동범위(ROM)** 와 **균형능력**을 카메라로 측정해 상담과 치료 전후 평가에 사용하는 한국어 웹 앱입니다.

- **1번 관절가동범위** — 앞모습(10동작·좌우 분리 20측정값) → 옆모습(14동작·좌우 분리 24측정값)
- **2번 균형능력평가** — 오른발·왼발 외발서기 각 10초, 무게중심(CoM) 앞뒤·좌우 움직임(mm), 밸런스 위험지수·단계, 위험순위 TOP3
- **영상은 저장하지 않습니다.** 카메라 영상은 기기 밖으로 전송·저장되지 않으며, **각도·균형 수치만** 기기의 IndexedDB에 저장됩니다.
- 서버·계정 없음. 빌드 도구 없이 정적 파일(HTML/CSS/ES Module)만으로 동작합니다.

> 본 앱은 임상 참고·기록 보조 도구이며 의학적 진단·치료 권고를 제공하지 않습니다. 결과지 하단 면책 문구를 참고하세요.

---

## 1. 실행 방법

### 로컬 실행 (권장)
```bash
cd patient-motion-app
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080 열기
```
- 카메라(`getUserMedia`)는 **보안 컨텍스트(HTTPS 또는 `http://localhost`)** 에서만 동작합니다.
- `file://` 로 열면 ES Module·카메라·모델 fetch 가 막히므로 반드시 로컬 서버나 HTTPS 호스팅으로 여세요.
- 외부 CDN·폰트 의존성 없음: MediaPipe(`assets/vendor/mediapipe/`) 와 모델(`assets/models/`)이 로컬에 포함되어 오프라인에서도 카메라 모드가 동작합니다.

### GitHub Pages 배포
1. 이 폴더를 저장소에 push (예: `main` 브랜치 루트).
2. GitHub → Settings → Pages → Source: `Deploy from a branch` → `main / (root)` 저장.
3. `https://<사용자>.github.io/<저장소>/` 로 접속 (HTTPS 자동 제공 → 카메라 사용 가능).
   - 배포 주소: https://bodohorwat.github.io/patient_motion-app/
   - iPhone Safari: 공유 → **홈 화면에 추가** (매니페스트 `standalone` → 전체 화면 실행)
   - 저장소: https://github.com/bodohorwat/patient_motion-app

### 카메라 없이 전체 흐름 확인 — 시뮬레이션(데모) 모드
- 홈에서 환자 선택 → 측정 준비 화면의 **시뮬레이션(데모) 모드** 토글 ON → `측정 시작`.
- 실제 카메라 모드가 기본값입니다. 데모 모드는 시뮬레이션 포즈(3D 월드 랜드마크)를 같은 각도 계산·상태 머신·오버레이·결과지·내보내기 파이프라인으로 흘려보내므로 전 과정을 동일하게 검증할 수 있습니다.
- 데모 속도(×1/×2/×4)로 진행 시간을 줄일 수 있습니다.

---

## 2. 촬영 조건 (화면 안내와 동일)

- 카메라 **1대**, **골반 높이**에 설치
- **머리부터 발끝까지 전신**이 들어오는 거리 (약 2~3 m)
- **바닥에 발 위치 표시 금지** — 자연스러운 서기 자세로 기준 자세 등록
- 밝은 조명, 카메라 고정, 화면에는 환자 한 명만
- 초점 고정: 카메라 시작 시 지원 기기에서 `focusMode: 'manual'`(`track.applyConstraints`)을 자동 시도, 지원하지 않으면 뷰어 설정/안내 문구에 표시
- 뷰어: **전체화면 ↔ 최소화(약 25%)** — 우측 상단 `▾ 최소화` / `▴ 전체화면` 화살표 버튼
- 안내 문구는 **영상 위에 큰 오버레이**로 표시, 하단 버튼 영역(`시작` + `← 이전`, 터치 높이 48px)은 안내 문구와 겹치지 않음
- 설정 메뉴(모델 선택·좌우 반전·카메라 선택·음성 On/Off·시뮬레이션·캡처 후 다음 동작 자동 측정 시작)도 **영상 위 오버레이**로 열림
- **블루투스 리모컨 / 키보드 셔터**: 측정 화면에서 `Enter` · `Space` · `AudioVolumeUp` · `VolumeUp` · `MediaTrackNext` 키로 `시작`을 누를 수 있습니다(입력창 포커스·키 반복·모달 열림 시 무시). iPhone Safari는 OS 제약으로 볼륨 셔터 리모컨을 지원하지 않습니다

---

## 3. 측정 순서 · 기록 방식

### 관절가동범위(ROM)
- **앞모습**: 준비 자세 → 팔꿈치 운반각 → 어깨 외전 → 어깨 내전(수평 내전) → 어깨 내회전 → 어깨 외회전 → 전완 회내 → 전완 회외 → 고관절 외전 → 고관절 내전 → 체간 측굴
- **옆모습**: 준비 자세 → 어깨 굴곡 → 어깨 신전 → 팔꿈치 굴곡 → 팔꿈치 신전 → 고관절 굴곡 → 고관절 신전 → 무릎 굴곡 → 무릎 신전 → 발목 배측굴곡 → 발목 족저굴곡 → 체간 굴곡 → 체간 신전 → 경추 굴곡·신전
- 한쪽씩 측정하는 동작은 **왼쪽 → 오른쪽**을 나눠 안내합니다. (옆모습은 측정할 쪽이 카메라를 향하도록 안내)
- **어깨 내전** = 팔을 옆으로 90° 든 뒤 몸 앞을 가로질러 반대쪽 어깨 방향으로 보내는 수평 내전(0–130°)
- **어깨 내·외회전**(위팔 90° 외전 + 팔꿈치 90° 굴곡), **전완 회내·회외**(팔꿈치 90° 굴곡, 엄지·손목 벡터 기준)
- 발 내번·외번, 손가락·발가락은 제외

### 기록 흐름 (모든 동작 공통)
1. 음성(한국어 `ko-KR` TTS, `window.speechSynthesis`) + 화면 오버레이로 자세 설명
2. `시작` 버튼(또는 `Enter` · `Space` 원격 셔터) → **"시작"**을 음성+화면으로 알림
3. 움직임 감지 → 최대 자세에서 **약 1초 정지**하면 최댓값 자동 기록 (**"3초 유지" 안내는 사용하지 않음**)
4. 기록 완료: **찰칵 사운드(Web Audio API 합성)** + **화면 플래시** → 다음 동작 안내
5. **연속 자동 측정**(설정 `캡처 후 다음 동작 자동 측정 시작`, 기본 ON): 기록 후 약 1초 확인 대기 뒤 다음 항목으로 넘어가 **자동으로 `armed`** 진입 — 매번 `시작`을 누를 필요 없음. 뷰 전환·기준 자세 등록 단계에서는 안내 후 대기. 설정을 끄면 수동 방식(항목마다 `시작`)
6. **`← 이전` 버튼**: 직전에 기록한 항목으로 즉시 이동해 기존 저장값을 제거하고 재측정(첫 항목에서는 비활성화, “이전 항목 재측정” 안내)
7. 모든 항목이 끝나면 자동 종료 → 결과지 저장 화면

### 균형능력평가
- 오른발 → 왼발 순서로 각 10초 외발서기, 3·2·1 카운트다운(화면·음성)
- 무게중심(CoM): 인체 분절 질량 가중 근사 CoM (MediaPipe 3D 월드 랜드마크, m → mm)
- 지표: 유지 시간, CoM 좌우(ML)·전후(AP) 범위(mm), 경로 길이, 평균 흔들림 속도(mm/s), 스웨이 면적(95% 타원 근사, mm²)
- **밸런스 위험지수(0–100)** = 유지 시간 부족 35% + 좌우(ML) 흔들림 25% + 전후(AP) 흔들림 20% + 평균 흔들림 속도 20%
  - 단계: **유지 < 30 · 경계 30–59 · 심각 ≥ 60** (종합은 높은 발 기준)
- 결과지: 좌우 균형 비교 그래프(SVG), CoM 흔들림 궤적(Canvas), **위험순위 TOP3**, 항목별 상세, 결과 해석(수치 서술), 영향을 주는 요인, 면책 문구

---

## 4. 모델 · 정확도

- **MediaPipe Pose Landmarker Heavy** (기본) · 느린 기기는 설정에서 **Full** 로 전환
  - 로컬 파일: `assets/models/pose_landmarker_heavy.task` (30.7 MB), `pose_landmarker_full.task` (9.4 MB)
  - MediaPipe Tasks Vision `@mediapipe/tasks-vision@0.10.14` 를 `assets/vendor/mediapipe/` 에 로컬 벤더링 (Apache-2.0, 모델은 MediaPipe Pose Landmarker 공식 배포본)
  - GPU delegate 우선, 실패 시 CPU 로 자동 재시도
- HUD 실시간 표시: 사용 모델명 · FPS · 처리 시간(ms) · 자세 감지 여부 · (카메라 모드) 초점 고정 상태
- 신뢰도(`visibility`) < 0.5 인 관절점은 **빨간 빈 점(테두리만 빨강)** 으로 오버레이에 표시하고 **각도 계산에서 제외**
- 좌표 스무딩: **One Euro Filter** (minCutoff 1.2, beta 0.02, dCutoff 1.0) — 영상 좌표·월드 좌표 각각 33점 × (x,y,z)
- 각도 계산: MediaPipe `worldLandmarks`(3D) 기반. 몸통 좌표계(위·좌우·앞)를 매 프레임 구성하고 준비 자세 기준값을 빼서 자연스러운 서기 자세 편차를 보정
- **어깨 외전·굴곡은 0° 기준 절대각**을 사용합니다(기준값 단순 차감 없음, 0~180° 보정). 어깨 외전은 팔 벡터를 몸통 정면 평면(좌우-상하)에 투영해 앞뒤 흔들림을 제거합니다 — 차렷 자세에서 음수가 나오거나 만세 최대 외전이 기준값만큼 깎이는 문제 해결
- 기준 자세(베이스라인)는 visibility 0.5 이상인 프레임·관절점만 평균에 사용(모든 프레임이 저신뢰일 때만 기존 폴백)
- 각도 스파이크 완화: 최근 5프레임 중앙값 필터(최대값 정확도 유지)
- 캔버스 오버레이 좌표: `object-fit: contain` 으로 그려지는 실제 영상 사각형(`computeContainRect`)에 정확히 매핑 → 영상 비율과 어긋나지 않음. 좌우 반전은 영상(CSS `scaleX(-1)`)과 오버레이(좌표 반전)에 함께 적용

### 실제 기기 사용 시 주의
- **HTTPS 필수** (localhost 제외). iOS Safari 는 사용자 제스처(버튼 클릭) 이후에만 오디오 컨텍스트·`speechSynthesis` 가 동작하므로 `시작` 버튼을 누를 때 오디오 잠금을 해제합니다.
- iOS Safari 는 `speechSynthesis` 한국어 음성 품질·가용성이 기기 설정에 따라 다르며, 일부 브라우저는 자동재생 정책으로 첫 발화가 지연될 수 있습니다. 모든 음성 안내는 화면 텍스트로도 함께 표시됩니다.
- 초점 고정(`focusMode: manual`)은 지원 기기에서만 적용됩니다(미지원 시 안내 문구 표시).
- 카메라 1대의 정면/측면 2D 투영 + 3D 월드 랜드마크 추정 기반이므로 표준 고니오미터 대비 오차가 있을 수 있습니다(고니오미터 자체 오차 약 ±5° + 자세 추정 오차). 같은 자세·거리·조명에서 반복 측정해 **자신의 이전 회차·반대쪽**과 비교하는 용도로 사용하세요.
- 무거운 모델(Heavy)은 저사양 기기에서 느릴 수 있습니다. HUD 의 FPS/ms 를 보고 Full 모델로 전환하세요.
- 오프라인 동작: 모든 자산이 로컬에 있어 인터넷 없이 동작합니다. (호스팅 배포 시 모델 파일 포함 필요)

---

## 5. 결과 · 기준치 · 상태

- **AAOS 정상 가동범위**(AAOS, *Joint Motion: Method of Measuring and Recording*, 1965)의 정상 상한과 표준 정상 범위를 함께 표시
- **CDC 연령·성별 평균 참고치** — Soucie JM et al., *Haemophilia* 2011;17(3):500–507 (CDC 정상 관절가동범위 연구, 수동 관절가동범위 평균). 9–19 / 20–44 / 45–69 세·성별. **근사 참고치**이며 70세 이상은 45–69 값으로 대체(화면 주석 표시), 성별 미입력 시 남녀 평균. CDC 에 없는 항목(어깨 외전·회전, 체간, 경추 등)은 `—`
- 각 행 표시: 측정값, AAOS 정상 범위, 차이(측정값 − 정상 상한), 상태, 부족률(%), CDC 참고치·대비, 좌우 차이, 이전 회차 대비 변화
- 상태 기준
  - 굴곡·외전·회전형: `증가` = 정상 상한 초과 · `제한` = 정상 상한 대비 부족률 > 20% · 그 외 `정상`
  - 신전 항목(팔꿈치·무릎 신전): **+ = 신전 부족, − = 과신전**. 신전 부족 > 5° → `제한`, 정상 허용 과신전(팔꿈치 −5°, 무릎 −10°) 초과 → `증가`
  - 운반각은 정상 밴드(5–20°) 기준
  - 부족률(%) = 정상 상한 대비 부족 비율 (신전 항목은 정상 허용 과신전 폭 기준)
- **통증 확인**은 측정 후 치료사가 결과지에서 별도로 기록(유/무, 부위, VAS 0–10, 메모)
- **진단·치료 권고 표현은 사용하지 않습니다** — 면책 문구와 객관적 수치 서술만 제공

### 수정 · 재측정 · 내보내기
- 측정값 버튼을 누르면 **최대값을 직접 수정**(모달, ±1/±5 스텝 버튼) — 수정 이력은 `editHistory` 에 저장
- 왼쪽 체크박스로 재측정할 항목을 고르고 하단 **선택 항목 재측정** → 선택 항목만 기준 자세 재등록 후 다시 측정(완료 시 선택 값만 갱신)
- 하단 스플릿 버튼: 본체 = **PDF 저장**(브라우저 인쇄 `@media print` — 인쇄 대화상자에서 ‘PDF로 저장’, 한글 폰트는 시스템 폰트로 렌더), 화살표 = **이미지 저장(PNG)** · **링크 복사**
- `CSV 저장` = Google Sheets용 UTF-8 BOM CSV
- 내보내기 완료 시 파일명·저장 위치(기본 다운로드 폴더)를 모달로 안내

---

## 6. 저장 · 백업 · 업그레이드 · 롤백

### 저장
- **본인용(기본)**: IndexedDB `patient-motion-app` — stores: `patients`, `assessments`, `settings`, `meta`, `snapshots`. (IndexedDB 불가 시 localStorage 폴백)
- **공유용**: 서버 없이 각자 기기의 브라우저(IndexedDB/localStorage)에만 저장하는 모드 — 자동 동기화 없음, JSON 백업으로 이동. 상단/데이터 패널에서 전환
- `schemaVersion` (현재 **3**) · `appVersion` (**1.2.0 / Git 태그 v1.2.0**) 은 상단 바와 데이터 패널에 표시
- 상단 바의 버전 칩(`v1.2.0 · schema v3`)을 누르면 **버전 · 업데이트 이력 모달**이 열립니다(데이터 패널의 `버전 이력` 버튼과 같은 내용).
- 평가 저장 때마다 **자동 백업 스냅샷**(최근 5개 유지) + 마이그레이션·복원 전 스냅샷(`pre-migration`, `pre-import`, `pre-restore`) 보관. 데이터 패널에서 스냅샷 복원 가능

### 비파괴 마이그레이션 (`js/store.js` → `migrateData`)
| 버전 | 이름 | 내용 |
|---|---|---|
| 1 | 초기 스키마 | `patients`, `assessments` |
| 2 | 통증·균형 필드 추가 | `views`, `items`, `pain`, `balance` 비파괴 추가 |
| 3 | 스냅샷·설정·마이그레이션 기록 | `snapshots`, `settings`, `meta` 저장소, `editHistory`, `archived` 추가 |

- IndexedDB `onupgradeneeded` 는 누락된 저장소만 추가하고 기존 patients/assessments 는 건드리지 않음
- 앱 시작 시 `meta.schemaVersion` 이 낮으면 스냅샷 생성 → `migrateData()` 적용 → `migrationLog` 기록
- JSON 백업 복원(`importBundle`)도 구버전 `schemaVersion`(1·2)을 같은 함수로 마이그레이션 후 병합/전체 교체

### 롤백 절차 (이전 앱 버전으로 되돌리기)
1. **릴리스 태그**: 배포 시 `git tag -a v1.2.0 -m "ROM·균형 평가 v1.2.0"` 후 `git push origin v1.2.0`
2. **롤백**: 이전 태그로 체크아웃 후 재배포
   ```bash
   git checkout v1.1.0            # 또는: git revert <문제 커밋>   (v1.0.1은 태그 없이 커밋 87a7eb4로 배포)
   # GitHub Pages: Settings → Pages → Branch/Tag 를 이전 태그로 변경하거나 gh-pages 브랜치 되돌리기
   ```
3. **데이터**: 스키마 마이그레이션은 비파괴적이므로 이전 버전 앱으로 되돌려도 데이터는 그대로 읽힙니다(이전 버전이 모르는 새 필드는 무시). 문제가 있으면 데이터 패널의 **스냅샷 복원** 또는 **JSON 백업 복원**(교체/병합)으로 되돌립니다.
4. 릴리스 목록은 `js/constants.js` 의 `APP_RELEASES` 와 `CHANGELOG.md` 에 함께 누적 기록. 새 버전을 낼 때의 절차(버전 상수 → CHANGELOG → README → 태그 → Pages 확인)는 `CHANGELOG.md` 맨 위에 정리되어 있습니다.

### JSON 백업 형식
```json
{
  "app": "patient-motion-app", "appVersion": "1.2.0", "schemaVersion": 3,
  "referenceVersion": "2026-12-23", "exportedAt": "2026-12-23T14:30:00.000Z",
  "patients": [ { "id", "name", "employeeId", "birthDate", "sex", "createdAt", "updatedAt" } ],
  "assessments": [ { "id", "patientId", "type": "rom|balance", "createdAt", "views", "items", "pain", "editHistory", "balance" } ],
  "settings": { "...": "..." },
  "meta": { "migrationLog": [], "storageKind": "indexeddb" }
}
```

---

## 7. Google Sheets용 CSV 시트 구조 (UTF-8 BOM · CRLF)

- 모든 CSV 는 맨 앞에 **UTF-8 BOM(`\uFEFF`)** 을 붙여 Excel·Google Sheets 한글이 깨지지 않습니다. 결과지 화면의 `CSV 저장`, 홈 데이터 패널의 `전체 기록 CSV`, 테스트에서 확인 가능.

### ROM CSV — `환자동작평가_ROM_<이름>_<YYYYMMDD_HHmm>.csv`
`ROM_CSV_COLUMNS` (`js/exporter.js`)

| # | 열 | 설명 |
|---|---|---|
| 1 | 기록ID | assessment.id |
| 2 | 평가일시 | `YYYY-MM-DD HH:mm` |
| 3 | 환자명 | |
| 4 | 사번 | |
| 5 | 생년월일 | `YYYY-MM-DD` |
| 6 | 성별 | 남/여/기타/미입력 |
| 7 | 평가유형 | 관절가동범위(ROM) |
| 8 | 시점 | 앞모습/옆모습 |
| 9 | 항목ID | 예: `shoulder_abduction` |
| 10 | 항목명 | 예: 어깨 외전 |
| 11 | 영문명 | 예: Shoulder Abduction |
| 12 | 좌우 | 왼쪽/오른쪽/— |
| 13 | 측정값(°) | |
| 14 | AAOS 정상 하한(°) | |
| 15 | AAOS 정상 상한(°) | |
| 16 | 정상 상한 대비 차이(°) | 측정값 − 상한 |
| 17 | 상태 | 정상/제한/증가 |
| 18 | 부족률(%) | |
| 19 | CDC 연령대 | 9-19 / 20-44 / 45-69 / 빈값 |
| 20 | CDC 평균 참고치(°) | |
| 21 | CDC 대비 차이(°) | 신전 항목은 절대값 비교 |
| 22 | 좌우 차이(°) | |
| 23 | 이전 대비 변화(°) | |
| 24 | 통증 유무 | 있음/없음/미기록 |
| 25 | 통증 부위 | |
| 26 | VAS | 0–10 |
| 27 | 메모 | |

### 균형 CSV — `환자동작평가_균형_<이름>_<YYYYMMDD_HHmm>.csv`
`BALANCE_CSV_COLUMNS` (`js/exporter.js`)

`기록ID, 평가일시, 환자명, 사번, 생년월일, 성별, 평가유형, 측정발(오른발/왼발), 유지시간(초), 유지율(%), CoM 좌우(ML) 범위(mm), CoM 전후(AP) 범위(mm), CoM 경로 길이(mm), 평균 흔들림 속도(mm/s), 스웨이 면적(mm²), 밸런스 위험지수, 단계, 통증 유무, 통증 부위, VAS, 메모`

### 전체 기록 CSV — `환자동작평가_전체기록_<stamp>.csv`
ROM·균형 기록을 한 시트용 롱 포맷(24열): `기록ID, 평가일시, 환자명, 사번, 생년월일, 성별, 평가유형, 구분, 항목, 좌우, 측정값, 단위, 정상 하한, 정상 상한, 정상 상한 대비 차이, 상태, 부족률(%), CDC 참고치(°), 좌우 차이(°), 이전 대비 변화(°), 통증 유무, 통증 부위, VAS, 메모`

### 공유 링크
- `https://<주소>/#share=<base64url(JSON)>` — 서버 없이 수치 요약만 주소에 담김(영상 없음). 링크를 열면 읽기 전용 요약 모달이 표시됩니다.

---

## 8. 파일 구조

```text
patient-motion-app/
├─ index.html                 # 화면 마크업 (홈·준비·결과지·측정 뷰어·오버레이)
├─ manifest.webmanifest       # PWA 매니페스트 (홈 화면에 추가 · standalone)
├─ README.md
├─ CHANGELOG.md               # 버전별 변경 이력 · 새 버전 기록 절차
├─ css/styles.css             # 모던 클리니컬 슬레이트·틸 테마, 반응형 + @media print (PDF)
├─ js/
│  ├─ constants.js            # APP_VERSION 1.2.0, APP_RELEASES(버전 이력), SCHEMA_VERSION 3, MIGRATIONS, 기본 설정
│  ├─ rom-data.js             # 측정 순서·항목·AAOS/CDC 참고치·안내 문구·태스크 생성
│  ├─ store.js                # IndexedDB/localStorage, migrateData, 스냅샷, 백업/복원
│  ├─ pose-engine.js          # One Euro Filter, 3D 각도 계산, 시뮬레이션 포즈, 오버레이, MediaPipe·카메라
│  ├─ analysis.js             # ROM 상태·부족률·좌우차·이전 대비, 균형 지표·위험지수·TOP3·해석
│  ├─ audio.js                # ko-KR TTS, Web Audio 찰칵 사운드, 플래시, 비프
│  ├─ exporter.js             # CSV(BOM), PNG(Canvas 결과지), 공유 링크, 파일명
│  └─ app.js                  # 상태·라우팅·환자 관리·ROM/균형 세션·결과지·내보내기
├─ assets/
│  ├─ icons/                  # PWA 아이콘 (192·512·apple-touch-icon)
│  ├─ vendor/mediapipe/       # vision_bundle.mjs + wasm (tasks-vision 0.10.14)
│  └─ models/                 # pose_landmarker_heavy.task / pose_landmarker_full.task
└─ tests/                     # 로컬 검증 전용 — 저장소에는 포함하지 않음(.gitignore)
   ├─ run_tests.sh            # 로컬 서버 기동 → Playwright 검증 → 서버 종료
   ├─ verify_app.py           # E2E 검증 (데스크톱·모바일·실제 카메라 경로)
   └─ screenshots/, out/      # 검증 스크린샷·내보내기 샘플
```

---

## 9. 자동 검증

> `tests/` 폴더는 로컬 검증용이며 저장소에는 포함하지 않습니다(스크린샷·샘플 내보내기 파일 제외).

```bash
cd patient-motion-app
bash tests/run_tests.sh        # python3 -m http.server 8777 → tests/verify_app.py (Playwright Chromium)
```
- 데스크톱 1440×900 / 모바일 390×844 스크린샷, 콘솔 오류 0
- 시작 화면(1번/2번), 환자 등록·검색·수정·삭제, 뷰어 25%↔전체화면, 오버레이 설정, ROM 데모 흐름(앞모습·옆모습, "3초 유지" 문구 없음 검증), 연속 자동 측정·`← 이전` 재측정·어깨 외전 각도(차렷 ≥ 0° / 만세 ≥ 165°)·`Space`/`Enter` 원격 셔터, 밸런스 10초 흐름·그래프·단계·TOP3·면책, 인라인 수정, 토글 재측정, 스플릿 내보내기(PDF·PNG·링크), CSV UTF-8 BOM, JSON 백업/복원·schemaVersion 마이그레이션·스냅샷, 실제 카메라(가짜 비디오 장치) MediaPipe 경로

---

## 10. 참고 문헌
- AAOS. *Joint Motion: Method of Measuring and Recording*. American Academy of Orthopaedic Surgeons, 1965.
- Soucie JM, Wang C, Forsyth A, et al. Range of motion measurements: reference values and a database for comparison studies. *Haemophilia*. 2011;17(3):500–507. (CDC 정상 관절가동범위 연구)
- Norkin CC, White DJ. *Measurement of Joint Motion: A Guide to Goniometry*. 5th ed., 2016. (측정 자세·정렬 참고)
- MediaPipe Pose Landmarker — Google MediaPipe (Apache-2.0). 모델: `pose_landmarker_heavy/float16/latest`, `pose_landmarker_full/float16/latest`
