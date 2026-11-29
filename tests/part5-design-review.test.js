// @vitest-environment happy-dom
// PART 5. 디자인 정리(#382, PR #399) 리뷰 반영: "Summary only" 조건, 표 접기, 서명 전 안내
// 가상 데이터만 사용한다.
import { describe, it, expect, vi } from 'vitest';
import { isSummaryOnly, collapseLongTable } from '../src/app/screens/review.js';
import { doneScreen } from '../src/app/screens/done.js';
import { initialState } from '../src/app/app-state.js';

describe('③ "Summary only" 표시 (#399 정연님 리뷰)', () => {
  it('보내는 서류가 모두 요약일 때만 붙인다', () => {
    expect(isSummaryOnly([{ mode: 'SUMMARY' }])).toBe(true);
    expect(isSummaryOnly([{ mode: 'SUMMARY' }, { mode: 'OMIT' }])).toBe(true);
  });

  it('계약서 인적사항 칸만 요약이거나 가린 원문이 가면 붙이지 않는다', () => {
    expect(isSummaryOnly([{ mode: 'SUMMARY' }, { mode: 'PARTY_SUMMARY' }])).toBe(false);
    expect(isSummaryOnly([{ mode: 'MASKED_TEXT' }, { mode: 'PARTY_SUMMARY' }])).toBe(false);
    expect(isSummaryOnly([{ mode: 'OMIT' }])).toBe(false);
    expect(isSummaryOnly(undefined)).toBe(false);
  });
});

describe('③ 개인정보 표: 처음 5줄 + "Show all" (#399 영록님 리뷰)', () => {
  /** @param {('plain' | 'shown' | 'partial')[]} kinds */
  const table = (kinds) => {
    const review = document.createElement('div');
    const rows = kinds
      .map((k) =>
        k === 'shown'
          ? '<tr class="mr-row-shown"><td>x</td></tr>'
          : k === 'partial'
            ? '<tr><td><span class="mr-result mr-result-partial">Only part</span></td></tr>'
            : '<tr><td><span class="mr-result mr-result-hidden">Hidden</span></td></tr>',
      )
      .join('');
    review.innerHTML = `<table class="mr-table"><tbody>${rows}</tbody></table>`;
    return review;
  };
  const hidden = (/** @type {HTMLElement} */ review) => [...review.querySelectorAll('tbody tr')].map((tr) => /** @type {HTMLElement} */ (tr).hidden);

  it('6번째 줄부터 접지만, AI에 가는 줄(Show 고름·일부만 보냄)은 늘 보인다', () => {
    const review = table(['plain', 'plain', 'plain', 'plain', 'plain', 'plain', 'partial', 'shown', 'plain']);
    collapseLongTable(review, {});
    expect(hidden(review)).toEqual([false, false, false, false, false, true, false, false, true]);
    expect(review.querySelector('#show-all-rows')?.textContent).toBe('Show all 9 items');
  });

  it('"Show all"을 누르면 다 보이고, 같은 분석에서는 다시 그려도 펼친 채로, 새 분석이면 다시 접는다', () => {
    const analysis = {};
    const first = table(Array(8).fill('plain'));
    collapseLongTable(first, analysis);
    /** @type {HTMLButtonElement} */ (first.querySelector('#show-all-rows')).click();
    expect(hidden(first).every((h) => !h)).toBe(true);
    const again = table(Array(8).fill('plain'));
    collapseLongTable(again, analysis);
    expect(hidden(again).every((h) => !h)).toBe(true);
    const fresh = table(Array(8).fill('plain'));
    collapseLongTable(fresh, {});
    expect(hidden(fresh).filter(Boolean)).toHaveLength(3);
  });

  it('짧은 표나 접을 줄이 없으면 버튼이 없다', () => {
    const short = table(Array(6).fill('plain'));
    collapseLongTable(short, {});
    expect(short.querySelector('#show-all-rows')).toBeNull();
    const allToAi = table(Array(8).fill('partial'));
    collapseLongTable(allToAi, {});
    expect(allToAi.querySelector('#show-all-rows')).toBeNull();
  });
});

describe('④ "Before you sign" 도움받을 곳 (#399 영록님 리뷰)', () => {
  it('연락처마다 무엇을 도와주는지 그대로 적고, 132를 "in your language"로 묶지 않는다', () => {
    const node = doneScreen(
      /** @type {any} */ ({
        ...initialState(),
        step: 'done',
        analysis: { documents: [{ documentId: 'D1', sourceType: 'text_pdf' }], findings: [] },
        prepared: { prompt: 'fake prompt', maskingPlan: { items: [] }, sending: [] },
        pdfs: [],
        doubleCheck: null,
      }),
      /** @type {any} */ ({ doubleCheckPdfs: vi.fn(), setPdfChecked: vi.fn(), goTo: vi.fn(), restart: vi.fn() }),
    );
    const card = node.querySelector('.before-sign-card');
    expect(card?.textContent).not.toContain('Help in your language');
    const items = [...(card?.querySelectorAll('#done-help li') ?? [])].map((li) => li.textContent ?? '');
    expect(items).toHaveLength(3);
    expect(items.find((t) => t.includes('132'))).toContain('in Korean');
    expect(items.some((t) => t.includes('international student office'))).toBe(true);
  });
});
