// PART 2. 합성 서류 대규모 평가 v1에서 찾은 실패 (docs/eval-synthetic/REPORT.md 3번)
// 이름·주소·번호는 모두 지어낸 값이다.
import { describe, it, expect } from 'vitest';
import { findKnownNames, findLabeledNames, findAddressContinuation } from '../src/features/document-analysis/name-detector.js';
import { detectPII } from '../src/features/document-analysis/index.js';

describe('두 글자 이름: 등기부 "○○의 주소" 줄 (v1: 2자 소유자 14명을 모두 놓침)', () => {
  it('"한철의 주소 …"의 이름을 다시 찾는다', () => {
    const r = findKnownNames('1-1 1번등기명의인표시 2022년5월30일 한철의 주소 서울특별시 양천구 가상로', ['한철']);
    expect(r.map((x) => x.value)).toEqual(['한철']);
  });

  it('"한철의 지분"도 찾는다', () => {
    expect(findKnownNames('한철의 지분 전부이전', ['한철']).length).toBe(1);
  });

  it('다른 조사·낱말이 붙은 두 글자는 지금처럼 찾지 않는다 ("강도의 침입", "강도가")', () => {
    expect(findKnownNames('강도의 침입에 대비한다. 강도가 들었다.', ['강도'])).toEqual([]);
  });

  it('앞뒤가 비어 있으면 지금처럼 찾는다', () => {
    expect(findKnownNames('채무자 강도\n소유자 강도 610213-*******', ['강도']).length).toBe(2);
  });
});

describe('호수로 끝난 주소의 다음 줄 "(동 이름,건물 이름)" (v2: 건물 이름이 AI 글에 남음)', () => {
  it('윗줄이 "…1407호"로 끝나면 아랫줄 맨 앞 괄호를 잇는다', () => {
    const r = findAddressContinuation('(가람동,가상타워)', false, false, false, true);
    expect(r?.value).toBe('(가람동,가상타워)');
  });

  it('동 이름만 있는 괄호도 잇는다', () => {
    expect(findAddressContinuation('(가상동) 공동담보 지분 전부', false, false, false, true)?.value).toBe('(가상동)');
  });

  it('동 이름으로 시작하지 않는 괄호는 잇지 않는다', () => {
    expect(findAddressContinuation('(서명 또는 인)', false, false, false, true)).toBeNull();
  });

  it('윗줄이 호수로 끝나지 않았으면 괄호 줄을 잇지 않는다 (지금과 같음)', () => {
    expect(findAddressContinuation('(가람동,가상타워)')).toBeNull();
  });

  it('등기부 을구: 줄이 바뀐 주소의 괄호까지 주소로 찾는다', () => {
    const text = '채무자 가나다\n서울특별시 영등포구 가상로34길 66, 1407호\n(가람동,가상타워)\n근저당권자 주식회사가상은행';
    const doc = {
      documentId: 'doc-reg',
      documentType: 'REGISTRY',
      sourceType: 'TEXT_PDF',
      pages: [{ pageIndex: 0, width: 1000, height: 1414, blocks: [{ blockId: 'b0', text, bbox: { x: 0, y: 0, width: 1, height: 1 } }] }],
    };
    const r = detectPII(/** @type {any} */ (doc));
    if (!r.ok) throw new Error('detectPII 실패');
    const values = r.data.map((/** @type {any} */ f) => f.value);
    expect(values).toContain('(가람동,가상타워)');
  });
});

describe('"임대인 몫까지"의 "몫까지"는 이름이 아니다 (v1: 과잉 마스킹 21건)', () => {
  it('특약 문장의 "몫까지"를 이름으로 찾지 않는다', () => {
    const r = findLabeledNames('2. 중개수수료는 임대인 몫까지 임차인이 모두 낸다.');
    expect(r.map((x) => x.value)).not.toContain('몫까지');
  });

  it('"몫"으로 시작하지 않는 진짜 이름은 지금처럼 찾는다', () => {
    expect(findLabeledNames('임대인 가나다 (서명 또는 인)').map((x) => x.value)).toContain('가나다');
  });
});
