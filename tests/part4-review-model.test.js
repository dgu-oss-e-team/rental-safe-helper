import { describe, it, expect } from 'vitest';
import { createMaskingPlan, applyMaskingPlan, validateMaskedText } from '../src/features/masking/index.js';
import { buildReviewRows, setRowShown, addSelection, removeAdd, nextUserId, boxForValue } from '../src/features/masking/review-model.js';
import {
  mockRegistryDocument,
  mockLeaseDocument,
  mockRegistryFindings,
  mockLeaseFindings,
  mockPersonGroups,
} from '../src/shared/mock-data.js';
import { MASKING_PURPOSE, PII_TYPE } from '../src/shared/document-model.js';

const findings = [...mockRegistryFindings, ...mockLeaseFindings];
const FRAUD = MASKING_PURPOSE.FRAUD_CHECK;

/** 마스킹 계획을 만들고 확인 화면 목록까지 */
const rowsFor = (edits, groups = mockPersonGroups, list = findings, purpose = FRAUD) => {
  const plan = createMaskingPlan(list, groups, purpose, edits).data;
  return buildReviewRows({ findings: list, personGroups: groups, plan });
};
const rowOf = (rows, findingId) => rows.find((r) => r.findingIds.includes(findingId));

describe('PART 4 확인 화면 목록 (review-model)', () => {
  it('탐지 결과마다 한 줄, 같은 사람의 이름은 한 줄로 묶는다', () => {
    const groups = [
      { personId: 'P1', alias: '[Owner_A]', roles: ['OWNER', 'LANDLORD'], findingIds: ['PII_R03', 'PII_L02'], status: 'CONFIRMED' },
      { personId: 'P2', alias: '[Tenant_B]', roles: ['TENANT'], findingIds: ['PII_L04'], status: 'CONFIRMED' },
      { personId: 'P3', alias: '[AccountHolder_C]', roles: ['ACCOUNT_HOLDER'], findingIds: ['PII_L08'], status: 'AMBIGUOUS' },
    ];
    const rows = rowsFor(undefined, groups);
    expect(rowOf(rows, 'PII_R03').findingIds).toEqual(['PII_R03', 'PII_L02']);
    // 같은 사람 이름 2개가 한 줄, 등기부·계약서의 같은 주소 2개가 한 줄
    expect(rows).toHaveLength(findings.length - 2);
  });

  it('종류·원본 글자·처리 방식이 같으면 서류가 달라도 한 줄로 묶는다 (④ 목록이 너무 길어지지 않게)', () => {
    const rows = rowsFor(undefined);
    const address = rowOf(rows, 'PII_R02');
    expect(address).toMatchObject({ findingIds: ['PII_R02', 'PII_L01'], result: 'PARTIAL', resultText: '서울특별시 중구' });
    expect(address.documentIds).toHaveLength(2);
    // 한 번에 같이 풀고 같이 가린다
    expect(setRowShown(undefined, address, true).remove).toEqual(['PII_R02', 'PII_L01']);
    // 원본 글자가 다르면 따로 (주민번호 두 개)
    expect(rowOf(rows, 'PII_R04')).not.toBe(rowOf(rows, 'PII_L03'));
  });

  it('역할 없는 이름이 같은 서류의 그 사람과 같은 가명이면 그 사람 줄에 들어간다', () => {
    const base = findings.find((f) => f.id === 'PII_L04');
    const list = [base, { ...base, id: 'N1', blockId: 'X1' }];
    const groups = [{ personId: 'P2', alias: '[Tenant_B]', roles: ['TENANT'], findingIds: ['PII_L04'], status: 'CONFIRMED' }];
    const rows = rowsFor(undefined, groups, list);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'person:P2', findingIds: ['PII_L04', 'N1'], result: 'ALIAS', resultText: '[Tenant_B]' });
  });

  it('두 줄 주소는 같은 groupId 조각이 한 줄로 묶인다', () => {
    const base = findings.find((f) => f.type === PII_TYPE.ADDRESS);
    const pieces = [
      { ...base, id: 'A1', value: '서울특별시 중구', blockId: 'B1', groupId: 'G1' },
      { ...base, id: 'A2', value: '필동로 00', blockId: 'B2', groupId: 'G1' },
    ];
    const rows = rowsFor(undefined, [], pieces);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ findingIds: ['A1', 'A2'], result: 'PARTIAL', resultText: '서울특별시 중구' });
  });

  it('AI에게 어떻게 보이는지 표시한다 (가명 / 일부만 / 가림)', () => {
    const rows = rowsFor(undefined);
    expect(rowOf(rows, 'PII_L02')).toMatchObject({ result: 'ALIAS', resultText: '[Landlord_B]' });
    expect(rowOf(rows, 'PII_R02')).toMatchObject({ result: 'PARTIAL', resultText: '서울특별시 중구' });
    expect(rowOf(rows, 'PII_R04')).toMatchObject({ result: 'HIDDEN' });
  });

  it('주민·외국인등록번호, 전화번호, 계좌번호 줄은 잠겨 있다', () => {
    const rows = rowsFor(undefined);
    for (const id of ['PII_R04', 'PII_L03', 'PII_L05', 'PII_L06', 'PII_L07']) expect(rowOf(rows, id).locked).toBe(true);
    expect(rowOf(rows, 'PII_L02').locked).toBe(false);
  });

  it('원본 글자와 나온 서류를 보여 준다 (같은 글자는 한 번만)', () => {
    const row = rowOf(rowsFor(undefined), 'PII_L02');
    expect(row.values).toEqual(['김철수']);
    expect(row.documentIds).toEqual(['DOC_LEASE']);
  });
});

describe('PART 4 확인 화면 체크 → edits (setRowShown)', () => {
  it('"보여 주기"를 켜면 그 줄의 findingId가 remove에 들어가고, 화면에 해제로 보인다', () => {
    const row = rowOf(rowsFor(undefined), 'PII_L04');
    const edits = setRowShown({ remove: [], add: [] }, row, true);
    expect(edits.remove).toEqual(['PII_L04']);
    expect(rowOf(rowsFor(edits), 'PII_L04')).toMatchObject({ shown: true, result: 'SHOWN' });
  });

  it('끄면 remove에서 빠진다', () => {
    const row = rowOf(rowsFor(undefined), 'PII_L04');
    expect(setRowShown({ remove: ['PII_L04', 'X'], add: [] }, row, false).remove).toEqual(['X']);
  });

  it('잠긴 줄은 바꾸지 않는다', () => {
    const row = rowOf(rowsFor(undefined), 'PII_R04');
    expect(setRowShown({ remove: [], add: [] }, row, true).remove).toEqual([]);
  });

  it('add는 그대로 두고, 원래 edits 객체는 바꾸지 않는다', () => {
    const before = { remove: [], add: [{ id: 'USER_001', value: 'x' }] };
    const row = rowOf(rowsFor(undefined), 'PII_L04');
    const after = setRowShown(before, row, true);
    expect(after.add).toEqual(before.add);
    expect(before.remove).toEqual([]);
  });
});
describe('PART 4 미리보기에서 더 가리기 (addSelection / removeAdd)', () => {
  const block = mockLeaseDocument.pages[0].blocks.find((b) => b.blockId === 'L_008');
  const pick = (value, extra = {}) => ({
    documentId: 'DOC_LEASE',
    blockId: 'L_008',
    pageIndex: 0,
    bbox: block.bbox,
    value,
    ...extra,
  });

  it('고른 글자를 add에 넣는다 (id, block 위치 포함, 앞뒤 공백 제거)', () => {
    const r = addSelection({ remove: ['X'], add: [] }, pick('  현금으로 '));
    expect(r.ok).toBe(true);
    expect(r.edits).toEqual({
      remove: ['X'],
      add: [{ id: 'USER_001', documentId: 'DOC_LEASE', blockId: 'L_008', value: '현금으로', pageIndex: 0, bbox: block.bbox }],
    });
  });

  it('넣은 글자는 마스킹 계획·AI 글·검사까지 그대로 이어진다', () => {
    const { edits } = addSelection(undefined, pick('현금으로'));
    const plan = createMaskingPlan(findings, mockPersonGroups, FRAUD, edits);
    expect(plan.ok).toBe(true);
    const masked = applyMaskingPlan([mockRegistryDocument, mockLeaseDocument], plan.data, findings, mockPersonGroups, edits).data;
    expect(masked.maskedText.DOC_LEASE).not.toContain('현금으로');
    expect(validateMaskedText(masked.maskedText, findings, plan.data, edits).ok).toBe(true);
  });

  it('빈 글자, 이미 가려진 [REDACTED]만 고른 경우, 같은 줄의 같은 글자는 넣지 않는다', () => {
    expect(addSelection(undefined, pick('   '))).toEqual({ ok: false, reason: 'EMPTY' });
    expect(addSelection(undefined, pick('[REDACTED]'))).toEqual({ ok: false, reason: 'ALREADY_HIDDEN' });
    const once = addSelection(undefined, pick('현금으로')).edits;
    expect(addSelection(once, pick('현금으로'))).toEqual({ ok: false, reason: 'DUPLICATE' });
  });

  it('id는 겹치지 않게 늘어난다 (중간에 취소해도)', () => {
    let edits = addSelection(undefined, pick('월세는')).edits;
    edits = addSelection(edits, pick('현금으로')).edits;
    edits = removeAdd(edits, 'USER_001');
    edits = addSelection(edits, pick('지급한다')).edits;
    expect(edits.add.map((a) => a.id)).toEqual(['USER_002', 'USER_003']);
    expect(nextUserId([])).toBe('USER_001');
  });

  it('취소하면 그 항목만 빠지고 remove는 그대로, 원래 edits는 바꾸지 않는다', () => {
    const before = addSelection({ remove: ['X'], add: [] }, pick('현금으로')).edits;
    const after = removeAdd(before, 'USER_001');
    expect(after).toEqual({ remove: ['X'], add: [] });
    expect(before.add).toHaveLength(1);
  });
});

describe('PART 4 사용자가 가린 글자의 PDF 상자 (boxForValue, 영록님 확인)', () => {
  const lineBox = { x: 0.1, y: 0.2, width: 0.8, height: 0.02 };
  // "[집합건물] 서울 주택임대차계약서" 글자 조각 위치 (PDF 텍스트 추출과 같은 모양)
  const block = {
    text: '[집합건물] 서울 주택임대차계약서',
    bbox: lineBox,
    spans: [
      { start: 0, end: 6, bbox: { x: 0.1, y: 0.2, width: 0.1, height: 0.02 } },
      { start: 7, end: 9, bbox: { x: 0.22, y: 0.2, width: 0.05, height: 0.02 } },
      { start: 10, end: 18, bbox: { x: 0.3, y: 0.2, width: 0.2, height: 0.02 } },
    ],
  };
  const line = { documentId: 'D', blockId: 'b1', pageIndex: 0, bbox: lineBox, text: block.text, block };

  it('글자 조각 위치를 알면 그 글자가 든 조각만 덮는다 (옆 글자는 덮지 않음)', () => {
    expect(boxForValue(line, '집합건물')).toEqual({ x: 0.1, y: 0.2, width: 0.1, height: 0.02 });
  });

  it('위치를 모르면(조각 없음, 원래 글에 값이 없음) 지금처럼 줄 전체를 덮는다', () => {
    expect(boxForValue({ ...line, block: { ...block, spans: [] } }, '집합건물')).toEqual(lineBox);
    expect(boxForValue({ ...line, block: undefined }, '집합건물')).toEqual(lineBox);
    expect(boxForValue(line, '없는글자')).toEqual(lineBox);
  });

  it('값이 조각 경계를 넘거나 어느 조각에도 안 든 글자가 있으면 줄 전체를 덮는다 (덜 덮지 않게)', () => {
    const gap = { ...block, spans: [block.spans[0], block.spans[2]] };
    expect(boxForValue({ ...line, block: gap }, '서울')).toEqual(lineBox);
  });

  it('addSelection: 같은 글자가 든 다른 줄도 각자 그 글자 부분만 덮는다', () => {
    const other = {
      documentId: 'D',
      blockId: 'b2',
      pageIndex: 0,
      bbox: { x: 0.1, y: 0.3, width: 0.8, height: 0.02 },
      text: '집합건물 표시',
      block: {
        text: '집합건물 표시',
        bbox: { x: 0.1, y: 0.3, width: 0.8, height: 0.02 },
        spans: [
          { start: 0, end: 4, bbox: { x: 0.1, y: 0.3, width: 0.08, height: 0.02 } },
          { start: 5, end: 7, bbox: { x: 0.2, y: 0.3, width: 0.04, height: 0.02 } },
        ],
      },
    };
    const r = addSelection({ remove: [], add: [] }, { ...line, value: '집합건물' }, [line, other]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.edits.add.map((a) => a.bbox)).toEqual([
      { x: 0.1, y: 0.2, width: 0.1, height: 0.02 },
      { x: 0.1, y: 0.3, width: 0.08, height: 0.02 },
    ]);
  });
});

describe('PART 4 boxForValue: 합친 상자가 페이지 끝을 넘지 않는다 (#405 영록님 리뷰)', () => {
  it('오른쪽 끝 줄에서 여러 번 나온 값을 합쳐도 x + width ≤ 1', () => {
    const lineBox = { x: 0.5, y: 0.97, width: 0.5, height: 0.03 };
    const block = {
      text: 'AB x AB',
      bbox: lineBox,
      spans: [
        { start: 0, end: 2, bbox: { x: 0.50003, y: 0.97, width: 0.1, height: 0.03 } },
        { start: 3, end: 4, bbox: { x: 0.7, y: 0.97, width: 0.1, height: 0.03 } },
        { start: 5, end: 7, bbox: { x: 0.9, y: 0.97, width: 0.1, height: 0.03 } },
      ],
    };
    const box = boxForValue({ documentId: 'D', blockId: 'b', pageIndex: 0, bbox: lineBox, text: block.text, block }, 'AB');
    expect(box.x + box.width).toBeLessThanOrEqual(1);
    expect(box.y + box.height).toBeLessThanOrEqual(1);
    expect(box.x).toBe(0.5);
  });
});
