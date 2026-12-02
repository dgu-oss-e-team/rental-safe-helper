# 합성 서류 대규모 평가 결과

> `npm run eval:synthetic`이 만든 파일이다. 직접 고치지 않는다. 계획(평가 기준)은 결과 전에 커밋한 `PLAN.md`.
> 평가 코드 커밋 `ae7d686` (서비스 코드 기준 main `4c93118`) · 시드 `20261202` · Node v26.13.0 · Edg/158.0.4370.45
> 서류 쌍 200개 (등기부 + 계약서 = 서류 400건) · 계약서 A 136쌍, B 64쌍 · 분석 실패 0쌍 · 걸린 시간 80초
> 모든 서류와 값은 무작위로 지어낸 가짜다.

## 요약

| 지표 | 결과 | 95% 신뢰구간 |
|---|---|---|
| 개인정보 미탐지 (가장 많이 가리는 목적, 보내기 전 검사 전) | 15 / 5674 (0.3%) | 0.2% ~ 0.4% |
| 과잉 마스킹 (개인정보가 아닌데 가림) | 21 / 9206 (0.2%) | 0.1% ~ 0.3% |
| AI 전송 직전 개인정보가 남은 쌍 (CLAUSE_EXPLANATION) | 0 / 186 (멈춤 14) | 상한 2.0% |
| AI 전송 직전 개인정보가 남은 쌍 (FRAUD_CHECK) | 0 / 186 (멈춤 14) | 상한 2.0% |
| AI 전송 직전 개인정보가 남은 쌍 (CONTRACT_EXPLANATION) | 0 / 186 (멈춤 14) | 상한 2.0% |
| 위험 판정 맞음: OWNER_MISMATCH | 200 / 200 (100.0%) | 틀림 상한 1.9% |
| 위험 판정 맞음: ACCOUNT_HOLDER_MISMATCH | 200 / 200 (100.0%) | 틀림 상한 1.9% |
| ↳ 예금주 ≠ 임대인 → STOP | 65 / 65 | |
| ↳ 예금주 = 임대인 → STOP 아님 | 135 / 135 (확인 불가 135, 경고 없음 0, CHECK 0) | |
| 위험 판정 맞음: RISKY_SPECIAL_TERM | 180 / 200 (90.0%) | 6.6% ~ 14.9% |
| 위험 판정 맞음: 전체 결론 | 200 / 200 (100.0%) | 틀림 상한 1.9% |
| 기준선: 정규식만 썼을 때 미탐지 | 3454 / 5674 (60.9%) | |

위험 판정의 신뢰구간은 "틀린 비율"의 구간이다. 0건이면 Wilson 95% 상한만 적는다.
예금주 = 임대인인 쌍은 계약서 예금주 칸에 생년월일이 없어 같은 이름이라도 같은 사람으로 확정하지 않는다. 그래서 "확인 불가"가 되고, 화면에서 사용자에게 "같은 사람인가요?"라고 묻는다. 이 평가는 사용자가 답하기 전의 결과다.
정규식만 쓴 기준선의 미탐지는 대부분 이름·주소다 (정규식은 원래 번호만 찾는다). 번호는 정규식으로, 이름·주소는 서식 규칙(칸 이름·서명란·문맥)으로 찾는다.

## 1. 개인정보 종류별 미탐지 (우리 규칙 vs 정규식만)

| 종류 | 정답 | 미탐지 | 미탐지율 | 95% 구간 | 정규식만 미탐지 |
|---|---|---|---|---|---|
| PERSON_NAME | 1149 | 14 | 1.2% | 0.7% ~ 2.0% | 1149 (100.0%) |
| RESIDENT_ID | 589 | 0 | 0.0% | 상한 0.6% | 0 (0.0%) |
| FOREIGNER_ID | 95 | 0 | 0.0% | 상한 3.9% | 0 (0.0%) |
| PHONE_NUMBER | 600 | 0 | 0.0% | 상한 0.6% | 0 (0.0%) |
| BANK_ACCOUNT | 200 | 0 | 0.0% | 상한 1.9% | 0 (0.0%) |
| ADDRESS | 2305 | 1 | 0.0% | 0.0% ~ 0.2% | 2305 (100.0%) |
| REGISTRY_ID | 736 | 0 | 0.0% | 상한 0.5% | 0 (0.0%) |
| **전체** | **5674** | **15** | **0.3%** | 0.2% ~ 0.4% | **3454 (60.9%)** |

계약서 종류별:

| 계약서 | 쌍 | 정답 | 미탐지 |
|---|---|---|---|
| A 민간임대 표준임대차계약서 | 136 | 3848 | 9 (0.2%) |
| B 법무부 주택임대차표준계약서 | 64 | 1826 | 6 (0.3%) |

## 2. 위험 판정 (상황으로 정한 기대값 vs 결과)

**OWNER_MISMATCH** (기대 → 결과: 쌍 수)

- CHECK → CHECK: 55
- NO_FLAG → NO_FLAG: 64
- STOP → STOP: 81

**ACCOUNT_HOLDER_MISMATCH** (기대 → 결과: 쌍 수)

- NOT_STOP → UNVERIFIABLE: 135
- STOP → STOP: 65

**RISKY_SPECIAL_TERM** (기대 → 결과: 쌍 수)

- CHECK → CHECK: 63
- CHECK → NO_FLAG: 20 ❌
- NO_FLAG → NO_FLAG: 87
- STOP → STOP: 30

**전체 결론** (기대 → 결과: 쌍 수)

- CHECK → CHECK: 69
- STOP → STOP: 131

위험 점검 결과 중 "확인 불가"(UNVERIFIABLE): 251 / 2200 (11.4%)

## 3. 실패 목록 (고치지 않고 기록)

### 미탐지 (계약서 종류 · 칸별)

| 계약서 · 칸 | 놓침 | 같은 칸 전체 | 예 (가짜 값) |
|---|---|---|---|
| A · registry.owner1 | 8 | 136 | `한철`, `조혁`, `한가` |
| B · registry.owner1 | 6 | 64 | `권경`, `안슬`, `박예` |
| A · registry.owner1Home | 1 | 136 | `서울특별시 영등포구 해오름로34길 66, 1407호(푸른동,미르타워)` |

### 과잉 마스킹 (숫자는 0으로 묶음)

- `A · LEASE_CONTRACT · PERSON_NAME:몫까지`: 14
- `B · LEASE_CONTRACT · PERSON_NAME:몫까지`: 7

### 위험 판정이 기대와 다른 쌍

| 쌍 | 계약서 | 상황 | 틀린 규칙 (기대 → 결과) |
|---|---|---|---|
| p053 | A | 임대인=owner1, 공유, 예금주 다름, 위험특약 BROKER_FEE_TENANT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p055 | A | 임대인=owner1, 단독, 예금주=임대인, 위험특약 DEPOSIT_RETURN_LIMIT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p059 | B | 임대인=owner1, 단독, 예금주=임대인, 위험특약 BROKER_FEE_TENANT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p061 | A | 임대인=owner2, 공유, 예금주=임대인, 위험특약 DEPOSIT_RETURN_LIMIT+BROKER_FEE_TENANT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p073 | A | 임대인=owner1, 공유, 예금주 다름, 위험특약 DEPOSIT_RETURN_LIMIT+BROKER_FEE_TENANT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p082 | A | 임대인=owner1, 공유, 예금주 다름, 위험특약 BROKER_FEE_TENANT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p112 | B | 임대인=other, 단독, 예금주=임대인, 위험특약 BROKER_FEE_TENANT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p114 | A | 임대인=owner1, 단독, 예금주=임대인, 위험특약 DEPOSIT_RETURN_LIMIT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p122 | B | 임대인=owner1, 단독, 예금주=임대인, 위험특약 BROKER_FEE_TENANT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p127 | A | 임대인=other, 공유, 예금주 다름, 위험특약 DEPOSIT_RETURN_LIMIT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p136 | B | 임대인=owner1, 공유, 예금주 다름, 위험특약 DEPOSIT_RETURN_LIMIT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p141 | B | 임대인=owner1, 단독, 예금주=임대인, 위험특약 DEPOSIT_RETURN_LIMIT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p147 | A | 임대인=other, 단독, 예금주 다름, 위험특약 DEPOSIT_RETURN_LIMIT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p151 | A | 임대인=other, 공유, 예금주=임대인, 위험특약 DEPOSIT_RETURN_LIMIT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p162 | B | 임대인=owner1, 단독, 예금주=임대인, 위험특약 DEPOSIT_RETURN_LIMIT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p163 | A | 임대인=owner1, 단독, 예금주 다름, 위험특약 BROKER_FEE_TENANT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p164 | B | 임대인=owner2, 공유, 예금주=임대인, 위험특약 BROKER_FEE_TENANT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p168 | A | 임대인=owner1, 공유, 예금주 다름, 위험특약 BROKER_FEE_TENANT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p187 | A | 임대인=other, 단독, 예금주=임대인, 위험특약 DEPOSIT_RETURN_LIMIT, 외국인 임차인 | RISKY_SPECIAL_TERM CHECK→NO_FLAG |
| p197 | A | 임대인=other, 단독, 예금주=임대인, 위험특약 DEPOSIT_RETURN_LIMIT | RISKY_SPECIAL_TERM CHECK→NO_FLAG |

## 한계

- 서식은 두 가지 계약서(민간임대 표준, 법무부 주택임대차 표준)와 등기부 열람본 한 가지다. 처음 보는 서식은 이 평가로 말할 수 없다.
- 글자가 들어 있는 PDF만 평가했다. 사진(OCR)은 `docs/EVALUATION.md` 5번(사진 19장)에서 따로 말한다.
- 주민·외국인등록번호는 검증 숫자가 틀리게, 전화는 가운데가 0으로 시작하게 만들어 실제로 존재할 수 없는 번호다. 계좌번호는 은행마다 규칙이 달라 모양만 맞춘 무작위 숫자라서 우연히 실제 계좌와 같을 수는 있다 (이름·주소가 무작위라 사람과 이어지지 않는다).
- 미탐지는 "가린 글에 값이 남았는지"로 본다. PDF 위 가림 상자의 위치·넓이는 따로 평가하지 않는다.
- 값과 상황은 무작위지만 같은 틀에서 나왔다. 서류마다 독립적인 사례라기보다 "같은 서식 안에서 값·상황이 바뀌어도 되는가"를 보여 준다.
- 서류 400건 · 정답 개인정보 5674개.
