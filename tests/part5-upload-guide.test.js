// @vitest-environment happy-dom
// PART 5. ① 화면: 등기부 받는 방법 안내 + PDF 권장 문구 (가상 데이터만 사용)
import { describe, it, expect, vi } from 'vitest';
import { uploadScreen } from '../src/app/screens/upload.js';
import { initialState } from '../src/app/app-state.js';
import { MASKING_PURPOSE } from '../src/shared/document-model.js';

const fakeAct = () =>
  /** @type {any} */ ({ setFiles: vi.fn(), analyze: vi.fn(), analyzeSample: vi.fn(), goTo: vi.fn(), setPurpose: vi.fn() });

describe('PART 5 ① 등기부 받는 방법 + PDF 권장 안내', () => {
  it('PDF 권장 문구가 서류 칸보다 위에 보인다', () => {
    const node = uploadScreen(initialState(), fakeAct());
    const tip = node.querySelector('#pdf-tip');
    expect(tip?.textContent).toContain('PDF is more accurate than photos');
    const uploads = node.querySelector('.uploads');
    expect(tip && uploads && tip.compareDocumentPosition(uploads) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('인터넷등기소 링크는 새 탭으로 열고 noopener를 붙인다', () => {
    const link = uploadScreen(initialState(), fakeAct()).querySelector('#registry-guide-link');
    expect(link?.getAttribute('href')).toBe('https://www.iros.go.kr');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toContain('noopener');
  });

  it('받는 방법은 기본으로 접혀 있고 순서 4단계다', () => {
    const guide = /** @type {HTMLDetailsElement} */ (uploadScreen(initialState(), fakeAct()).querySelector('details#registry-guide'));
    expect(guide).not.toBeNull();
    expect(guide.open).toBe(false);
    expect(guide.querySelectorAll('ol > li').length).toBe(4);
  });

  it('세 가지 목적 모두에서 보인다', () => {
    for (const purpose of Object.values(MASKING_PURPOSE)) {
      const node = uploadScreen(/** @type {any} */ ({ ...initialState(), purpose }), fakeAct());
      expect(node.querySelector('#pdf-tip')).not.toBeNull();
      expect(node.querySelector('#registry-guide')).not.toBeNull();
    }
  });

  it('기존 등기부 칸 안내(iros.go.kr, PDF recommended)는 그대로다', () => {
    const hint = uploadScreen(initialState(), fakeAct()).querySelector('#registry-file-hint')?.textContent ?? '';
    expect(hint).toContain('iros.go.kr');
    expect(hint).toContain('PDF recommended');
  });
});
