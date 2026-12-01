// @ts-check
/**
 * PART 5. 사용자 수정(edits) 다루기 (docs/INTERFACES.md 8번 "사용자 수정")
 *
 * 화면(app-state)과 처리 흐름(pipeline) 둘 다 쓰므로, 화면 파일에 두지 않고 따로 둔다.
 * 규칙(해제 금지 종류, 묶음 단위 해제, add 가리기)은 PART 4가 적용한다. PART 5는 모양만 맞춰 보관·전달한다.
 * value에 원본 글자가 들어가므로 메모리에만 두고 로그·오류 메시지에 넣지 않는다.
 */

/**
 * ④ 보내기 전 확인 화면에서 사용자가 바꾼 내용
 * @typedef {Object} MaskingEdits
 * @property {string[]} remove  사용자가 해제한 findingId
 * @property {{ id: string, documentId: string, blockId: string, value: string, pageIndex?: number, bbox?: { x: number, y: number, width: number, height: number }, boxId?: string, wholeBlock?: boolean }[]} add
 *   사용자가 더 가린 글자 (항상 REDACT). boxId가 있으면 페이지 그림에 직접 그린 상자다 (addBoxEdits)
 */

/** @returns {MaskingEdits} */
export function emptyEdits() {
  return { remove: [], add: [] };
}

/**
 * PART 4 UI가 넘긴 값을 정해진 모양으로 맞춘다. (빠진 칸은 빈 배열, 다른 칸은 버림)
 * @param {any} edits
 * @returns {MaskingEdits}
 */
export function normalizeEdits(edits) {
  return {
    remove: Array.isArray(edits?.remove) ? [...edits.remove] : [],
    add: Array.isArray(edits?.add) ? edits.add.map((a) => ({ ...a })) : [],
  };
}

/**
 * 목적을 바꾸면: 더 가린 것(add)은 유지하고, 해제(remove)는 새 목적에서 다시 고르게 비운다.
 * @param {MaskingEdits} edits
 * @returns {MaskingEdits}
 */
export function editsAfterPurposeChange(edits) {
  return { remove: [], add: normalizeEdits(edits).add };
}

/**
 * 보내기 전 검사가 멈춘 줄을 더 가린다 (#316). 항상 REDACT이고, PDF에서는 그 줄 위치(bbox) 전체를 가린다.
 * AI 글에서는 그 줄에 남은 글자 조각(values)을 가린다. (조각이 없으면 원래 줄 글자를 쓴다)
 * 이미 넣은 조각은 다시 넣지 않는다. 해제(remove)는 그대로 둔다.
 * @param {MaskingEdits} edits
 * @param {{ documentId: string, blockId: string, pageIndex: number, bbox: { x: number, y: number, width: number, height: number }, text: string, values?: string[] }[]} lines
 * @returns {MaskingEdits}
 */
export function addLineEdits(edits, lines) {
  const next = normalizeEdits(edits);
  for (const line of lines) {
    const values = (line.values ?? [line.text]).filter((v) => typeof v === 'string' && v.trim() !== '');
    values.forEach((value, k) => {
      const id = `line:${line.documentId}:${line.blockId}:${k}`;
      if (next.add.some((a) => a.id === id || (a.documentId === line.documentId && a.blockId === line.blockId && a.value === value))) return;
      next.add.push({ id, documentId: line.documentId, blockId: line.blockId, value, pageIndex: line.pageIndex, bbox: { ...line.bbox } });
    });
  }
  return next;
}

/** 직접 그린 상자의 가장 작은 크기 (페이지 비율): 손이 떨려 생긴 점 같은 상자는 무시한다 */
const MIN_BOX = 0.005;

/**
 * ③ 페이지 그림에 사용자가 직접 그린 상자를 더한다. OCR이 못 읽은 글자(그림에만 있는 이름 등)도 가릴 수 있다.
 * - 그림 상자 add 1개 (value '', PDF에만 검은 상자)
 * - 상자와 겹친 줄(같은 쪽, 세로로 줄 높이의 절반 이상 겹침)마다 add 1개 (value = 그 줄 글자, wholeBlock):
 *   OCR이 읽었지만 개인정보로 못 알아본 글자가 프롬프트에 남지 않게 그 줄 전체를 글에서도 가린다. PDF는 그린 상자만 덮는다.
 * 같은 상자로 만든 add는 boxId가 같아서 Undo하면 함께 되돌아간다.
 * 좌표는 0~1 비율이다. 페이지 밖은 잘라 내고, 너무 작으면 그대로 돌려준다.
 * 글자(value)는 메모리에만 두고 로그·오류 메시지에 넣지 않는다.
 * @param {MaskingEdits} edits
 * @param {{ documentId: string, pageIndex: number, bbox: { x: number, y: number, width: number, height: number } }} box
 * @param {{ documentId: string, pages: { pageIndex: number, blocks: { blockId: string, text?: string, bbox?: { x: number, y: number, width: number, height: number } }[] }[] }[]} documents
 * @returns {MaskingEdits}
 */
export function addBoxEdits(edits, box, documents) {
  const next = normalizeEdits(edits);
  const x0 = Math.max(0, Math.min(1, box.bbox.x));
  const y0 = Math.max(0, Math.min(1, box.bbox.y));
  const x1 = Math.max(0, Math.min(1, box.bbox.x + box.bbox.width));
  const y1 = Math.max(0, Math.min(1, box.bbox.y + box.bbox.height));
  if (x1 - x0 < MIN_BOX || y1 - y0 < MIN_BOX) return next;
  const bbox = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  const used = new Set(next.add.map((a) => a.boxId).filter(Boolean));
  let n = used.size + 1;
  while (used.has(`box:${n}`)) n += 1;
  const boxId = `box:${n}`;
  next.add.push({ id: boxId, boxId, documentId: box.documentId, blockId: '', value: '', pageIndex: box.pageIndex, bbox: { ...bbox } });
  const doc = documents.find((d) => d.documentId === box.documentId);
  const page = doc?.pages.find((p) => p.pageIndex === box.pageIndex);
  for (const block of page?.blocks ?? []) {
    const b = block.bbox;
    const text = (block.text ?? '').trim();
    if (!b || text === '') continue;
    const overlapX = Math.min(x1, b.x + b.width) - Math.max(x0, b.x);
    const overlapY = Math.min(y1, b.y + b.height) - Math.max(y0, b.y);
    if (overlapX <= 0 || overlapY < b.height / 2) continue;
    next.add.push({
      id: `${boxId}:${block.blockId}`,
      boxId,
      documentId: box.documentId,
      blockId: block.blockId,
      value: text,
      wholeBlock: true,
      pageIndex: box.pageIndex,
      bbox: { ...bbox },
    });
  }
  return next;
}
