// PART 3. 사진 OCR이 깨뜨려 빈 줄로 바꾼 줄이 있으면 프롬프트에 한 줄로 알린다 (PART 4 #437의 omittedLineCount)
// 가짜 데이터만 사용.
import { describe, it, expect } from 'vitest';
import { buildPrompt, omittedLinesNote } from '../src/features/risk-check/prompt-builder.js';
import { MASKING_PURPOSE } from '../src/shared/document-model.js';

const { FRAUD_CHECK } = MASKING_PURPOSE;
const LEASE = 'Lease contract (임대차계약서)';
const REGISTRY = 'Property register (등기부등본)';

const build = (omittedLineCount, maskedText = { [LEASE]: '보증금 30,000,000원\n\n\n특약' }) =>
  buildPrompt({ purpose: FRAUD_CHECK, riskResults: [], maskedText, legend: {}, omittedLineCount });

describe('PART 3 프롬프트: 읽을 수 없는 줄 안내', () => {
  it('1 이상이면 서류 제목 밑에 한 줄이 들어간다', () => {
    const r = build({ [LEASE]: 3 });
    expect(r.ok && r.data).toContain(`### ${LEASE}\n${omittedLinesNote(3)}\n보증금`);
    expect(r.ok && r.data).toContain('3 unreadable lines');
  });
  it('1개면 단수로 쓴다', () => {
    expect(omittedLinesNote(1)).toContain('1 unreadable line (');
    expect(omittedLinesNote(1)).toContain('was left blank');
  });
  it('없거나 0이거나 잘못된 값이면 프롬프트가 기존과 똑같다', () => {
    const base = build(undefined);
    for (const v of [{}, { [LEASE]: 0 }, { [LEASE]: -2 }, { [LEASE]: NaN }, { [LEASE]: 'x' }, { 없는서류: 5 }])
      expect(build(v)).toEqual(base);
    expect(base.ok && base.data).not.toContain('unreadable');
  });
  it('서류마다 따로 적는다 (개수가 있는 서류에만)', () => {
    const r = build({ [LEASE]: 2 }, { [REGISTRY]: '등기부 글', [LEASE]: '계약서 글' });
    const text = r.ok ? r.data : '';
    expect(text.match(/unreadable/g)).toHaveLength(1);
    expect(text.indexOf('unreadable')).toBeGreaterThan(text.indexOf(`### ${LEASE}`));
  });
  it('등기부 요약에는 넣지 않는다', () => {
    const r = buildPrompt({
      purpose: FRAUD_CHECK,
      riskResults: [],
      maskedText: { [REGISTRY]: 'Owner: [Owner_A]' },
      legend: {},
      registry: { summaryTitle: REGISTRY },
      omittedLineCount: { [REGISTRY]: 4 },
    });
    expect(r.ok && r.data).not.toContain('unreadable');
  });
  it('안내 문구에 개인정보가 없다', () => {
    expect(omittedLinesNote(5)).not.toMatch(/\d{6}|\[/);
  });
});
