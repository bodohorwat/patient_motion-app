# 오픈소스 고지 (Third-Party Notices)

환자 동작 평가 앱 **v1.4.0**의 움직임 품질·캘리브레이션·보상작용·부드러움 지표(`js/quality.js`, `js/pose-engine.js`, `js/app.js`)는 아래 두 오픈소스 프로젝트의 **아이디어·수식·처리 순서**를 참고하여 TypeScript/JavaScript(브라우저 ES Module)로 새로 이식했습니다. 원본 소스 코드를 그대로 복사한 부분은 없으며, 아래 라이선스 조건을 존중합니다.

참고 시점 커밋(2026-12-24 기준, `--depth 1` 클론):
- `davidpagnon/Sports2D` — `b98e448fe2628ed34376e0d88d5096a966c37b70` (2026-12-11)
- `23f3002138/rehabitation` — `7eb4cf9eceb3608ce4171e13b662538b94d0c7f5` (2026-12-12)

---

## 1. Sports2D

- **저장소**: https://github.com/davidpagnon/Sports2D
- **원저작자 / 저작권자**: David Pagnon, HunMin Kim (CITATION.cff) · Copyright (c) 2022, perfanalytics
- **라이선스**: **BSD 3-Clause License** (저장소 루트 `LICENSE` 파일)
- **인용**: Pagnon D. et al., *Sports2D: Compute 2D sport movement kinematics* (Journal of Open Source Software, DOI 10.5281/zenodo.7903962)

### 참고·이식한 항목
| 원본 위치 | 발상 | 이 앱에서의 반영 (`js/quality.js` 등) |
|---|---|---|
| `README.md` — "Get coordinates in meters", "Model scaling … mean of the segment lengths across a subset of frames … remove … the 50% most extreme segment values (potential outliers)", `Sports2D/process.py` (process_fun 후처리) | 분절(segment) 길이의 중앙값으로 환자 스케일을 잡고, **길이가 비정상인 프레임(오클루전·깊이 튐 등)을 이상치로 배제** | `buildSegmentReference()` (프레임별 위팔·아래팔·허벅지·종아리 길이의 중앙값 → 환자 개인 기준), `evaluateSegmentQuality()` (기준 대비 0.72~1.32배를 벗어난 프레임을 이상치로 제외 → 측정 극값/보상작용/부드러움 표본에서 제외, 화면 품질 배지 `분절 길이 이상`) |
| `README.md` — 후처리 절차 "Outliers are rejected with a Hampel filter … filtered with a 6 Hz Butterworth filter", `Sports2D.py` Config 옵션 `reject_outliers`, `interp_gap_smaller_than` | 필터 앞단의 **Hampel 방식 이상치 제거 + 저역 통과 후처리** 구성 | `smoothRomValue()`의 급변 각속도 Reject(기본 1200°/s 초과 1프레임 점프 거부, 직전 안정값 유지) — 기존 One Euro Filter + 5프레임 중앙값 위에 추가 |
| `README.md` — "Depth perspective effects can be compensated with … a calibration file", `Sports2D/Demo/Calib_demo.toml`, `Utilities/common.py: write_calibration` | 카메라·환경 **캘리브레이션 파일(롤·원점 기준값)** 발상 | 캘리브레이션 모드의 `cameraRollDeg`(어깨선·골반선 기울기 평균) · `trunkZeroDeg` · `applyCameraRoll()` (프레임 강체 회전 보정) |
| `Sports2D/process.py` — `compute_angles_for_person()` (front/back 시 좌우 X 반전) | 정면 좌우 대칭 좌표계 정리 | 좌우 분리(왼/오른쪽) 측정·보상작용 검사에 동일하게 적용 |

### BSD 3-Clause License 전문 요약
```
BSD 3-Clause License

Copyright (c) 2022, perfanalytics
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
(원문 전체: https://github.com/davidpagnon/Sports2D/blob/main/LICENSE)

---

## 2. rehabitation (Rehabilitation Motion Games)

- **저장소**: https://github.com/23f3002138/rehabitation
- **원저작자 / 저작권자**: Yaswanth (LICENSE: Copyright (c) 2026 Yaswanth)
- **라이선스**: **MIT License** (저장소 루트 `LICENSE` 파일)

### 참고·이식한 항목
| 원본 위치 | 발상 / 수식 | 이 앱에서의 반영 (`js/quality.js` 등) |
|---|---|---|
| `src/exercises.py` — `capture_calibration()` (spine·upper_arm·thigh·shoulder_line·pelvis·shoulder_y_l/r, posture_baseline) | 중립 자세 순간의 **기준 벡터·어깨 높이·신체 치수**를 세션 기준으로 캡처 | 캘리브레이션 모드(`captureCalibration()`): 정면 차렷 자세 약 2초 안정 후 자동/수동 캡처 → 카메라 롤·체간 영점·어깨/골반 수평·팔 하수·분절 기준 길이·전신 가시성. `buildBaselineFromFrames()`의 `shoulderHeight` 기준값 추가 |
| `src/exercises.py` — `comp_trunk_and_hiking()` (체간 기울기 12°, 어깨 으쓱 5 cm), `comp_pelvic_tilt()` (골반선 10°), `comp_shoulder_rotation()` (어깨선 12°), `_vector_drift()`, `unsigned_angle_between()` | 동작별 **보상작용 검사 함수 배분**(어깨 외전→체간+으쓱, 고관절→골반+체간, 회전→어깨선 회전)과 벡터 이탈 각도 계산 | `COMPENSATION_GROUPS` 동작별 매핑, `detectCompensation()` — 체간 기울기·어깨 으쓱(cm)·골반 기울기·체간 회전. 임계값은 단일 카메라 환경에 맞게 조정(체간 10°·어깨 으쓱 4 cm·골반 10°·체간 회전 12°) |
| `src/session_report.py` — `compensation_events(min_gap=1.0)` | 연속 프레임 경고를 **하나의 이벤트로 병합** | `aggregateCompensations()` — 항목별 프레임 플래그를 3프레임 이상일 때 1건으로 병합(값은 피크값, 프레임 수 기록) |
| `src/clinical_metrics.py` — `_resample_uniform()`, `speed_profile()`, `sparc()` (Balasubramanian 2015, fc 10 Hz, amp_threshold 0.05, pad_level 4), `ldlj()` (Melendez-Calderon), `sparc_band()` (-1.8 / -2.8) | 각도 시계열 → 균일 리샘플링 → 각속도 프로파일 → **SPARC·LDLJ 부드러움 지표**와 3단계 등급 | `computeSmoothness()` (radix-2 FFT 포함 자체 구현), `sparc()`, `ldlj()`, `sparcGrade()` — 등급 라벨은 한국어 `매끄러움 / 보통 / 불규칙`, 표본 부족 시 `—` |
| `src/exercises.py` — `central_velocity()` | 중심 차분 각속도 | `computeSmoothness()`의 최대 각속도(°/s) 계산 |
| `web/human.js` — One Euro Filter 적용 메모 | 속도 적응 스무딩 | 기존 One Euro Filter(v1.3.0) 유지 + 급변 각속도 Reject 조합 |

### MIT License 전문 요약
```
MIT License

Copyright (c) 2026 Yaswanth

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
(원문 전체: https://github.com/23f3002138/rehabitation/blob/main/LICENSE)

---

## 3. 학술 참고 문헌 (수식 출처)
- Balasubramanian S, Melendez-Calderon A, Roby-Brami A, Burdet E. *On the analysis of movement smoothness.* Journal of NeuroEngineering and Rehabilitation, 2015. (SPARC)
- Melendez-Calderon A, Shirota C, Balasubramanian S. *Estimating movement smoothness from inertial measurement units.* (LDLJ)
- Saes M. et al. *Measurement properties of movement smoothness metrics for upper limb reaching movements in people with moderate to severe subacute stroke.* J NeuroEng Rehabil, 2024. (SPARC·LDLJ 신뢰도 비교)

## 4. 기존 포함 오픈소스 (변경 없음)
- **MediaPipe Tasks Vision** (Apache-2.0) — `assets/vendor/mediapipe/`, 모델 `assets/models/pose_landmarker_*.task`
- **AAOS** *Joint Motion: Method of Measuring and Recording* (1965) · **CDC** Soucie JM et al., *Haemophilia* 2011;17(3):500–507 — 정상 가동범위 참고치 (수치 인용)

## 5. 한계
- 도입한 임계값(분절 허용 0.72~1.32배, 각속도 상한 1200°/s, 보상작용 임계, SPARC 등급 경계)은 **실제 환자 영상 기반 임상 튜닝을 거치지 않은 초기 설정값**입니다. 임상 판단의 보조 지표로만 사용해 주세요.
