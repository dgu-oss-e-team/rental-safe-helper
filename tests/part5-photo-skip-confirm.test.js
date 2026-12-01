// @vitest-environment happy-dom
// PART 5. 사진·스캔 서류도 바로 ② 결과로: "Check the text we read"는 선택 단계 (12/1 팀 제안)
// 사진 계약서 한 장에 확인할 줄이 65~77줄이고, 한국어 원문과 비교해야 해서 외국인 사용자에게는 사실상 불가능했다.
// 가상 데이터만 사용한다.
import { describe, it, expect, vi } from 'vitest';
import { resultsScreen } from '../src/app/screens/results.js';
import { confirmScreen } from '../src/app/screens/confirm.js';
import { initialState } from '../src/app/app-state.js';
import { DOCUMENT_TYPE, SOURCE_TYPE } from '../src/shared/document-model.js';

/** @param {any[]} documents */
const resultsFor = (documents) => {
  const analysis = { documents, fields: {}, personGroups: [], riskResults: [], findings: [], files: [] };
  const state = /** @type {any} */ ({ ...initialState(), step: 'results', analysis, uploadSlots: ['registry', 'lease'], uploadParts: null });
  const act = { setPersonAnswers: vi.fn(), goTo: vi.fn(), restart: vi.fn(), reviewText: vi.fn() };
  return { node: resultsScreen(state, /** @type {any} */ (act)), act };
};

/** 흐린 줄이 있는 가짜 사진 계약서 */
const photoLease = () => ({
  documentId: 'doc-photo-1',
  documentType: DOCUMENT_TYPE.LEASE_CONTRACT,
  sourceType: SOURCE_TYPE.IMAGE,
  pages: [
    {
      pageIndex: 0,
      width: 1000,
      height: 1414,
      blocks: [{ blockId: 'p0_b0', text: '보증금 50,000,00O원', bbox: { x: 0.1, y: 0.2, width: 0.5, height: 0.03 }, confidence: 0.5 }],
    },
  ],
});

describe('② 결과: 사진 서류면 글자 확인을 선택 버튼으로 연다', () => {
  it('사진 서류가 있으면 안내와 "Check the text we read (optional)" 버튼이 있고, 누르면 글자 확인을 연다', () => {
    const { node, act } = resultsFor([
      { documentType: DOCUMENT_TYPE.REGISTRY, sourceType: SOURCE_TYPE.TEXT_PDF },
      { documentType: DOCUMENT_TYPE.LEASE_CONTRACT, sourceType: SOURCE_TYPE.IMAGE },
    ]);
    const note = node.querySelector('#photo-text-note');
    expect(note?.textContent).toContain('Could not check');
    expect(note?.textContent).toContain('A PDF gives more accurate results');
    const btn = /** @type {HTMLButtonElement} */ (node.querySelector('#review-text'));
    expect(btn.textContent).toBe('Check the text we read (optional)');
    btn.click();
    expect(act.reviewText).toHaveBeenCalledTimes(1);
  });

  it('스캔 PDF(그림 PDF)도 같다', () => {
    const { node } = resultsFor([{ documentType: DOCUMENT_TYPE.LEASE_CONTRACT, sourceType: SOURCE_TYPE.IMAGE_PDF }]);
    expect(node.querySelector('#review-text')).not.toBeNull();
  });

  it('글자 PDF만 있으면 버튼이 없다', () => {
    const { node } = resultsFor([
      { documentType: DOCUMENT_TYPE.REGISTRY, sourceType: SOURCE_TYPE.TEXT_PDF },
      { documentType: DOCUMENT_TYPE.LEASE_CONTRACT, sourceType: SOURCE_TYPE.TEXT_PDF },
    ]);
    expect(node.querySelector('#review-text')).toBeNull();
    expect(node.querySelector('#photo-text-note')).toBeNull();
  });
});

describe('"Check the text we read"는 선택 단계: 줄을 다 확인하지 않아도 넘어갈 수 있다', () => {
  /** @param {number} remaining */
  const render = (remaining) => {
    const doc = photoLease();
    const act = /** @type {any} */ ({
      getOcrDraft: () => [doc],
      countOcrLinesToCheck: () => remaining,
      setOcrDraft: vi.fn(() => remaining),
      confirmOcr: vi.fn(),
      cancelOcr: vi.fn(),
    });
    const state = /** @type {any} */ ({ ...initialState(), step: 'confirm', ocrReview: { read: { files: [], documents: [doc] }, files: [], slots: null } });
    return { node: confirmScreen(state, act), act };
  };

  it('확인할 줄이 남아 있어도 "Update the results"를 누를 수 있고, 누르면 고친 글자로 다시 분석한다', () => {
    const { node, act } = render(3);
    const next = /** @type {HTMLButtonElement} */ (node.querySelector('#confirm-ocr'));
    expect(next.disabled).toBe(false);
    expect(next.textContent).toBe('Update the results');
    next.click();
    expect(act.confirmOcr).toHaveBeenCalledTimes(1);
    expect(node.textContent).toContain('3 marked lines may have been misread. Fixing them is optional');
  });

  it('제목에 (optional)이 있고, 한국어를 읽어야 한다고 강요하지 않는다', () => {
    const { node } = render(1);
    expect(node.querySelector('.page-title')?.textContent).toBe('Check the text we read (optional)');
    expect(node.textContent).toContain('You do not have to.');
    expect(node.textContent).toContain('1 marked line may have been misread.');
  });

  it('"Back to results"는 고치지 않고 결과로 돌아간다', () => {
    const { node, act } = render(2);
    const back = [...node.querySelectorAll('button')].find((b) => b.textContent === 'Back to results');
    back?.click();
    expect(act.cancelOcr).toHaveBeenCalledTimes(1);
  });
});
