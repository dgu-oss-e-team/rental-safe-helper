// @ts-check
/**
 * PART 4. 외부로 보내기 전 검사 (masking-validator)
 *
 *   validateMaskedText(maskedText, findings, plan, edits?, options?) → Result<{ checked: number }> (+ 실패하면 where: 걸린 줄들)
 *   가려야 하는 원본 값이 가린 글에 남아 있으면 실패한다. 실패 메시지에는 실제 값을 넣지 않는다.
 *   OCR이 숫자를 비슷한 글자로 잘못 읽은 번호("75O315-1")가 남아 있어도 실패한다. (안전망, 아래 findLookalikeNumber)
 */

import { ok, fail, ERROR_CODE, MASKING_ACTION, PII_TYPE } from '../../shared/document-model.js';
import { validAdds, isNonRemovable } from './user-edits.js';
import personLabels from '../../config/templates/person-labels.json';

/** @typedef {import('../../shared/document-model.js').PiiFinding} PiiFinding */
/** @typedef {import('../../shared/document-model.js').MaskingPlan} MaskingPlan */

/*
 * OCR 오독 안전망 (#97에서 발견, PART 2는 #108에서 탐지하도록 고침)
 * 스캔 서류에서 OCR이 0을 O로, 1을 l로 읽으면 PART 2 탐지가 놓칠 수 있다. 탐지 결과에 없는 값은 위 검사도 못 찾는다.
 * 그래서 보내기 직전, 가린 글에서 비슷한 글자를 숫자로 바꿔 봤을 때 주민·외국인등록번호, 전화번호, 계좌번호 모양이
 * 남아 있으면 멈춘다. PART 2가 놓쳐도 마지막에 막아 주는 그물이다.
 * - 비슷한 글자가 실제로 섞인 번호만 본다. (정상 숫자는 위 검사와 PART 2 탐지가 맡는다)
 * - 번호의 숫자 자리 중 진짜 숫자가 절반 이상일 때만 본다. (영어 단어 오탐 방지)
 * - 날짜(2026-08-03)는 숫자가 8개라 계좌번호(10~16개)로 보지 않는다. 등기 고유번호(4-4-6) 모양은 뺀다.
 * - 계좌번호는 앞 20글자·뒤 10글자 안에 계좌·은행·입금 같은 말이 있을 때만 본다. (PART 2 findBankAccounts와 같은 기준)
 *   표 테두리(|2026-08-03|), 중개사무소 등록번호, 사업자등록번호 같은 숫자 덩어리에서 멈추지 않게 한다.
 */
/** OCR이 숫자 대신 자주 읽는 글자 → 숫자 */
const LOOKALIKE_DIGITS = { O: '0', o: '0', l: '1', I: '1', '|': '1' };
const LOOKALIKE_CHARS = /[OolI|]/g;
/** 숫자로 바꾼 글에서 찾는 번호 모양 */
const NUMBER_SHAPES = [
  // 주민·외국인등록번호: 6자리 + 구분 기호 + 뒷자리 7자리 (뒷자리는 *로 가려져 있어도 됨)
  /(?<!\d)\d{6}\s?[-./]?\s?[1-8*][\d*]{6}(?![\d*])/g,
  // 전화번호: 휴대폰·지역번호·070·050X + 3~4자리 + 4자리
  /(?<!\d)(?:01[016-9]|02|0[3-6]\d|070|050\d)[-.\s)]{0,3}\d{3,4}[-.\s]{0,3}\d{4}(?!\d)/g,
  // 계좌번호: 하이픈·공백으로 나뉜 숫자 덩어리 (숫자 10~16개인지는 아래에서 확인)
  /(?<!\d)\d{2,7}(?:[-\s]\d{2,7}){1,4}(?!\d)/g,
];
/** 등기 고유번호 모양 (개인정보가 아니라 남겨도 되는 번호) */
const REGISTRY_ID_SHAPE = /^\d{4}-\d{4}-\d{6}$/;
/** 계좌번호 근처에 있는 말 (PART 2 pii-patterns.js의 BANK_KEYWORD_REGEX와 같은 목록) */
const BANK_KEYWORD =
  /계좌|은행|예금주|입금|뱅크|농협|수협|우체국|새마을금고|신협|카뱅|토스|IBK|account|bank/i;
const BANK_KEYWORD_BEFORE = 20; // 번호 앞 20글자
const BANK_KEYWORD_AFTER = 10; // 번호 뒤 10글자

/**
 * 가린 글 한 줄에서 비슷한 글자가 섞인 번호를 찾는다. 없으면 null.
 * 글자 수를 그대로 두고 바꾸므로, 찾은 위치로 원래 글자를 다시 볼 수 있다.
 * @param {string} line
 * @returns {string | null}  찾은 번호의 원래 글자 (검사용, 메시지에는 넣지 않음)
 */
export function findLookalikeNumber(line) {
  const digits = line.replace(LOOKALIKE_CHARS, (ch) => LOOKALIKE_DIGITS[/** @type {keyof typeof LOOKALIKE_DIGITS} */ (ch)]);
  if (digits === line) return null;
  for (const shape of NUMBER_SHAPES) {
    for (const m of digits.matchAll(shape)) {
      const original = line.slice(m.index, m.index + m[0].length);
      const lookalikes = (original.match(LOOKALIKE_CHARS) ?? []).length;
      if (lookalikes === 0) continue;
      const real = (original.match(/\d/g) ?? []).length;
      if (real / (real + lookalikes) < 0.5) continue;
      if (shape === NUMBER_SHAPES[2]) {
        const count = m[0].replace(/\D/g, '').length;
        if (count < 10 || count > 16 || REGISTRY_ID_SHAPE.test(m[0])) continue;
        const end = m.index + m[0].length;
        const near =
          line.slice(Math.max(0, m.index - BANK_KEYWORD_BEFORE), m.index) + ' ' + line.slice(end, end + BANK_KEYWORD_AFTER);
        if (!BANK_KEYWORD.test(near)) continue;
      }
      return original;
    }
  }
  return null;
}

/*
 * 이중 안전장치 (실제 양식 서류 점검에서 발견)
 * 위 검사는 탐지한 값(findings)이 남았는지만 본다. PART 2가 못 찾은 번호는 그대로 지나간다.
 * 예: 입력칸이 겹쳐 두 번호가 띄어쓰기 없이 붙어 읽힌 경우 "900101-1234567800202-2345678", "010-1111-2222010-3333-4444"
 * 그래서 탐지 목록과 상관없이, 가린 글(일부러 남긴 자리는 뺌)에 아래 모양이 남아 있으면 멈춘다.
 * - 주민·외국인등록번호: 6자리-뒷자리 7자리 (뒷자리 *도 포함). 앞뒤에 숫자가 붙어 있어도 찾는다.
 *   뒷자리를 *로 가린 모양은 별표가 1개 이상이면 개수가 틀려도 찾는다 ("760423-******", 사진 OCR). 생년월일이 남기 때문이다.
 *   PART 2 주민번호 탐지(#270)와 같은 기준이다.
 *   숫자만 7자리가 아닌 경우("123456-1234")는 계좌번호 등과 헷갈려 찾지 않는다.
 *   뒷자리 별표가 엉뚱한 글자로 읽힌 "760423-#xwssnr", 뒷자리를 못 읽은 "760423-"도 찾는다. 생년월일 모양 6자리(월 01~12, 일 01~31)
 *   + 하이픈(–·— 포함) + 띄어쓰기 없는 뒷자리 0~12글자이고, 뒷자리가 숫자·하이픈만은 아닐 때. (PART 2 #291과 같은 기준)
 *   뒷자리 첫 글자가 한글이면 찾지 않는다 ("180314-등기", PART 2 #297과 같은 기준).
 * - 휴대폰 번호: 01X-XXXX-XXXX. 뒤에 숫자가 붙어 있어도 찾는다.
 * - 계좌번호: 계좌·은행·입금 같은 말 근처의 숫자 덩어리 10~16자리만 (오탐이 많아서, 위 OCR 안전망과 같은 기준)
 * 이름이 탐지되지 않았어도 바로 뒤의 주민번호 모양에서 멈추므로 "이름 + 주민번호" 줄도 함께 막힌다.
 * - 집 주소: 도로 이름·동 + 번지 다음에 "○○호"까지 이어지는 모양 ("서물특별시 중구 가상로 30, 2층 204호(가상동)")
 *   사진(OCR)이 "서울"을 "서물"로 읽어 주소 탐지가 놓치면 호수까지 그대로 나가서다. 시·구까지만 남긴 주소, "제702호"만 있는 줄은 멈추지 않는다.
 */
/** 탐지 목록과 상관없이 남아 있으면 안 되는 번호 모양 */
const LEFTOVER_SHAPES = [
  /\d{6}\s?-\s?(?:[1-8*][\d*]{6}|[1-8]?\*+)/g, // 주민·외국인등록번호 (별표 개수가 틀려도)
  // 주민·외국인등록번호 뒷자리가 엉뚱한 글자로 읽힘 ("760423-#xwssnr", "760423-"), PART 2 MASKED_ID_GARBAGE_REGEX와 같은 모양
  /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\s?[-–—](?:(?=[^\s가-힣])(?=[^\s]*[^\d\s-])[^\s]{1,12}|(?=\s|$))/g,
  /(?<!\d)01[016-9][-.\s]?\d{3,4}[-.\s]?\d{4}/g, // 휴대폰 번호
  NUMBER_SHAPES[2], // 계좌번호 (아래에서 숫자 수와 근처 단어를 확인)
  // 집 주소: "가상로 30, 2층 204호", "가상동 123-4 101동 1001호" (번지 뒤 20자 안에 ○○호)
  /[가-힣0-9]+(?:로|길|동|리|가)\s?\d+(?:-\d+)?(?![\d-])[^\n]{0,20}?\d+\s?호/g,
];

/**
 * 가린 글 한 줄에서 남아 있으면 안 되는 번호 모양을 찾는다. 없으면 null.
 * @param {string} line
 * @returns {string | null}  찾은 글자 (검사용, 메시지에는 넣지 않음)
 */
export function findLeftoverNumber(line) {
  for (const shape of LEFTOVER_SHAPES) {
    for (const m of line.matchAll(shape)) {
      if (shape === NUMBER_SHAPES[2]) {
        const count = m[0].replace(/\D/g, '').length;
        if (count < 10 || count > 16 || REGISTRY_ID_SHAPE.test(m[0])) continue;
        const end = m.index + m[0].length;
        const near =
          line.slice(Math.max(0, m.index - BANK_KEYWORD_BEFORE), m.index) + ' ' + line.slice(end, end + BANK_KEYWORD_AFTER);
        if (!BANK_KEYWORD.test(near)) continue;
      }
      return m[0];
    }
  }
  return null;
}

/**
 * 값의 앞뒤가 같은 숫자의 일부인지. 숫자이거나, 쉼표·하이픈 너머에 숫자가 이어지면("740,000", "1-740") 같은 숫자로 본다.
 * "246-8, 가상아파트"처럼 쉼표 뒤에 숫자가 없으면 나열이라 경계로 본다.
 * @param {string} text
 * @param {number} at  값 바로 바깥 글자의 위치
 * @param {-1 | 1} step  앞쪽이면 -1, 뒤쪽이면 1
 */
function joinsNumber(text, at, step) {
  const c = text[at] ?? '';
  if (/[0-9]/.test(c)) return true;
  return (c === ',' || c === '-') && /[0-9]/.test(text[at + step] ?? '');
}

/**
 * text 안에서 words 각각이 나오는 모든 자리를 [시작, 끝] 목록으로 돌려준다.
 * @param {string} text
 * @param {string[]} words
 * @returns {[number, number][]}
 */
function findSpans(text, words) {
  /** @type {[number, number][]} */
  const spans = [];
  for (const word of words) {
    if (!word) continue;
    const startsWithDigit = /^\d/.test(word);
    const endsWithDigit = /\d$/.test(word);
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
      const end = at + word.length;
      // 숫자 경계: "740"을 "제1740호", "금740,000,000원", "246-89" 안에서 찾지 않는다 (#204)
      if (startsWithDigit && joinsNumber(text, at - 1, -1)) continue;
      if (endsWithDigit && joinsNumber(text, end, 1)) continue;
      spans.push([at, end]);
    }
  }
  return spans;
}

/**
 * 숫자(와 하이픈)만 있는 짧은 주소 조각인지. 6자리 이상은 숫자만 비교로 모든 서류에서 계속 찾는다.
 * @param {PiiFinding} f
 */
function isShortNumberPiece(f) {
  return f.type === PII_TYPE.ADDRESS && /^\d[\d-]*$/.test(f.value) && f.value.replace(/-/g, '').length < 6;
}

/** 사진 서류에서 바로 옆에 이름이 오는 역할 낱말 (person-labels.json + 줄여 읽힌 "개업공인", 등기부 "채무자" 등) */
const ROLE_WORDS = [
  ...new Set([
    ...(personLabels.persons ?? []).flatMap((p) => p.labels),
    ...(personLabels.otherPersonLabels ?? []),
    '개업공인',
    '중개사',
    '대표자',
  ]),
].sort((a, b) => b.length - a.length);
/** 역할 낱말 뒤에 와도 이름이 아닌 낱말 (PART 2 notNames, 이름 칸 낱말, 역할 낱말) */
const NOT_NAME_AFTER_ROLE = new Set([
  ...(personLabels.notNames ?? []),
  ...(personLabels.nameFieldWords ?? []),
  ...(personLabels.addressStopWords ?? []),
  ...ROLE_WORDS,
  // 계약서에서 역할 낱말 뒤에 자주 오는 낱말
  '전입', '전입신고', '전세', '확정일자', '주민센터', '명도', '원상복구', '정보', '사항', '신청', '상호', '사업자',
  '부담', '명의', '소유', '사정', '전원', '우선', '동의', '본인', '지정', '변경', '전부', '일부', '모두', '각각', '공동',
  '서명란', '주소지', '가족', '주소', '지위', '신탁',
]);
/** 흔한 성씨 (이름 모양인지 볼 때 첫 글자). "임차인 간에"의 "간에" 같은 문장 낱말이 이름으로 보이지 않게 한다. */
const SURNAMES = new Set(
  '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구나민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편용예경봉사부가복태목형피두감음빈동온호범좌갈'.split(''),
);
const TWO_LETTER_SURNAMES = ['남궁', '황보', '제갈', '선우', '독고', '사공', '서문'];
/** @param {string} word */
const looksLikeName = (word) => SURNAMES.has(word[0]) || TWO_LETTER_SURNAMES.some((x) => word.startsWith(x));
/** 조사로 끝나는 낱말 ("부담으로", "소유의") → 문장 낱말 (PART 2 nameParticles) */
const ENDS_WITH_PARTICLE = new RegExp(`(?:${(personLabels.nameParticles ?? []).join('|')})$`);
/** 이름 뒤에 오면 회사 이름으로 보는 낱말 ("임대인 가상리츠 주식회사") */
const COMPANY_AFTER = /^\s*(?:주식회사|유한회사|회사|법인|㈜|\(주\))/;
/** 역할 낱말 + (띄어쓰기·세로줄·쌍점) + 한글 2~4자 낱말. OCR이 표 칸 선을 "|", "⎸"로 읽는다. */
const ROLE_NEXT_WORD = new RegExp(`(?:${ROLE_WORDS.join('|')})[\\s|⎸│:：·]+([가-힣]{2,4})(?![가-힣])`, 'g');
/** "203호(가상동)"처럼 호수 바로 뒤에 동 이름 괄호. "제24호서식", "제1호"는 앞에 "제"가 붙거나 괄호가 없어서 빠진다. */
const UNIT_WITH_DONG = /(?<![제\d])\d{1,4}\s?호\s?\(\s?[가-힣]/;
/**
 * 사진 OCR이 한 글자씩 띄어 읽은 주소 ("서 울 특별시 동대문구 가 상 로17길 9", "서 물 특 별시 중구 가 상 동 2 가 47-12").
 * 띄어쓰기를 모두 뺀 줄에서 시·도("…특별시", "…광역시", "○○도") + 시·군·구 + 도로·동 이름 + 번지 숫자가 이어지면 집 주소로 본다.
 * 시·구까지만 남긴 주소("서울특별시 중구")는 뒤에 도로·동과 숫자가 없어서 빠진다.
 */
const SPACED_ADDRESS = new RegExp(
  '(?:특별시|광역시|특별자치시|특별자치도|별시|(?:경기|강원|충청북|충청남|충북|충남|전라북|전라남|전북|전남|경상북|경상남|경북|경남|제주)도?)' +
    '[가-힣]{1,5}?(?:시|군|구)[가-힣]{1,8}?(?:로|길|동|가|리)\\d',
);
/**
 * 시·도 이름이 깨지거나 빠진 주소 조각 (#337, #335 리뷰 후속, 상욱님 사진 평가 세트).
 * OCR이 "서울특별시"를 "특변시"로 읽거나 시·도를 아예 놓치면 SPACED_ADDRESS가 못 잡는다. 띄어쓰기를 모두 뺀 줄에서 본다.
 * - 구·군 + 도로·동·리 이름 + 번지 숫자 ("중구 가상동2가 47-12", "동대문구 가상로17길 9", "양평군 가상리 12")
 * - 동·리·도로 이름 + 하이픈 지번 ("가상동2가 47-1", "가상리 123-4", "가상로 63-5")
 * 시·구까지만 남긴 주소("서울특별시 중구")는 뒤에 도로·동과 숫자가 없어서 빠진다.
 * 앞이 숫자인 "101동"은 이름이 아니어서 빠진다 (이름 자리에 한글이 와야 한다).
 */
/*
 * 특약 문장이 걸리지 않게 (#339 리뷰, 상욱님):
 * - 숫자 뒤에 기간·횟수·금액 단위가 오면 주소가 아니다 ("요구사항대로 1개월", "계좌로 2-3일")
 * - 하이픈이 두 번인 날짜·전화 모양은 지번이 아니다 ("인도일로 2026-12-01")
 */
const NOT_LOT_UNIT = '(?:개월|일|년|회|차|주|시간|시|분|초|원|만|천|억|번째|명|세|배|%|퍼센트)';
const PARTIAL_ADDRESS = new RegExp(
  `[가-힣]{1,4}(?:구|군)[가-힣]{1,8}?(?:로|길|동|가|리)\\d+(?!\\d|-\\d+-|-?\\d*${NOT_LOT_UNIT})` +
    `|[가-힣]{1,6}(?:동(?:\\d{1,2}가)?|리|로(?:\\d{1,4}번?길)?|길)\\d{1,5}-\\d{1,5}(?![\\d-]|${NOT_LOT_UNIT})`,
);

/**
 * 사진(OCR) 서류에서만 보는 남은 개인정보 모양 (PART 2가 OCR 오독으로 놓친 것, 상욱님 가짜세트4 사진 점검)
 * - 역할 낱말 바로 옆에 가려지지 않은 이름 모양 ("개업공인 ⎸ 김삿갓 ⎸ GLEE]")
 * - 동 이름 괄호가 붙은 호수 ("203호(가상동)", OCR이 502를 505로 읽어 원래 값과 비교로도 안 잡힘)
 * - 한 글자씩 띄어 읽은 집 주소 ("서 울 특별시 동대문구 가 상 로17길 9", 탐지가 놓침)
 * - 시·도 이름이 깨지거나 빠진 주소 조각 ("중구 가상동2가 47-12", "ee = EL 0 가상동2가 47-1")
 * 글자 PDF에서는 보지 않는다. 서식 문구가 많아 잘못 멈추기 쉽고, 글자 PDF는 PART 2 탐지가 정확하다.
 * @param {string} line  일부러 남긴 자리(가명 등)를 뺀 줄
 * @returns {'NAME' | 'UNIT' | 'ADDRESS' | null}
 */
export function findPhotoLeftover(line) {
  for (const m of line.matchAll(ROLE_NEXT_WORD)) {
    if (NOT_NAME_AFTER_ROLE.has(m[1]) || !looksLikeName(m[1])) continue;
    const rest = line.slice((m.index ?? 0) + m[0].length);
    if (COMPANY_AFTER.test(rest)) continue;
    // 서식의 이름 칸은 이름 뒤에 줄 끝, 칸 선("|"), "(서명", 번호가 온다. 뒤에 한글 낱말이 이어지면 문장이다.
    // ("수리비는 임차인 부담으로 한다", "임차인 우선 변제", #310 리뷰)
    if (/^\s*[가-힣]/.test(rest)) continue;
    // 조사로 끝나는 낱말은 문장 낱말이다. 단, 이름 칸 모양(뒤에 칸 선·"(")이면 "김지은"처럼 조사 글자로 끝나는 이름일 수 있어 본다.
    // 줄 끝이면 "이·가"로 끝나도 이름으로 본다 ("임차인 왕리웨이", 외국인 이름은 "이"로 끝나는 경우가 많다, #310 리뷰)
    // 단, 끝 글자를 뗀 낱말이 제외 목록에 있으면("동의가", "부담이") 문장 낱말이다 (#328 리뷰)
    const lineEndName = rest.trim() === '' && /[이가]$/.test(m[1]) && !NOT_NAME_AFTER_ROLE.has(m[1].slice(0, -1));
    if (ENDS_WITH_PARTICLE.test(m[1]) && !lineEndName && !/^\s*[|⎸│(（]/.test(rest)) continue;
    return 'NAME';
  }
  if (UNIT_WITH_DONG.test(line)) return 'UNIT';
  const joined = line.replace(/\s+/g, '');
  return SPACED_ADDRESS.test(joined) || PARTIAL_ADDRESS.test(joined) ? 'ADDRESS' : null;
}

/** 칸 이름 하나: 역할 낱말 또는 "성명"·"성명(법인명)" */
const CELL_LABEL = `(?:${[...ROLE_WORDS, ...(personLabels.nameFieldWords ?? [])].join('|')})(?:\\s*[(（]\\s*법\\s*인\\s*명\\s*[)）])?`;
/** 칸 이름으로 끝나는 글 ("소속공인중개사", "대표자 성명", "| 성명(법인명) :"). 같은 높이 옆 칸(bbox)에 쓴다. */
const LABEL_AT_END = new RegExp(`(?<![가-힣])${CELL_LABEL}[\\s|ㅣ⎸│:：]*$`);
/**
 * 줄 전체가 짧은 칸 이름뿐인 글 ("임대인", "소속공인중개사", "대표자 성명", "성명 :"). 바로 윗줄 이웃에 쓴다.
 * 윗줄은 문장 중간에서 바뀐 줄일 수 있어서("관리비 및 수리비는 임차인" / "부담한다") 칸 이름으로 끝나기만 해서는 안 된다. (#440 리뷰)
 */
const LABEL_LINE = new RegExp(`^[\\s|ㅣ⎸│:：]*(?:${CELL_LABEL}[\\s|ㅣ⎸│:：]*){1,3}$`);
const SIGNATURE_NOTE_RE = '[(（]\\s*서\\s*명\\s*(?:또\\s*는|및)\\s*(?:날\\s*)?인\\s*[)）]';
/** 서명란 표시로 시작하는 글: "(서명 및 인)", "| (서명 또는 날인)". 같은 높이 옆 칸(bbox)에 쓴다. */
const SIGNATURE_AT_START = new RegExp(`^[\\s|ㅣ⎸│]*${SIGNATURE_NOTE_RE}`);
/** 줄 전체가 서명란 표시뿐인 글 ("(서명 및 인)", "(서명 또는 인) ㊞"). 바로 아랫줄 이웃에 쓴다. */
const SIGNATURE_LINE = new RegExp(`^[\\s|ㅣ⎸│]*${SIGNATURE_NOTE_RE}[\\s|ㅣ⎸│㊞인]*$`);
/**
 * 동사·형용사 어미로 끝나는 낱말 ("부담한다", "지급한다", "하기로", "됩니다")은 이름이 아니다. (#440 리뷰)
 * "김정한"처럼 "한"으로 끝나는 이름이 있어서 두 글자 이상 어미만 본다.
 */
const VERB_ENDING = /(?:한다|된다|있다|없다|했다|였다|합니다|됩니다|하기로|하여|해야|하고|하며|되며|되어)$/;

/**
 * 사진 서류: 이름 한 단어만 남은 줄이 칸 이름 옆에 있는지 (#439 후속)
 * 흐린 사진에서 OCR이 "소속공인중개사" / "백소윤" / "(서명 및 인)"을 세 블록으로 나눠 읽으면 그 줄에는 역할 낱말이 없어서
 * findPhotoLeftover가 못 본다. 이웃 칸 글(같은 높이의 왼쪽·오른쪽 블록, 또는 바로 윗줄·아랫줄)을 같이 본다.
 * - 줄 전체가 성씨로 시작하는 한글 2~4자 낱말 하나 (앞뒤 표 칸 선·쌍점은 허용)
 * - 같은 높이 옆 칸(left·right): 왼쪽 칸이 칸 이름으로 끝나거나, 오른쪽 칸이 서명란 표시로 시작한다
 * - 바로 윗줄·아랫줄(above·below): 윗줄 전체가 칸 이름이거나, 아랫줄 전체가 서명란 표시다 (문장 중간에서 바뀐 줄을 거르려고, #440 리뷰)
 * - 칸 이름 낱말·제외 낱말("성명", "주소", "부담"), 조사를 뗀 나머지가 제외 낱말인 것("부담이"),
 *   동사 어미로 끝나는 낱말("부담한다", "하기로")은 이름이 아니다
 * @param {string} line  일부러 남긴 자리(가명 등)를 뺀 줄
 * @param {{ left?: string[], right?: string[], above?: string[], below?: string[] }} neighbors
 *   left·right: 같은 높이 왼쪽·오른쪽 칸 글, above·below: 같은 서류의 바로 윗줄·아랫줄
 * @returns {boolean}
 */
export function findLoneNameBesideLabel(line, neighbors) {
  const word = line.replace(/^[\s|ㅣ⎸│:：]+|[\s|ㅣ⎸│:：]+$/g, '');
  if (!/^[가-힣]{2,4}$/.test(word) || !looksLikeName(word) || NOT_NAME_AFTER_ROLE.has(word) || VERB_ENDING.test(word)) return false;
  const particle = ENDS_WITH_PARTICLE.exec(word);
  if (particle && NOT_NAME_AFTER_ROLE.has(word.slice(0, particle.index))) return false;
  /** @param {string[] | undefined} list @param {RegExp} re */
  const any = (list, re) => (list ?? []).some((t) => re.test(t ?? ''));
  return (
    any(neighbors.left, LABEL_AT_END) ||
    any(neighbors.right, SIGNATURE_AT_START) ||
    any(neighbors.above, LABEL_LINE) ||
    any(neighbors.below, SIGNATURE_LINE)
  );
}

/**
 * 외부로 보내기 전에, 가려야 하는 원본 값이 남아 있지 않은지 검사한다.
 * @param {Record<string, string>} maskedText
 * @param {PiiFinding[]} findings
 * @param {MaskingPlan} plan
 * @param {import('./user-edits.js').MaskingEdits} [edits]  사용자가 더 가린 글자(add)도 검사한다
 * @param {{ photoDocumentIds?: Iterable<string>, lineBlocks?: Record<string, string[]>,
 *   blockNeighbors?: Record<string, Record<string, { left: string, right: string }>> }} [options]
 *   photoDocumentIds: 사진(OCR) 서류 id. 이 서류에서는 findPhotoLeftover, findLoneNameBesideLabel도 본다.
 *   lineBlocks: 서류마다 가린 글 줄 순서대로의 blockId (applyMaskingPlan 결과). 멈춘 곳 위치(where)에 blockId를 넣는다.
 *   blockNeighbors: 사진 서류마다 blockId → 같은 높이 바로 왼쪽·오른쪽 블록의 원문 글 (shared/block-rows.js).
 *     칸 이름인지 판단할 때만 쓰고 메시지·where에는 넣지 않는다. 없으면 바로 윗줄·아랫줄만 본다.
 * @returns {import('../../shared/document-model.js').Result<{ checked: number }> & { where?: { documentId: string, blockId?: string, lineIndex: number }[] }}
 *   실패하면 where에 걸린 줄을 전부 준다 (값은 넣지 않음, PART 5 #316).
 */
export function validateMaskedText(maskedText, findings, plan, edits, options) {
  const all = Object.values(maskedText).join('\n');
  // 서류마다 all 안에서 차지하는 자리 [시작, 끝]
  /** @type {Map<string, [number, number]>} */
  const docRange = new Map();
  let offset = 0;
  for (const [documentId, text] of Object.entries(maskedText)) {
    docRange.set(documentId, [offset, offset + text.length]);
    offset += text.length + 1;
  }
  // 일부러 남긴 글자(가명, 줄인 주소)가 있는 자리. 원래 값이 이 자리 "안에서만" 보이면 새어 나간 게 아니다.
  // 예: 두 줄 주소 조각 "서울특별시"는 줄인 주소 "서울특별시 중구" 안에 들어 있다.
  // 사용자가 해제한(KEEP) 값도 일부러 보이는 글자다. 같은 글자의 다른 항목(예: 동명이인)이 이 자리 때문에 걸리지 않게 한다.
  const findingById = new Map(findings.map((f) => [f.id, f]));
  const allowedTexts = plan.items.flatMap((i) => {
    if (i.action === MASKING_ACTION.REPLACE && i.replacement) return [String(i.replacement)];
    if (i.action === MASKING_ACTION.KEEP) {
      // 풀 수 없는 값(주민번호 모양인 등기 번호 등)은 KEEP으로 들어와도 일부러 남긴 자리로 보지 않는다 (#192)
      const f = findingById.get(i.findingId);
      return f && !isNonRemovable(f) ? [f.value] : [];
    }
    return [];
  });
  const allowedSpans = findSpans(all, allowedTexts);
  // 하이픈·공백을 뺀 숫자열로도 비교한다 (줄 단위로 비교해 다른 줄의 숫자가 이어 붙지 않게 함)
  // 이때 일부러 남긴 자리(allowedSpans)의 글자는 빼고 본다. 글자 비교와 같은 기준이다.
  // 예: 쪽마다 머리글에 같은 주소가 있을 때 하나를 보여 주면(KEEP), 그 주소의 숫자 때문에 다른 쪽 머리글이 새는 것으로 보지 않게 한다.
  // 뺀 자리는 줄바꿈으로 바꿔서 양옆 숫자가 이어 붙지 않게 한다.
  const outside = all.split(''); // 글자 하나씩 (allowedSpans의 위치와 같은 기준)
  for (const [a, b] of allowedSpans) outside.fill('\n', a, b);
  const outsideLines = outside.join('').split('\n');
  const digitLines = outsideLines.map((line) => line.replace(/[^0-9]/g, ''));

  // 멈춘 곳의 위치 (PART 5 #316이 그 줄을 보여 주고 더 가리게 한다). 값은 넣지 않는다.
  // all 안의 글자 위치 → (서류, 그 서류의 몇 번째 줄, 그 줄의 blockId)
  /** @type {{ start: number, documentId: string, line: number }[]} */
  const lineStarts = [];
  for (const [documentId, text] of Object.entries(maskedText)) {
    let start = docRange.get(documentId)?.[0] ?? 0;
    text.split('\n').forEach((lineText, line) => {
      lineStarts.push({ start, documentId, line });
      start += lineText.length + 1;
    });
  }
  /** @param {number} pos */
  const locate = (pos) => {
    let hit = lineStarts[0];
    for (const l of lineStarts) {
      if (l.start > pos) break;
      hit = l;
    }
    const blockId = options?.lineBlocks?.[hit.documentId]?.[hit.line];
    return { documentId: hit.documentId, blockId, lineIndex: hit.line };
  };
  // outsideLines의 k번째 줄이 all에서 시작하는 위치 (뺀 자리를 줄바꿈으로 바꿨어도 글자 수는 같다)
  /** @type {number[]} */
  const outsideStarts = [];
  outsideLines.reduce((pos, line) => (outsideStarts.push(pos), pos + line.length + 1), 0);

  /** @type {{ message: string, at: number[] }[]} 걸린 검사마다 메시지와 위치 (all 안의 글자 위치) */
  const problems = [];
  /** @param {string} message @param {number[]} at */
  const report = (message, at) => {
    if (at.length > 0) problems.push({ message, at });
  };

  const actionById = new Map(plan.items.map((i) => [i.findingId, i.action]));
  let checked = 0;
  /** @type {number[]} */
  const leakedAt = [];
  let leakedType = '';
  for (const f of findings) {
    const action = actionById.get(f.id);
    if (action === MASKING_ACTION.KEEP) continue;
    checked += 1;
    const digitsOnly = f.value.replace(/[^0-9]/g, '');
    // 숫자만 있는 짧은 주소 조각("15", "246-8")은 그 조각이 나온 서류 안에서만 찾는다 (#221)
    // 등기부 건물번호 "15"가 계약서 "제15조"와 부딪히지 않게. 같은 서류에 혼자 남으면 그대로 멈춘다.
    const range = isShortNumberPiece(f) ? docRange.get(f.documentId) : undefined;
    const spans = findSpans(all, [f.value]).filter(([a, b]) => !range || (range[0] <= a && b <= range[1]));
    const at = [
      ...spans.filter(([a, b]) => !allowedSpans.some(([x, y]) => x <= a && b <= y)).map(([a]) => a),
      ...(digitsOnly.length >= 6 ? digitLines.flatMap((line, k) => (line.includes(digitsOnly) ? [outsideStarts[k]] : [])) : []),
    ];
    if (at.length > 0 && !leakedType) leakedType = f.type;
    leakedAt.push(...at);
  }
  // 메시지에 실제 값을 넣지 않는다
  report(`Masking check failed: a ${leakedType} value is still visible.`, leakedAt);
  // OCR이 잘못 읽은 번호가 남아 있으면 안 된다 (탐지 결과에 없어도)
  report(
    'Masking check failed: a number that may be misread (for example O instead of 0) is still visible.',
    all.split('\n').flatMap((line, i) => (findLookalikeNumber(line) !== null ? [lineStarts[i].start] : [])),
  );
  // 탐지 목록과 상관없이 번호 모양이 남아 있으면 안 된다 (이중 안전장치, 일부러 남긴 자리는 뺌)
  report(
    'Masking check failed: a number that looks like personal information is still visible.',
    outsideLines.flatMap((line, k) => (findLeftoverNumber(line) !== null ? [outsideStarts[k]] : [])),
  );
  // 사진(OCR) 서류: 역할 낱말 옆 이름, 동 이름이 붙은 호수가 남아 있으면 안 된다 (탐지가 OCR 오독으로 놓친 것)
  const photoIds = new Set(options?.photoDocumentIds ?? []);
  /** @type {Record<'NAME' | 'UNIT' | 'ADDRESS', number[]>} */
  const photoAt = { NAME: [], UNIT: [], ADDRESS: [] };
  /** @type {number[]} 칸 이름 옆에 이름 한 단어만 남은 줄 */
  const loneNameAt = [];
  outsideLines.forEach((line, k) => {
    const here = locate(outsideStarts[k]);
    if (!photoIds.has(here.documentId)) return;
    const kind = findPhotoLeftover(line);
    if (kind) photoAt[kind].push(outsideStarts[k]);
    // 같은 서류 안의 바로 윗줄·아랫줄, 그리고 같은 높이 이웃 칸(블록 순서가 섞여도)
    const [docStart, docEnd] = docRange.get(here.documentId) ?? [0, 0];
    const sameDoc = (/** @type {number} */ j) =>
      j >= 0 && j < outsideLines.length && docStart <= outsideStarts[j] && outsideStarts[j] <= docEnd ? [outsideLines[j]] : [];
    const row = here.blockId ? options?.blockNeighbors?.[here.documentId]?.[here.blockId] : undefined;
    const neighbors = {
      above: sameDoc(k - 1),
      below: sameDoc(k + 1),
      left: row ? [row.left] : [],
      right: row ? [row.right] : [],
    };
    if (findLoneNameBesideLabel(line, neighbors)) loneNameAt.push(outsideStarts[k]);
  });
  report('Masking check failed: a name next to a role word may still be visible in a photo document.', photoAt.NAME);
  report('Masking check failed: a name alone in a table cell may still be visible in a photo document.', loneNameAt);
  report('Masking check failed: a unit number of an address may still be visible in a photo document.', photoAt.UNIT);
  report('Masking check failed: an address may still be visible in a photo document.', photoAt.ADDRESS);
  // 사용자가 더 가린 글자도 남아 있으면 안 된다
  /** @type {number[]} */
  const addAt = [];
  for (const a of validAdds(edits)) {
    // 직접 그린 상자와 겹친 줄(wholeBlock)은 그 줄 전체를 가린 것이다. 같은 글자가 다른 줄에 있어도
    // ("(서명 또는 인)"이 임대인·임차인 줄에 다 있음) 그 줄은 가리라고 한 곳이 아니라서 검사하지 않는다
    if (a.wholeBlock === true) continue;
    checked += 1;
    for (const [x0, x1] of findSpans(all, [a.value])) {
      if (!allowedSpans.some(([x, y]) => x <= x0 && x1 <= y)) addAt.push(x0);
    }
  }
  report('Masking check failed: a user-selected value is still visible.', addAt);

  if (problems.length > 0) {
    // 메시지는 처음 걸린 검사, 위치는 걸린 곳 전부 (한 줄은 한 번만). 한꺼번에 가릴 수 있게.
    const seen = new Set();
    const where = problems
      .flatMap((p) => p.at)
      .map(locate)
      .filter((w) => {
        const key = `${w.documentId}\u0000${w.lineIndex}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    return { ...fail(ERROR_CODE.INVALID_INPUT, problems[0].message), where };
  }
  return ok({ checked });
}
