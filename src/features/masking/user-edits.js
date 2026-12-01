// @ts-check
/**
 * PART 4. 사용자 수정(edits) 규칙 적용 (docs/INTERFACES.md 8번 "사용자 수정")
 *
 * edits = { remove: [findingId...], add: [{ id, documentId, blockId, value, pageIndex?, bbox? }] }
 *   remove: 사용자가 "안 가려도 돼요" 한 것 → KEEP
 *   add:    사용자가 더 가린 글자 → 항상 REDACT
 *
 * 규칙
 *   1) 해제할 수 없는 종류(주민·외국인등록번호, 여권번호, 전화번호, 계좌번호)는 remove를 무시한다.
 *      주민번호 모양(6-7자리)인 등기 번호(REGISTRY_ID, 법인등록번호)도 해제할 수 없다. (isNonRemovable)
 *   2) 두 줄 주소는 같은 groupId 조각 전체를 함께 해제한다.
 *   3) 이름은 같은 사람(personGroup) 전체를 함께 해제한다. (한 곳만 풀면 가명이 누구인지 드러남)
 *
 * edits에는 원본 글자(value)가 들어 있으므로 로그·오류 메시지에 넣지 않는다.
 */

import { MASKING_ACTION, PII_TYPE, isValidBBox } from '../../shared/document-model.js';

/** @typedef {import('../../shared/document-model.js').PiiFinding} PiiFinding */
/** @typedef {{ personId: string, alias: string, roles: string[], findingIds: string[], status: string }} PersonGroup */
/** @typedef {{ x: number, y: number, width: number, height: number }} BBox */
/**
 * 사용자가 더 가린 것.
 * - 글자 가리기("Hide selected text", 내 정보 확인): value = 가린 글자, bbox = 그 줄
 * - 직접 그린 상자(③ 페이지 그림에 네모 그리기): boxId가 있다. 한 상자는 여러 add로 저장된다.
 *     · 그림만 덮는 add: value '' (글자 없음), blockId '' → PDF 상자만
 *     · 상자와 겹친 줄마다 add: value = 그 줄 원래 글자, wholeBlock: true → 프롬프트에서 그 줄 전체를 가림, PDF는 그린 상자
 *   OCR이 못 읽은 글자(그림에만 있음)도 덮고, 읽었지만 개인정보로 못 알아본 글자도 프롬프트에 남지 않게 한다.
 * @typedef {{ id: string, documentId: string, blockId: string, value: string, pageIndex: number, bbox: BBox, boxId?: string, wholeBlock?: boolean }} AddEdit
 */
/** @typedef {{ remove?: string[], add?: AddEdit[] }} MaskingEdits */

const REDACTED = '[REDACTED]';

/** 사용자가 해제할 수 없는 개인정보 종류 */
export const NON_REMOVABLE_TYPES = new Set([
  PII_TYPE.RESIDENT_ID,
  PII_TYPE.FOREIGNER_ID,
  PII_TYPE.PASSPORT_ID,
  PII_TYPE.PHONE_NUMBER,
  PII_TYPE.BANK_ACCOUNT,
]);

/** 주민번호 모양 (6자리-7자리, 뒷자리는 *로 가려져 있을 수 있음. 구분 기호는 PART 2처럼 - . / 공백이거나 없어도) */
const RESIDENT_ID_SHAPE = /^\d{6}\s?[-./]?\s?[\d*]{7}$/;

/**
 * 사용자가 해제할 수 없는 탐지 결과인지.
 * 법인등록번호(110111-…)는 REGISTRY_ID로 잡히는데(PART 2, #192), 주민번호와 모양이 같다.
 * 회사 이름 판단이 틀려 진짜 주민번호가 REGISTRY_ID로 잡혔을 때 사용자가 풀면, 보내기 전 검사도
 * 사용자가 일부러 보이게 한 자리로 보고 넘어가서 그대로 나간다. 그래서 이 모양은 풀 수 없게 한다.
 * @param {PiiFinding} f
 */
export function isNonRemovable(f) {
  if (NON_REMOVABLE_TYPES.has(f.type)) return true;
  return f.type === PII_TYPE.REGISTRY_ID && RESIDENT_ID_SHAPE.test(f.value);
}

/**
 * remove 목록에 규칙 1~3을 적용해, 실제로 해제(KEEP)할 findingId 모음을 만든다.
 * @param {PiiFinding[]} findings
 * @param {PersonGroup[]} personGroups
 * @param {MaskingEdits | undefined} edits
 * @returns {Set<string>}
 */
export function resolveRemovals(findings, personGroups, edits) {
  const keep = new Set();
  const byId = new Map(findings.map((f) => [f.id, f]));

  for (const id of edits?.remove ?? []) {
    const f = byId.get(id);
    if (!f) continue; // 없는 id는 무시
    if (isNonRemovable(f)) continue; // 규칙 1

    if (f.type === PII_TYPE.ADDRESS && f.groupId) {
      // 규칙 2: 같은 groupId 조각 전체
      for (const g of findings) if (g.groupId === f.groupId) keep.add(g.id);
    } else if (f.type === PII_TYPE.PERSON_NAME) {
      // 규칙 3: 같은 사람 전체
      const person = personGroups.find((p) => p.findingIds.includes(f.id));
      for (const pid of person ? person.findingIds : [f.id]) keep.add(pid);
    } else {
      keep.add(f.id);
    }
  }
  return keep;
}

/**
 * PDF 위치(pageIndex, bbox)가 없거나 잘못된 add가 있는지 확인한다.
 * 이런 항목을 빼 버리면 AI 글에서는 가려지는데 PDF에서는 안 가려지므로, 호출하는 쪽에서 실패로 돌려준다.
 * @param {MaskingEdits | undefined} edits
 */
export function hasInvalidAddPosition(edits) {
  return [...validAdds(edits), ...boxOnlyAdds(edits)].some(
    (a) => !Number.isInteger(a.pageIndex) || a.pageIndex < 0 || !isValidBBox(a.bbox),
  );
}

/**
 * 직접 그린 상자 중 그림만 덮는 add (글자 없음). 글자 가리기·검사에서는 쓰지 않고 PDF 상자로만 쓴다.
 * @param {MaskingEdits | undefined} edits
 * @returns {AddEdit[]}
 */
export function boxOnlyAdds(edits) {
  return (edits?.add ?? []).filter((a) => a && typeof a.boxId === 'string' && a.boxId !== '' && (a.value ?? '') === '');
}

/**
 * add 목록 → 마스킹 계획 항목 (항상 REDACT). 직접 그린 상자도 넣는다.
 * 먼저 hasInvalidAddPosition()으로 위치를 확인한 뒤 부른다.
 * @param {MaskingEdits | undefined} edits
 */
export function addEditsToItems(edits) {
  return [...validAdds(edits), ...boxOnlyAdds(edits)].map((a) => ({
    findingId: a.id,
    action: MASKING_ACTION.REDACT,
    replacement: REDACTED,
    documentId: a.documentId,
    pageIndex: a.pageIndex,
    bbox: { ...a.bbox },
  }));
}

/**
 * block 글자에서 사용자가 더 가린 글자를 가린다.
 * @param {string} text
 * @param {string} documentId
 * @param {string} blockId
 * @param {MaskingEdits | undefined} edits
 */
export function maskAddsInBlock(text, documentId, blockId, edits) {
  let out = text;
  for (const a of validAdds(edits)) {
    if (a.documentId !== documentId || a.blockId !== blockId) continue;
    // 직접 그린 상자와 겹친 줄: 개인정보를 먼저 가린 뒤라 원래 글자와 안 맞을 수 있어서 줄 전체를 가린다.
    // 블록이 여러 줄이면 줄 수는 지킨다 (계약서 인적사항 요약이 줄 번호로 범위를 맞추므로, #428 정연님 리뷰)
    if (a.wholeBlock === true) return out.split('\n').map(() => REDACTED).join('\n');
    out = out.split(a.value).join(REDACTED);
  }
  return out;
}

/**
 * 값이 있는 add만 고른다. (빈 글자는 가릴 것이 없음)
 * @param {MaskingEdits | undefined} edits
 * @returns {AddEdit[]}
 */
export function validAdds(edits) {
  return (edits?.add ?? []).filter((a) => a && typeof a.value === 'string' && a.value.trim() !== '');
}
