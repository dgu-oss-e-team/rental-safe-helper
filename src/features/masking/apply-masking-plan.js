// @ts-check
/**
 * PART 4. 마스킹 계획을 서류 글에 적용하기
 *
 *   applyMaskingPlan(documents, plan, findings, personGroups, edits?) → Result<{ maskedText, legend, lineBlocks, omittedLineCount }>  (PART 3 프롬프트용)
 *
 * 사진 OCR이 깨뜨린 줄("eg, = - = _", "p= [= Oo")은 AI에 보내는 글에서 빈 줄로 바꾼다 (isUnreadableOcrLine).
 *   - 줄을 아예 빼지 않고 빈 줄로 두는 이유: 줄 수가 서류 줄 수(PART 2 linesOf)와 같아야
 *     계약서 인적사항 요약(buildContractPartySummary)이 줄 번호로 칸을 찾고, lineBlocks·쪽 표시도 어긋나지 않는다.
 *   - 탐지, 가린 PDF(그림), ③ 화면의 한국어 가린 원문은 그대로다. 보내기 전 검사는 바꾼 뒤의 글로 한다.
 *   - 서류마다 바꾼 줄 수를 omittedLineCount로 돌려준다 (프롬프트에 "읽을 수 없는 줄 N개"를 적을 때 쓴다)
 */

import { ok, fail, ERROR_CODE, MASKING_ACTION, PII_TYPE } from '../../shared/document-model.js';
import personLabels from '../../config/templates/person-labels.json';
import { maskAddsInBlock } from './user-edits.js';
import { REDACTED, unconfirmedAlias } from './create-masking-plan.js';

/** @typedef {import('../../shared/document-model.js').PiiFinding} PiiFinding */
/** @typedef {import('../../shared/document-model.js').MaskingPlan} MaskingPlan */
/** @typedef {import('../../shared/document-model.js').DocumentModel} DocumentModel */
/** @typedef {import('./index.js').PersonGroup} PersonGroup */

/** 범례 문장 (AI가 가명의 뜻을 알 수 있게) */
const ROLE_MEANING = {
  OWNER: 'owner on the register',
  LANDLORD: 'landlord on the contract',
  TENANT: 'tenant on the contract',
  ACCOUNT_HOLDER: 'holder of the payment account on the contract',
  PREVIOUS_OWNER: 'previous owner on the register',
};

/*
 * 고유식별번호 바로 앞의 이름 가리기 (실제 양식 서류 점검에서 발견)
 * 등기부 "공유자" 라벨 다음 줄의 "홍길동 800101-*******"처럼, 번호는 탐지됐는데 바로 앞 이름은 탐지되지 않으면
 * 가린 글에 "홍길동 [REDACTED]"처럼 이름만 남는다. 번호 모양이 없어서 보내기 전 검사로도 막을 수 없다.
 * 그래서 주민·외국인등록번호, 여권번호 바로 앞의 한글 2~4자 낱말은 이름으로 보고 같이 가린다.
 * - 역할 라벨(임대인·소유자·공유자·예금주·채무자 등), 이름 칸 이름(성명), 이름이 아닌 단어(notNames)는 빼고 (person-labels.json)
 * - 다른 탐지 결과에 들어 있는 글자(이미 가명·주소 등으로 바뀌는 글자)는 건드리지 않는다.
 * - PDF는 번호가 있는 줄 전체를 덮으므로(탐지 결과의 bbox = 줄의 bbox), 글에서만 가리면 된다.
 * - 멈추지 않고 가리는 이유: 이 검사에서 멈추면 ④ 확인 화면으로 갈 수 없어 사용자가 고칠 방법이 없다.
 */
const ID_TYPES = new Set([PII_TYPE.RESIDENT_ID, PII_TYPE.FOREIGNER_ID, PII_TYPE.PASSPORT_ID]);
/** 번호 앞에 와도 이름이 아닌 낱말 */
const NOT_NAME_BEFORE_ID = new Set([
  ...(personLabels.persons ?? []).flatMap((p) => p.labels),
  ...(personLabels.otherPersonLabels ?? []),
  ...(personLabels.nameFieldWords ?? []),
  ...(personLabels.notNames ?? []),
]);
/** 번호 바로 앞의 한글 2~4자 낱말 (앞에 한글이 더 붙어 있으면 낱말이 아님, "홍길동(800101-…)"처럼 괄호가 있어도) */
const WORD_BEFORE = /(?<![가-힣])([가-힣]{2,4})[\s,:(（]*$/;

/**
 * 줄에서 고유식별번호 바로 앞에 있는, 탐지되지 않은 이름을 찾는다.
 * @param {string} text  줄의 원래 글
 * @param {PiiFinding[]} blockFindings  이 줄의 탐지 결과
 * @returns {string[]}  가릴 낱말
 */
export function findNamesBeforeIds(text, blockFindings) {
  const names = [];
  for (const f of blockFindings) {
    if (!ID_TYPES.has(f.type)) continue;
    for (let at = text.indexOf(f.value); at !== -1; at = text.indexOf(f.value, at + 1)) {
      const word = WORD_BEFORE.exec(text.slice(0, at))?.[1];
      if (!word || NOT_NAME_BEFORE_ID.has(word)) continue;
      if (blockFindings.some((other) => other.value.includes(word))) continue;
      names.push(word);
    }
  }
  return names;
}

/** OCR 신뢰도가 이보다 낮은 줄만 깨진 줄인지 본다 (글자 PDF는 신뢰도가 null이라 해당 없음) */
const UNREADABLE_CONFIDENCE = 0.6;
/**
 * 하나라도 있으면 읽을 수 있는 줄로 보고 남긴다: 한글 두 글자, 숫자 두 자리, 가명·[REDACTED], 체크칸, 영문 낱말(3자 이상),
 * 줄 맨 앞의 특약·조항 번호("1.", "2)", "②", "제3조"). 번호는 AI가 "특약 2번"처럼 가리킬 때 쓴다 (#437 성연님 리뷰)
 */
const READABLE_SIGNS = [
  /[가-힣]{2}/,
  /\d{2}/,
  /\[[A-Za-z]+_[A-Za-z0-9]+\??\]/,
  /\[REDACTED\]/,
  /[□■☐☑☒✓✔√]|\[\s*[√✓vVxX]?\s*\]/,
  /[A-Za-z]{3,}/,
  /^\s*(?:\d{1,2}\s*[.)]|[①-⑳]|제\s*\d{1,3}\s*조)/,
];

/**
 * 사진 OCR이 깨뜨려 읽을 수 없는 줄인지 (AI에 보내는 글에서 빈 줄로 바꾼다)
 * 신뢰도가 0.6 미만이고, 한글 두 글자·숫자 두 자리·가명·[REDACTED]·체크칸·영문 낱말이 하나도 없는 줄.
 * 가린 뒤의 줄로 판단한다 (가명·[REDACTED]가 들어간 줄은 남는다). 빈 줄은 세지 않는다.
 * @param {string} line  가린 뒤의 한 줄
 * @param {number | null | undefined} confidence  그 block의 OCR 신뢰도 (글자 PDF는 null)
 */
export function isUnreadableOcrLine(line, confidence) {
  // NaN·Infinity 같은 이상한 값도 신뢰도가 없는 것으로 보고 빼지 않는다 (#437 성연님 리뷰)
  if (!Number.isFinite(confidence) || /** @type {number} */ (confidence) >= UNREADABLE_CONFIDENCE) return false;
  if (line.trim() === '') return false;
  return !READABLE_SIGNS.some((re) => re.test(line));
}

/**
 * 마스킹 계획을 문서 텍스트에 적용하고, 가명 범례를 만든다.
 * @param {DocumentModel[]} documents
 * @param {MaskingPlan} plan
 * @param {PiiFinding[]} findings
 * @param {PersonGroup[]} personGroups
 * @param {import('./user-edits.js').MaskingEdits} [edits]  사용자가 더 가린 글자(add)도 가린다
 */
export function applyMaskingPlan(documents, plan, findings, personGroups, edits) {
  if (!Array.isArray(documents) || !plan?.items) {
    return fail(ERROR_CODE.INVALID_INPUT, 'Documents or masking plan are missing.');
  }
  const findingById = new Map(findings.map((f) => [f.id, f]));

  /** @type {Record<string, string>} */
  const maskedText = {};
  /** @type {Record<string, string[]>} 서류마다 가린 글 줄 순서대로의 blockId (보내기 전 검사가 멈춘 곳을 알려 줄 때 씀) */
  const lineBlocks = {};
  /** @type {Record<string, number>} 서류마다 깨진 줄로 보고 빈 줄로 바꾼 수 */
  const omittedLineCount = {};
  for (const doc of documents) {
    const lines = [];
    const blockIds = [];
    let omitted = 0;
    for (const page of doc.pages) {
      for (const block of page.blocks) {
        let text = block.text;
        const blockFindings = findings.filter((f) => f.blockId === block.blockId && f.documentId === doc.documentId);
        // 번호 바로 앞의 탐지되지 않은 이름을 먼저 가린다 (위 설명)
        for (const name of findNamesBeforeIds(text, blockFindings)) text = text.split(name).join(REDACTED);
        for (const item of plan.items) {
          const f = findingById.get(item.findingId);
          if (!f || f.blockId !== block.blockId || f.documentId !== doc.documentId) continue;
          if (item.action === MASKING_ACTION.KEEP) continue;
          text = text.split(f.value).join(item.replacement ?? REDACTED);
        }
        text = maskAddsInBlock(text, doc.documentId, block.blockId, edits);
        // 사진 OCR이 깨뜨린 줄은 빈 줄로 (위 설명: 줄 수는 그대로 둔다)
        text = text
          .split('\n')
          .map((line) => {
            if (!isUnreadableOcrLine(line, block.confidence)) return line;
            omitted += 1;
            return '';
          })
          .join('\n');
        lines.push(text);
        for (let i = 0; i < text.split('\n').length; i += 1) blockIds.push(block.blockId);
      }
    }
    maskedText[doc.documentId] = lines.join('\n');
    lineBlocks[doc.documentId] = blockIds;
    omittedLineCount[doc.documentId] = omitted;
  }

  /** @type {Record<string, string>} */
  const legend = {};
  const usedAliases = new Set(plan.items.map((i) => i.replacement));

  for (const group of personGroups) {
    const meaning = group.roles.map((r) => ROLE_MEANING[/** @type {keyof typeof ROLE_MEANING} */ (r)] ?? r).join(', ');
    if (usedAliases.has(group.alias)) legend[group.alias] = meaning;
    // 이름만 같은 사람 (역할 없는 이름, create-masking-plan.js): 같은 사람인지 확인하지 않았다고 적는다
    const unconfirmed = unconfirmedAlias(group.alias);
    if (usedAliases.has(unconfirmed)) {
      legend[unconfirmed] = `same name as ${group.alias} (${meaning}), not confirmed to be the same person`;
    }
  }

  return ok({ maskedText, legend, lineBlocks, omittedLineCount });
}
