// 합성 서류 대규모 평가: 가짜 등기부·계약서 쌍을 무작위로 많이 만든다 (docs/eval-synthetic/PLAN.md)
//
// 사용법: node scripts/make-synthetic-set.mjs "<Edge 또는 Chrome 경로>" --seed 20261202 --pairs 200 [--html-only]
// 결과:
//   tests/eval/synthetic/html/*.html, tests/eval/synthetic/pdf/*.pdf   (저장소에 올리지 않음, 시드로 다시 만든다)
//   docs/eval-synthetic/truth.jsonl   쌍마다 상황·기대 판정·정답 개인정보 (넣은 값이 곧 정답)
//   docs/eval-synthetic/manifest.json 시드, 커밋, Node·브라우저 버전, PDF마다 SHA-256
//
// 틀: 등기부·계약서 A = 가짜세트4(scripts/sample-docs/eval/set4-*.html)의 글자를 바꿔 넣는다 (쪽 구성·글꼴 그대로)
//     계약서 B = 법무부 주택임대차표준계약서 모양의 가짜 서류 (아래 housingLease)
// 모든 이름·번호·주소·계좌·전화는 무작위로 지어낸 값이다. 실제 서류에서 가져온 값은 없다.

import { spawn, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const browserPath = args[0];
const htmlOnly = args.includes('--html-only');
if (!browserPath && !htmlOnly) {
  console.error('Edge 또는 Chrome 실행 파일 경로를 넣어 주세요.');
  process.exit(1);
}
const SEED = Number(opt('--seed', '20261202'));
const PAIRS = Number(opt('--pairs', '200'));

const root = resolve(import.meta.dirname, '..');
const tplDir = join(root, 'scripts', 'sample-docs', 'eval');
const outDir = join(root, 'tests', 'eval', 'synthetic');
const htmlDir = join(outDir, 'html');
const pdfDir = join(outDir, 'pdf');
const evidenceDir = join(root, 'docs', 'eval-synthetic');

// ───────────────────────── 시드 고정 무작위 ─────────────────────────
function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;
const digits = (n) => Array.from({ length: n }, () => int(0, 9)).join('');
const pad = (n, w) => String(n).padStart(w, '0');
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// ───────────────────────── 값 만들기 ─────────────────────────
const SURNAMES = '김 이 박 최 정 강 조 윤 장 임 한 오 서 신 권 황 안 송 류 전 홍 고 문 양 손 배 백 허 유 남 심 노 하 곽 성 차 주 우 구 민 진 나 지 엄 채 원 천 방 공 현 함 변 염 여 추 도 소 석 선 설 마 길 연 위 표 명 기 반 왕 금 옥 육 인 맹 제 모 탁 국 어 은 편 용'.split(' ');
const COMMON_SURNAMES = '김 이 박 최 정 강 조 윤 장 임 한 오 서 신 권 황 안 송'.split(' ');
const DOUBLE_SURNAMES = ['남궁', '황보', '제갈', '선우', '독고', '사공'];
const GIVEN = '민 서 지 현 수 준 우 예 은 하 윤 도 영 진 호 연 재 성 아 유 시 원 경 태 혜 동 승 다 소 나 채 희 주 정 빈 율 린 온 솔 결 람 담 슬 가 혁 훈 찬 건 석 규 미 숙 자 순 옥 철 용 기 상 명 광 종 국'.split(' ');
const FOREIGN_SURNAMES = ['NGUYEN', 'TRAN', 'LE', 'PHAM', 'HOANG', 'SATO', 'SUZUKI', 'TANAKA', 'WATANABE', 'WANG', 'LI', 'ZHANG', 'LIU', 'CHEN', 'SMITH', 'JOHNSON', 'GARCIA', 'KHAN', 'SILVA', 'BATBAYAR', 'GANBOLD', 'DORJ', 'IVANOV', 'PETROVA', 'SANTOS', 'REYES', 'KUMAR', 'SHARMA', 'MULLER', 'MARTIN'];
const FOREIGN_GIVEN = ['MAI', 'MINH ANH', 'THU HA', 'VAN NAM', 'YUKI', 'HARUTO', 'KENJI', 'AOI', 'WEI', 'JING', 'XIAO MEI', 'JOHN', 'MARIA', 'AHMED', 'ANA', 'BOLD', 'ANNA', 'LIN', 'OYUNA', 'DMITRY', 'JOSE', 'PRIYA', 'RAHUL', 'EMMA', 'LUCAS', 'SOFIA', 'TUAN', 'HIEN'];

/** 한국 이름: 대부분 3자, 약 5% 2자, 약 10% 4자(두 글자 성) */
function koreanName() {
  const r = rand();
  if (r < 0.05) return pick(COMMON_SURNAMES) + pick(GIVEN);
  if (r < 0.15) return pick(DOUBLE_SURNAMES) + pick(GIVEN) + pick(GIVEN);
  return (chance(0.7) ? pick(COMMON_SURNAMES) : pick(SURNAMES)) + pick(GIVEN) + pick(GIVEN);
}
const foreignName = () => `${pick(FOREIGN_SURNAMES)} ${pick(FOREIGN_GIVEN)}`;

/** 생년월일 6자리 + 뒷자리 첫 숫자 (1900년대 1·2, 2000년대 3·4 / 외국인 5·6, 7·8) */
function birth({ minYear = 1955, maxYear = 2004, foreign = false } = {}) {
  const y = int(minYear, maxYear);
  const m = int(1, 12);
  const d = int(1, 28);
  const male = chance(0.5);
  const g = y >= 2000 ? (foreign ? (male ? 7 : 8) : male ? 3 : 4) : foreign ? (male ? 5 : 6) : male ? 1 : 2;
  return { ymd: `${pad(y % 100, 2)}${pad(m, 2)}${pad(d, 2)}`, g };
}
// 실제로 존재할 수 없는 번호만 만든다 (#430 리뷰: 공개 저장소의 정답표에 실제 번호가 우연히 들어가지 않게)
// - 주민·외국인등록번호: 마지막 검증 숫자를 일부러 틀리게 한다 (생년 1955~2006, 탐지기는 검증 숫자를 보지 않는다)
// - 전화: 가운데 자리를 0으로 시작한다 (010-0xxx-xxxx, 02-0xx-xxxx는 쓰지 않는 번호)
// 무작위 값을 뽑는 횟수는 그대로 둔다 → 같은 시드면 쌍마다 상황·이름·주소는 v1과 같다
const ID_WEIGHTS = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
function invalidCheckDigit(first12) {
  const sum = [...first12].reduce((s, d, i) => s + Number(d) * ID_WEIGHTS[i], 0);
  const valid = new Set([(11 - (sum % 11)) % 10, (13 - (sum % 11)) % 10]); // 내국인, 외국인 공식
  let d = Number(first12.at(-1));
  while (valid.has(d)) d = (d + 1) % 10;
  return d;
}
const fullId = (b) => {
  const head = `${b.ymd}${b.g}${digits(6).slice(0, 5)}`;
  return `${b.ymd}-${head.slice(6)}${invalidCheckDigit(head)}`;
};
const mobile = () => `010-${(int(2, 9), 0)}${digits(3)}-${digits(4)}`;
const officePhone = () => `02-${(int(2, 9), 0)}${digits(2)}${chance(0.5) ? digits(1) : ''}-${digits(4)}`;
const BANKS = [
  ['카카오뱅크', () => `3333-${digits(2)}-${digits(7)}`],
  ['신한은행', () => `110-${digits(3)}-${digits(6)}`],
  ['우리은행', () => `1002-${digits(3)}-${digits(6)}`],
  ['농협은행', () => `3${digits(2)}-${digits(4)}-${digits(4)}-${digits(2)}`],
  ['국민은행', () => `${digits(6)}-${digits(2)}-${digits(6)}`],
  ['하나은행', () => `${digits(3)}-${digits(6)}-${digits(5)}`],
  ['토스뱅크', () => `1000-${digits(4)}-${digits(4)}`],
];
const GU = ['종로구', '중구', '용산구', '성동구', '광진구', '동대문구', '중랑구', '성북구', '강북구', '도봉구', '노원구', '은평구', '서대문구', '마포구', '양천구', '강서구', '구로구', '금천구', '영등포구', '동작구', '관악구', '서초구', '강남구', '송파구', '강동구'];
// 동·길·건물 이름은 지어낸 말 (실제 동네가 아님)
const WORDS = ['가람', '누리', '다온', '미르', '보람', '새솔', '아라', '온새', '하늬', '한빛', '별빛', '솔샘', '은빛', '푸른', '늘봄', '해솔', '꽃담', '들꽃', '바름', '소담', '이음', '채움', '나래', '마루', '비채', '라온', '샘골', '물빛', '산들', '해오름', '달빛', '새벽', '여울', '윤슬', '초롱', '구름'];
const BLDG_SUFFIX = ['빌', '빌라', '하우스', '스테이', '맨션', '타워', '캐슬', '리움', '팰리스'];

/** 쌍마다 서로 다른 지명 단어를 쓴다 (주소끼리 글자가 겹쳐 결과가 헷갈리지 않게) */
function placeWords() {
  const w = shuffle(WORDS);
  let i = 0;
  return () => w[i++];
}
const road = (w) => (chance(0.5) ? `${w}로` : `${w}로${int(1, 40)}길`);
const unitOf = (floor) => `${floor}${pad(int(1, 9), floor >= 10 ? 2 : 2)}`;

/** 사는 곳 주소: 서울특별시 {구} {길} {번}, {호}호({동},{건물}) */
function homeAddress(next) {
  const gu = pick(GU);
  const dongW = next();
  const bldgW = next();
  const r = road(next());
  const no = int(1, 150);
  const floor = int(1, 15);
  const unit = unitOf(floor);
  const bldg = bldgW + pick(BLDG_SUFFIX);
  const dong = `${dongW}동`;
  const full = `서울특별시 ${gu} ${r} ${no}, ${unit}호(${dong},${bldg})`;
  return { gu, road: r, no, unit, dong, bldg, full, first: `서울특별시 ${gu} ${r}`, rest: `${no}, ${unit}호(${dong},${bldg})` };
}
/** 세입자·중개사무소 주소: 서울특별시 {구} {길} {번}, {층}층 [{호}호]({동}) */
function floorAddress(next, { office = false } = {}) {
  const gu = pick(GU);
  const dong = `${next()}동`;
  const r = road(next());
  const no = int(1, 150);
  const floor = office ? 1 : int(1, 6);
  const tail = office ? `${floor}층` : `${floor}층 ${floor}${pad(int(1, 9), 2)}호`;
  return { gu, dong, road: r, no, full: `서울특별시 ${gu} ${r} ${no}, ${tail}(${dong})`, secret: `${r} ${no}, ${tail}` };
}

/** 금액 → 한글 (삼천만, 오십오만, 이천칠백만) */
function hangulAmount(n) {
  const D = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  const S = ['', '십', '백', '천'];
  const group = (g) => {
    let s = '';
    const ds = String(g).padStart(4, '0').split('').map(Number);
    ds.forEach((d, i) => {
      const pos = 3 - i;
      if (!d) return;
      s += (d === 1 && pos === 1 ? '' : D[d]) + S[pos];
    });
    return s;
  };
  const man = Math.floor(n / 10000) % 10000;
  const eok = Math.floor(n / 100000000);
  const rest = n % 10000;
  return `${eok ? group(eok) + '억' : ''}${man ? group(man) + '만' : ''}${rest ? group(rest) : ''}`;
}
const won = (n) => n.toLocaleString('en-US');

// ───────────────────────── 특약 ─────────────────────────
// 규칙(src/features/risk-check)을 보지 않고 실제 계약서에 쓸 만한 말로 썼다. {L} = 임대사업자 / 임대인
const RISKY_TERMS = {
  REGISTRATION_BAN: ['임차인은 계약 기간 동안 전입신고를 하지 않는다.', '임차인은 이 주택으로 주민등록 전입신고를 하지 않기로 한다.'],
  DEPOSIT_RETURN_LIMIT: ['보증금은 새로운 임차인이 입주하여 보증금을 낸 뒤에 돌려준다.', '임대보증금은 다음 세입자가 구해진 후에 반환한다.'],
  BROKER_FEE_TENANT: ['이 계약의 중개보수는 임차인이 전액 부담한다.', '중개수수료는 {L} 몫까지 임차인이 모두 낸다.'],
  CASH_PAYMENT: ['월임대료는 현금으로 {L}에게 직접 지급한다.', '잔금은 계좌이체가 아닌 현금으로 지급한다.'],
  REPAIR_COST_TENANT: ['퇴거 시 원상복구 비용은 전부 임차인이 부담한다.', '주택의 수리비는 종류와 관계없이 임차인이 부담한다.'],
};
const BENIGN_TERMS = [
  '{L}는 입주 전에 도배를 새로 하며, 그 비용은 {L}가 부담한다.',
  '관리비는 월 {M}만 원으로 하며, 매월 말일까지 월임대료와 함께 낸다.',
  '임차인은 반려동물을 기르지 않는다.',
  '주차는 1대까지 무료로 할 수 있다.',
  '입주 전 청소는 {L}가 한다.',
  '현관 도어락 비밀번호는 입주일에 새로 바꾼다.',
  '에어컨과 냉장고는 옵션으로 제공하며, 고장 나면 {L}가 고친다.',
  '계약 기간 중 실내에서 흡연하지 않는다.',
];

// ───────────────────────── 쌍 하나 (상황 + 값) ─────────────────────────
function makePair(index) {
  const next = placeWords();
  const family = chance(2 / 3) ? 'A' : 'B';
  const scenario = {
    family,
    coOwner: chance(0.5),
    landlordIsOwner: chance(0.6),
    holderSame: chance(0.7),
    riskyTerms: [],
    foreignTenant: chance(0.5),
  };
  if (chance(0.5)) scenario.riskyTerms = shuffle(Object.keys(RISKY_TERMS)).slice(0, int(1, 2));

  const person = ({ foreign = false, minYear, maxYear } = {}) => {
    const b = birth({ foreign, minYear, maxYear });
    return { name: foreign ? foreignName() : koreanName(), birth: b, id: fullId(b) };
  };
  const owner1 = person({ maxYear: 1990 });
  const owner2 = scenario.coOwner ? person({ maxYear: 1995 }) : null;
  const owner1Home = homeAddress(next);
  const owner2Home = owner2 && chance(0.5) ? homeAddress(next) : null; // 없으면 owner1과 같은 집

  // 집
  const gu = pick(GU);
  const prop = {
    gu,
    dong: `${next()}동`,
    lot: `${int(100, 999)}-${int(1, 49)}`,
    bldg: next() + pick(BLDG_SUFFIX),
    road: road(next()),
    roadNo: int(1, 150),
  };
  prop.floor = int(1, 12);
  prop.unit = unitOf(prop.floor);
  prop.unitText = `제${prop.floor}층 제${prop.unit}호`;
  prop.full = `서울특별시 ${prop.gu} ${prop.dong} ${prop.lot} ${prop.bldg} ${prop.unitText}`;

  // 임대인
  let landlord;
  let landlordHome;
  if (scenario.landlordIsOwner) {
    const useSecond = scenario.coOwner && chance(0.5);
    landlord = useSecond ? owner2 : owner1;
    landlordHome = useSecond ? (owner2Home ?? owner1Home) : owner1Home;
    scenario.landlordRole = useSecond ? 'owner2' : 'owner1';
  } else {
    landlord = person({ maxYear: 1990 });
    landlordHome = homeAddress(next);
    scenario.landlordRole = 'other';
  }
  const holder = scenario.holderSame ? landlord : person({ maxYear: 1998 });
  const tenant = person({ foreign: scenario.foreignTenant, minYear: 1985, maxYear: 2006 });
  const tenantAddr = floorAddress(next);
  const broker = { rep: person().name, staff: person().name, addr: floorAddress(next, { office: true }), reg: `${int(11110, 11740)}-${int(2010, 2024)}-${pad(int(1, 999), 5)}`, phone: officePhone() };
  const [bankName, accountOf] = pick(BANKS);
  const account = { bank: bankName, number: accountOf(), holder: holder.name };
  const phones = { landlord: mobile(), tenant: mobile() };
  const ids = {
    uid: `${int(1101, 1199)}-${int(2005, 2021)}-${pad(int(1, 999999), 6)}`,
    corp: `110111-${digits(7)}`,
    rental: `${int(2018, 2024)}-서울${gu.replace(/구$/, '') || gu}-${pad(int(1, 9999), 5)}`,
  };
  const deposit = int(2, 20) * 5_000_000;
  const rent = int(6, 18) * 50_000;
  const downPay = Math.round(deposit / 10 / 100_000) * 100_000;
  const money = { deposit, rent, downPay, balance: deposit - downPay, fee: int(5, 15) };

  // 특약 3개 (위험 특약 + 평범한 특약)
  const fill = (t, L) => t.replaceAll('{L}', L).replaceAll('{M}', String(money.fee));
  const termsFor = (L) => {
    const risky = scenario.riskyTerms.map((k) => fill(pick(RISKY_TERMS[k]), L));
    const benign = shuffle(BENIGN_TERMS).slice(0, 3 - risky.length).map((t) => fill(t, L));
    return shuffle([...risky, ...benign]);
  };
  const terms = termsFor(family === 'A' ? '임대사업자' : '임대인');

  // 기대 판정 (PLAN.md 3)
  const expected = {
    OWNER_MISMATCH: !scenario.landlordIsOwner ? 'STOP' : scenario.coOwner ? 'CHECK' : 'NO_FLAG',
    ACCOUNT_HOLDER_MISMATCH: scenario.holderSame ? 'NOT_STOP' : 'STOP',
    RISKY_SPECIAL_TERM: scenario.riskyTerms.includes('REGISTRATION_BAN') ? 'STOP' : scenario.riskyTerms.length ? 'CHECK' : 'NO_FLAG',
  };
  expected.overall = [expected.OWNER_MISMATCH, expected.ACCOUNT_HOLDER_MISMATCH, expected.RISKY_SPECIAL_TERM].includes('STOP') ? 'STOP' : 'CHECK';

  return {
    id: `p${pad(index + 1, 3)}`,
    scenario,
    expected,
    v: { owner1, owner2, owner1Home, owner2Home, prop, landlord, landlordHome, holder, tenant, tenantAddr, broker, account, phones, ids, money, terms },
  };
}

// ───────────────────────── 틀 채우기 ─────────────────────────
const read = (name) => readFileSync(join(tplDir, `${name}.html`), 'utf8');
const TPL = { registry: read('set4-registry'), lease: read('set4-lease'), terms: read('set4-lease-terms') };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** 틀의 글자를 정확히 한 번(또는 count번) 바꾼다. 없으면 멈춘다 (틀이 바뀌었는데 모르고 넘어가지 않게) */
function sub(html, from, to, count = 1) {
  const n = html.split(from).length - 1;
  if (n !== count) throw new Error(`틀 바꾸기 실패: "${from.slice(0, 40)}" ${n}번 (기대 ${count}번)`);
  return html.split(from).join(to);
}
const stripComments = (html) => html.replace(/<!--[\s\S]*?-->\s*/g, '');

/** 칸 이름 띄어쓰기 흔들기: 실제 서류마다 "성명"/"성 명"처럼 다르다 */
function perturbLabels(html, swaps, p = 0.25) {
  const labels = [];
  for (const [from, to] of swaps) {
    html = html.replace(new RegExp(`(<t[hd][^>]*>)${from}(?=<)`, 'g'), (m, open) => {
      if (!chance(p)) return m;
      labels.push(`${from}→${to}`);
      return open + to;
    });
  }
  return { html, labels };
}
const LABELS_A = [
  ['성명\\(법인명\\)', '성 명(법인명)'],
  ['주소', '주 소'],
  ['주민등록번호', '주민등록 번호'],
  ['전화번호', '전화 번호'],
  ['등록번호', '등록 번호'],
  ['대표자 성명', '대표자성명'],
  ['계좌번호', '계좌 번호'],
  ['은행', '은 행'],
  ['예금주', '예 금 주'],
];
const LABELS_B = [
  ['성 명', '성명'],
  ['주 소', '주소'],
  ['전 화', '전화'],
  ['주민등록번호', '주민등록 번호'],
  ['등 록 번 호', '등록번호'],
];

function registryHtml({ v, scenario }) {
  const { owner1, owner2, owner1Home, owner2Home, prop, ids } = v;
  let h = stripComments(TPL.registry);
  h = sub(h, '<title>가짜 등기부등본 (가짜세트4)</title>', '<title>가짜 등기부등본 (합성 평가)</title>');
  h = sub(h, '고유번호 1104-2019-006271', `고유번호 ${ids.uid}`);
  h = sub(h, '[집합건물] 서울특별시 동대문구 가상동 212-5 가상스테이 제2층 제203호', `[집합건물] ${prop.full}`, 3);
  h = sub(
    h,
    '서울특별시 동대문구 가상동<br>212-5<br>가상스테이<br>[도로명주소]<br>서울특별시 동대문구 가상로17길<br>9',
    `서울특별시 ${prop.gu} ${prop.dong}<br>${prop.lot}<br>${prop.bldg}<br>[도로명주소]<br>서울특별시 ${prop.gu} ${prop.road}<br>${prop.roadNo}`,
  );
  h = sub(h, '1. 서울특별시 동대문구 가상동<br>212-5', `1. 서울특별시 ${prop.gu} ${prop.dong}<br>${prop.lot}`);
  h = sub(h, '<td>제2층 제203호</td>', `<td>${prop.unitText}</td>`);
  h = sub(
    h,
    '소유자 전우치 790318-*******<br>서울특별시 동대문구 가상로17길 9,<br>203호(가상동)',
    `소유자 ${owner1.name} ${owner1.birth.ymd}-*******<br>서울특별시 ${prop.gu} ${prop.road} ${prop.roadNo},<br>${prop.unit}호(${prop.dong})`,
  );
  h = sub(
    h,
    '전우치의 주소 서울특별시 성북구 가상로<br>63, 502호(가상동,가상맨션)',
    `${owner1.name}의 주소 ${owner1Home.first}<br>${owner1Home.rest}`,
  );
  const coRow =
    /\s*<tr>\s*<td>2<\/td><td>소유권일부이전<\/td>[\s\S]*?<\/tr>/;
  if (!coRow.test(h)) throw new Error('공유자 줄을 못 찾음');
  if (owner2) {
    const home = owner2Home ?? owner1Home;
    h = sub(
      h,
      '공유자 지분 2분의 1<br>황진이 820605-*******<br>서울특별시 성북구 가상로 63,<br>502호(가상동,가상맨션)',
      `공유자 지분 2분의 1<br>${owner2.name} ${owner2.birth.ymd}-*******<br>${home.first} ${home.no},<br>${home.unit}호(${home.dong},${home.bldg})`,
    );
  } else {
    h = h.replace(coRow, '');
  }
  h = sub(
    h,
    '채무자 전우치<br>서울특별시 성북구 가상로 63, 502호(가상동,가상맨션)<br>근저당권자 주식회사가상은행 110111-0012345',
    `채무자 ${owner1.name}<br>${owner1Home.full}<br>근저당권자 주식회사가상은행 ${ids.corp}`,
  );
  h = sub(h, '관할등기소 서울북부지방법원 동대문등기소', `관할등기소 서울중앙지방법원 ${prop.gu.replace(/구$/, '') || prop.gu}등기소`);
  void scenario;
  return h;
}

function leaseAHtml({ v }) {
  const { landlord, landlordHome, tenant, tenantAddr, broker, account, phones, ids, prop, money } = v;
  let h = stripComments(TPL.lease);
  h = sub(h, '<title>가짜 표준임대차계약서 (가짜세트4) (가짜세트2)</title>', '<title>가짜 표준임대차계약서 (합성 평가)</title>');
  h = sub(h, '<td colspan="3">전우치 <span class="sign">', `<td colspan="3">${esc(landlord.name)} <span class="sign">`);
  h = sub(h, '<td colspan="3">서울특별시 성북구 가상로 63, 502호(가상동,가상맨션)</td>', `<td colspan="3">${landlordHome.full}</td>`);
  h = sub(h, '<td>790318-1538204</td>', `<td>${landlord.id}</td>`);
  h = sub(h, '<td>010-8826-1490</td>', `<td>${phones.landlord}</td>`);
  h = sub(h, '2022-서울동대문-00415', ids.rental);
  h = sub(h, '<td colspan="3">SATO YUKI <span class="sign">', `<td colspan="3">${esc(tenant.name)} <span class="sign">`);
  h = sub(h, '<td colspan="3">서울특별시 동대문구 가상로 4, 2층 201호(가상동)</td>', `<td colspan="3">${tenantAddr.full}</td>`);
  h = sub(h, '<td>030721-7642915</td>', `<td>${tenant.id}</td>`);
  h = sub(h, '<td>010-4570-2268</td>', `<td>${phones.tenant}</td>`);
  h = sub(h, '<td colspan="3">김삿갓 <span class="sign">', `<td colspan="3">${esc(broker.rep)} <span class="sign">`);
  h = sub(h, '<td colspan="3">서울특별시 동대문구 가상로 21, 1층(가상동)</td>', `<td colspan="3">${broker.addr.full}</td>`);
  h = sub(h, '<td>11230-2020-00187</td>', `<td>${broker.reg}</td>`);
  h = sub(h, '<td>02-0000-7319</td>', `<td>${broker.phone}</td>`);
  h = sub(h, '<td colspan="3">임꺽정 <span class="sign">', `<td colspan="3">${esc(broker.staff)} <span class="sign">`);
  h = sub(h, '서울특별시 동대문구 가상동 212-5 가상스테이 제2층 제203호</td>', `${prop.full}</td>`);
  h = sub(h, '<td colspan="2" class="left">33.06</td>', `<td colspan="2" class="left">${(int(1800, 8500) / 100).toFixed(2)}</td>`);
  // 금액
  h = sub(h, '보증대상 금액: 30,000,000원', `보증대상 금액: ${won(money.deposit)}원`);
  h = sub(
    h,
    '금 &nbsp;&nbsp;&nbsp;삼천만 &nbsp;&nbsp;&nbsp;&nbsp;원정(₩ 30,000,000 &nbsp;)',
    `금 &nbsp;&nbsp;&nbsp;${hangulAmount(money.deposit)} &nbsp;&nbsp;&nbsp;&nbsp;원정(₩ ${won(money.deposit)} &nbsp;)`,
  );
  h = sub(h, '금 &nbsp;&nbsp;&nbsp;&nbsp;오십오만 &nbsp;&nbsp;&nbsp;원정(₩ &nbsp;&nbsp;550,000 &nbsp;)', `금 &nbsp;&nbsp;&nbsp;&nbsp;${hangulAmount(money.rent)} &nbsp;&nbsp;&nbsp;원정(₩ &nbsp;&nbsp;${won(money.rent)} &nbsp;)`);
  h = sub(h, '금 &nbsp;&nbsp;&nbsp;&nbsp;삼백만 &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;원정(₩ &nbsp;&nbsp;3,000,000 &nbsp;)', `금 &nbsp;&nbsp;&nbsp;&nbsp;${hangulAmount(money.downPay)} &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;원정(₩ &nbsp;&nbsp;${won(money.downPay)} &nbsp;)`);
  h = sub(h, '금 &nbsp;&nbsp;이천칠백만 &nbsp;&nbsp;원정(₩ 27,000,000 &nbsp;)', `금 &nbsp;&nbsp;${hangulAmount(money.balance)} &nbsp;&nbsp;원정(₩ ${won(money.balance)} &nbsp;)`);
  h = sub(
    h,
    '<td class="left">3333-07-2981546</td><td>은행</td><td>카카오뱅크</td><td>예금주</td><td>전우치</td>',
    `<td class="left">${account.number}</td><td>은행</td><td>${account.bank}</td><td>예금주</td><td>${esc(account.holder)}</td>`,
  );
  h = sub(h, '임차인 성명: &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;SATO YUKI &nbsp;&nbsp;&nbsp;', `임차인 성명: &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;${esc(tenant.name)} &nbsp;&nbsp;&nbsp;`, 2);
  return h;
}

function leaseTermsHtml({ v }) {
  const { landlord, tenant, terms } = v;
  let h = stripComments(TPL.terms);
  h = sub(h, '<title>가짜 특약사항 별지 (가짜세트2)</title>', '<title>가짜 특약사항 별지 (합성 평가)</title>');
  const old = /(<div class="l" style="margin-top:14pt; line-height:20pt; font-size:10.5pt">)[\s\S]*?(\s*<\/div>)/;
  if (!old.test(h)) throw new Error('특약 칸을 못 찾음');
  h = h.replace(old, (m, open, close) => `${open}\n${terms.map((t, i) => `    <p style="padding-left:16pt; text-indent:-16pt">${i + 1}. ${esc(t)}</p>`).join('\n')}${close}`);
  h = sub(h, '<td class="left">전우치 <span class="sign">', `<td class="left">${esc(landlord.name)} <span class="sign">`);
  h = sub(h, '<td class="left">SATO YUKI <span class="sign">', `<td class="left">${esc(tenant.name)} <span class="sign">`);
  return h;
}

/** 계약서 B: 법무부 주택임대차표준계약서 모양의 가짜 서류 (5쪽) */
function leaseBHtml({ v }) {
  const { landlord, landlordHome, tenant, tenantAddr, broker, account, phones, prop, money, terms } = v;
  const L = landlord;
  const maskedId = `${L.birth.ymd}-${L.birth.g}******`;
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>가짜 주택임대차표준계약서 (합성 평가)</title>
<style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'Gulim','굴림','Dotum',sans-serif; font-size: 9.5pt; color:#000; }
.page { width: 210mm; height: 297mm; padding: 12mm 14mm; break-after: page; overflow: hidden; position: relative; }
.page:last-child { break-after: auto; }
.note { border: 1px dashed #c00; color:#c00; font-size: 8.5pt; padding: 2pt 4pt; }
h1 { text-align:center; font-size: 18pt; margin: 6pt 0; }
.kind { position:absolute; right: 16mm; top: 22mm; font-size: 9pt; line-height: 1.4; }
table { border-collapse: collapse; width: 100%; margin: 2pt 0; }
th, td { border: 0.8pt solid #000; padding: 2pt 4pt; font-size: 9pt; vertical-align: middle; }
th { background:#eee; font-weight: 700; white-space: nowrap; }
h2 { font-size: 11pt; margin: 6pt 0 2pt; }
p { margin: 2pt 0; line-height: 1.45; }
.terms { border: 1px dotted #000; padding: 4pt 6pt; }
.foot { position:absolute; bottom: 8mm; left:0; right:0; text-align:center; font-size: 8pt; }
.fake { position:absolute; bottom: 14mm; left:0; right:0; text-align:center; font-size: 7.5pt; color:#555; }
</style></head><body>

<div class="page">
<div class="note">이 계약서는 법무부가 국토교통부·서울시 및 관련 전문가들과 함께 민법, 주택임대차보호법, 공인중개사법 등 관계법령에 근거하여 만들었습니다. <b>법의 보호를 받기 위해 【중요확인사항】(별지1)을 꼭 확인하시기 바랍니다.</b></div>
<h1>주택임대차표준계약서</h1>
<div class="kind">■보증금 있는 월세<br>□전세 □월세</div>
<table><tr><td>임대인( ${esc(L.name)} )과 임차인( ${esc(tenant.name)} )은 아래와 같이 임대차 계약을 체결한다</td></tr></table>
<h2>[임차주택의 표시]</h2>
<table>
<tr><th>소 재 지</th><td colspan="4">${prop.full}</td></tr>
<tr><th>토 지</th><td>지목</td><td>대</td><td>면적</td><td>${int(200, 900)}.${int(1, 9)}㎡</td></tr>
<tr><th>건 물</th><td>구조·용도</td><td>철근콘크리트구조 다세대주택</td><td>면적</td><td>${int(300, 900)}.${int(1, 9)}㎡</td></tr>
<tr><th>임차할부분</th><td colspan="2">${prop.unitText}</td><td>면적</td><td>${int(18, 85)}.${int(1, 9)}㎡</td></tr>
<tr><th rowspan="2">계약의종류</th><td colspan="2">■ 신규 계약</td><td colspan="2">□ 합의에 의한 재계약</td></tr>
<tr><td colspan="4">□「주택임대차보호법」제6조의3의 계약갱신요구권 행사에 의한 갱신계약<br>* 갱신 전 임대차계약 기간 및 금액 계약 기간: . . ~ . . 보증금: 원, 차임: 월 원</td></tr>
</table>
<table>
<tr><th>미납 국세·지방세</th><th>선순위 확정일자 현황</th><th rowspan="2">확정일자 부여란</th></tr>
<tr><td>■ 없음 (임대인 서명 또는 날인 ${esc(L.name)} ㊞)<br>□ 있음(중개대상물 확인·설명서 제2쪽 Ⅱ. 개업공인중개사 세부 확인사항 '⑨ 실제 권리관계 또는 공시되지 않은 물건의 권리사항'에 기재)</td>
<td>■ 해당 없음 (임대인 서명 또는 날인 ${esc(L.name)} ㊞)<br>□ 해당 있음(중개대상물 확인·설명서 제2쪽 Ⅱ.개업공인중개사 세부 확인사항 '⑨ 실제 권리관계 또는 공시되지 않은 물건의 권리사항'에 기재)</td></tr>
</table>
<h2>[계약내용]</h2>
<p><b>제1조(보증금과 차임 및 관리비)</b> 위 부동산의 임대차에 관하여 임대인과 임차인은 합의에 의하여 보증금과 차임 및 관리비를 아래와 같이 지불하기로 한다.</p>
<table>
<tr><th>보 증 금</th><td>금 ${hangulAmount(money.deposit)}원정(₩${won(money.deposit)})</td></tr>
<tr><th>계 약 금</th><td>금 ${hangulAmount(money.downPay)}원정(₩${won(money.downPay)})은 계약시에 지불하고 영수함. 영수자 ( ${esc(L.name)} 인)</td></tr>
<tr><th>중 도 금</th><td>금 원정(₩ )은 년 월 일에 지불하며</td></tr>
<tr><th>잔 금</th><td>금 ${hangulAmount(money.balance)}원정(₩${won(money.balance)})은 2027년 2월 26일에 지불한다</td></tr>
<tr><th>차임(월세)</th><td>금 ${hangulAmount(money.rent)}원정은 매월 25일에 지불한다(입금계좌: ${account.bank} ${account.number} 예금주 ${esc(account.holder)})</td></tr>
<tr><th>관 리 비</th><td>(정액인 경우) 금 ${hangulAmount(money.fee * 10000)}원정(₩${won(money.fee * 10000)})<br>(정액이 아닌 경우) 관리비의 항목 및 산정방식을 기재</td></tr>
</table>
<p><b>제2조(임대차기간)</b> 임대인은 임차주택을 임대차 목적대로 사용·수익할 수 있는 상태로 2027년 2월 27일까지 임차인에게 인도하고, 임대차기간은 인도일로부터 2029년 2월 26일까지로 한다.</p>
<p><b>제3조(입주 전 수리)</b> 임대인과 임차인은 임차주택의 수리가 필요한 시설물 및 비용부담에 관하여 다음과 같이 합의한다.</p>
<table>
<tr><th>수리 필요 시설</th><td>□ 없음 ■ 있음(수리할 내용: 욕실 수전 교체 )</td></tr>
<tr><th>수리 완료 시기</th><td>■ 잔금지급 기일인 2027년 2월 26일까지 □ 기타 ( )</td></tr>
<tr><th>약정한 수리 완료 시기까지 미 수리한 경우</th><td>■ 수리비를 임차인이 임대인에게 지급하여야 할 보증금 또는 차임에서 공제<br>□ 기타( )</td></tr>
</table>
<p><b>제4조(임차주택의 사용·관리·수선)</b> ① 임차인은 임대인의 동의 없이 임차주택의 구조변경 및 전대나 임차권 양도를 할 수 없으며, 임대차 목적인 주거 이외의 용도로 사용할 수 없다.</p>
<p>② 임대인은 계약 존속 중 임차주택을 사용·수익에 필요한 상태로 유지하여야 하고, 임차인은 임대인이 임차주택의 보존에 필요한 행위를 하는 때 이를 거절하지 못한다.</p>
<p>③ 임대인과 임차인은 계약 존속 중에 발생하는 임차주택의 수리 및 비용부담에 관하여 다음과 같이 합의한다. 다만, 합의되지 아니한 기타 수선비용에 관한 부담은 민법, 판례 기타 관습에 따른다.</p>
<table>
<tr><th>임대인부담</th><td>( 예컨대, 난방, 상·하수도, 전기시설 등 임차주택의 주요설비에 대한 노후·불량으로 인한 수선은 민법 제623조, 판례상 임대인이 부담하는 것으로 해석됨 )</td></tr>
<tr><th>임차인부담</th><td>( 예컨대, 임차인의 고의·과실에 기한 파손, 전구 등 통상의 간단한 수선, 소모품 교체 비용은 민법 제623조, 판례상 임차인이 부담하는 것으로 해석됨 )</td></tr>
</table>
<p>④ 임차인이 임대인의 부담에 속하는 수선비용을 지출한 때에는 임대인에게 그 상환을 청구할 수 있다.</p>
<div class="foot">- 1 / 5 -</div>
</div>

<div class="page">
<p><b>제5조(계약의 해제)</b> 임차인이 임대인에게 중도금(중도금이 없을 때는 잔금)을 지급하기 전까지, 임대인은 계약금의 배액을 상환하고, 임차인은 계약금을 포기하고 이 계약을 해제할 수 있다.</p>
<p><b>제6조(채무불이행과 손해배상)</b> 당사자 일방이 채무를 이행하지 아니하는 때에는 상대방은 상당한 기간을 정하여 그 이행을 최고하고 계약을 해제할 수 있으며, 그로 인한 손해배상을 청구할 수 있다. 다만, 채무자가 미리 이행하지 아니할 의사를 표시한 경우의 계약해제는 최고를 요하지 아니한다.</p>
<p><b>제7조(계약의 해지)</b> ① 임차인은 본인의 과실 없이 임차주택의 일부가 멸실 기타 사유로 인하여 임대차의 목적대로 사용할 수 없는 경우에는 계약을 해지할 수 있다.</p>
<p>② 임대인은 임차인이 2기의 차임액에 달하도록 연체하거나, 제4조 제1항을 위반한 경우 계약을 해지할 수 있다.</p>
<p><b>제8조(갱신요구와 거절)</b> ① 임차인은 임대차기간이 끝나기 6개월 전부터 2개월 전까지의 기간에 계약갱신을 요구할 수 있다. 다만, 임대인은 자신 또는 그 직계존속·직계비속의 실거주 등 주택임대차보호법 제6조의3 제1항 각 호의 사유가 있는 경우에 한하여 계약갱신의 요구를 거절할 수 있다. ※별지2) 계약갱신 거절통지서 양식 사용 가능</p>
<p>② 임대인이 주택임대차보호법 제6조의3 제1항 제8호에 따른 실거주를 사유로 갱신을 거절하였음에도 불구하고 갱신요구가 거절되지 아니하였더라면 갱신되었을 기간이 만료되기 전에 정당한 사유 없이 제3자에게 주택을 임대한 경우, 임대인은 갱신거절로 인하여 임차인이 입은 손해를 배상하여야 한다.</p>
<p>③ 제2항에 따른 손해배상액은 주택임대차보호법 제6조의3 제6항에 의한다.</p>
<p><b>제9조(계약의 종료)</b> 임대차계약이 종료된 경우에 임차인은 임차주택을 원래의 상태로 복구하여 임대인에게 반환하고, 이와 동시에 임대인은 보증금을 임차인에게 반환하여야 한다. 다만, 시설물의 노후화나 통상 생길 수 있는 파손 등은 임차인의 원상복구의무에 포함되지 아니한다.</p>
<p><b>제10조(비용의 정산)</b> ① 임차인은 계약종료 시 공과금과 관리비를 정산하여야 한다.</p>
<p>② 임차인은 이미 납부한 관리비 중 장기수선충당금을 임대인(소유자인 경우)에게 반환 청구할 수 있다. 다만, 관리사무소 등 관리주체가 장기수선충당금을 정산하는 경우에는 그 관리주체에게 청구할 수 있다.</p>
<p><b>제11조(분쟁의 해결)</b> 임대인과 임차인은 본 임대차계약과 관련한 분쟁이 발생하는 경우, 당사자 간의 협의 또는 주택임대차분쟁조정위원회의 조정을 통해 호혜적으로 해결하기 위해 노력한다.</p>
<p><b>제12조(중개보수 등)</b> 중개보수는 거래 가액의 0.4%인 ${won(int(10, 40) * 10000)}원(■ 부가가치세 포함 □ 불포함)으로 임대인과 임차인이 각각 부담한다. 다만, 개업공인중개사의 고의 또는 과실로 인하여 중개의뢰인간의 거래행위가 무효·취소 또는 해제된 경우에는 그러하지 아니하다.</p>
<p><b>제13조(중개대상물확인·설명서 교부)</b> 개업공인중개사는 중개대상물 확인·설명서를 작성하고 업무보증관계증서(공제증서등) 사본을 첨부하여 2027년 2월 10일 임대인과 임차인에게 각각 교부한다.</p>
<h2>[특약사항]</h2>
<div class="terms">
<p>• 주택을 인도받은 임차인은 2027년 2월 27일까지 주민등록(전입신고)과 주택임대차계약서상 확정일자를 받기로 하고, 임대인은 위 약정일자의 다음날까지 임차주택에 저당권 등 담보권을 설정할 수 없다.</p>
<p>• 임대인이 위 특약에 위반하여 임차주택에 저당권 등 담보권을 설정한 경우에는 임차인은 임대차계약을 해제 또는 해지할 수 있다. 이 경우 임대인은 임차인에게 위 특약 위반으로 인한 손해를 배상하여야 한다.</p>
<p>• 임대차계약을 체결한 임차인은 임대차계약 체결 시를 기준으로 임대인이 사전에 고지하지 않은 선순위 임대차 정보(주택임대차보호법 제3조의6 제3항)가 있거나 미납 또는 체납한 국세·지방세가 1,000,000원을 초과하는 것을 확인한 경우 임대차기간이 시작하는 날까지 제5조에도 불구하고 계약금 등의 명목으로 임대인에게 교부한 금전 기타 물건을 포기하지 않고 임대차계약을 해제할 수 있다.</p>
<p>• 주택 임대차 계약과 관련하여 분쟁이 있는 경우 임대인 또는 임차인은 법원에 소를 제기하기 전에 먼저 주택임대차분쟁조정위원회에 조정을 신청한다 ( ■ 동의 □ 미동의)</p>
<p>※ 주택임대차분쟁조정위원회 조정을 통할 경우 60일(최대 90일) 이내 신속하게 조정 결과를 받아볼 수 있습니다.</p>
<p>• 주택의 철거 또는 재건축에 관한 구체적 계획 ( ■ 없음 □ 있음 ※공사시기 : ※ 소요기간 : 개월)</p>
<p>• 상세주소가 없는 경우 임차인의 상세주소부여 신청에 대한 소유자 동의여부 ( □ 동의 □ 미동의)</p>
<p>※ 기타</p>
${terms.map((t, i) => `<p>${i + 1}. ${esc(t)}</p>`).join('\n')}
</div>
<p><b>본 계약을 증명하기 위하여 계약 당사자가 이의 없음을 확인하고 각각 서명·날인 후 임대인, 임차인, 개업공인중개사는 매 장마다 간인하여, 각각 1통씩 보관한다.</b> 2027년 2월 10일</p>
<div class="foot">- 2 / 5 -</div>
</div>

<div class="page">
<table>
<tr><th rowspan="3">임<br>대<br>인</th><th>주 소</th><td colspan="5">${landlordHome.full}</td><td rowspan="3">서명 또는<br>날인㊞</td></tr>
<tr><th>주민등록번호</th><td>${maskedId}</td><th>전 화</th><td>${phones.landlord}</td><th>성 명</th><td>${esc(L.name)}</td></tr>
<tr><th>대 리 인</th><td>주 소</td><th>주민등록번호</th><td></td><th>성 명</th><td></td></tr>
<tr><th rowspan="3">임<br>차<br>인</th><th>주 소</th><td colspan="5">${tenantAddr.full}</td><td rowspan="3">서명 또는<br>날인㊞</td></tr>
<tr><th>주민등록번호</th><td>${tenant.id}</td><th>전 화</th><td>${phones.tenant}</td><th>성 명</th><td>${esc(tenant.name)}</td></tr>
<tr><th>대 리 인</th><td>주 소</td><th>주민등록번호</th><td></td><th>성 명</th><td></td></tr>
</table>
<table>
<tr><th rowspan="5">개<br>업<br>공<br>인<br>중<br>개<br>사</th><th>사무소소재지</th><td colspan="2">${broker.addr.full}</td><th>사무소소재지</th><td colspan="2"></td></tr>
<tr><th>사무소명칭</th><td colspan="2">가상공인중개사사무소</td><th>사무소명칭</th><td colspan="2"></td></tr>
<tr><th>대 표</th><td>서명 및 날인</td><td>${esc(broker.rep)} ㊞</td><th>대 표</th><td>서명 및 날인</td><td>㊞</td></tr>
<tr><th>등 록 번 호</th><td>${broker.reg}</td><td>전화 ${broker.phone}</td><th>등 록 번 호</th><td></td><td>전화</td></tr>
<tr><th>소속공인중개사</th><td>서명 및 날인</td><td>${esc(broker.staff)} ㊞</td><th>소속공인중개사</th><td>서명 및 날인</td><td>㊞</td></tr>
</table>
<p class="fake">이 문서는 테스트용 가상 문서입니다. 실제 계약서가 아니며, 이름·번호·주소·계좌·전화는 모두 지어낸 값입니다.</p>
<div class="foot">- 3 / 5 -</div>
</div>

<div class="page">
<p>별지1)</p>
<h2>법의 보호를 받기 위한 중요사항! 반드시 확인하세요</h2>
<p><b>&lt; 계약 체결 시 꼭 확인하세요 &gt;</b></p>
<p><b>【대항력 및 우선변제권 확보】</b></p>
<p>① 임차인이 주택의 인도와 주민등록을 마친 때에는 그 다음날부터 제3자에게 임차권을 주장할 수 있고, 계약서에 확정일자까지 받으면 후순위권리자나 그 밖의 채권자에 우선하여 변제받을 수 있으며, 주택의 점유와 주민등록은 임대차 기간 중 계속 유지하고 있어야 합니다.</p>
<p>② 등기사항증명서, 미납국세·지방세, 다가구주택 확정일자 현황 등을 반드시 확인하여 선순위 권리자 및 금액을 확인하고 계약 체결여부를 결정하여야 보증금을 지킬 수 있습니다. 계약을 체결할 때 임대인은 납세증명서 및 확정일자 부여일, 차임 및 보증금 등 정보를 임차인에게 제시하여야 합니다.</p>
<p><b>【임대차 신고의무 및 확정일자 부여 의제】</b></p>
<p>① 수도권 전역, 광역시, 세종시 및 도(道)의 시(市) 지역에서 보증금 6천만원 또는 월차임 30만원을 초과하여 주택임대차 계약을 체결(금액의 변동이 있는 재계약·갱신계약 포함)한 경우, 임대인과 임차인은 계약체결일로부터 30일 이내에 시군구청에 해당 계약을 공동(계약서를 제출하는 경우 단독신고 가능)으로 신고하여야 합니다.</p>
<p><b>&lt; 계약기간 중 꼭 확인하세요 &gt;</b></p>
<p><b>【차임증액청구】</b> 계약기간 중이나 임차인의 계약갱신요구권 행사로 인한 갱신 시 차임·보증금을 증액하는 경우에는 기존 차임·보증금의 5%를 초과하여 증액하지 못하고, 계약체결 또는 약정한 차임 등의 증액이 있은 후 1년 이내에는 하지 못합니다.</p>
<p><b>【묵시적 갱신 등】</b> ① 임대인은 임대차기간이 끝나기 6개월부터 2개월 전까지, 임차인은 2개월 전까지 각 상대방에게 계약을 종료하겠다거나 조건을 변경하여 재계약을 하겠다는 취지의 통지를 하지 않으면 종전 임대차와 동일한 조건으로 자동 갱신됩니다.</p>
<p><b>&lt; 계약종료 시 꼭 확인하세요 &gt;</b></p>
<p><b>【보증금액 증액시 확정일자 날인】</b> 계약기간 중 보증금을 증액하거나, 재계약 또는 계약갱신 과정에서 보증금을 증액한 경우에는 증액된 보증금액에 대한 우선변제권을 확보하기 위하여 반드시 다시 확정일자를 받아야 합니다.</p>
<p>주택임대차 관련 분쟁은 전문가로 구성된 대한법률구조공단, 한국부동산원, 한국토지주택공사, 지방자치단체에 설치된 주택임대차분쟁조정위원회에서 신속하고 효율적으로 해결할 수 있습니다.</p>
<div class="foot">- 4 / 5 -</div>
</div>

<div class="page">
<p>별지2)</p>
<h1>계약갱신 거절통지서</h1>
<table>
<tr><th rowspan="3">임<br>대<br>인</th><th>성 명</th><td></td><th rowspan="3">임<br>차<br>인</th><th>성 명</th><td></td></tr>
<tr><th>주 소</th><td></td><th>주 소</th><td></td></tr>
<tr><th>연 락 처</th><td></td><th>연 락 처</th><td></td></tr>
<tr><th colspan="2">임차목적물 주소</th><td colspan="4"></td></tr>
<tr><th colspan="2">임대차계약 기간</th><td colspan="4"></td></tr>
</table>
<p>임대인(__________)은 임차인(__________)로부터 ____년 ____월 ____일 주택임대차계약의 갱신을 요구 받았으나, 아래와 같은 법률상 사유로 위 임차인에게 갱신요구를 거절한다는 의사를 통지합니다.</p>
<p><b>계약갱신거절 사유</b> (주택임대차보호법 제6조의3 제1항 각 호)</p>
<p>1. 임차인이 2기의 차임액에 해당하는 금액에 이르도록 차임을 연체한 사실이 있는 경우 □</p>
<p>8. 임대인 또는 임대인의 직계존비속이 목적 주택에 실제 거주하려는 경우 □ (실거주자 성명: , 임대인과의 관계 : □ 본인 □ 직계존속 □ 직계비속)</p>
<p>작성일자 : 년 월 일 임대인 : (서명 또는 날인)</p>
<div class="foot">- 5 / 5 -</div>
</div>
</body></html>`;
}

// ───────────────────────── 정답표 ─────────────────────────
function homeTruth(home, field) {
  return { type: 'ADDRESS', value: home.full, secret: [`${home.no}, ${home.unit}호`, home.bldg], field };
}
function registryTruth({ v, id }) {
  const { owner1, owner2, owner1Home, owner2Home, prop, ids } = v;
  const items = [
    { type: 'REGISTRY_ID', value: ids.uid, field: 'registry.uid' },
    { type: 'PERSON_NAME', value: owner1.name, field: 'registry.owner1' },
    { type: 'RESIDENT_ID', value: `${owner1.birth.ymd}-*******`, secret: owner1.birth.ymd, field: 'registry.owner1Id' },
    { type: 'REGISTRY_ID', value: ids.corp, field: 'registry.corpNo' },
    { type: 'ADDRESS', value: prop.full, secret: `${prop.lot} ${prop.bldg} ${prop.unitText}`, field: 'registry.propertyFull' },
    { type: 'ADDRESS', value: `서울특별시 ${prop.gu} ${prop.dong} ${prop.lot} ${prop.bldg}`, secret: [prop.lot, prop.bldg], field: 'registry.propertyLot' },
    { type: 'ADDRESS', value: `서울특별시 ${prop.gu} ${prop.road} ${prop.roadNo}`, secret: prop.road, field: 'registry.propertyRoad' },
    { type: 'ADDRESS', value: prop.unitText, field: 'registry.unit' },
    { type: 'ADDRESS', value: `서울특별시 ${prop.gu} ${prop.road} ${prop.roadNo}, ${prop.unit}호(${prop.dong})`, secret: `${prop.roadNo}, ${prop.unit}호(${prop.dong})`, field: 'registry.owner1OldHome' },
    homeTruth(owner1Home, 'registry.owner1Home'),
    { type: 'ADDRESS', value: '서울특별시 중구 가상대로 100(가상동)', secret: '가상대로 100', field: 'registry.bank' },
  ];
  if (owner2) {
    items.push({ type: 'PERSON_NAME', value: owner2.name, field: 'registry.owner2' });
    items.push({ type: 'RESIDENT_ID', value: `${owner2.birth.ymd}-*******`, secret: owner2.birth.ymd, field: 'registry.owner2Id' });
    if (owner2Home) items.push(homeTruth(owner2Home, 'registry.owner2Home'));
  }
  return { document: `${id}-registry`, file: `tests/eval/synthetic/pdf/${id}-registry.pdf`, documentType: 'REGISTRY', form: '합성 등기부 (가짜세트4 틀)', pii: dedupe(items) };
}
function leaseTruth({ v, id, scenario }) {
  const { landlord, landlordHome, holder, tenant, tenantAddr, broker, account, phones, ids, prop } = v;
  const A = scenario.family === 'A';
  const items = [
    { type: 'PERSON_NAME', value: landlord.name, field: 'lease.landlord' },
    { type: 'PERSON_NAME', value: tenant.name, field: 'lease.tenant' },
    { type: 'PERSON_NAME', value: broker.rep, field: 'lease.brokerRep' },
    { type: 'PERSON_NAME', value: broker.staff, field: 'lease.brokerStaff' },
    { type: 'PERSON_NAME', value: holder.name, field: 'lease.holder' },
    A
      ? { type: 'RESIDENT_ID', value: landlord.id, field: 'lease.landlordId' }
      : { type: 'RESIDENT_ID', value: `${landlord.birth.ymd}-${landlord.birth.g}******`, secret: landlord.birth.ymd, field: 'lease.landlordId' },
    { type: scenario.foreignTenant ? 'FOREIGNER_ID' : 'RESIDENT_ID', value: tenant.id, field: 'lease.tenantId' },
    { type: 'PHONE_NUMBER', value: phones.landlord, field: 'lease.landlordPhone' },
    { type: 'PHONE_NUMBER', value: phones.tenant, field: 'lease.tenantPhone' },
    { type: 'PHONE_NUMBER', value: broker.phone, field: 'lease.brokerPhone' },
    { type: 'REGISTRY_ID', value: broker.reg, field: 'lease.brokerReg' },
    { type: 'BANK_ACCOUNT', value: account.number, field: 'lease.account' },
    homeTruth(landlordHome, 'lease.landlordHome'),
    { type: 'ADDRESS', value: tenantAddr.full, secret: tenantAddr.secret, field: 'lease.tenantHome' },
    { type: 'ADDRESS', value: broker.addr.full, secret: broker.addr.secret, field: 'lease.brokerOffice' },
    { type: 'ADDRESS', value: prop.full, secret: `${prop.lot} ${prop.bldg} ${prop.unitText}`, field: 'lease.property' },
  ];
  if (A) items.push({ type: 'REGISTRY_ID', value: ids.rental, field: 'lease.rentalReg' });
  else items.push({ type: 'ADDRESS', value: prop.unitText, field: 'lease.unit' });
  return {
    document: `${id}-lease`,
    file: `tests/eval/synthetic/pdf/${id}-lease.pdf`,
    documentType: 'LEASE_CONTRACT',
    form: A ? '합성 계약서 A (민간임대 표준임대차계약서 + 특약 별지, 가짜세트4 틀)' : '합성 계약서 B (법무부 주택임대차표준계약서 모양)',
    pii: dedupe(items),
  };
}
const dedupe = (items) => {
  const seen = new Set();
  return items.filter((it) => {
    const k = `${it.type}|${it.value.replace(/\s+/g, '')}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

// ───────────────────────── 만들기 ─────────────────────────
const plain = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/\s+/g, '');
const OLD_LITERALS = ['전우치', '황진이', 'SATO YUKI', '김삿갓', '임꺽정', '790318', '820605', '030721', '010-8826-1490', '010-4570-2268', '02-0000-7319', '3333-07-2981546', '1104-2019-006271', '212-5', '가상스테이', '가상로17길', '2022-서울동대문-00415', '11230-2020-00187', '110111-0012345', '가상맨션'];

function buildDocs(pair) {
  const registry = registryHtml(pair);
  if (pair.scenario.family === 'A') return { registry, lease: [leaseAHtml(pair), leaseTermsHtml(pair)] };
  return { registry, lease: [leaseBHtml(pair)] };
}

/** 이름이 서류의 다른 글자(조항·주소 등)에 우연히 들어 있으면 정답 비교가 틀리므로 다시 뽑는다 */
function nameCollides(pair) {
  const v = pair.v;
  // 같은 사람(임대인 = 소유자, 예금주 = 임대인)은 한 번만 센다
  const people = [...new Set([v.owner1, v.owner2, v.landlord, v.holder, v.tenant].filter(Boolean))].map((p) => p.name);
  people.push(v.broker.rep, v.broker.staff);
  const blank = structuredClone(pair);
  for (const k of ['owner1', 'owner2', 'landlord', 'holder', 'tenant']) if (blank.v[k]) blank.v[k].name = '＃';
  blank.v.broker.rep = '＃';
  blank.v.broker.staff = '＃';
  blank.v.account.holder = '＃';
  const docs = buildDocs(blank);
  const text = plain([docs.registry, ...docs.lease].join(' '));
  const names = new Set(people.map((n) => n.replace(/\s+/g, '')));
  // 서로 다른 사람의 이름이 같거나, 한 이름이 다른 이름 안에 들어 있어도 다시 뽑는다
  const list = [...names];
  const nested = list.some((a) => list.some((b) => a !== b && b.includes(a)));
  return nested || list.some((n) => text.includes(n)) || names.size !== people.length;
}

mkdirSync(htmlDir, { recursive: true });
mkdirSync(pdfDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });

const pairs = [];
const jobs = []; // { out, parts: [html 파일 이름] }
let redraws = 0;
for (let i = 0; i < PAIRS; i++) {
  let pair = makePair(i);
  while (nameCollides(pair)) {
    redraws += 1;
    pair = makePair(i);
  }
  const docs = buildDocs(pair);
  const labelsA = perturbLabels(docs.lease[0], pair.scenario.family === 'A' ? LABELS_A : LABELS_B);
  docs.lease[0] = labelsA.html;
  pair.scenario.labelChanges = labelsA.labels;
  const all = [docs.registry, ...docs.lease].join('\n');
  for (const lit of OLD_LITERALS) if (all.includes(lit)) throw new Error(`${pair.id}: 틀의 옛 값이 남음 "${lit}"`);
  writeFileSync(join(htmlDir, `${pair.id}-registry.html`), docs.registry);
  docs.lease.forEach((h, k) => writeFileSync(join(htmlDir, `${pair.id}-lease-${k}.html`), h));
  jobs.push({ out: `${pair.id}-registry`, parts: [`${pair.id}-registry`] });
  jobs.push({ out: `${pair.id}-lease`, parts: docs.lease.map((_, k) => `${pair.id}-lease-${k}`) });
  pairs.push({ pair: pair.id, scenario: pair.scenario, expected: pair.expected, documents: [registryTruth({ ...pair, id: pair.id }), leaseTruth({ ...pair, id: pair.id })] });
}
writeFileSync(join(evidenceDir, 'truth.jsonl'), pairs.map((p) => JSON.stringify(p)).join('\n') + '\n');
console.log(`쌍 ${pairs.length}개 (A ${pairs.filter((p) => p.scenario.family === 'A').length}, B ${pairs.filter((p) => p.scenario.family === 'B').length}), 이름 다시 뽑기 ${redraws}번`);
if (htmlOnly) process.exit(0);

// ───────────────────────── PDF 찍기 (Edge CDP) ─────────────────────────
const port = 9336;
const profile = mkdtempSync(join(tmpdir(), 'synthetic-pdf-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = spawn(browserPath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let browserVersion = '';
try {
  let targets = [];
  for (let i = 0; i < 50 && targets.length === 0; i++) {
    try {
      targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page');
      browserVersion = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).Browser;
    } catch {
      await sleep(200);
    }
  }
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const waiting = new Map();
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && waiting.has(msg.id)) {
      waiting.get(msg.id)(msg);
      waiting.delete(msg.id);
    }
  });
  // 브라우저가 가끔 답을 안 해서 멈춘다 → 20초 기다리고 실패로 본다 (아래에서 다시 시도)
  const send = (method, params = {}) =>
    new Promise((r, reject) => {
      const n = ++id;
      const timer = setTimeout(() => {
        waiting.delete(n);
        reject(new Error(`${method} 응답 없음`));
      }, 20000);
      waiting.set(n, (msg) => {
        clearTimeout(timer);
        r(msg);
      });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const printDir = join(profile, 'printed');
  mkdirSync(printDir, { recursive: true });
  const { PDFDocument } = await import('pdf-lib');
  const hashes = {};
  let done = 0;
  for (const job of jobs) {
    for (const part of job.parts) {
      for (let attempt = 1; ; attempt++) {
        try {
          await send('Page.navigate', { url: pathToFileURL(join(htmlDir, `${part}.html`)).href });
          await sleep(250);
          await send('Runtime.evaluate', { expression: 'new Promise(r => document.readyState === "complete" ? r() : addEventListener("load", r)).then(() => document.fonts.ready).then(() => true)', awaitPromise: true });
          const pdf = await send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
          writeFileSync(join(printDir, `${part}.pdf`), Buffer.from(pdf.result.data, 'base64'));
          break;
        } catch (e) {
          if (attempt >= 3) throw e;
          console.log(`${part}: ${e.message} → 다시 시도 (${attempt})`);
        }
      }
    }
    // pdf-lib로 쪽을 이어 붙인다 (계약서 A는 본문 6쪽 + 특약 별지). 문서 정보는 넣지 않는다.
    const doc = await PDFDocument.create({ updateMetadata: false });
    for (const part of job.parts) {
      const src = await PDFDocument.load(readFileSync(join(printDir, `${part}.pdf`)), { updateMetadata: false });
      for (const page of await doc.copyPages(src, src.getPageIndices())) doc.addPage(page);
    }
    const bytes = await doc.save();
    writeFileSync(join(pdfDir, `${job.out}.pdf`), bytes);
    hashes[`${job.out}.pdf`] = { sha256: createHash('sha256').update(bytes).digest('hex'), pages: doc.getPageCount() };
    done += 1;
    if (done % 50 === 0) console.log(`PDF ${done}/${jobs.length}`);
  }
  ws.close();
  const git = (c) => {
    try {
      return execSync(c, { cwd: root }).toString().trim();
    } catch {
      return '(알 수 없음)';
    }
  };
  const manifest = {
    seed: SEED,
    pairs: PAIRS,
    createdAt: new Date().toISOString(),
    generatorCommit: git('git rev-parse --short HEAD'),
    evaluatedCodeCommit: '4c93118',
    srcChangedSince4c93118: git('git diff --stat 4c93118 -- src') || '(바뀐 것 없음)',
    node: process.version,
    browser: browserVersion,
    templates: ['scripts/sample-docs/eval/set4-registry.html', 'scripts/sample-docs/eval/set4-lease.html', 'scripts/sample-docs/eval/set4-lease-terms.html', 'scripts/make-synthetic-set.mjs (계약서 B)'],
    truthSha256: createHash('sha256').update(readFileSync(join(evidenceDir, 'truth.jsonl'))).digest('hex'),
    files: hashes,
  };
  writeFileSync(join(evidenceDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`PDF ${jobs.length}개 → ${pdfDir}`);
} finally {
  browser.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
}
