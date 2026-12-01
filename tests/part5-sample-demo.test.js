// PART 5. 사이트 "Try with sample data" 샘플 (public/samples): 시연에서 보여 줄 결과를 지킨다.
// 샘플은 가짜세트4를 복사해 이름·생년월일만 바꾼 가짜 서류다 (scripts/sample-docs/sample-*.html, 12/1).
// 이름·번호·주소는 모두 지어낸 값이다.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyzeDocuments, prepareForAi } from '../src/app/pipeline.js';
import { MASKING_PURPOSE } from '../src/shared/document-model.js';

const samplePdf = (/** @type {string} */ name) =>
  new File([readFileSync(new URL(`../public/samples/${name}.pdf`, import.meta.url))], `${name}.pdf`, { type: 'application/pdf' });

describe('PART 5 시연 샘플 (가짜세트4 기반)', () => {
  /** @type {Promise<any>} */
  let analysis;
  const analyzed = () => {
    analysis ??= analyzeDocuments({ files: [samplePdf('sample-registry'), samplePdf('sample-lease')] }).then((r) => {
      if (!r.ok) throw new Error('샘플 분석 실패');
      return r.data;
    });
    return analysis;
  };

  it('등기부 3쪽, 계약서 7쪽(특약 별지 포함)을 읽고 사람·금액을 읽는다', async () => {
    const a = await analyzed();
    expect(a.documents.map((/** @type {any} */ d) => [d.documentType, d.pages.length])).toEqual([
      ['REGISTRY', 3],
      ['LEASE_CONTRACT', 7],
    ]);
    expect(a.fields.registry.owners.map((/** @type {any} */ p) => p.name)).toEqual(['도가온', '서하늘']);
    expect(a.fields.contract.landlords[0]).toMatchObject({ name: '도가온', birthDate: '810214' });
    expect(a.fields.contract.accountHolders.map((/** @type {any} */ p) => p.name)).toEqual(['문다온']);
    expect([a.fields.contract.deposit, a.fields.contract.monthlyRent]).toEqual([30000000, 550000]);
  }, 60000);

  it('시연에서 보여 줄 판정: 예금주 STOP, 공유자·근저당·특약 CHECK', async () => {
    const a = await analyzed();
    const status = Object.fromEntries(a.riskResults.map((/** @type {any} */ r) => [r.ruleId, r.status]));
    expect(status).toMatchObject({
      ACCOUNT_HOLDER_MISMATCH: 'STOP',
      OWNER_MISMATCH: 'CHECK',
      MORTGAGE_EXISTS: 'CHECK',
      RISKY_SPECIAL_TERM: 'CHECK',
    });
  }, 60000);

  it.each(Object.values(MASKING_PURPOSE))('%s: 이름·생년월일·전화·계좌가 AI 글에 남지 않는다', async (purpose) => {
    const a = await analyzed();
    const p = prepareForAi(a, purpose);
    if (!p.ok) throw new Error('보내기 전 검사에서 멈춤');
    const text = Object.values(p.data.sentText).join('\n');
    for (const v of ['도가온', '서하늘', 'NGUYEN MAI', '박나루', '윤다솔', '문다온', '810214', '840927', '040212', '010-8826-1490', '3333-07-2981546']) {
      expect(text, v).not.toContain(v);
    }
  }, 60000);
});
