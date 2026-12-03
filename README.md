# 방패 BANGPAE — 외국인 유학생 자취방 계약 안전 도우미

[![CI](https://github.com/dgu-oss-e-team/rental-safe-helper/actions/workflows/ci.yml/badge.svg)](https://github.com/dgu-oss-e-team/rental-safe-helper/actions/workflows/ci.yml)
[![Deploy](https://github.com/dgu-oss-e-team/rental-safe-helper/actions/workflows/deploy.yml/badge.svg)](https://github.com/dgu-oss-e-team/rental-safe-helper/actions/workflows/deploy.yml)

**바로 써 보기: https://dgu-oss-e-team.github.io/rental-safe-helper/** (첫 화면 아래 **Try with sample data**)

> 2026년 2학기 동국대학교 공개SW프로젝트 E조

**In English.** BANGPAE helps international students in Korea check a property register (등기부등본) and a lease contract (임대차계약서) **before they sign**.
It points out warning signs in English, hides personal information, and prepares a masked PDF and an AI prompt the student can paste into any AI chat.
All document processing runs in the browser: no server, no database, no AI API call, no external requests, and the original documents are never uploaded.

## 프로젝트 개요와 동기

한국에서 자취방을 구하는 외국인 유학생은 전세·월세 사기에 특히 취약합니다.
등기부등본과 계약서가 한국어로 되어 있고, 소유자·근저당·신탁 같은 개념도 낯설며, 무엇을 확인해야 하는지 물어볼 곳도 마땅치 않습니다.
AI에게 물어보려 해도 서류에는 이름, 외국인등록번호, 계좌번호 같은 개인정보가 그대로 들어 있습니다.

방패(BANGPAE)는 **서명하기 전에** 등기부등본과 임대차계약서를 비교해 위험 신호를 영어로 알려 주고,
**개인정보를 가린 상태로** AI 상담까지 이어 갈 수 있게 돕는 웹서비스입니다.

### 개인정보 원칙

- **원본 서류는 어디에도 전송되지 않습니다.** 서버·DB 없이 정적 웹사이트(GitHub Pages)로 만들고, 서류 처리는 모두 사용자 브라우저 안에서 합니다.
  - 글꼴, PDF 엔진, OCR 엔진·한국어/영어 인식 데이터까지 모두 이 사이트 안의 파일을 씁니다. 운영용 빌드로 전체 흐름(샘플·사진 OCR·PDF 만들기·다시 검사)을 돌려 **외부로 나가는 요청이 0개**인 것을 확인했습니다.
  - 서류 내용을 브라우저 저장소(localStorage 등)에 남기지 않고, 콘솔에도 쓰지 않습니다.
  - 원본 글자·실명이 보이는 곳은 브라우저 페이지 번역과 향상된 맞춤법 검사(외부 서버로 글자를 보내는 기능)에서 뺐습니다.
- **AI를 직접 호출하지 않습니다.** 개인정보를 가린 프롬프트를 사용자가 확인한 뒤 직접 복사해 AI 채팅에 붙여넣습니다.
- **목적에 필요한 만큼만 보냅니다.** 사기 위험 확인은 등기부를 뽑은 항목 요약으로, 조항·용어 설명은 가린 원문으로 보내고, 계약 조건 설명은 등기부를 보내지 않습니다. 계약서는 세 목적 모두 인적사항 칸을 요약으로 바꿔 보냅니다(사기 위험 확인은 `[Landlord_B]` 같은 역할 가명 목록).
- **읽지 못한 정보는 "안전"이라고 하지 않습니다.** 확인하지 못한 항목은 `Could not check`로 표시하고, `No warning found`도 "확인한 범위에서 위험 신호를 못 찾았다"는 뜻으로만 씁니다.
- **마스킹 PDF는 이미지로 다시 만듭니다.** 원본 위에 상자만 덮지 않고, 페이지를 이미지로 그려 가린 뒤 새 PDF를 만들고 메타데이터를 지우고, 다시 읽어서 글자가 남지 않았는지 검사합니다.

## 핵심 기능

화면은 4단계입니다: **① Upload → ② Check → ③ Review → ④ Done**

| 단계 | 하는 일 |
|---|---|
| ① 서류 올리기 | 먼저 목적을 고릅니다: **사기 위험 확인**(추천) / **조항·용어 설명** / **계약 조건 설명**. 목적에 맞게 필요한 서류(Required·Optional)가 표시됩니다. 등기부등본·계약서는 PDF 또는 사진(JPG/PNG)으로 올리고, 칸과 다른 서류를 넣으면 바로 알려 줍니다. 사진·스캔은 OCR로 읽어 PDF처럼 바로 ② 결과로 넘어가고, 읽지 못한 부분은 `Could not check`로 보여 줍니다. 한국어를 읽을 수 있으면 읽은 글자를 원본과 비교해 고친 뒤 결과를 다시 낼 수 있습니다(선택) |
| ② 위험 점검 | 문서 종류를 판별하고 등기부와 계약서를 비교해 11가지 위험 신호를 `Stop / Check / Could not check / No warning found`로 영어 설명합니다. 카드마다 근거(등기부 쪽·계약서 쪽 값)와 **What to do**가 있고, 도움받을 곳(1345 외국인종합안내센터 등)도 함께 보여 줍니다. 같은 사람인지 확실하지 않으면 "Are these the same person?"으로 묻고, 답하면 결과가 바로 바뀝니다. 여기서 AI에 물을 목적을 바꿀 수 있습니다 |
| ③ 보내기 전 확인 | AI에 무엇이 가는지 보여 줍니다: 개인정보 표(원래 값 → AI가 보는 값), "Sent to the AI" 요약, 가린 PDF 미리보기. 사기 위험 확인에서는 같은 사람은 같은 가명(`[Owner_A]`), 동명이인은 다른 가명으로 바꾸고 주소는 시·구까지만 남기며, 다른 목적에서는 이름·주소를 `[REDACTED]`로 가립니다. 주민·외국인등록번호, 여권번호, 전화번호, 계좌번호는 항상 가립니다(해제 불가). **내 정보 확인**: 자기 이름·번호를 입력하면 남아 있는지 찾아 가립니다. 글자로 못 찾은 것(사진에서 OCR이 못 읽은 서명 등)은 **가린 쪽 그림에서 끌어서 검은 상자로 덮을 수** 있고, 한국어를 읽는 사람은 가린 원문에서 놓친 부분을 직접 더 가릴 수 있습니다 |
| ④ 다운로드·AI 상담 | 개인정보를 가린 PDF 다운로드, 만든 PDF를 OCR로 다시 읽어 가린 정보가 보이지 않는지 검사, 프롬프트 복사, ChatGPT·Claude·Gemini 열기. **AI 답변 실명 보기**: AI 답변을 붙여 넣으면 `[Landlord_B]` 같은 가명과 등기부 요약의 권리자 가명(`[Holder_1]`) 자리를 마스킹 전 원래 값으로 되돌려 이 화면에서만 보여 줍니다 (저장·전송 없음) |

### 점검하는 위험 신호 (11가지)

| 규칙 | 내용 |
|---|---|
| `OWNER_MISMATCH` | 등기부 소유자와 계약서 임대인이 다름 (이름이 같아도 생년월일이 다르면 다른 사람) |
| `ACCOUNT_HOLDER_MISMATCH` | 보증금 계좌 예금주가 임대인과 다름 |
| `ADDRESS_MISMATCH` | 등기부 소재지와 계약서 주소가 다름 |
| `TRUST_REGISTERED` | 신탁 등기 |
| `SEIZURE_ACTIVE` | 압류·가압류 |
| `PROVISIONAL_DISPOSITION_ACTIVE` | 가처분 |
| `AUCTION_ACTIVE` | 경매 개시 |
| `PROVISIONAL_REGISTRATION_ACTIVE` | 가등기 |
| `MORTGAGE_EXISTS` | 근저당 (채권최고액과 보증금 비교) |
| `RECENT_OWNERSHIP_CHANGE` | 계약 직전 소유권 이전 |
| `RISKY_SPECIAL_TERM` | 임차인에게 불리할 수 있는 특약 (현금 지급, 전입신고 제한 등) |

규칙과 영어 설명은 [`src/config/rules/risk-rules.yaml`](src/config/rules/risk-rules.yaml)에 있습니다.

### 읽는 서류와 찾는 개인정보

- **확인한 서류 양식**: 인터넷등기소 등기부 열람본(집합건물), 민간임대 표준임대차계약서, 법무부 주택임대차표준계약서 (공개 양식을 따른 가짜 서류로 점검)
- **찾는 개인정보**: 이름(라벨 옆·서명란·세로 칸 서명란), 주민·외국인등록번호, 여권번호, 전화번호, 계좌번호, 주소, 등기 고유번호·중개사 등록번호 (좁은 칸에서 두 줄로 나뉜 번호 포함)

## 데모

**시연 영상 (약 3분): https://youtu.be/zlCeI_mNSuA**

[![방패 BANGPAE 시연 영상](https://img.youtube.com/vi/zlCeI_mNSuA/hqdefault.jpg)](https://youtu.be/zlCeI_mNSuA)

공개 양식을 따라 만든 가짜 서류(가짜세트4 위험 판정용: 공유 주택·근저당·공인중개사 작성·보증금 계좌·특약)로 **사기 위험 확인** 흐름을 처음부터 끝까지 보여 줍니다.

- ① 서류 올리기: 목적을 고르고 등기부등본·계약서 PDF 올리기
- ② 위험 점검: `Stop`·`Check` 카드와 영어 설명
- ③ 보내기 전 확인: 역할 가명(`[Owner_A]`, `[Tenant_C]`)으로 바뀐 내용, **내 정보 확인**
- ④ 다운로드·AI 상담: 마스킹 PDF 다운로드와 다시 검사, 프롬프트 복사, AI 답변을 실명으로 보기

### 화면

화면에 보이는 이름·주소·번호는 모두 지어낸 가짜 값입니다.

<table>
  <tr>
    <th align="center">① 서류 올리기</th>
    <th align="center">② 위험 점검</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/1-upload.png" alt="① 서류 올리기"></td>
    <td><img src="docs/screenshots/2-check.png" alt="② 위험 점검: Stop 1, Check 3"></td>
  </tr>
  <tr>
    <th align="center">③ 보내기 전 확인</th>
    <th align="center">④ 다운로드·AI 상담</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/3-review.png" alt="③ AI에 가는 내용 확인"></td>
    <td><img src="docs/screenshots/4-done.png" alt="④ 마스킹 PDF 다운로드와 프롬프트"></td>
  </tr>
</table>

**내 정보 확인**: 자기 이름을 넣으면 이미 가려졌는지 알려 주고, 남아 있으면 바로 가립니다. 입력한 값은 저장하거나 보내지 않습니다.

![③ 내 정보 확인: Already hidden in 4 places](docs/screenshots/3-my-info.png)

직접 해 보려면 위 사이트에서 **Try with sample data**를 누르세요. 가상 서류로 같은 흐름을 볼 수 있습니다.

## 설치와 실행

서버·DB·API 키가 필요 없습니다. 아래 순서대로 하면 같은 화면을 로컬에서 실행할 수 있습니다.

### 개발 환경

| 항목 | 버전·내용 |
|---|---|
| Node.js | **26** (팀 공통, CI·배포와 같은 버전) |
| npm | Node.js에 포함된 버전 |
| 확인한 운영체제 | Windows 11 |
| 확인한 브라우저 | Chrome, Edge 최신 버전 (데스크톱·휴대폰 화면 크기) |

### 실행 순서

```bash
git clone https://github.com/dgu-oss-e-team/rental-safe-helper.git
cd rental-safe-helper
npm ci                # 라이브러리 설치 (package-lock.json 기준)
npm run dev           # 개발 서버 → http://localhost:5173/rental-safe-helper/
```

그 밖의 명령:

```bash
npm test -- --run     # 전체 테스트 (Vitest)
npm run build         # 배포용 빌드 (dist/)
npm run preview       # 빌드 결과 미리 보기
npm run eval          # 가짜 서류 9건으로 개인정보 탐지 평가 → docs/EVALUATION.md
```

main에 병합되면 GitHub Actions가 테스트 후 GitHub Pages에 자동 배포합니다.

### 필요 라이브러리

`npm ci`가 모두 설치합니다. 버전은 [`package.json`](package.json) 기준입니다.

| 라이브러리 | 버전 | 쓰는 곳 |
|---|---|---|
| [pdf.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) | 6.5 | PDF 글자 추출, 페이지 그리기 |
| [Tesseract.js](https://github.com/naptha/tesseract.js) | 7.0 | 사진·스캔 OCR (한국어·영어). 엔진과 인식 데이터(`4.0.0_best_int`)는 `public/tesseract/`에 들어 있습니다 |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | 1.17 | 마스킹 PDF 만들기 |
| [Fuse.js](https://github.com/krisk/Fuse) | 7.5 | 이름 비슷한 정도 비교 (같은 사람 판별) |
| [js-yaml](https://github.com/nodeca/js-yaml) | 5.5 | 위험 규칙·위험 특약 키워드 YAML 읽기 |
| [Vite](https://vite.dev/) | 8 | 개발 서버, 빌드 |
| [Vitest](https://vitest.dev/) + happy-dom | 5 / 21 | 테스트 |

### 사용법

1. 첫 화면에서 목적을 고르고 등기부등본·계약서를 올립니다. (서류가 없으면 **Try with sample data**)
2. 사진으로 올려도 바로 ② 결과가 나옵니다. 한국어를 읽을 수 있으면 **Check the text we read (optional)**에서 읽은 글자를 고쳐 결과를 더 정확하게 할 수 있습니다.
3. ② 결과에서 `Stop`·`Check` 카드의 **What to do**를 읽고, 묻는 질문이 있으면 답합니다.
4. ③ 확인 화면에서 AI에 가는 내용에 개인정보가 남지 않았는지 보고, 필요하면 **내 정보 확인**으로 자기 이름·번호를 찾아 가리고, 그래도 그림에 보이는 이름은 쪽 그림에서 끌어서 덮습니다.
5. ④에서 마스킹 PDF를 내려받고, 프롬프트를 복사해 원하는 AI 채팅에 붙여넣습니다. AI 답변은 다시 붙여 넣어 실명으로 읽을 수 있습니다.

## 테스트와 평가

- 단위·통합 테스트 약 2,100개(Vitest)가 PR마다 CI에서 돌아갑니다.
- 공개 양식을 따라 만든 **가짜 서류 9건**(정답 개인정보 117개)으로 탐지 평가를 합니다. 가짜 세트 1·4를 인쇄해 휴대폰으로 찍은 **사진 19장**으로 OCR 경로도 평가합니다. 결과는 [docs/EVALUATION.md](docs/EVALUATION.md)에 있습니다.
- 이름·번호·주소와 위험 상황을 무작위로 바꿔 넣은 **가짜 서류 400건**(200쌍, 정답 개인정보 5,674개)으로 대규모 평가를 했습니다. 평가 기준은 결과보다 먼저 커밋했습니다([docs/eval-synthetic/PLAN.md](docs/eval-synthetic/PLAN.md)). `npm run eval:synthetic`으로 다시 돌릴 수 있습니다.

  | 지표 | 결과 |
  |---|---|
  | 개인정보 미탐지 | 0 / 5,674 (정규식만 쓰면 3,454개, 60.9% 놓침) |
  | 과잉 마스킹 (개인정보가 아닌데 가림) | 0 / 9,200 |
  | AI 전송 직전에 개인정보가 남은 쌍 (세 목적 모두) | 0 / 200 |
  | 위험 판정 최종 결론 | 200 / 200 맞음 (위험 특약 규칙은 180 / 200) |
  | 위험 점검 중 "확인 불가" | 251 / 2,200 (11.4%) |

  자세한 결과와 실패 목록은 [docs/eval-synthetic/REPORT-v2.md](docs/eval-synthetic/REPORT-v2.md)에 있습니다.
- **프롬프트 비교 실험**: 같은 가린 서류로 일반 질문("Is this contract safe?")과 방패 프롬프트의 AI 답변 18개를 비교했습니다. 깨끗한 계약서를 사기로 모는 헛경보가 7번에서 0번으로 줄었고, 넣을 특약 문구를 써 준 비율은 0%에서 83%가 됐습니다. 소규모 실험이며, 채점 항목 일부를 방패 프롬프트가 직접 묻는다는 한계도 함께 적었습니다([docs/eval-prompt/REPORT.md](docs/eval-prompt/REPORT.md)).
- 실제 개인정보가 담긴 서류는 저장소·테스트·평가 어디에도 넣지 않습니다.

### 한계

- **사진(OCR)**: 사진이 흐리거나 글자를 잘못 읽으면 "확인 불가"가 늘어납니다. 보내기 전 검사는 번호 모양과 일부 이름·주소 흔적만 잡으므로, 잘못 읽힌 이름은 자동으로 다 잡지 못할 수 있습니다. 그래서 ③에서 사용자가 직접 확인하고(내 정보 확인, 그림에서 끌어 가리기) 넘어가게 했습니다.
- **양식**: 인터넷등기소 열람본과 표준계약서 양식을 기준으로 만들었습니다. 표준이 아닌 계약서는 일부 기능이 지원되지 않습니다.
- **평가**: 개인정보 때문에 실제 서류를 쓸 수 없어 가짜 서류로만 평가했습니다. 실제 서류의 다양한 모양을 모두 담지는 못합니다.

## 구조

```text
① PART 1 서류 읽기 ──DocumentModel──▶ PART 2 판별·개인정보 탐지 ──▶ PART 4 인물 판별 ──▶ PART 3 위험 점검 (②)
                                                                                          │
                                       ③ PART 4 목적별 마스킹 + 사용자 확인 ◀─────────────────┘
                                                   │
                                       ④ PART 3 프롬프트 + PART 5 마스킹 PDF·다시 검사
```

```text
src/
├── app/                 # PART 5: 시작점, 파이프라인, 상태, 단계별 화면, 디자인(style.css)
├── shared/              # 공통 데이터 규격, Mock 데이터
├── features/
│   ├── document-input/      # PART 1 서류 읽기·OCR
│   ├── document-analysis/   # PART 2 판별·개인정보 탐지
│   ├── risk-check/          # PART 3 위험 점검·프롬프트
│   ├── masking/             # PART 4 인물 판별·마스킹
│   └── pdf-export/          # PART 5 마스킹 PDF
├── config/              # 문서 양식·위험 규칙·마스킹 정책·도움받을 곳
└── assets/              # 로고, 글꼴(Pretendard)
public/                  # 샘플 서류(가짜), OCR 엔진·인식 데이터(tesseract/)
docs/                    # 공통 규격, 담당자, 협업 규칙, 테스트 계획, 평가 결과
tests/                   # 파트별 테스트, 평가 세트
```

파트 사이의 데이터 형식은 [docs/INTERFACES.md](docs/INTERFACES.md), 담당자는 [docs/OWNERS.md](docs/OWNERS.md),
협업 규칙은 [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md), 테스트 계획은 [docs/TEST_PLAN.md](docs/TEST_PLAN.md)에 있습니다.

## 팀원과 역할

| 이름 | GitHub | 담당 |
|---|---|---|
| 가리드마 | [@Garid1016](https://github.com/Garid1016) | PART 1 문서 입력·OCR |
| 최영록 | [@choiyeongrok](https://github.com/choiyeongrok) | PART 2 문서 분석·개인정보 탐지 |
| 박성연 | [@yeon2sheep](https://github.com/yeon2sheep) | PART 3 위험 점검·AI 상담 프롬프트 |
| 김정연 | [@jygh429](https://github.com/jygh429) | PART 4 인물 판별·목적 기반 마스킹 |
| 박상욱 (팀장) | [@sw8606](https://github.com/sw8606) | PART 5 웹 통합·UI·마스킹 PDF |

각자 담당 기능의 구현, 화면, 단위 테스트, 문서화, PR 리뷰를 함께 맡고, 통합 테스트는 다 같이 합니다.

## 라이선스

- 이 프로젝트: [MIT License](LICENSE)
- 글꼴 [Pretendard](https://github.com/orioncactus/pretendard): SIL Open Font License 1.1 ([라이선스 파일](src/assets/fonts/LICENSE-Pretendard.txt))
- 사용한 라이브러리는 각 라이브러리의 라이선스를 따릅니다 (위 표의 링크 참고).
- 개인정보 정규식 규칙 일부 [ko-pii](https://github.com/Marker-Inc-Korea/ko-pii): MIT License, Copyright (c) 2026 Marker Inc.
  Python 라이브러리라 코드를 실행하지 않고, 주민·외국인등록번호 구분 기호, 지역번호 목록, 국제번호 형식, 계좌번호 자릿수와 은행 이름, 여권번호 앞글자 규칙만 JavaScript로 옮겼습니다 ([`pii-patterns.js`](src/features/document-analysis/pii-patterns.js)).

## 안내

이 서비스는 법률 자문이 아닙니다. 점검 결과는 서명 전에 확인할 위험 신호를 알려 주는 보조 정보이며,
`No warning found`는 "확인한 범위에서 위험 신호를 찾지 못했다"는 뜻이지 안전하다는 뜻이 아닙니다.
중요한 결정 전에는 원본 서류를 직접 확인하고, 1345 외국인종합안내센터·132 대한법률구조공단·학교 국제처 등에 물어보세요.
