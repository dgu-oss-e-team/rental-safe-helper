// PART 4. 사진 OCR이 깨뜨린 줄("eg, = - = _", "p= [= Oo")은 AI에 보내는 글에서 빈 줄로 바꾼다.
// 줄 수는 그대로 둬서 계약서 인적사항 요약(줄 번호로 칸을 찾음)·lineBlocks·쪽 표시가 어긋나지 않게 한다.
// 평가 사진 OCR 결과(tests/eval/ocr, 가짜 서류를 찍은 사진)와 가짜 줄만 쓴다.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyzeReadDocuments } from '../src/app/pipeline.js';
import { createMaskingPlan, applyMaskingPlan, buildContractPartySummary } from '../src/features/masking/index.js';
import { isUnreadableOcrLine } from '../src/features/masking/apply-masking-plan.js';
import { MASKING_PURPOSE, SOURCE_TYPE } from '../src/shared/document-model.js';

describe('PART 4 isUnreadableOcrLine: 사진 OCR이 깨뜨린 줄', () => {
  it('신뢰도 0.6 미만이고 읽을 만한 글자가 없으면 깨진 줄이다', () => {
    for (const line of ['eg, = - = _', 'p= [= Oo', '0&2', 'aE', '| ㅣ ㅡ'])
      expect(isUnreadableOcrLine(line, 0.4), line).toBe(true);
  });

  it('한글 두 글자·숫자 두 자리·가명·[REDACTED]·체크칸·영문 낱말이 있으면 남긴다', () => {
    for (const line of ['서울 ㅡ', 'ㅡ 12 ㅡ', '[Tenant_C] =', '[Owner_A?] =', '[REDACTED] -', '[√] -', '□ -', 'EEA =', 'SATO YWK'])
      expect(isUnreadableOcrLine(line, 0.3), line).toBe(false);
  });

  it('특약·조항 번호만 있는 줄("1.", "2)", "②", "제3조")은 남긴다 (#437 성연님 리뷰)', () => {
    for (const line of ['1.', ' 2)', '②', '⑳ -', '제3조', '제 12 조']) expect(isUnreadableOcrLine(line, 0.3), line).toBe(false);
    // 번호가 줄 맨 앞이 아니면 그대로 깨진 줄
    expect(isUnreadableOcrLine('= 1.', 0.3)).toBe(true);
  });

  it('신뢰도가 0.6 이상이거나 없으면(글자 PDF) 빼지 않고, 빈 줄은 세지 않는다', () => {
    expect(isUnreadableOcrLine('eg, = - = _', 0.6)).toBe(false);
    expect(isUnreadableOcrLine('eg, = - = _', 0.93)).toBe(false);
    expect(isUnreadableOcrLine('eg, = - = _', null)).toBe(false);
    expect(isUnreadableOcrLine('eg, = - = _', undefined)).toBe(false);
    // NaN·Infinity도 신뢰도가 없는 것으로 본다 (#437 성연님 리뷰)
    expect(isUnreadableOcrLine('eg, = - = _', NaN)).toBe(false);
    expect(isUnreadableOcrLine('eg, = - = _', Infinity)).toBe(false);
    expect(isUnreadableOcrLine('   ', 0.1)).toBe(false);
  });
});

describe('PART 4 applyMaskingPlan: 깨진 줄은 빈 줄로, 줄 수는 그대로', () => {
  /** @param {{ text: string, confidence: number | null }[]} blocks @param {string} [sourceType] */
  const doc = (blocks, sourceType = SOURCE_TYPE.IMAGE) => ({
    documentId: 'D',
    fileName: 'd.jpg',
    sourceType,
    pages: [
      {
        pageIndex: 0,
        width: 1000,
        height: 1400,
        blocks: blocks.map((b, i) => ({ blockId: `b${i}`, bbox: { x: 0.1, y: 0.05 * (i + 1), width: 0.8, height: 0.02 }, ...b })),
      },
    ],
  });
  const plan = { purpose: MASKING_PURPOSE.FRAUD_CHECK, items: [] };

  it('깨진 줄만 빈 줄이 되고, 줄 수·lineBlocks는 서류와 같고, 바꾼 수를 돌려준다', () => {
    const d = doc([
      { text: '표준임대차계약서', confidence: 0.93 },
      { text: 'eg, = - = _', confidence: 0.2 },
      { text: '보증금 30,000,000원', confidence: 0.5 },
      { text: 'p= [= Oo\n0&2', confidence: 0.35 },
    ]);
    const r = applyMaskingPlan([d], plan, [], []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.maskedText.D.split('\n')).toEqual(['표준임대차계약서', '', '보증금 30,000,000원', '', '']);
    expect(r.data.lineBlocks.D).toEqual(['b0', 'b1', 'b2', 'b3', 'b3']);
    expect(r.data.omittedLineCount).toEqual({ D: 3 });
  });

  it('글자 PDF(신뢰도 null)는 하나도 바꾸지 않는다', () => {
    const d = doc([{ text: 'eg, = - = _', confidence: null }], SOURCE_TYPE.TEXT_PDF);
    const r = applyMaskingPlan([d], plan, [], []);
    expect(r.ok && r.data.maskedText.D).toBe('eg, = - = _');
    expect(r.ok && r.data.omittedLineCount).toEqual({ D: 0 });
  });
});

describe('PART 4 평가 사진(가짜세트4): 깨진 줄을 빼도 계약서 인적사항 요약은 그대로', () => {
  /** @param {string} name */
  const load = (name) => JSON.parse(readFileSync(new URL(`./eval/ocr/${name}.photo.json`, import.meta.url), 'utf8'));

  it('계약서 사진에서 깨진 줄이 빠지고, 줄 수가 서류와 같아서 사기 위험 확인 요약으로 바뀐다', () => {
    const r = analyzeReadDocuments({ files: [], documents: [load('set4-registry'), load('set4-lease')] });
    if (!r.ok) throw new Error('분석 실패');
    const a = r.data;
    const lease = a.documents.find((/** @type {any} */ d) => d.documentType === 'LEASE_CONTRACT');
    const plan = createMaskingPlan(a.findings, a.personGroups, MASKING_PURPOSE.FRAUD_CHECK);
    if (!plan.ok) throw new Error('계획 실패');
    const masked = applyMaskingPlan(a.documents, plan.data, a.findings, a.personGroups);
    if (!masked.ok) throw new Error('가리기 실패');
    expect(masked.data.omittedLineCount[lease.documentId]).toBeGreaterThan(0);
    const text = masked.data.maskedText[lease.documentId];
    const lineCount = lease.pages.reduce(
      (/** @type {number} */ n, /** @type {any} */ p) => n + p.blocks.reduce((/** @type {number} */ m, /** @type {any} */ b) => m + b.text.split('\n').length, 0),
      0,
    );
    expect(text.split('\n')).toHaveLength(lineCount);
    expect(masked.data.lineBlocks[lease.documentId]).toHaveLength(lineCount);

    const summary = buildContractPartySummary({
      maskedText: text,
      contractFields: a.fields.contract,
      personGroups: a.personGroups,
      purpose: MASKING_PURPOSE.FRAUD_CHECK,
      legend: masked.data.legend,
      lineBlocks: masked.data.lineBlocks[lease.documentId],
      registryFields: a.fields.registry,
      document: lease,
    });
    expect(summary.ok && summary.data.replaced).toBe(true);
  });
});
