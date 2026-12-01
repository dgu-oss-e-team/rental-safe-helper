// PART 2. 법무부 주택임대차표준계약서 (HWP 원본 서식에 가짜 값을 채워 PDF로 읽은 줄 모양)
// 서명란이 세로 칸 이름("임 / 대 / 인")이고 칸이 좁아서, 이름·번호가 칸 이름과 다른 줄로 나오거나 두 줄로 나뉜다.
// 고치기 전: 임대인을 못 읽어 "소유자 = 임대인?"이 확인 불가, 중개사 이름·나뉜 번호·임차인 이름 조각이 AI 글에 남음.
// 이름·번호·주소는 모두 가짜다.
import { describe, it, expect } from 'vitest';
import { analyzeReadDocuments, prepareForAi } from '../src/app/pipeline.js';
import { verticalRoleOf, isAgentRow, findSignatureCellNames, findPeople } from '../src/features/document-analysis/name-detector.js';
import { findDanglingNumberHeads, findDanglingNumberTails } from '../src/features/document-analysis/pii-patterns.js';
import { findSpecialTerms, findPersonalInfoRanges } from '../src/features/document-analysis/field-extractor.js';
import { MASKING_PURPOSE, PII_TYPE, SOURCE_TYPE } from '../src/shared/document-model.js';

/** @param {string[]} lines */
const doc = (lines) => ({
  documentId: 'DOC_LEASE',
  fileName: 'lease.pdf',
  sourceType: SOURCE_TYPE.TEXT_PDF,
  pages: [
    {
      pageIndex: 0,
      width: 595,
      height: 842,
      blocks: lines.map((text, i) => ({
        blockId: `p0_b${i}`,
        text,
        bbox: { x: 0.1, y: (i + 1) / (lines.length + 2), width: 0.8, height: 0.01 },
        confidence: null,
      })),
    },
  ],
});

/** HWP 원본 서식으로 만든 가짜 계약서를 PDF로 읽은 줄 (서명란 부분, "날인" 뒤 도장 기호는 글꼴 문자로 읽힌다) */
const SIGNATURE_TABLE = [
  '본 계약을 증명하기 위하여 계약 당사자가 이의 없음을 확인하고 각각 서명․날인 후 임대인, 임차인, 개업공인중개사는',
  '매 장마다 간인하여, 각각 1통씩 보관한다. 2027년 2월 10일',
  '주 소 경기도 가상시 가상구 가상로 88, 503호(가상동)',
  '임 서명 또는',
  '대 주민등록번호 750101-1****** 전 화 010-3304-7716 성 명 김가짜',
  '인 날인',
  '대 리 인 주 소 주민등록번호 성 명',
  '주 소 서울특별시 중구 가상로 30, 가상기숙사 B동 512호',
  '임 TRAN MINH 서명 또는',
  '차 주민등록번호 020514-5837261 전 화 010-4417-2093 성 명',
  '인 ANH 날인',
  '대 리 인 주 소 주민등록번호 성 명',
  '서울특별시 중구 가상로 12, 1층',
  '사무소소재지 사무소소재지',
  '(가상동)',
  '개 사무소명칭 가상공인중개사사무소 사무소명칭',
  '업 박가상',
  '공 대 표 서명 및 날인 대 표 서명 및 날인',
  '인',
  '중 11140-2019- 02-2265-',
  '개',
  '등 록 번 호 전화 등 록 번 호 전화',
  '사',
  '00321 0147',
  '최가상',
  '소속공인중개사 서명 및 날인 소속공인중개사 서명 및 날인',
];
const LEASE = [
  '주택임대차표준계약서 ■보증금 있는 월세',
  '임대인( 김가짜 )과 임차인( TRAN MINH ANH )은 아래와 같이 임대차 계약을 체결한다',
  '소 재 지 서울특별시 중구 가상동2가 47-12 가상하우스 제4층 제402호',
  '보 증 금 금 일천만원정(\\10,000,000)',
  '차임( 월세) 금 육십오만원정은 매월 25일에 지불한다(입금계좌: 신한은행 110-482-339201 예금주 이가상)',
  '[특약사항]',
  'Ÿ 상세주소가 없는 경우 임차인의 상세주소부여 신청에 대한 소유자 동의여부 ( □ 동의 □ 미동의)',
  '1. 임차인은 반려동물을 기르지 않는다.',
  ...SIGNATURE_TABLE,
  '별지1)',
  '□ 있음(중개대상물 확인·설명서 제2쪽 Ⅱ. 개업공인중개사 세부 확인사항 기재)',
];

describe('PART 2 주택임대차표준계약서: 세로 칸 이름 "임 / 대 / 인"', () => {
  it('윗줄이 "임", 이 줄이 "대"·"차"로 시작하면 임대인·임차인 칸이다', () => {
    expect(verticalRoleOf('임 서명 또는', '대 주민등록번호 750101-1****** 성 명 김가짜')).toBe('LANDLORD');
    expect(verticalRoleOf('임 TRAN MINH 서명 또는', '차 주민등록번호 020514-5837261 성 명')).toBe('TENANT');
  });

  it('"대 리 인" 줄, 윗줄이 "임"이 아닌 줄은 아니다', () => {
    expect(verticalRoleOf('인 날인', '대 리 인 주 소 주민등록번호 성 명')).toBeNull();
    expect(verticalRoleOf('임대인은 계약 존속 중', '대 주민등록번호 750101-1******')).toBeNull();
    expect(verticalRoleOf('', '대 주민등록번호')).toBeNull();
  });

  it('임대인 칸의 "성 명 김가짜"는 임대인, 같은 줄 번호에서 생년월일을 읽는다', () => {
    const [p] = findPeople('대 주민등록번호 750101-1****** 전 화 010-3304-7716 성 명 김가짜', 'LANDLORD');
    expect(p).toMatchObject({ value: '김가짜', role: 'LANDLORD', birthDate: '750101' });
  });
});

describe('PART 2 주택임대차표준계약서: 서명란 이름', () => {
  it('다음 줄이 "대 표 서명 및 날인"·"소속공인중개사 서명 및 날인"이면 이름만 있는 줄은 중개사 이름이다', () => {
    expect(findSignatureCellNames('업 박가상', '공 대 표 서명 및 날인 대 표 서명 및 날인')).toEqual([
      expect.objectContaining({ value: '박가상', role: 'BROKER', start: 2, end: 5 }),
    ]);
    expect(findSignatureCellNames('최가상', '소속공인중개사 서명 및 날인')).toEqual([
      expect.objectContaining({ value: '최가상', role: 'BROKER', start: 0 }),
    ]);
  });

  it('두 줄로 나뉜 영문 이름 조각을 찾는다 (역할 없이 가리기만)', () => {
    expect(findSignatureCellNames('임 TRAN MINH 서명 또는', '')).toEqual([
      expect.objectContaining({ value: 'TRAN MINH', role: null, start: 2 }),
    ]);
    expect(findSignatureCellNames('인 ANH 날인', '')).toEqual([expect.objectContaining({ value: 'ANH', role: null })]);
  });

  it('같은 줄에서 칸 이름 뒤에 온 이름: "대 표 서명 및 날인 박가상 ㊞"', () => {
    expect(findSignatureCellNames('대 표 서명 및 날인 박가상 ㊞ 대 표 서명 및 날인 ㊞', '')).toEqual([
      expect.objectContaining({ value: '박가상', role: 'BROKER' }),
    ]);
  });

  it('칸 이름만 있는 줄, 다음 줄이 서명 칸이 아닌 줄은 이름이 아니다', () => {
    expect(findSignatureCellNames('임 서명 또는', '대 주민등록번호')).toEqual([]);
    expect(findSignatureCellNames('인 날인', '대 리 인 주 소')).toEqual([]);
    expect(findSignatureCellNames('최가상', '등 록 번 호 전화')).toEqual([]);
    expect(findSignatureCellNames('업 OK', '공 대 표 서명 및 날인')).toEqual([]);
  });
});

describe('PART 2 좁은 칸에서 두 줄로 나뉜 번호', () => {
  it('하이픈으로 끝난 윗조각: 0으로 시작하면 전화번호, 아니면 등록번호', () => {
    expect(findDanglingNumberHeads('중 11140-2019- 02-2265-')).toEqual([
      { type: PII_TYPE.REGISTRY_ID, value: '11140-2019-', start: 2, end: 13 },
      { type: PII_TYPE.PHONE_NUMBER, value: '02-2265-', start: 14, end: 22 },
    ]);
  });

  it('완전한 번호, 날짜·금액은 윗조각이 아니다', () => {
    expect(findDanglingNumberHeads('전화 02-2265-0147 등록 11140-2019-00321')).toEqual([]);
    expect(findDanglingNumberHeads('2027년 2월 10일 금 10,000,000원')).toEqual([]);
  });

  it('숫자 조각만 있는 줄이면 윗조각 순서대로 종류를 붙인다', () => {
    const types = [PII_TYPE.REGISTRY_ID, PII_TYPE.PHONE_NUMBER];
    expect(findDanglingNumberTails('00321 0147', types).map((t) => [t.type, t.value])).toEqual([
      [PII_TYPE.REGISTRY_ID, '00321'],
      [PII_TYPE.PHONE_NUMBER, '0147'],
    ]);
    expect(findDanglingNumberTails('사 00321 0147', types)).toHaveLength(2);
  });

  it('윗조각이 없거나 숫자 외 글자가 있는 줄은 아랫조각이 아니다', () => {
    expect(findDanglingNumberTails('00321 0147', [])).toEqual([]);
    expect(findDanglingNumberTails('등 록 번 호 전화', [PII_TYPE.REGISTRY_ID])).toEqual([]);
    expect(findDanglingNumberTails('- 3 / 5 -', [PII_TYPE.REGISTRY_ID])).toEqual([]);
  });
});

describe('PART 2 특약: 글자마다 띄어 읽힌 "본 계 약 을 증 명"에서 끝난다', () => {
  it('서명란 줄을 특약으로 읽지 않는다', () => {
    const terms = findSpecialTerms([
      '[특약사항]',
      '1. 임차인은 반려동물을 기르지 않는다.',
      '본 계 약 을 증 명 하 기 위 하 여 계 약 당 사 자 가 이 의 없 음 을 확 인 하 고',
      '대 주민등록번호 750101-1****** 성 명 김가짜',
    ]);
    expect(terms).toEqual(['1. 임차인은 반려동물을 기르지 않는다.']);
  });
});

// #410 머지 후 정연님 확인: 세로 칸 이름 줄이 인적사항 범위에 안 잡혀서 "대 리 인" 줄만 요약으로 바뀌고
// 임대인·임차인·중개사 칸은 가린 원문으로 갔다 (개인정보는 다 가려졌지만 요약이 안 됨)
describe('PART 2 인적사항 범위: 세로 칸 이름 서명란', () => {
  it('서명란 전체(임대인 주소 줄 ~ 소속공인중개사 줄)가 한 범위다', () => {
    const lines = LEASE;
    const from = lines.indexOf('주 소 경기도 가상시 가상구 가상로 88, 503호(가상동)');
    const to = lines.indexOf('소속공인중개사 서명 및 날인 소속공인중개사 서명 및 날인');
    const ranges = findPersonalInfoRanges(lines);
    expect(ranges).toContainEqual({ startLine: from, endLine: to });
  });

  it('특약·본문·"본 계약을 증명" 줄은 범위에 넣지 않는다', () => {
    const ranges = findPersonalInfoRanges(LEASE);
    const inRange = (/** @type {number} */ i) => ranges.some((r) => r.startLine <= i && i <= r.endLine);
    for (const text of ['1. 임차인은 반려동물을 기르지 않는다.', SIGNATURE_TABLE[0], SIGNATURE_TABLE[1], '별지1)']) {
      expect(inRange(LEASE.indexOf(text)), text).toBe(false);
    }
  });

  it('세로 글자가 이어지지 않으면(한 글자 줄이 우연히 있을 뿐) 범위가 아니다', () => {
    expect(findPersonalInfoRanges(['임 대충 적은 메모', '다른 줄', '인 날인'])).toEqual([]);
  });

  it('사기 위험 확인: 계약서 인적사항 칸이 요약으로 바뀌고 서명란 원문은 가지 않는다', () => {
    const r = analyzeReadDocuments({ files: [], documents: [doc(LEASE)] });
    if (!r.ok) throw new Error('분석 실패');
    const p = prepareForAi(r.data, MASKING_PURPOSE.FRAUD_CHECK);
    if (!p.ok) throw new Error('보내기 전 검사에서 멈춤');
    expect(p.data.sending.map((s) => s.mode)).toContain('PARTY_SUMMARY');
    const text = Object.values(p.data.sentText).join('\n');
    expect(text).not.toContain('주민등록번호');
    expect(text).not.toContain('서명 및 날인');
    expect(text).toContain('Landlord:');
  });
});

describe('PART 2 → 전체: 주택임대차표준계약서 한 장', () => {
  it('임대인 김가짜(생년월일 750101)와 예금주를 읽는다', () => {
    const r = analyzeReadDocuments({ files: [], documents: [doc(LEASE)] });
    if (!r.ok) throw new Error('분석 실패');
    const contract = r.data.fields.contract;
    expect(contract.landlords.map((p) => [p.name, p.birthDate])).toEqual([['김가짜', '750101']]);
    expect(contract.accountHolders.map((p) => p.name)).toEqual(['이가상']);
  });

  // #410 정연님 리뷰: "임 / 대 / 인" 칸의 역할이 바로 아래 "대 리 인" 줄까지 이어져 대리인이 임대인으로 잡혔다
  it('"대 리 인" 줄의 이름은 임대인·임차인이 아니다 (역할 없이 가리기만)', () => {
    expect(isAgentRow('대 리 인 주 소 주민등록번호 성 명')).toBe(true);
    expect(isAgentRow('대리인 성명 정대리')).toBe(true);
    expect(isAgentRow('대 주민등록번호 750101-1****** 성 명 김가짜')).toBe(false);
    const withAgents = LEASE.map((line, i) =>
      line !== '대 리 인 주 소 주민등록번호 성 명'
        ? line
        : i < LEASE.indexOf('임 TRAN MINH 서명 또는')
          ? '대 리 인 주 소 서울특별시 중구 가상로 7 주민등록번호 800202-1****** 성 명 정대리'
          : '대 리 인 주 소 서울특별시 중구 가상로 9 주민등록번호 810303-2****** 성 명 한대리',
    );
    const r = analyzeReadDocuments({ files: [], documents: [doc(withAgents)] });
    if (!r.ok) throw new Error('분석 실패');
    const { landlords, tenants } = r.data.fields.contract;
    expect(landlords.map((p) => p.name)).toEqual(['김가짜']);
    expect(tenants.map((p) => p.name)).not.toContain('한대리');
    const names = r.data.findings.filter((f) => f.type === PII_TYPE.PERSON_NAME);
    expect(names.find((f) => f.value === '정대리')?.role ?? null).toBeNull();
    expect(names.find((f) => f.value === '한대리')?.role ?? null).toBeNull();
    const p = prepareForAi(r.data, MASKING_PURPOSE.FRAUD_CHECK);
    if (!p.ok) throw new Error('보내기 전 검사에서 멈춤');
    const text = Object.values(p.data.sentText).join('\n');
    for (const value of ['정대리', '한대리', '800202', '810303']) expect(text, value).not.toContain(value);
  });

  it('"동의여부", "세부"는 이름으로 잡지 않는다', () => {
    const r = analyzeReadDocuments({ files: [], documents: [doc(LEASE)] });
    if (!r.ok) throw new Error('분석 실패');
    const names = r.data.findings.filter((f) => f.type === PII_TYPE.PERSON_NAME).map((f) => f.value);
    expect(names).not.toContain('동의여부');
    expect(names).not.toContain('세부');
  });

  it.each(Object.values(MASKING_PURPOSE))('%s: 중개사 이름, 나뉜 번호, 임차인 이름 조각이 AI 글에 남지 않는다', (purpose) => {
    const r = analyzeReadDocuments({ files: [], documents: [doc(LEASE)] });
    if (!r.ok) throw new Error('분석 실패');
    const p = prepareForAi(r.data, purpose);
    if (!p.ok) throw new Error('보내기 전 검사에서 멈춤');
    const text = Object.values(p.data.sentText).join('\n');
    for (const value of ['박가상', '최가상', '11140-2019', '00321', '02-2265', '0147', 'TRAN', 'ANH', '김가짜', '750101', '020514-5837261']) {
      expect(text, value).not.toContain(value);
    }
  });
});
