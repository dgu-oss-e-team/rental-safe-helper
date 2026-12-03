// PART 4. 보내기 전 검사: 사진 서류에서 칸 이름 옆에 이름 한 단어만 남은 줄 (#439 후속)
// 흐린 사진에서 OCR이 "소속공인중개사" / "백소윤" / "(서명 및 인)"을 세 블록으로 나눠 읽으면 이름 줄에 역할 낱말이 없어서
// findPhotoLeftover가 못 봤다. PART 2 탐지가 또 놓쳐도 여기서 멈춘다. 예시는 모두 가짜 값이다.
import { describe, it, expect } from 'vitest';
import { findLoneNameBesideLabel, validateMaskedText } from '../src/features/masking/masking-validator.js';
import { analyzeReadDocuments, prepareForAi, blockNeighborsOf } from '../src/app/pipeline.js';
import { MASKING_PURPOSE, SOURCE_TYPE } from '../src/shared/document-model.js';

const EMPTY_PLAN = { purpose: MASKING_PURPOSE.FRAUD_CHECK, items: [] };

describe('findLoneNameBesideLabel', () => {
  it('왼쪽 칸 이름 옆, 또는 오른쪽 서명란 옆에 이름 한 단어만 있으면 찾는다', () => {
    expect(findLoneNameBesideLabel('백소윤', { left: ['소속공인중개사'] })).toBe(true);
    expect(findLoneNameBesideLabel('| 백소윤 |', { left: ['소속공인중개사 |'] })).toBe(true);
    expect(findLoneNameBesideLabel('김삿갓', { left: ['대표자 성명'] })).toBe(true);
    expect(findLoneNameBesideLabel('홍길동', { left: ['성명(법인명) :'] })).toBe(true);
    expect(findLoneNameBesideLabel('남궁가상', { left: ['임차인'] })).toBe(true);
    expect(findLoneNameBesideLabel('백소윤', { left: ['가상공인중개사사무소'], right: ['(서명 및 인)'] })).toBe(true);
    expect(findLoneNameBesideLabel('백소윤', { right: ['| (서명 또는 날인)'] })).toBe(true);
  });

  it('칸 이름·서명란 이웃이 없으면 찾지 않는다', () => {
    expect(findLoneNameBesideLabel('백소윤', {})).toBe(false);
    expect(findLoneNameBesideLabel('백소윤', { left: ['보증금'], right: ['일금'] })).toBe(false);
    // 칸 이름이 앞이 아니라 뒤에 있는 글: "공인중개사 사무소"는 칸 이름으로 끝나지 않는다
    expect(findLoneNameBesideLabel('백소윤', { left: ['공인중개사 사무소'] })).toBe(false);
    // 낱말 중간에 붙은 역할 낱말 ("가상임대인"은 칸 이름이 아니다)
    expect(findLoneNameBesideLabel('백소윤', { left: ['가상임대인'] })).toBe(false);
  });

  it('윗줄·아랫줄은 줄 전체가 칸 이름·서명란 표시일 때만 이웃으로 본다', () => {
    expect(findLoneNameBesideLabel('백소윤', { above: ['소속공인중개사'] })).toBe(true);
    expect(findLoneNameBesideLabel('김삿갓', { above: ['| 대표자 성명 :'] })).toBe(true);
    expect(findLoneNameBesideLabel('홍길동', { above: ['임차인 성명(법인명)'] })).toBe(true);
    expect(findLoneNameBesideLabel('백소윤', { below: ['(서명 및 인)'] })).toBe(true);
    expect(findLoneNameBesideLabel('백소윤', { below: ['(서명 또는 인) ㊞'] })).toBe(true);
    // 서명란 표시 뒤에 다른 글이 이어지는 아랫줄은 이웃이 아니다
    expect(findLoneNameBesideLabel('백소윤', { below: ['(서명 및 인) 2026년 1월 1일 계약한다'] })).toBe(false);
  });

  it('문장 중간에서 바뀐 줄의 낱말에는 멈추지 않는다 (#440 리뷰)', () => {
    const above = ['보증금은 계약 종료 후 임차인'];
    for (const word of ['부담한다', '지급한다', '반환한다', '한다', '하기로', '이후', '연장', '정산', '조건', '한국', '이상']) {
      expect(findLoneNameBesideLabel(word, { above }), word).toBe(false);
    }
  });

  it('동사 어미로 끝나는 낱말은 칸 이름 옆이라도 이름이 아니다 ("한"으로 끝나는 이름은 본다)', () => {
    for (const word of ['부담한다', '지급한다', '하기로', '정산된다', '부담합니다']) {
      expect(findLoneNameBesideLabel(word, { left: ['임차인'] }), word).toBe(false);
    }
    expect(findLoneNameBesideLabel('김정한', { left: ['임차인'] })).toBe(true);
  });

  it('이름 한 단어가 아닌 줄, 칸 낱말·제외 낱말, 성씨로 시작하지 않는 낱말은 이름이 아니다', () => {
    const left = ['소속공인중개사'];
    for (const line of ['백소윤 가상구', '계약을 체결한다', '성명', '주소', '부담', '부담이', '전입신고', '[Broker_A]', '[REDACTED]', '', '확인', 'SATO']) {
      expect(findLoneNameBesideLabel(line, { left }), line).toBe(false);
    }
  });
});

describe('PART 4 칸 이름 옆 혼자 남은 이름 (validateMaskedText)', () => {
  const ROW = '소속공인중개사\n백소윤\n(서명 및 인)';

  it('사진 서류의 가린 글에 남아 있으면 멈추고, 그 줄을 where로 알려 준다', () => {
    const r = validateMaskedText({ PHOTO: ROW }, [], EMPTY_PLAN, undefined, {
      photoDocumentIds: ['PHOTO'],
      lineBlocks: { PHOTO: ['b0', 'b1', 'b2'] },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).not.toContain('백소윤');
    expect(/** @type {any} */ (r).where).toEqual([{ documentId: 'PHOTO', blockId: 'b1', lineIndex: 1 }]);
  });

  it('글자 PDF는 보지 않는다', () => {
    expect(validateMaskedText({ TEXT: ROW }, [], EMPTY_PLAN, undefined, { photoDocumentIds: ['PHOTO'] }).ok).toBe(true);
  });

  it('가명으로 바뀌었거나 사용자가 해제한(KEEP) 이름은 멈추지 않는다', () => {
    const masked = '소속공인중개사\n[Broker_A]\n(서명 및 인)';
    expect(validateMaskedText({ PHOTO: masked }, [], EMPTY_PLAN, undefined, { photoDocumentIds: ['PHOTO'] }).ok).toBe(true);
    const finding = { id: 'F1', type: 'PERSON_NAME', value: '백소윤', documentId: 'PHOTO' };
    const keep = { purpose: MASKING_PURPOSE.FRAUD_CHECK, items: [{ findingId: 'F1', action: 'KEEP' }] };
    expect(validateMaskedText({ PHOTO: ROW }, [/** @type {any} */ (finding)], /** @type {any} */ (keep), undefined, { photoDocumentIds: ['PHOTO'] }).ok).toBe(true);
  });

  it('문장 중간에서 줄이 바뀐 사진 서류 글에는 멈추지 않는다 (#440 리뷰)', () => {
    const text = '관리비 및 수리비는 임차인\n부담한다\n보증금은 계약 종료 후 임차인\n한국\n임대인';
    expect(validateMaskedText({ PHOTO: text }, [], EMPTY_PLAN, undefined, { photoDocumentIds: ['PHOTO'] }).ok).toBe(true);
  });

  it('윗줄·아랫줄은 다른 서류의 줄이면 이웃으로 보지 않는다', () => {
    const r = validateMaskedText({ A: '소속공인중개사', PHOTO: '백소윤' }, [], EMPTY_PLAN, undefined, { photoDocumentIds: ['PHOTO'] });
    expect(r.ok).toBe(true);
  });

  it('블록 순서가 섞여 윗줄·아랫줄이 칸 이름이 아니어도 같은 높이 이웃 칸(blockNeighbors)으로 멈춘다', () => {
    const text = '가상공인중개사사무소\n백소윤\n2026년 1월 1일';
    const options = { photoDocumentIds: ['PHOTO'], lineBlocks: { PHOTO: ['b0', 'b1', 'b2'] } };
    expect(validateMaskedText({ PHOTO: text }, [], EMPTY_PLAN, undefined, options).ok).toBe(true);
    const r = validateMaskedText({ PHOTO: text }, [], EMPTY_PLAN, undefined, {
      ...options,
      blockNeighbors: { PHOTO: { b1: { left: '소속공인중개사', right: '' } } },
    });
    expect(r.ok).toBe(false);
  });
});

/** @param {[string, number, number, number][]} cells [글, x, y, width] @param {string} sourceType */
const docOf = (cells, sourceType = SOURCE_TYPE.IMAGE) => ({
  documentId: 'L',
  fileName: 'L.jpg',
  sourceType,
  pages: [
    {
      pageIndex: 0,
      width: 1240,
      height: 1754,
      blocks: cells.map(([text, x, y, width], i) => ({
        blockId: `b${i}`,
        text,
        bbox: { x, y, width, height: 0.012 },
        confidence: sourceType === SOURCE_TYPE.TEXT_PDF ? null : 0.9,
      })),
    },
  ],
});

describe('blockNeighborsOf (pipeline)', () => {
  it('이름 모양 한 단어 블록에만 같은 높이 왼쪽·오른쪽 블록 글을 붙인다', () => {
    const doc = docOf([
      ['소속공인중개사', 0.06, 0.84, 0.16],
      ['(서명 및 인)', 0.5, 0.84, 0.12],
      ['백소윤', 0.3, 0.8405, 0.08],
      ['표준임대차계약서', 0.3, 0.1, 0.3],
    ]);
    expect(blockNeighborsOf([doc])).toEqual({ L: { b2: { left: '소속공인중개사', right: '(서명 및 인)' } } });
  });
});

describe('전체 흐름 (prepareForAi)', () => {
  const ROWS = /** @type {[string, number, number, number][]} */ ([
    ['표준임대차계약서', 0.3, 0.05, 0.3],
    ['임대인 성명 김가상', 0.06, 0.2, 0.6],
    ['소속공인중개사', 0.06, 0.84, 0.16],
    ['백소윤', 0.3, 0.8405, 0.08],
    ['(서명 및 인)', 0.5, 0.8395, 0.12],
  ]);

  it('나뉜 줄의 이름은 PART 2가 찾아 가리므로 검사가 잘못 멈추지 않는다', () => {
    const a = analyzeReadDocuments({ files: [], documents: [docOf(ROWS)] }).data;
    const r = prepareForAi(a, MASKING_PURPOSE.FRAUD_CHECK);
    expect(r.ok).toBe(true);
  });

  it('PART 2가 놓쳤다면(사용자가 탐지를 지운 것과 같은 상황) 보내기 전 검사가 멈추고 그 줄을 알려 준다', () => {
    const a = analyzeReadDocuments({ files: [], documents: [docOf(ROWS)] }).data;
    // 탐지 결과에서 백소윤을 빼서 탐지가 놓친 상황을 만든다
    const missed = { ...a, findings: a.findings.filter((/** @type {any} */ f) => f.value !== '백소윤') };
    const r = /** @type {any} */ (prepareForAi(missed, MASKING_PURPOSE.FRAUD_CHECK));
    expect(r.ok).toBe(false);
    expect(r.error.message).toContain('alone in a table cell');
    expect(r.error.message).not.toContain('백소윤');
  });
});
