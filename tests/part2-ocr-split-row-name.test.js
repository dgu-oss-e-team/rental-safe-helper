// PART 2. 사진 OCR이 표 한 줄을 여러 블록으로 나눠 읽어 이름만 혼자 남은 경우
// 시연용 가짜 계약서(scripts/sample-docs/sample-lease.html)를 인쇄해 찍은 흐린 사진에서
// "소속공인중개사 | 백소윤 | (서명 및 인)" 줄이 세 블록으로 나뉘어 "백소윤"이 가려지지 않았다.
// 같은 높이(bbox y가 겹침)의 왼쪽 칸 이름 / 오른쪽 서명란 표시로 이름을 알아본다.
// 이름·번호·주소는 모두 가짜다.
import { describe, it, expect } from 'vitest';
import { detectPII } from '../src/features/document-analysis/index.js';
import { findNameBesideRowLabel } from '../src/features/document-analysis/name-detector.js';
import { PII_TYPE, SOURCE_TYPE } from '../src/shared/document-model.js';

/**
 * 블록 하나: [글, x, y, width] (높이는 0.012)
 * @typedef {[string, number, number, number]} Cell
 */

/** @param {Cell[]} cells @param {string} sourceType */
const docOf = (cells, sourceType = SOURCE_TYPE.IMAGE) => ({
  documentId: 'split',
  fileName: 'split.jpg',
  sourceType,
  pages: [
    {
      pageIndex: 0,
      width: 1240,
      height: 1754,
      blocks: cells.map(([text, x, y, width], i) => ({
        blockId: `p0_b${i}`,
        text,
        bbox: { x, y, width, height: 0.012 },
        confidence: sourceType === SOURCE_TYPE.TEXT_PDF ? null : 0.7,
      })),
    },
  ],
});

/** detectPII 결과의 이름 (탐지 결과에는 역할이 없다. 역할은 아래 findNameBesideRowLabel 테스트에서 본다) @param {any} doc */
const namesOf = (doc) => {
  const r = detectPII(doc);
  expect(r.ok).toBe(true);
  return r.data.filter((f) => f.type === PII_TYPE.PERSON_NAME).map((f) => f.value);
};

/** 1쪽 표 아래쪽 중개사 칸 (사진에서 읽힌 그대로: 대표자 줄은 한 줄, 소속공인중개사 줄은 세 조각) */
const BROKER_ROWS = /** @type {Cell[]} */ ([
  ['개업공인중개사 사무소명칭 가상공인중개사사무소', 0.06, 0.80, 0.6],
  ['대표자 성명 김삿갓 (서명 및 인)', 0.06, 0.82, 0.6],
  ['소속공인중개사', 0.06, 0.84, 0.16],
  ['백소윤', 0.30, 0.8405, 0.08],
  ['(서명 및 인)', 0.50, 0.8395, 0.12],
]);

describe('PART 2 사진 서류: 같은 높이 칸 이름 옆에 혼자 남은 이름', () => {
  it('"소속공인중개사" / "백소윤" / "(서명 및 인)"으로 나뉘어도 백소윤을 이름으로 찾는다', () => {
    const r = detectPII(docOf(BROKER_ROWS));
    const hit = r.data.find((f) => f.value === '백소윤');
    expect(hit).toMatchObject({ type: PII_TYPE.PERSON_NAME, blockId: 'p0_b3' });
    expect(namesOf(docOf(BROKER_ROWS))).toEqual(['김삿갓', '백소윤']);
  });

  it('블록 순서가 뒤섞여도(이름 블록이 먼저) 위치로 찾는다', () => {
    const [a, b, c, d, e] = BROKER_ROWS;
    expect(namesOf(docOf([a, b, d, e, c]))).toContain('백소윤');
  });

  it('왼쪽 칸 이름이 빠지고 오른쪽 "(서명 및 인)"만 같은 높이에 있어도 이름으로 찾는다 (역할 없음)', () => {
    const names = namesOf(
      docOf([
        ['백소윤', 0.30, 0.84, 0.08],
        ['(서명 및 인)', 0.50, 0.84, 0.12],
      ]),
    );
    expect(names).toEqual(['백소윤']);
  });

  it('"대표자 성명", "성명(법인명)" 칸 옆 이름도 찾는다', () => {
    expect(
      namesOf(
        docOf([
          ['대표자 성명', 0.06, 0.5, 0.15],
          ['김삿갓', 0.3, 0.5, 0.08],
        ]),
      ),
    ).toEqual(['김삿갓']);
    expect(
      namesOf(
        docOf([
          ['임차인', 0.06, 0.3, 0.1],
          ['성명(법인명)', 0.06, 0.5, 0.15],
          ['홍길동', 0.3, 0.5, 0.08],
        ]),
      ),
    ).toEqual(['홍길동']);
  });

  it('높이가 다르면(다른 줄) 이웃으로 보지 않는다', () => {
    expect(
      namesOf(
        docOf([
          ['소속공인중개사', 0.06, 0.84, 0.16],
          ['백소윤', 0.30, 0.90, 0.08],
        ]),
      ),
    ).toEqual([]);
  });

  it('칸 이름 낱말(notNames)·라벨 낱말은 칸 옆에 혼자 있어도 이름이 아니다', () => {
    expect(
      namesOf(
        docOf([
          ['소속공인중개사', 0.06, 0.84, 0.16],
          ['성명', 0.30, 0.84, 0.05],
          ['(서명 및 인)', 0.50, 0.84, 0.12],
        ]),
      ),
    ).toEqual([]);
    expect(
      namesOf(
        docOf([
          ['임대인', 0.06, 0.5, 0.1],
          ['주소', 0.3, 0.5, 0.05],
        ]),
      ),
    ).toEqual([]);
  });

  it('본문 문단 줄 옆의 낱말, 라벨이 아닌 칸 옆 낱말은 이름이 아니다', () => {
    expect(
      namesOf(
        docOf([
          ['임대인과 임차인은 아래와 같이 계약을', 0.06, 0.4, 0.6],
          ['체결한다', 0.7, 0.4, 0.1],
          ['보증금', 0.06, 0.45, 0.1],
          ['일금', 0.3, 0.45, 0.05],
        ]),
      ),
    ).toEqual([]);
  });

  it('글자 PDF에는 쓰지 않는다 (칸 이름이 남아서 라벨 규칙으로 찾는다)', () => {
    const names = namesOf(
      docOf(
        [
          ['백소윤', 0.30, 0.84, 0.08],
          ['(서명 및 인)', 0.50, 0.84, 0.12],
        ],
        SOURCE_TYPE.TEXT_PDF,
      ),
    );
    expect(names).toEqual([]);
  });
});

describe('findNameBesideRowLabel', () => {
  it('왼쪽 칸 라벨에 맞는 역할을 붙인다', () => {
    const [hit] = findNameBesideRowLabel(' 백소윤 |', { left: '소속공인중개사' });
    expect(hit).toMatchObject({ value: '백소윤', role: 'BROKER', start: 1, end: 4 });
  });

  it('"대표자 성명" 옆은 역할 없이, "성명(법인명)" 옆은 이어받은 역할로, 서명란 표시만 있으면 역할 없이', () => {
    expect(findNameBesideRowLabel('김삿갓', { left: '대표자 성명' }, 'LANDLORD')).toMatchObject([{ value: '김삿갓', role: null }]);
    expect(findNameBesideRowLabel('홍길동', { left: '성명(법인명)' }, 'TENANT')).toMatchObject([{ value: '홍길동', role: 'TENANT' }]);
    expect(findNameBesideRowLabel('백소윤', { right: '(서명 및 인)' }, 'BROKER')).toMatchObject([{ value: '백소윤', role: null }]);
    expect(findNameBesideRowLabel('백소윤', {}, 'BROKER')).toEqual([]);
  });

  it('이름 앞에 표 칸 선·콜론이 붙어도 찾고, 위치는 이름 글자만 가리킨다 (#439 리뷰)', () => {
    expect(findNameBesideRowLabel('| 백소윤', { left: '소속공인중개사' })).toMatchObject([
      { value: '백소윤', role: 'BROKER', start: 2, end: 5 },
    ]);
    expect(findNameBesideRowLabel(': 홍길동', { left: '성명' }, 'TENANT')).toMatchObject([
      { value: '홍길동', role: 'TENANT', start: 2, end: 5 },
    ]);
    expect(findNameBesideRowLabel('| 백소윤', { right: '(서명 및 인)' })).toMatchObject([
      { value: '백소윤', role: null, start: 2, end: 5 },
    ]);
    // 표 칸 선 뒤라도 칸 이름 낱말은 이름이 아니다
    expect(findNameBesideRowLabel('| 성명', { left: '소속공인중개사' })).toEqual([]);
  });

  it('이웃을 함수로 넘기면 이름 모양 블록일 때만 부른다', () => {
    let calls = 0;
    const row = () => {
      calls += 1;
      return { left: '소속공인중개사' };
    };
    expect(findNameBesideRowLabel('계약을 체결한다', row)).toEqual([]);
    expect(calls).toBe(0);
    expect(findNameBesideRowLabel('백소윤', row)).toMatchObject([{ value: '백소윤', role: 'BROKER' }]);
    expect(calls).toBe(1);
  });

  it('블록에 낱말이 여럿이면 찾지 않는다', () => {
    expect(findNameBesideRowLabel('백소윤 가상구', { left: '소속공인중개사' })).toEqual([]);
    expect(findNameBesideRowLabel('계약을 체결한다', { right: '(서명 및 인)' })).toEqual([]);
  });

  it('조사가 붙은 칸 이름 낱말은 이름이 아니다', () => {
    expect(findNameBesideRowLabel('자산에', { left: '임대인' })).toEqual([]);
  });
});
