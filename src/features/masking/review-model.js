// @ts-check
/**
 * PART 4. 확인 화면(masking-review-ui)에 보여 줄 목록 만들기 (화면 없이 계산만 함)
 *
 * 화면은 "해제 단위"마다 한 줄을 보여 준다.
 *   - 이름: 같은 사람(personGroup)의 이름 전체가 한 줄 (한 곳만 풀면 가명이 누구인지 드러남)
 *     역할 없는 이름도 그 사람과 같은 가명("?" 없음)으로 바뀌면 그 줄에 넣는다.
 *   - 두 줄 주소: 같은 groupId 조각 전체가 한 줄
 *   - 나머지: 종류·원본 글자·처리 방식이 모두 같으면 한 줄 ("N places"로 보여 줌. 같은 주소가 서류마다 나와도 한 줄)
 * 줄마다 "AI에게 보여 주기" 체크를 켜고 끄면 edits.remove를 새로 만든다. (docs/INTERFACES.md 8번)
 * 
 * 미리보기에서 글자를 골라 "더 가리기"를 하면 edits.add에 넣는다. (addSelection / removeAdd)
 *   value는 미리보기(가린 글)에서 고른 글자, pageIndex·bbox는 그 글자가 있는 block 위치 (INTERFACES.md 8번)
 *   같은 글자가 다른 줄에도 있으면 그 줄들도 같이 가린다. (한 곳만 가리면 다른 줄에서 AI에게 그대로 감)
 *   취소(removeAdd)도 같은 글자를 전부 함께 되돌린다.
 */

import { MASKING_ACTION, PII_TYPE } from '../../shared/document-model.js';
import { isNonRemovable } from './user-edits.js';
// 글자 조각 위치(spans)로 개인정보 부분만 덮는 상자 (PART 2 공개 함수, PR #252)
import { maskBoxFor } from '../document-analysis/index.js';

/** @typedef {import('../../shared/document-model.js').PiiFinding} PiiFinding */
/** @typedef {import('../../shared/document-model.js').MaskingPlan} MaskingPlan */
/** @typedef {import('./user-edits.js').MaskingEdits} MaskingEdits */
/** @typedef {{ personId: string, alias: string, roles: string[], findingIds: string[], status: string }} PersonGroup */
/**
 * 미리보기의 한 줄 (block 하나)
 * @typedef {{ documentId: string, blockId: string, pageIndex: number, bbox: { x: number, y: number, width: number, height: number }, text?: string,
 *   block?: { text?: string, bbox?: any, spans?: any[] } }} PreviewLine
 *   block: 원래 block (글자와 글자 조각 위치). 있으면 PDF에서 가린 글자 부분만 덮는다 (없으면 줄 전체)
 */

/**
 * 확인 화면의 한 줄
 * @typedef {Object} ReviewRow
 * @property {string} key            줄 구분용 (같은 사람이면 personId, 두 줄 주소면 groupId, 아니면 findingId)
 * @property {string} type           개인정보 종류 (PII_TYPE)
 * @property {string[]} findingIds   이 줄을 해제하면 같이 풀리는 탐지 결과
 * @property {string[]} values       원본 글자 (화면에만 보여 줌, AI로 보내지 않음)
 * @property {string[]} documentIds  나온 서류
 * @property {'ALIAS' | 'HIDDEN' | 'PARTIAL' | 'SHOWN'} result  AI에게 어떻게 보이는지
 * @property {string | null} resultText  가명이나 줄인 주소 (ALIAS·PARTIAL일 때)
 * @property {boolean} locked        해제할 수 없는 종류인지
 * @property {boolean} shown         지금 해제되어(가리지 않고) 있는지
 */

/**
 * 탐지 결과와 마스킹 계획으로 확인 화면 목록을 만든다.
 * @param {{ findings: PiiFinding[], personGroups: PersonGroup[], plan: MaskingPlan }} input
 * @returns {ReviewRow[]}
 */
export function buildReviewRows({ findings, personGroups, plan }) {
  const itemById = new Map(plan.items.map((i) => [i.findingId, i]));
  const personByFinding = new Map();
  for (const p of personGroups) for (const id of p.findingIds) personByFinding.set(id, p);

  const personByAlias = new Map(personGroups.map((p) => [p.alias, p]));

  /** @type {Map<string, PiiFinding[]>} 줄 key → 그 줄의 탐지 결과 (나온 순서대로) */
  const units = new Map();
  for (const f of findings) {
    const item = itemById.get(f.id);
    // 역할 없는 이름이 그 사람과 같은 가명으로 바뀌었으면 그 사람의 줄로 (같은 서류에 나온 같은 이름, create-masking-plan.js)
    const person =
      personByFinding.get(f.id) ??
      (item?.action === MASKING_ACTION.REPLACE ? personByAlias.get(item.replacement) : undefined);
    let key = `same:${f.type}:${item?.action}:${item?.replacement}:${f.value}`;
    if (f.type === PII_TYPE.PERSON_NAME && person) key = `person:${person.personId}`;
    else if (f.type === PII_TYPE.ADDRESS && f.groupId) key = `address:${f.groupId}`;
    if (!units.has(key)) units.set(key, []);
    units.get(key)?.push(f);
  }

  return [...units.entries()].map(([key, list]) => {
    const items = list.map((f) => itemById.get(f.id));
    const shown = items.every((i) => i?.action === MASKING_ACTION.KEEP);
    const replaced = items.find((i) => i?.action === MASKING_ACTION.REPLACE);
    const type = list[0].type;

    /** @type {ReviewRow['result']} */
    let result = 'HIDDEN';
    if (shown) result = 'SHOWN';
    else if (replaced) result = type === PII_TYPE.PERSON_NAME ? 'ALIAS' : 'PARTIAL';

    return {
      key,
      type,
      findingIds: list.map((f) => f.id),
      values: [...new Set(list.map((f) => f.value))],
      documentIds: [...new Set(list.map((f) => f.documentId))],
      result,
      resultText: replaced?.replacement ?? null,
      locked: list.some(isNonRemovable),
      shown,
    };
  });
}

/**
 * 한 줄의 "AI에게 보여 주기"를 켜거나 끈 새 edits를 만든다. (원래 edits는 바꾸지 않음)
 * 해제할 수 없는 줄이면 그대로 돌려준다.
 * @param {MaskingEdits | undefined} edits
 * @param {ReviewRow} row
 * @param {boolean} show  true = 가리지 않기(해제), false = 다시 가리기
 * @returns {{ remove: string[], add: any[] }}
 */
export function setRowShown(edits, row, show) {
  const remove = new Set(edits?.remove ?? []);
  const add = (edits?.add ?? []).map((a) => ({ ...a }));
  if (row.locked) return { remove: [...remove], add };
  for (const id of row.findingIds) {
    if (show) remove.add(id);
    else remove.delete(id);
  }
  return { remove: [...remove], add };
}
/** 미리보기에서 이미 가려진 자리 표시 (이것만 고르면 더 가릴 게 없음) */
const ALREADY_HIDDEN = /^(\[REDACTED\]\s*)+$/;

/**
 * 사용자가 미리보기에서 고른 글자를 add에 넣은 새 edits를 만든다. (원래 edits는 바꾸지 않음)
 * 같은 글자가 들어 있는 다른 줄(lines)에도 add를 하나씩 만든다. 각 줄의 위치를 넣어서 PDF에서도 같이 덮인다.
 * @param {MaskingEdits | undefined} edits
 * @param {PreviewLine & { value: string }} selection  고른 글자와 그 줄
 * @param {PreviewLine[]} [lines]  미리보기의 모든 줄 (글자는 가린 글 기준)
 * @returns {{ ok: true, edits: { remove: string[], add: any[] } } | { ok: false, reason: 'EMPTY' | 'ALREADY_HIDDEN' | 'DUPLICATE' }}
 */
export function addSelection(edits, selection, lines = []) {
  const remove = [...(edits?.remove ?? [])];
  const add = (edits?.add ?? []).map((a) => ({ ...a }));
  const value = String(selection.value ?? '').trim();

  if (value === '') return { ok: false, reason: 'EMPTY' };
  if (ALREADY_HIDDEN.test(value)) return { ok: false, reason: 'ALREADY_HIDDEN' };
  /** @param {{ documentId: string, blockId: string }} line */
  const alreadyAdded = (line) =>
    add.some((a) => a.documentId === line.documentId && a.blockId === line.blockId && a.value === value);
  if (alreadyAdded(selection)) return { ok: false, reason: 'DUPLICATE' };

  // 고른 줄을 맨 앞에, 같은 글자가 있는 다른 줄을 그 뒤에 (같은 줄은 한 번만)
  const targets = [selection];
  for (const line of lines) {
    if (!String(line.text ?? '').includes(value)) continue;
    if (targets.some((t) => t.documentId === line.documentId && t.blockId === line.blockId)) continue;
    if (alreadyAdded(line)) continue;
    targets.push(line);
  }

  for (const t of targets) {
    add.push({
      id: nextUserId(add),
      documentId: t.documentId,
      blockId: t.blockId,
      value,
      pageIndex: t.pageIndex,
      bbox: boxForValue(t, value),
    });
  }
  return { ok: true, edits: { remove, add } };
}

/**
 * 마스킹 PDF에서 덮을 상자. 원래 block의 글자 조각 위치(spans)를 알면 그 글자 부분만 덮고,
 * 모르면(사진 OCR, 위치가 글과 안 맞음, 값을 원래 글에서 못 찾음) 지금처럼 줄 전체를 덮는다 (덜 덮는 것보다 안전).
 * 같은 줄에 값이 여러 번 나오면 모두 덮는 상자 하나로 합친다. (영록님 확인: "집합건물"만 가려도 옆 글자까지 덮였다)
 * @param {PreviewLine} line
 * @param {string} value
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
export function boxForValue(line, value) {
  const whole = { ...line.bbox };
  const block = line.block;
  const text = typeof block?.text === 'string' ? block.text : '';
  if (!block || !Array.isArray(block.spans) || block.spans.length === 0 || !value || !text.includes(value)) return whole;
  /** @type {{ x: number, y: number, width: number, height: number }[]} */
  const boxes = [];
  for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + value.length)) {
    const box = maskBoxFor({ ...block, bbox: line.bbox }, at, at + value.length, value);
    // 하나라도 줄 전체로 돌아오면(위치를 확신할 수 없음) 줄 전체를 덮는다
    if (box.x === whole.x && box.y === whole.y && box.width === whole.width && box.height === whole.height) return whole;
    boxes.push(box);
  }
  if (boxes.length === 0) return whole;
  const x1 = Math.min(...boxes.map((b) => b.x));
  const y1 = Math.min(...boxes.map((b) => b.y));
  const x2 = Math.max(...boxes.map((b) => b.x + b.width));
  const y2 = Math.max(...boxes.map((b) => b.y + b.height));
  // 합친 상자가 줄어들지 않게 크기는 올림한다 (maskBoxFor와 같은 기준)
  // 페이지 끝(1)은 넘지 않게 자른다: 오른쪽·아래 끝 줄에서 올림으로 1을 넘지 않게 (#405 영록님 리뷰)
  /** @param {number} n */
  const up = (n) => Math.ceil(n * 1e4 - 1e-9) / 1e4;
  /** @param {number} n */
  const clean = (n) => Number(n.toFixed(4));
  return {
    x: x1,
    y: y1,
    width: clean(Math.min(up(x2 - x1), 1 - x1)),
    height: clean(Math.min(up(y2 - y1), 1 - y1)),
  };
}

/**
 * 더 가린 글자를 취소한 새 edits를 만든다. 같은 글자로 가린 줄은 전부 함께 되돌린다.
 * @param {MaskingEdits | undefined} edits
 * @param {string} id  add 항목의 id
 */
export function removeAdd(edits, id) {
  const all = edits?.add ?? [];
  const target = all.find((a) => a.id === id);
  // 직접 그린 상자: 그 상자로 만든 add(그림 상자 + 겹친 줄)만 함께 되돌린다 (빈 글자끼리 묶이지 않게)
  if (target?.boxId) {
    return {
      remove: [...(edits?.remove ?? [])],
      add: all.filter((a) => a.boxId !== target.boxId).map((a) => ({ ...a })),
    };
  }
  const value = target?.value;
  return {
    remove: [...(edits?.remove ?? [])],
    add: all.filter((a) => a.id !== id && (value === undefined || a.boxId || a.value !== value)).map((a) => ({ ...a })),
  };
}

/**
 * 같은 글자를 여러 줄에서 가렸을 때 버튼 바로 옆에 보여 줄 안내. 한 곳만 가렸으면 빈 문자열.
 * ("원"처럼 짧고 흔한 글자를 고르면 여러 곳이 가려지므로 바로 알려 준다. 글자 위치를 모르는 줄은 PDF에서 줄 전체가 덮인다)
 * @param {string} value  가린 글자
 * @param {number} places  가린 줄 수
 */
export function hiddenPlacesNote(value, places) {
  if (places <= 1) return '';
  return `Hid "${value}" in ${places} places. In the PDF, only that text is covered where we know its position; otherwise the whole line is covered.`;
}

/**
 * 겹치지 않는 새 add id ("USER_001", "USER_002", …)
 * @param {{ id: string }[]} add
 */
export function nextUserId(add) {
  const max = add.reduce((m, a) => {
    const n = Number(/^USER_(\d+)$/.exec(a.id)?.[1] ?? 0);
    return Math.max(m, n);
  }, 0);
  return `USER_${String(max + 1).padStart(3, '0')}`;
}
