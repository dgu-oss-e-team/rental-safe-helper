// @vitest-environment happy-dom
// PART 4. "내 정보 확인": 자기 이름·번호를 입력하면 가린 글에 남았는지 찾아 가린다 (지도 교수님 제안). 가짜 값만 쓴다.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { myInfoPattern, findMyInfo, findAlreadyHidden } from '../src/features/masking/my-info-check.js';
import { renderMaskingReview, createMaskingPlan, applyMaskingPlan } from '../src/features/masking/index.js';
import {
  mockRegistryDocument,
  mockLeaseDocument,
  mockRegistryFindings,
  mockLeaseFindings,
  mockExtractedFields,
  mockPersonGroups,
} from '../src/shared/mock-data.js';
import { MASKING_PURPOSE } from '../src/shared/document-model.js';

/** @param {string} text @param {string} [blockId] */
const line = (text, blockId = 'b1') => ({ documentId: 'D', blockId, pageIndex: 0, bbox: { x: 0, y: 0, width: 1, height: 0.01 }, text });
/** @param {string} raw @param {string} text */
const finds = (raw, text) => {
  const p = myInfoPattern(raw);
  return p.ok ? (text.match(p.pattern) ?? []) : null;
};

describe('PART 4 내 정보 확인: 모양이 달라도 찾기 (myInfoPattern)', () => {
  it('전화번호·등록번호는 숫자만 맞으면 하이픈·띄어쓰기·점이 달라도 찾는다', () => {
    for (const text of ['연락처 010-1234-5678', '연락처 01012345678', '연락처 010 1234 5678', '연락처 010.1234.5678']) {
      expect(finds('010-1234-5678', text), text).toHaveLength(1);
      expect(finds('01012345678', text), text).toHaveLength(1);
    }
    expect(finds('990505-5123456', '외국인등록번호 990505 - 5123456')).toHaveLength(1);
  });

  it('앞뒤에 다른 숫자가 붙은 더 긴 번호는 같은 번호로 보지 않는다', () => {
    expect(finds('1234567', '번호 912345678')).toHaveLength(0);
  });

  it('이름은 띄어쓰기가 달라도, 영문은 대소문자가 달라도 찾는다', () => {
    expect(finds('홍길동', '임차인 홍 길 동')).toHaveLength(1);
    expect(finds('홍 길동', '임차인 홍길동')).toHaveLength(1);
    expect(finds('Nguyen Van A', '임차인 NGUYEN VAN A')).toHaveLength(1);
  });

  it('영문 이름은 더 긴 낱말의 일부를 찾지 않는다', () => {
    expect(finds('KIM', 'KIMCHI')).toHaveLength(0);
    expect(finds('KIM', 'Name: KIM')).toHaveLength(1);
  });

  it('너무 짧은 값(글자 2자 미만, 숫자만이면 6자리 미만)과 빈 값은 막는다', () => {
    expect(myInfoPattern('')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(myInfoPattern('  ')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(myInfoPattern('김')).toEqual({ ok: false, reason: 'TOO_SHORT' });
    expect(myInfoPattern('12345')).toEqual({ ok: false, reason: 'TOO_SHORT' });
    expect(myInfoPattern('010-12')).toEqual({ ok: false, reason: 'TOO_SHORT' });
    expect(myInfoPattern('이가').ok).toBe(true);
  });

  it('정규식에 쓰이는 글자를 넣어도 글자 그대로 찾는다', () => {
    expect(finds('A.B', '이름 AXB')).toHaveLength(0);
    expect(finds('A.B', '이름 A.B')).toHaveLength(1);
  });
});

describe('PART 4 내 정보 확인: 찾기 (findMyInfo)', () => {
  it('가린 글 줄마다 실제로 적힌 글자를 돌려주고, AI에 보내는 글에도 있는지 알려 준다', () => {
    const lines = [line('임차인 홍 길 동 연락처 010-1234-5678', 'b1'), line('예금주 홍길동', 'b2'), line('특약 없음', 'b3')];
    const r = findMyInfo('홍길동', lines, ['Tenant: [Tenant_C]']);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.matches.map((m) => [m.line.blockId, m.value])).toEqual([
      ['b1', '홍 길 동'],
      ['b2', '홍길동'],
    ]);
    expect(r.inAiText).toBe(false);
    const r2 = findMyInfo('01012345678', lines, ['… 010-1234-5678 …']);
    expect(r2.ok && r2.matches.map((m) => m.value)).toEqual(['010-1234-5678']);
    expect(r2.ok && r2.inAiText).toBe(true);
  });

  it('못 찾으면 빈 목록, 너무 짧으면 실패', () => {
    expect(findMyInfo('홍길동', [line('특약 없음')], [])).toEqual({ ok: true, matches: [], inAiText: false });
    expect(findMyInfo('홍', [line('홍')], [])).toEqual({ ok: false, reason: 'TOO_SHORT' });
  });
});

describe('PART 4 내 정보 확인: ④ 확인 화면', () => {
  const analysis = {
    documents: [mockRegistryDocument, mockLeaseDocument],
    findings: [...mockRegistryFindings, ...mockLeaseFindings],
    fields: mockExtractedFields,
    personGroups: mockPersonGroups,
  };
  /** @param {any} [extra] @param {any} [edits] */
  const render = (extra = {}, edits = { remove: [], add: [] }) => {
    const plan = createMaskingPlan(analysis.findings, analysis.personGroups, MASKING_PURPOSE.FRAUD_CHECK, edits).data;
    const masked = applyMaskingPlan(analysis.documents, plan, analysis.findings, analysis.personGroups, edits).data;
    const onChange = vi.fn();
    const node = renderMaskingReview({ analysis, prepared: { maskingPlan: plan, maskedText: masked.maskedText, legend: masked.legend, ...extra }, edits, onChange });
    document.body.replaceChildren(node);
    return { node, onChange };
  };
  /** @param {HTMLElement} node @param {string} value */
  const findAndHide = (node, value) => {
    const input = /** @type {HTMLInputElement} */ (node.querySelector('#mr-my-info'));
    input.value = value;
    /** @type {HTMLButtonElement} */ (node.querySelector('#mr-my-info-find')).click();
    return input;
  };
  const status = (/** @type {HTMLElement} */ node) => node.querySelector('#mr-my-info-status')?.textContent;

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('입력칸은 한국어 접힌 칸 밖, 표 바로 아래에 있다', () => {
    const { node } = render();
    const section = node.querySelector('.mr-my-info');
    expect(section?.closest('details')).toBeNull();
    expect(node.querySelector('.mr-table')?.compareDocumentPosition(/** @type {Node} */ (section)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(node.querySelector('#mr-my-info')?.getAttribute('autocomplete')).toBe('off');
    // 아이폰 자동 고침·자동 대문자가 입력한 이름을 바꾸지 않게
    expect(node.querySelector('#mr-my-info')?.getAttribute('autocorrect')).toBe('off');
    expect(node.querySelector('#mr-my-info')?.getAttribute('autocapitalize')).toBe('off');
    expect(node.querySelector('#mr-my-info')?.getAttribute('spellcheck')).toBe('false');
  });

  it('남아 있는 값을 찾으면 Hide selected text와 같은 방법으로 가리고, 입력한 값은 칸에서 지운다', () => {
    // mock 계약서 "입금 계좌 가상은행 …"의 은행 이름은 개인정보로 탐지되지 않아 가린 글에 남아 있다
    const { node, onChange } = render({ sentText: { DOC_LEASE: '입금 계좌 가상은행' } });
    const input = findAndHide(node, '가상 은행');
    expect(input.value).toBe('');
    expect(onChange).toHaveBeenCalledTimes(1);
    const edits = onChange.mock.calls[0][0];
    expect(edits.add.map((/** @type {any} */ a) => [a.documentId, a.value])).toEqual([['DOC_LEASE', '가상은행']]);
  });

  it('가린 뒤 다시 그리면 몇 곳에서 가렸는지(AI 글 포함 여부) 알리고, Undo로 되돌린다', () => {
    vi.useFakeTimers();
    const first = render({ sentText: { DOC_LEASE: '입금 계좌 가상은행' } });
    findAndHide(first.node, '가상은행');
    const edits = first.onChange.mock.calls[0][0];
    const again = render({ sentText: { DOC_LEASE: '입금 계좌 가상은행' } }, edits);
    vi.advanceTimersByTime(200);
    expect(status(again.node)).toBe(
      'Found it in 1 place, including the text sent to the AI, and hid it. Check the page images too: text read from photos can have errors.',
    );
    // 입력한 값 자체는 안내에 넣지 않는다
    expect(status(again.node)).not.toContain('가상은행');
    /** @type {HTMLButtonElement} */ (again.node.querySelector('#mr-my-info-undo')).click();
    expect(again.onChange.mock.calls[0][0].add).toEqual([]);
  });

  it('서류 어디에도 없으면 "가려졌다"고 하지 않고 페이지 그림을 직접 확인하라고 알린다', () => {
    const { node, onChange } = render();
    findAndHide(node, 'TRAN THI B');
    expect(onChange).not.toHaveBeenCalled();
    expect(status(node)).toMatch(/^We could not find it in the text\. This does not prove it is hidden/);
    expect(status(node)).not.toMatch(/Already hidden/);
  });

  it('이미 가명으로 바뀐 이름이면 "못 찾았다" 대신 "이미 가려짐: 가명으로 바뀜"이라고 알린다 (입력한 값은 넣지 않음)', () => {
    const { node, onChange } = render();
    findAndHide(node, 'nguyen van a');
    expect(onChange).not.toHaveBeenCalled();
    const text = status(node) ?? '';
    expect(text).toMatch(/^Already hidden in 1 place: replaced with \[Tenant_C\]\./);
    expect(text).not.toMatch(/could not find it/);
    expect(text).not.toMatch(/NGUYEN/i);
  });

  it('너무 짧거나 빈 값은 찾지 않는다', () => {
    const { node, onChange } = render();
    findAndHide(node, '김');
    expect(status(node)).toBe('Type at least 2 letters, or at least 6 digits for a number.');
    findAndHide(node, '');
    expect(status(node)).toBe('Type your name, phone number or registration number first.');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('입력한 값은 콘솔에 출력하지 않는다', () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map((m) => vi.spyOn(console, /** @type {any} */ (m)).mockImplementation(() => {}));
    const { node } = render({ sentText: { DOC_LEASE: '입금 계좌 가상은행' } });
    findAndHide(node, '가상은행');
    findAndHide(node, 'NGUYEN VAN A');
    for (const s of spies) {
      for (const call of s.mock.calls) expect(JSON.stringify(call)).not.toMatch(/가상은행|NGUYEN/);
      s.mockRestore();
    }
  });
});

describe('PART 4 내 정보 확인: 이어서 찾기', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('가린 뒤 다른 값을 찾아 못 찾으면 앞 결과의 Undo를 지운다 (안내와 어긋나지 않게)', () => {
    vi.useFakeTimers();
    const analysis = {
      documents: [mockRegistryDocument, mockLeaseDocument],
      findings: [...mockRegistryFindings, ...mockLeaseFindings],
      fields: mockExtractedFields,
      personGroups: mockPersonGroups,
    };
    /** @param {any} edits */
    const render = (edits) => {
      const plan = createMaskingPlan(analysis.findings, analysis.personGroups, MASKING_PURPOSE.FRAUD_CHECK, edits).data;
      const masked = applyMaskingPlan(analysis.documents, plan, analysis.findings, analysis.personGroups, edits).data;
      const onChange = vi.fn();
      const node = renderMaskingReview({ analysis, prepared: { maskingPlan: plan, maskedText: masked.maskedText, legend: masked.legend }, edits, onChange });
      document.body.replaceChildren(node);
      return { node, onChange };
    };
    const first = render({ remove: [], add: [] });
    /** @type {HTMLInputElement} */ (first.node.querySelector('#mr-my-info')).value = '가상은행';
    /** @type {HTMLButtonElement} */ (first.node.querySelector('#mr-my-info-find')).click();
    const again = render(first.onChange.mock.calls[0][0]);
    vi.advanceTimersByTime(200);
    expect(again.node.querySelector('#mr-my-info-undo')).not.toBeNull();
    /** @type {HTMLInputElement} */ (again.node.querySelector('#mr-my-info')).value = 'TRAN THI B';
    /** @type {HTMLButtonElement} */ (again.node.querySelector('#mr-my-info-find')).click();
    expect(again.node.querySelector('#mr-my-info-undo')).toBeNull();
    expect(again.node.querySelector('#mr-my-info-status')?.textContent).toMatch(/^We could not find it/);
  });
});

describe('PART 4 내 정보 확인: #404 리뷰 반영', () => {
  afterEach(() => document.body.replaceChildren());

  it('+82 국제 번호로 입력해도 서류의 010 번호를 찾는다 (+82 없이 8210… 12자리도)', () => {
    // 국가번호 뒤에 0을 그대로 쓴 "+82 010-…"도
    for (const raw of ['+82 10-1234-5678', '+821012345678', '821012345678', '+82 010-1234-5678', '+82-0-10-1234-5678']) {
      expect(finds(raw, '연락처 010-1234-5678'), raw).toHaveLength(1);
      expect(finds(raw, '연락처 +82 10 1234 5678'), raw).toHaveLength(1);
    }
  });

  it('1982년생 등록번호(82…로 시작하는 13자리)는 국제 번호로 바꾸지 않는다', () => {
    expect(finds('821015-1234567', '등록번호 821015-1234567')).toHaveLength(1);
    expect(finds('821015-1234567', '등록번호 021015-1234567')).toHaveLength(0);
  });

  it('영문 이름 사이에 쉼표가 있어도 찾는다', () => {
    expect(finds('NGUYEN VAN A', '임차인 NGUYEN, VAN A')).toHaveLength(1);
    expect(finds('NGUYEN, VAN A', '임차인 NGUYEN VAN A')).toHaveLength(1);
  });

  it('AI에 보내는 글에는 있는데 가린 글 줄에서는 못 찾으면 "못 찾았다"가 아니라 "AI 글에 남아 있다"고 알린다', () => {
    const analysis = {
      documents: [mockRegistryDocument, mockLeaseDocument],
      findings: [...mockRegistryFindings, ...mockLeaseFindings],
      fields: mockExtractedFields,
      personGroups: mockPersonGroups,
    };
    const edits = { remove: [], add: [] };
    const plan = createMaskingPlan(analysis.findings, analysis.personGroups, MASKING_PURPOSE.FRAUD_CHECK, edits).data;
    const masked = applyMaskingPlan(analysis.documents, plan, analysis.findings, analysis.personGroups, edits).data;
    const onChange = vi.fn();
    // 가린 글에는 없고 AI에 보내는 요약에만 있는 값
    const node = renderMaskingReview({
      analysis,
      prepared: { maskingPlan: plan, maskedText: masked.maskedText, legend: masked.legend, sentText: { DOC_REGISTRY: 'holder 가상저축은행' } },
      edits,
      onChange,
    });
    document.body.replaceChildren(node);
    /** @type {HTMLInputElement} */ (node.querySelector('#mr-my-info')).value = '가상저축은행';
    /** @type {HTMLButtonElement} */ (node.querySelector('#mr-my-info-find')).click();
    expect(onChange).not.toHaveBeenCalled();
    const text = node.querySelector('#mr-my-info-status')?.textContent ?? '';
    expect(text).toMatch(/^It is still in the text sent to the AI, but we could not hide it here\./);
    expect(text).not.toMatch(/could not find it/);
  });
});

describe('PART 4 내 정보 확인: 이미 가린 항목 찾기 (findAlreadyHidden)', () => {
  /** @param {any} o */
  const row = (o) => ({ values: [], findingIds: ['F1'], result: 'HIDDEN', resultText: null, ...o });

  it('표의 원래 글자와 모양이 달라도(대소문자·띄어쓰기·쉼표) 같은 값이면 찾는다', () => {
    const rows = [row({ values: ['SATO YUKI'], result: 'ALIAS', resultText: '[Tenant_C]', findingIds: ['F1', 'F2', 'F3', 'F4'] })];
    for (const raw of ['SATO YUKI', 'sato yuki', 'SATO, YUKI', 'satoyuki']) expect(findAlreadyHidden(raw, rows), raw).toHaveLength(1);
  });

  it('해제해서 그대로 보내는 줄(SHOWN)은 "이미 가려짐"으로 치지 않는다', () => {
    expect(findAlreadyHidden('SATO YUKI', [row({ values: ['SATO YUKI'], result: 'SHOWN' })])).toEqual([]);
  });

  it('번호는 하이픈 모양이 달라도 찾고, 다른 값·너무 짧은 값은 찾지 않는다', () => {
    const rows = [row({ values: ['010-1234-5678'] })];
    expect(findAlreadyHidden('01012345678', rows)).toHaveLength(1);
    expect(findAlreadyHidden('01099998888', rows)).toEqual([]);
    expect(findAlreadyHidden('0', rows)).toEqual([]);
    expect(findAlreadyHidden('', rows)).toEqual([]);
  });
});
