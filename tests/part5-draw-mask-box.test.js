// @vitest-environment happy-dom
// ③ 가린 쪽 그림에 직접 상자 그리기: OCR이 못 읽어 안 가려진 이름(사진 특약 별지 서명란 등)도 덮는다.
// 상자와 겹친 줄은 프롬프트 글에서도 가린다 (읽었지만 개인정보로 못 알아본 글자가 남지 않게).
// 가상 데이터만 사용한다.
import { describe, it, expect, vi } from 'vitest';
import { addBoxEdits, emptyEdits } from '../src/app/masking-edits.js';
import { addEditsToItems, maskAddsInBlock, validAdds, boxOnlyAdds, hasInvalidAddPosition } from '../src/features/masking/user-edits.js';
import { removeAdd } from '../src/features/masking/review-model.js';
import { imageViewer } from '../src/app/ui.js';
import { analyzeReadDocuments, prepareForAi } from '../src/app/pipeline.js';
import { renderMaskingReview } from '../src/features/masking/index.js';
import { MASKING_ACTION, MASKING_PURPOSE, SOURCE_TYPE } from '../src/shared/document-model.js';

/** 가짜 사진 서류: OCR이 "임대사업자"만 읽고 이름은 못 읽은 서명란 + 읽었지만 이름으로 못 알아본 줄 */
const DOCS = [
  {
    documentId: 'DOC_LEASE',
    pages: [
      {
        pageIndex: 6,
        blocks: [
          { blockId: 'b1', text: '임대사업자', bbox: { x: 0.1, y: 0.27, width: 0.09, height: 0.0135 } },
          { blockId: 'b2', text: '(서명 또는 인)', bbox: { x: 0.86, y: 0.277, width: 0.09, height: 0.011 } },
          { blockId: 'b3', text: '다른 내용 줄', bbox: { x: 0.1, y: 0.5, width: 0.5, height: 0.013 } },
        ],
      },
    ],
  },
];
/** 서명란 한 줄을 덮는 상자 (임대사업자 칸 옆 ~ 서명 칸 앞) */
const ROW_BOX = { x: 0.2, y: 0.265, width: 0.6, height: 0.03 };

describe('addBoxEdits: 그린 상자 → 가리기', () => {
  it('그림 상자 1개 + 상자와 겹친 줄마다 그 줄 전체 가리기', () => {
    const e = addBoxEdits(emptyEdits(), { documentId: 'DOC_LEASE', pageIndex: 6, bbox: { x: 0.15, y: 0.265, width: 0.75, height: 0.03 } }, DOCS);
    expect(e.add.map((a) => [a.id, a.blockId, a.value, a.wholeBlock ?? false])).toEqual([
      ['box:1', '', '', false],
      ['box:1:b1', 'b1', '임대사업자', true],
      ['box:1:b2', 'b2', '(서명 또는 인)', true],
    ]);
    // PDF 상자는 모두 그린 상자 자리 (소수점 오차는 무시)
    for (const a of e.add) {
      expect(a.bbox.x).toBeCloseTo(0.15);
      expect(a.bbox.y).toBeCloseTo(0.265);
      expect(a.bbox.width).toBeCloseTo(0.75);
      expect(a.bbox.height).toBeCloseTo(0.03);
    }
  });

  it('겹치지 않는 줄은 그대로, 상자가 두 개면 번호가 다르다', () => {
    const one = addBoxEdits(emptyEdits(), { documentId: 'DOC_LEASE', pageIndex: 6, bbox: ROW_BOX }, DOCS);
    expect(one.add.map((a) => a.id)).toEqual(['box:1']);
    const two = addBoxEdits(one, { documentId: 'DOC_LEASE', pageIndex: 6, bbox: { x: 0.1, y: 0.49, width: 0.3, height: 0.03 } }, DOCS);
    expect(two.add.map((a) => a.id)).toEqual(['box:1', 'box:2', 'box:2:b3']);
  });

  it('점처럼 작은 상자는 무시하고, 페이지 밖은 잘라 낸다', () => {
    expect(addBoxEdits(emptyEdits(), { documentId: 'DOC_LEASE', pageIndex: 6, bbox: { x: 0.5, y: 0.5, width: 0.001, height: 0.001 } }, DOCS).add).toEqual([]);
    const e = addBoxEdits(emptyEdits(), { documentId: 'DOC_LEASE', pageIndex: 6, bbox: { x: 0.9, y: 0.95, width: 0.3, height: 0.2 } }, DOCS);
    expect(e.add[0].bbox.x + e.add[0].bbox.width).toBeCloseTo(1);
    expect(e.add[0].bbox.y + e.add[0].bbox.height).toBeCloseTo(1);
  });
});

describe('PART 4 사용자 수정: 그린 상자', () => {
  const edits = addBoxEdits(emptyEdits(), { documentId: 'DOC_LEASE', pageIndex: 6, bbox: { x: 0.15, y: 0.265, width: 0.75, height: 0.03 } }, DOCS);

  it('그림 상자는 글자 가리기·검사(validAdds)에는 없고 PDF 가림 목록에는 있다', () => {
    expect(boxOnlyAdds(edits).map((a) => a.id)).toEqual(['box:1']);
    expect(validAdds(edits).map((a) => a.id)).toEqual(['box:1:b1', 'box:1:b2']);
    const items = addEditsToItems(edits);
    expect(items.map((i) => i.findingId).sort()).toEqual(['box:1', 'box:1:b1', 'box:1:b2']);
    for (const i of items) expect(i).toMatchObject({ action: MASKING_ACTION.REDACT, pageIndex: 6, documentId: 'DOC_LEASE' });
    expect(hasInvalidAddPosition(edits)).toBe(false);
  });

  it('겹친 줄은 (개인정보를 먼저 가렸어도) 줄 전체를 가린다', () => {
    expect(maskAddsInBlock('임대사업자 [Landlord_B]', 'DOC_LEASE', 'b1', edits)).toBe('[REDACTED]');
    expect(maskAddsInBlock('다른 내용 줄', 'DOC_LEASE', 'b3', edits)).toBe('다른 내용 줄');
  });

  // #428 정연님 리뷰: 블록이 여러 줄이면 한 줄로 합치지 않는다 (인적사항 요약이 줄 수로 범위를 맞춘다)
  it('여러 줄 블록은 줄 수를 지키며 줄마다 가린다', () => {
    expect(maskAddsInBlock('임대사업자\n[Landlord_B]\n(서명 또는 인)', 'DOC_LEASE', 'b1', edits)).toBe('[REDACTED]\n[REDACTED]\n[REDACTED]');
  });

  it('위치가 이상한 그림 상자는 잘못된 위치로 막는다', () => {
    const bad = { remove: [], add: [{ id: 'box:9', boxId: 'box:9', documentId: 'D', blockId: '', value: '', pageIndex: 0, bbox: { x: 2, y: 0, width: 0.1, height: 0.1 } }] };
    expect(hasInvalidAddPosition(bad)).toBe(true);
  });

  it('Undo는 그 상자로 만든 것만 함께 되돌린다 (다른 상자·글자 가리기는 그대로)', () => {
    const two = addBoxEdits(edits, { documentId: 'DOC_LEASE', pageIndex: 6, bbox: { x: 0.1, y: 0.49, width: 0.3, height: 0.03 } }, DOCS);
    const withText = { ...two, add: [...two.add, { id: 'user_1', documentId: 'DOC_LEASE', blockId: 'b3', value: '다른', pageIndex: 6, bbox: DOCS[0].pages[0].blocks[2].bbox }] };
    expect(removeAdd(withText, 'box:1').add.map((a) => a.id)).toEqual(['box:2', 'box:2:b3', 'user_1']);
    expect(removeAdd(withText, 'user_1').add.map((a) => a.id)).toEqual(['box:1', 'box:1:b1', 'box:1:b2', 'box:2', 'box:2:b3']);
  });
});

describe('전체: 그린 상자가 PDF 가림 목록과 프롬프트에 반영된다', () => {
  const doc = {
    documentId: 'DOC_PHOTO',
    fileName: 'terms.jpg',
    sourceType: SOURCE_TYPE.IMAGE,
    pages: [
      {
        pageIndex: 0,
        width: 1000,
        height: 1414,
        blocks: [
          { blockId: 'p0_b0', text: '[표준임대차계약서 제17조에 대한 특약사항]', bbox: { x: 0.24, y: 0.06, width: 0.53, height: 0.02 }, confidence: 0.93 },
          { blockId: 'p0_b1', text: '1. 이 계약의 중개보수는 임차인이 전액 부담한다.', bbox: { x: 0.05, y: 0.1, width: 0.42, height: 0.018 }, confidence: 0.93 },
          // OCR이 읽었지만 이름으로 못 알아본 글자 (라벨 없음)
          { blockId: 'p0_b2', text: '가상메모 홍가상', bbox: { x: 0.1, y: 0.4, width: 0.3, height: 0.015 }, confidence: 0.9 },
        ],
      },
    ],
  };

  it('그림 상자가 계획에 들어가고, 겹친 줄 글자는 프롬프트에 없다', () => {
    const r = analyzeReadDocuments({ files: [], documents: [doc] });
    if (!r.ok) throw new Error('분석 실패');
    const edits = addBoxEdits(emptyEdits(), { documentId: 'DOC_PHOTO', pageIndex: 0, bbox: { x: 0.08, y: 0.39, width: 0.4, height: 0.035 } }, [doc]);
    const p = prepareForAi(r.data, MASKING_PURPOSE.CLAUSE_EXPLANATION, edits);
    if (!p.ok) throw new Error('보내기 전 검사에서 멈춤');
    const box = p.data.maskingPlan.items.find((i) => i.findingId === 'box:1');
    expect(box).toMatchObject({ action: MASKING_ACTION.REDACT, pageIndex: 0, documentId: 'DOC_PHOTO' });
    const text = Object.values(p.data.sentText).join('\n');
    expect(text).not.toContain('홍가상');
    expect(text).toContain('중개보수');
  });

  it('겹친 줄과 같은 글자가 다른 줄에 있어도 보내기 전 검사가 멈추지 않는다 (예: 임대인·임차인 줄의 "(서명 또는 인)")', () => {
    const sign = {
      ...doc,
      pages: [
        {
          ...doc.pages[0],
          blocks: [
            ...doc.pages[0].blocks,
            // 같은 글자의 줄이 두 개 (인적사항 칸이 아닌 본문 줄)
            { blockId: 'p0_b3', text: '2. 관리비는 매월 낸다.', bbox: { x: 0.1, y: 0.27, width: 0.85, height: 0.014 }, confidence: 0.94 },
            { blockId: 'p0_b4', text: '2. 관리비는 매월 낸다.', bbox: { x: 0.1, y: 0.31, width: 0.85, height: 0.014 }, confidence: 0.92 },
          ],
        },
      ],
    };
    const r = analyzeReadDocuments({ files: [], documents: [sign] });
    if (!r.ok) throw new Error('분석 실패');
    const edits = addBoxEdits(emptyEdits(), { documentId: 'DOC_PHOTO', pageIndex: 0, bbox: { x: 0.2, y: 0.265, width: 0.6, height: 0.025 } }, [sign]);
    expect(edits.add.map((a) => a.blockId)).toEqual(['', 'p0_b3']);
    const p = prepareForAi(r.data, MASKING_PURPOSE.CLAUSE_EXPLANATION, edits);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const text = Object.values(p.data.sentText).join('\n');
    // 상자와 겹친 줄만 가리고, 같은 글자의 다른 줄은 그대로 간다
    expect(text.split('2. 관리비는 매월 낸다.').length - 1).toBe(1);
  });
});

describe('크게 보기 창: 끌어서 네모 그리기', () => {
  /** @param {any} viewer */
  const stub = (viewer) => {
    const img = viewer.node.querySelector('img');
    img.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 600, right: 500, bottom: 650, x: 100, y: 50, toJSON() {} });
    return viewer.node.querySelector('.viewer-stage');
  };
  /** @param {string} type @param {number} x @param {number} y */
  const pointer = (type, x, y) => new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });

  it('onDraw를 주면 안내가 보이고, 끌면 그림 기준 0~1 상자를 돌려주며 창을 닫는다', () => {
    const viewer = imageViewer('page-viewer');
    document.body.replaceChildren(viewer.node);
    const onDraw = vi.fn();
    viewer.open('blob:fake', 'Masked page 7 of the Lease contract', { onDraw });
    expect(viewer.node.querySelector('#page-viewer-draw-hint')?.hasAttribute('hidden')).toBe(false);
    const stage = stub(viewer);
    stage.dispatchEvent(pointer('pointerdown', 180, 200)); // (0.2, 0.25)
    stage.dispatchEvent(pointer('pointermove', 340, 230));
    stage.dispatchEvent(pointer('pointerup', 420, 230)); // (0.8, 0.3)
    expect(onDraw).toHaveBeenCalledTimes(1);
    const bbox = onDraw.mock.calls[0][0];
    expect(bbox.x).toBeCloseTo(0.2);
    expect(bbox.y).toBeCloseTo(0.25);
    expect(bbox.width).toBeCloseTo(0.6);
    expect(bbox.height).toBeCloseTo(0.05);
    expect(viewer.node.hasAttribute('open')).toBe(false);
  });

  it('그냥 누르기만 하면(점) 그리지 않는다, onDraw가 없으면 안내도 그리기도 없다', () => {
    const viewer = imageViewer('page-viewer');
    document.body.replaceChildren(viewer.node);
    const onDraw = vi.fn();
    viewer.open('blob:fake', 'p', { onDraw });
    const stage = stub(viewer);
    stage.dispatchEvent(pointer('pointerdown', 200, 200));
    stage.dispatchEvent(pointer('pointerup', 200, 200));
    expect(onDraw).not.toHaveBeenCalled();

    viewer.open('blob:fake', 'p');
    expect(viewer.node.querySelector('#page-viewer-draw-hint')?.hasAttribute('hidden')).toBe(true);
    stage.dispatchEvent(pointer('pointerdown', 180, 200));
    stage.dispatchEvent(pointer('pointerup', 420, 400));
    expect(onDraw).not.toHaveBeenCalled();
  });
});

describe('③ 화면: "Areas you covered" 목록', () => {
  it('그린 상자는 "Text you hid"가 아니라 따로 보이고, Undo하면 그 상자를 뺀다', () => {
    const r = analyzeReadDocuments({
      files: [],
      documents: [
        {
          documentId: 'DOC_PHOTO',
          fileName: 'p.jpg',
          sourceType: SOURCE_TYPE.IMAGE,
          pages: [{ pageIndex: 0, width: 1000, height: 1414, blocks: [{ blockId: 'b0', text: '특약사항 1. 반려동물 금지', bbox: { x: 0.1, y: 0.1, width: 0.5, height: 0.02 }, confidence: 0.9 }] }],
        },
      ],
    });
    if (!r.ok) throw new Error('분석 실패');
    const edits = addBoxEdits(emptyEdits(), { documentId: 'DOC_PHOTO', pageIndex: 0, bbox: { x: 0.1, y: 0.09, width: 0.5, height: 0.04 } }, r.data.documents);
    const p = prepareForAi(r.data, MASKING_PURPOSE.CLAUSE_EXPLANATION, edits);
    if (!p.ok) throw new Error('멈춤');
    const onChange = vi.fn();
    const node = renderMaskingReview({ analysis: r.data, prepared: p.data, edits, onChange });
    const covered = node.querySelector('#mr-covered');
    expect(covered?.textContent).toContain('Areas you covered (1)');
    expect(covered?.textContent).toContain('page 1');
    expect(covered?.textContent).toContain('1 line of text also hidden');
    // 내 정보 확인 칸 아래에 "글자로 못 찾으면 그림에 그려서 덮기" 안내가 있다
    expect(node.querySelector('#mr-draw-tip')?.textContent).toContain('open a page and drag over it to cover it');
    expect(node.querySelector('#mr-draw-tip')?.closest('.mr-my-info')).not.toBeNull();
    // "Text you hid"에는 나오지 않는다
    expect([...node.querySelectorAll('h4')].map((h) => h.textContent)).not.toContain('Text you hid');
    /** @type {HTMLButtonElement} */ (covered?.querySelector('button.mr-undo')).click();
    expect(onChange.mock.calls[0][0].add).toEqual([]);
  });
});
