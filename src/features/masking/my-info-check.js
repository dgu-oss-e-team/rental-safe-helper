// @ts-check
/**
 * PART 4. "내 정보 확인": 사용자가 자기 이름·전화번호·등록번호를 입력하면, 가린 글에 그 값이 남아 있는지 찾는다.
 * (지도 교수님 제안, 11/30 상욱님 검토) 외국인은 한국어 원문에서 글자를 골라 가리기 어렵지만 자기 정보는 알고 있다.
 *
 * - 모양이 달라도 찾는다: "010-1234-5678" = "01012345678" = "010 1234 5678" = "+82 10-1234-5678",
 *   "홍길동" = "홍 길 동", "NGUYEN VAN A" = "nguyen van a" = "NGUYEN, VAN A"
 * - 찾는 곳: ④ 확인 화면의 가린 글 줄(previewLines, 마스킹 PDF와 같은 글)과 AI에 실제로 보내는 글(prepared.sentText)
 *   사기 점검은 등기부·인적사항 칸을 요약으로 보내서 두 글이 다르다. 가리기는 줄 위치가 있는 가린 글 줄로 한다.
 * - 너무 짧은 값은 막는다 (글자 2자 미만, 숫자만이면 6자리 미만): 흔한 글자를 통째로 가리지 않게
 * - 계산만 하고, 입력한 값은 저장·전송·콘솔 출력하지 않는다.
 */

/** 숫자 사이에 끼어도 되는 글자 (전화번호·등록번호를 다르게 적은 경우) */
const NUMBER_GAP = '[\\s.\\-]*';
/** 이름 글자 사이에 끼어도 되는 글자 (OCR이 한 글자씩 띄어 읽은 경우, "NGUYEN, VAN A"처럼 쉼표를 넣은 경우) */
const NAME_GAP = '[\\s,]*';
/** 숫자만으로 볼 때 최소 자릿수 / 이름으로 볼 때 최소 글자 수 */
const MIN_DIGITS = 6;
const MIN_LETTERS = 2;

/** @param {string} s */
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 입력한 값으로 찾을 정규식을 만든다. 너무 짧으면 실패.
 * @param {string} raw
 * @returns {{ ok: true, pattern: RegExp } | { ok: false, reason: 'EMPTY' | 'TOO_SHORT' }}
 */
export function myInfoPattern(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return { ok: false, reason: 'EMPTY' };
  const letters = text.replace(/[\d\s.\-()+*]/g, '');
  if (letters === '') {
    // 숫자 값 (전화번호·등록번호): 숫자만 이어서 비교하고, 앞뒤에 다른 숫자가 붙으면 다른 번호다
    const digits = text.replace(/\D/g, '');
    if (digits.length < MIN_DIGITS) return { ok: false, reason: 'TOO_SHORT' };
    // 국제 번호(+82 10-1234-5678)는 서류에 010-1234-5678로 적혀 있다. 둘 다 찾는다.
    // "+82"로 시작하거나 "8210…" 12자리일 때만 (1982년생 등록번호 "82…" 13자리와 헷갈리지 않게)
    // 국가번호 뒤에 0을 그대로 쓴 "+82 010-…"도 있어서, 앞의 0은 하나만 남긴다 (#404 리뷰)
    const local =
      /^\+\s*82/.test(text) || (digits.startsWith('8210') && digits.length === 12) ? `0${digits.slice(2).replace(/^0+/, '')}` : null;
    const spaced = (/** @type {string} */ d) => d.split('').join(NUMBER_GAP);
    // 입력한 모양, 국내 모양(010…), 국제 모양(8210…)을 모두 찾는다 (서류에 +82로 적힌 경우도 있어서)
    const forms = local ? [...new Set([digits, local, `82${local.slice(1)}`])] : [digits];
    const body = forms.length > 1 ? `(?:${forms.map(spaced).join('|')})` : spaced(digits);
    return { ok: true, pattern: new RegExp(`(?<!\\d)${body}(?!\\d)`, 'g') };
  }
  // 이름 등 글자 값: 띄어쓰기를 빼고 비교, 영문은 대소문자 무시
  // 띄어쓰기와 쉼표는 빼고 비교한다 (서류 쪽 띄어쓰기·쉼표는 NAME_GAP이 넘어간다)
  const compact = text.replace(/[\s,]+/g, '');
  if (compact.length < MIN_LETTERS) return { ok: false, reason: 'TOO_SHORT' };
  const body = [...compact].map(escape).join(NAME_GAP);
  // 영문 이름은 더 긴 낱말의 일부("KIM" ⊂ "KIMCHI")를 찾지 않게 앞뒤가 영문이 아니어야 한다
  const latin = /^[A-Za-z]/.test(compact) && /[A-Za-z]$/.test(compact);
  const source = latin ? `(?<![A-Za-z])${body}(?![A-Za-z])` : body;
  return { ok: true, pattern: new RegExp(source, 'gi') };
}

/**
 * @typedef {{ documentId: string, blockId: string, pageIndex: number, bbox: any, text: string }} PreviewLine
 * @typedef {{ line: PreviewLine, value: string }} MyInfoMatch  value: 그 줄에 실제로 적힌 글자 (가리기에 그대로 쓴다)
 */

/**
 * 입력한 값을 가린 글 줄과 AI에 보내는 글에서 찾는다.
 * @param {string} raw  사용자가 입력한 값 (저장하지 않는다)
 * @param {PreviewLine[]} previewLines  ④ 화면의 가린 글 줄 (마스킹 PDF와 같은 글)
 * @param {string[]} sentTexts  AI에 실제로 보내는 글 (prepared.sentText의 값들)
 * @returns {{ ok: false, reason: 'EMPTY' | 'TOO_SHORT' } | { ok: true, matches: MyInfoMatch[], inAiText: boolean }}
 */
export function findMyInfo(raw, previewLines, sentTexts) {
  const p = myInfoPattern(raw);
  if (!p.ok) return p;
  /** @type {MyInfoMatch[]} */
  const matches = [];
  for (const line of previewLines ?? []) {
    for (const m of String(line.text ?? '').matchAll(p.pattern)) {
      const value = m[0].trim();
      if (value !== '' && !matches.some((x) => x.line === line && x.value === value)) matches.push({ line, value });
    }
  }
  const inAiText = (sentTexts ?? []).some((t) => new RegExp(p.pattern.source, p.pattern.flags.replace('g', '')).test(String(t ?? '')));
  return { ok: true, matches, inAiText };
}

/**
 * @typedef {{ values: string[], findingIds: string[], result: 'ALIAS' | 'HIDDEN' | 'PARTIAL' | 'SHOWN', resultText: string | null }} HiddenRowLike
 */

/**
 * 입력한 값이 이미 가린 항목(④ 표의 줄)의 원래 글자와 같은지 찾는다.
 * 가린 글에서 못 찾은 이유가 "이미 가명·[REDACTED]로 바뀌어서"인지 알려 주려고 쓴다.
 * (가린 글에서 못 찾았다고만 하면 시연·사용자가 기능 실패로 읽는다)
 * @param {string} raw  사용자가 입력한 값 (저장하지 않는다)
 * @param {HiddenRowLike[]} rows  buildReviewRows() 결과
 * @returns {HiddenRowLike[]}  가린 상태(SHOWN이 아님)이면서 원래 글자가 입력한 값과 맞는 줄
 */
export function findAlreadyHidden(raw, rows) {
  const p = myInfoPattern(raw);
  if (!p.ok) return [];
  const test = new RegExp(p.pattern.source, p.pattern.flags.replace('g', ''));
  return (rows ?? []).filter((row) => row.result !== 'SHOWN' && (row.values ?? []).some((v) => test.test(String(v ?? ''))));
}
