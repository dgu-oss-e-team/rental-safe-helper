// @vitest-environment happy-dom
// PART 5. ③ 확인 화면: 가린 쪽 미리보기 그림이 작아서, 누르면 크게 보기
// 그림 주소는 가짜 값이다. 서류 내용은 쓰지 않는다.
import { describe, it, expect } from 'vitest';
import { pdfPreview } from '../src/app/screens/review.js';
import { imageViewer } from '../src/app/ui.js';
import { DOCUMENT_TYPE } from '../src/shared/document-model.js';

/** 미리보기가 다 그려진 상태 (previews.forPrepared === prepared) */
const readyState = () => {
  const prepared = {};
  return /** @type {any} */ ({
    prepared,
    previews: {
      forPrepared: prepared,
      docs: [
        {
          documentType: DOCUMENT_TYPE.LEASE_CONTRACT,
          pages: [
            { url: 'blob:fake-page-1', width: 100, height: 140, pageIndex: 0 },
            { url: 'blob:fake-page-2', width: 100, height: 140, pageIndex: 1 },
          ],
        },
      ],
    },
  });
};

describe('공용 크게 보기 창 imageViewer', () => {
  it('열면 그림·설명이 들어가고 닫기 버튼에 초점이 가며, Close로 닫힌다', () => {
    const viewer = imageViewer('test-viewer');
    document.body.replaceChildren(viewer.node);
    viewer.open('blob:fake', 'Masked page 1 of the lease contract');
    expect(viewer.node.hasAttribute('open')).toBe(true);
    expect(viewer.node.querySelector('#test-viewer-caption')?.textContent).toBe('Masked page 1 of the lease contract');
    expect(viewer.node.querySelector('img')?.getAttribute('src')).toBe('blob:fake');
    expect(document.activeElement?.id).toBe('test-viewer-close');
    /** @type {HTMLButtonElement} */ (viewer.node.querySelector('#test-viewer-close')).click();
    expect(viewer.node.hasAttribute('open')).toBe(false);
  });

  it('id를 주지 않으면 ① 사진 창과 같은 file-viewer다', () => {
    expect(imageViewer().node.id).toBe('file-viewer');
  });
});

describe('③ 가린 쪽 미리보기: 누르면 크게 보기', () => {
  it('쪽마다 누를 수 있는 버튼이 있고, 화면 낭독기에는 "View larger: Masked page N …"로 한 번만 읽힌다', () => {
    const viewer = imageViewer('page-viewer');
    const node = pdfPreview(readyState(), viewer);
    const buttons = [...node.querySelectorAll('button.page-preview-button')];
    expect(buttons).toHaveLength(2);
    expect(buttons[1].getAttribute('aria-label')).toBe('View larger: Masked page 2 of the Lease contract (임대차계약서)');
    expect(buttons[1].getAttribute('type')).toBe('button');
    // 그림 설명은 버튼 이름과 겹치지 않게 비운다
    expect(buttons[1].querySelector('img')?.getAttribute('alt')).toBe('');
  });

  it('누르면 그 쪽 그림이 크게 보기 창에 열린다', () => {
    const viewer = imageViewer('page-viewer');
    const node = pdfPreview(readyState(), viewer);
    document.body.replaceChildren(node, viewer.node);
    /** @type {HTMLButtonElement} */ (node.querySelectorAll('button.page-preview-button')[1]).click();
    expect(viewer.node.hasAttribute('open')).toBe(true);
    expect(viewer.node.querySelector('img')?.getAttribute('src')).toBe('blob:fake-page-2');
    expect(viewer.node.querySelector('.viewer-caption')?.textContent).toBe('Masked page 2 of the Lease contract (임대차계약서)');
  });

  it('아직 그리는 중이면 버튼 없이 "Drawing the masked pages…"만 보인다', () => {
    const state = readyState();
    state.previews.forPrepared = {};
    const node = pdfPreview(state, imageViewer('page-viewer'));
    expect(node.querySelector('button')).toBeNull();
    expect(node.textContent).toContain('Drawing the masked pages');
  });
});
