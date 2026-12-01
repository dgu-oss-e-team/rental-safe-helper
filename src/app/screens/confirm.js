// @ts-check
/**
 * PART 5. "Check the text we read" (선택): 사진·스캔 서류의 OCR 글자를 사용자가 고친다. (#54)
 * 확인 화면 자체는 PART 1 ocr-editor(slots.ocrEditor)이고, PART 5는 화면 틀과 "다음으로"를 맡는다.
 *
 * 예전에는 ① 다음에 꼭 거치는 단계였고, 흐린 줄을 모두 확인해야 넘어갈 수 있었다.
 * 사진 계약서 한 장에 65~77줄을 한국어 원문과 비교해야 해서 외국인 사용자에게는 사실상 불가능했다.
 * 지금은 사진도 바로 ② 결과로 가고(못 읽은 항목은 "Could not check"), 이 화면은 ② 결과의 버튼이나
 * 보내기 전 검사가 멈췄을 때만 연다. 줄을 다 확인하지 않아도 언제든 "Continue"로 고친 글자를 반영할 수 있다.
 * "OCR 결과가 불확실한 항목을 정상으로 확정하지 않는다"(6-3)는 그대로다: 고치지 않은 흐린 줄은 확인된 것으로 바꾸지 않는다.
 *
 * 주의: PART 1 화면은 입력 중인 내용을 스스로 들고 있으므로, 글자를 고칠 때마다 이 화면을 다시 그리지 않는다.
 *       (다시 그리면 입력 칸 포커스가 사라진다) 고친 내용은 act.setOcrDraft()로 저장만 하고,
 *       남은 줄 수와 버튼 상태만 이 화면에서 직접 바꾼다.
 */

import { el, button } from '../ui.js';
import { slots } from '../slots.js';

/**
 * @param {ReturnType<typeof import('../app-state.js').initialState>} state
 * @param {import('../main.js').Actions} act
 */
export function confirmScreen(state, act) {
  const review = /** @type {NonNullable<typeof state.ocrReview>} */ (state.ocrReview);
  const draft = act.getOcrDraft();

  const status = el('p', { class: 'hint', role: 'status' }, []);
  const next = button('Update the results', () => act.confirmOcr(), { id: 'confirm-ocr' });

  /** 선택 단계라 버튼은 늘 누를 수 있다. 남은 줄 수는 안내로만 보여 준다. @param {number} remaining */
  const showRemaining = (remaining) => {
    status.textContent =
      remaining > 0
        ? `${remaining} marked ${remaining === 1 ? 'line' : 'lines'} may have been misread. Fixing them is optional: you can update the results at any time.`
        : 'All marked lines are checked.';
  };

  const editor = slots.ocrEditor
    ? slots.ocrEditor({
        documents: draft,
        files: review.files,
        onChange: (docs) => showRemaining(act.setOcrDraft(docs)),
      })
    : el('p', { class: 'warning' }, ['The text review screen could not be loaded. Please start over.']);

  showRemaining(act.countOcrLinesToCheck(draft));

  // 프로토타입 v2 배치 (#382): 큰 제목과 설명, PART 1 확인 화면, 아래 흰 띠에 남은 줄 수와 버튼
  const back = button('Back to results', () => act.cancelOcr(), { variant: 'secondary' });
  return el('div', { class: 'confirm-screen' }, [
    el('div', { class: 'page-head page-head-stack' }, [
      el('h2', { class: 'page-title' }, ['Check the text we read (optional)']),
      el('p', {}, [
        'Some of your documents are photos or scans, and text recognition can make mistakes. ' +
          'If you can read Korean, you can fix the lines we marked so that fewer checks show "Could not check". You do not have to.',
      ]),
      el('p', { class: 'hint' }, [
        'Personal information is still checked before anything is shared: review the page images on the next screens.',
      ]),
    ]),
    editor,
    el('div', { class: 'confirm-bar' }, [status, el('div', { class: 'confirm-actions' }, [back, next])]),
  ]);
}
