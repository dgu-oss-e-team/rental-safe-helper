// @vitest-environment happy-dom
// 보안 점검(11/30): 원본 서류 글자·실제 이름이 보이는 곳은 브라우저 기능으로 외부 서버에 나가지 않게 한다.
// - 페이지 번역(구글·마이크로소프트 번역)은 화면 글자를 번역 서버로 보낸다 → translate="no"
// - 향상된 맞춤법 검사(크롬)·Microsoft Editor(엣지)는 입력칸 글자를 서버로 보낸다 → spellcheck="false"
// 가상 데이터만 사용한다.
import { describe, it, expect, vi } from 'vitest';
import { renderOcrEditor } from '../src/features/document-input/index.js';
import { renderMaskingReview, renderPersonQuestions, createMaskingPlan, applyMaskingPlan } from '../src/features/masking/index.js';
import { renderRiskResults } from '../src/features/risk-check/risk-result-ui.js';
import { stopLinesPanel } from '../src/app/stop-lines.js';
import { uploadScreen } from '../src/app/screens/upload.js';
import { doneScreen } from '../src/app/screens/done.js';
import { initialState } from '../src/app/app-state.js';
import {
  mockRegistryDocument,
  mockLeaseDocument,
  mockRegistryFindings,
  mockLeaseFindings,
  mockExtractedFields,
  mockPersonGroups,
} from '../src/shared/mock-data.js';
import { DOCUMENT_TYPE, SOURCE_TYPE, MASKING_PURPOSE, MASKING_ACTION, PII_TYPE } from '../src/shared/document-model.js';

const analysis = {
  documents: [mockRegistryDocument, mockLeaseDocument],
  findings: [...mockRegistryFindings, ...mockLeaseFindings],
  fields: mockExtractedFields,
  personGroups: mockPersonGroups,
};

describe('PART 1 사진 글자 확인 칸 (원본 서류 글자)', () => {
  it('맞춤법 검사·자동 완성·자동 고침을 끄고 페이지 번역에서 뺀다', () => {
    const doc = {
      documentId: 'doc-ocr-1',
      documentType: DOCUMENT_TYPE.LEASE_CONTRACT,
      sourceType: SOURCE_TYPE.IMAGE,
      pages: [
        {
          pageIndex: 0,
          width: 1000,
          height: 1414,
          blocks: [{ blockId: 'p0_b0', text: '임대인 홍가상 010-0000-0000', bbox: { x: 0.1, y: 0.2, width: 0.4, height: 0.03 }, confidence: 0.5 }],
        },
      ],
    };
    const node = renderOcrEditor({ documents: [doc], onChange: vi.fn() });
    const inputs = [...node.querySelectorAll('textarea.ocr-input')];
    expect(inputs.length).toBeGreaterThan(0);
    for (const t of inputs) {
      expect(t.getAttribute('spellcheck')).toBe('false');
      expect(t.getAttribute('autocomplete')).toBe('off');
      expect(t.getAttribute('autocorrect')).toBe('off');
      expect(t.getAttribute('autocapitalize')).toBe('off');
      expect(t.getAttribute('translate')).toBe('no');
    }
  });
});

describe('PART 4 ③ 확인 화면: 원본 글자 칸, 같은 사람 질문의 이름', () => {
  it('"In your document" 칸은 페이지 번역에서 뺀다', () => {
    const edits = { remove: [], add: [] };
    const plan = createMaskingPlan(analysis.findings, analysis.personGroups, MASKING_PURPOSE.FRAUD_CHECK, edits).data;
    const masked = applyMaskingPlan(analysis.documents, plan, analysis.findings, analysis.personGroups, edits).data;
    const node = renderMaskingReview({
      analysis,
      prepared: { maskingPlan: plan, maskedText: masked.maskedText, legend: masked.legend },
      edits,
      onChange: vi.fn(),
    });
    const cells = [...node.querySelectorAll('td.mr-original')];
    expect(cells.length).toBeGreaterThan(0);
    for (const td of cells) expect(td.getAttribute('translate')).toBe('no');
    // #412 정연님 리뷰: 가린 한국어 원문 상자 (아직 못 가린 원본이 남을 수 있고, "Hide selected text"로 고르는 곳)
    const docs = [...node.querySelectorAll('.mr-doc')];
    expect(docs.length).toBeGreaterThan(0);
    for (const d of docs) expect(d.getAttribute('translate')).toBe('no');
  });

  it('"같은 사람인가요?"에 나오는 실제 이름은 번역에서 빼고, 글자는 그대로다', () => {
    const node = renderPersonQuestions({ analysis, personGroups: mockPersonGroups, personAnswers: {}, onChange: vi.fn() });
    if (!node) throw new Error('물어볼 사람이 있어야 한다 (mock P4 예금주)');
    const spans = [...node.querySelectorAll('span[translate="no"]')];
    expect(spans.length).toBeGreaterThan(0);
    // 이름 글자가 들어 있다 (mock 이름)
    expect(spans.some((s) => (s.textContent ?? '').length > 0)).toBe(true);
    expect(node.querySelector('.pq-text')?.textContent).toMatch(/written as ".+"\) is\. Your answer updates the results\./);
  });
});

describe('PART 3 ② 결과: 근거 칸의 실제 값', () => {
  it('근거 값(dd)은 페이지 번역에서 뺀다', () => {
    const node = renderRiskResults([
      {
        ruleId: 'OWNER_MISMATCH',
        status: 'STOP',
        title: 'Owner and landlord check',
        explanation: 'x',
        action: 'y',
        evidence: { left: { label: 'Registry owner', value: '홍가상 (birth 800101)' }, right: { label: 'Contract landlord', value: '김가짜' } },
      },
    ]);
    const dds = [...node.querySelectorAll('.evidence dd')];
    expect(dds.map((d) => d.textContent)).toEqual(['홍가상 (birth 800101)', '김가짜']);
    for (const dd of dds) expect(dd.getAttribute('translate')).toBe('no');
  });
});

describe('PART 5 화면: 보내기 전 검사에서 멈춘 줄, 파일 이름, 실명 복원', () => {
  it('보내기 전 검사가 멈춘 줄 글자는 번역에서 뺀다', () => {
    const node = stopLinesPanel([{ documentId: 'D', blockId: 'b', pageIndex: 0, bbox: { x: 0, y: 0, width: 1, height: 0.1 }, text: '홍가상 010-0000-0000' }], vi.fn());
    expect(node?.querySelector('.stop-line-text')?.getAttribute('translate')).toBe('no');
  });

  it('고른 파일 이름은 번역에서 뺀다', () => {
    const file = new File(['x'], '홍가상_계약서.pdf', { type: 'application/pdf' });
    const act = /** @type {any} */ ({ setFiles: vi.fn(), analyze: vi.fn(), analyzeSample: vi.fn(), goTo: vi.fn() });
    const node = uploadScreen(/** @type {any} */ ({ ...initialState(), files: { registry: null, lease: file } }), act);
    const name = node.querySelector('#lease-file-status');
    expect(name?.textContent).toBe('홍가상_계약서.pdf');
    expect(name?.getAttribute('translate')).toBe('no');
  });

  it('실명 복원 결과와 붙여 넣는 칸은 번역에서 뺀다', () => {
    const state = /** @type {any} */ ({
      ...initialState(),
      step: 'done',
      analysis: { documents: [{ documentId: 'D1', sourceType: 'text_pdf' }], findings: [{ id: 'F1', type: PII_TYPE.PERSON_NAME, value: '홍가상' }] },
      prepared: {
        prompt: 'p',
        maskingPlan: { purpose: 'FRAUD_CHECK', items: [{ findingId: 'F1', action: MASKING_ACTION.REPLACE, replacement: '[Owner_A]', pageIndex: 0, bbox: null }] },
        sending: [],
      },
      pdfs: [],
      doubleCheck: null,
    });
    const act = /** @type {any} */ ({ doubleCheckPdfs: vi.fn(), setPdfChecked: vi.fn(), goTo: vi.fn(), restart: vi.fn() });
    const node = doneScreen(state, act);
    expect(node.querySelector('#restored-answer')?.getAttribute('translate')).toBe('no');
    expect(node.querySelector('#ai-answer')?.getAttribute('translate')).toBe('no');
    expect(node.querySelector('#ai-answer')?.getAttribute('spellcheck')).toBe('false');
  });
});
