// @ts-check
/**
 * PART 5. 화면을 만드는 작은 도구들 (모든 화면이 함께 씀)
 *
 * 규칙: 서류에서 나온 글자는 innerHTML에 넣지 않는다. el()은 글자를 textContent로만 넣는다(XSS 방지).
 */

/**
 * HTML 요소를 만든다.
 * @param {string} tag
 * @param {Record<string, string | boolean | undefined>} [attrs]  false/undefined인 속성은 넣지 않음
 * @param {(Node | string | null | undefined | false)[]} [children]  null·false는 건너뜀
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === undefined) continue;
    node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c);
  }
  return node;
}

/**
 * 버튼을 만든다.
 * @param {string} label
 * @param {() => void} onClick
 * @param {{ variant?: 'primary' | 'secondary', disabled?: boolean, id?: string }} [opts]
 */
export function button(label, onClick, opts = {}) {
  const b = el('button', { type: 'button', class: opts.variant === 'secondary' ? 'secondary' : undefined, id: opts.id, disabled: opts.disabled }, [
    label,
  ]);
  b.addEventListener('click', onClick);
  return b;
}

/** 화면 단계 (순서대로) */
export const STEPS = [
  { id: 'upload', label: 'Upload' },
  { id: 'results', label: 'Check' },
  { id: 'review', label: 'Review' },
  { id: 'done', label: 'Done' },
];

/**
 * 맨 위 진행 표시 (1 Upload — 2 Check — …)
 * @param {string} current  지금 단계 id
 */
export function stepper(current) {
  // "Confirm text"(사진·스캔 글자 확인)는 ① 서류 올리기의 일부로 보여 준다 (휴대폰에서 단계 칸이 늘지 않게)
  const shown = current === 'confirm' ? 'upload' : current;
  const index = STEPS.findIndex((s) => s.id === shown);
  return el(
    'ol',
    { class: 'stepper', 'aria-label': 'Progress' },
    STEPS.map((s, i) =>
      el('li', { class: i < index ? 'done' : i === index ? 'current' : undefined, 'aria-current': i === index ? 'step' : undefined }, [
        el('span', { class: 'num' }, [String(i + 1)]),
        el('span', { class: 'label' }, [s.label]),
      ]),
    ),
  );
}

/** 모든 화면에 항상 보이는 안내 (제안서: 법률 자문 아님, "Safe" 표현 금지) */
export function disclaimer() {
  return el('p', { class: 'disclaimer' }, [
    'Your documents stay in this browser and are never uploaded. This is not legal advice: it only points out warning signs to check before you sign.',
  ]);
}

/**
 * 제목 + 설명이 있는 카드
 * @param {string} title
 * @param {(Node | string | null | undefined | false)[]} children
 * @param {string} [extraClass]
 */
export function card(title, children, extraClass) {
  return el('section', { class: `card${extraClass ? ` ${extraClass}` : ''}` }, [el('h2', {}, [title]), ...children]);
}

/**
 * 화면 아래쪽 버튼 줄
 * @param {(HTMLElement | null | false)[]} buttons
 */
export function actions(buttons) {
  return el('div', { class: 'actions' }, buttons);
}

/**
 * 그림 한 장을 크게 보는 창. 닫기 버튼과 Esc로 닫는다.
 * ① 올린 사진(upload.js)과 ③ 가린 쪽 미리보기(review.js)가 함께 쓴다.
 * 그림 주소와 설명 글만 받는다. 어디에도 저장하거나 보내지 않는다.
 * @param {string} [id]  창 id (닫기 버튼은 `${id}-close`, 설명 글은 `${id}-caption`)
 * @returns {{ node: HTMLDialogElement, open: (url: string, caption: string) => void }}
 */
export function imageViewer(id = 'file-viewer') {
  const img = /** @type {HTMLImageElement} */ (el('img', { class: 'viewer-image', alt: '', draggable: 'false' }));
  const caption = el('p', { class: 'viewer-caption', id: `${id}-caption` }, []);
  // 그리기 안내 (③ 가린 쪽 그림에서만 보인다)
  const drawHint = el('p', { class: 'viewer-draw-hint', id: `${id}-draw-hint`, hidden: true }, [
    'Still see a name, number or address? Drag over it to cover it with a black box.',
  ]);
  // 끌고 있는 동안 보이는 네모
  const drawRect = el('div', { class: 'viewer-draw-rect', hidden: true, 'aria-hidden': 'true' }, []);
  const stage = el('div', { class: 'viewer-stage' }, [img, drawRect]);
  const close = () => {
    if (typeof node.close === 'function' && node.open) node.close();
    else node.removeAttribute('open');
  };
  const closeButton = button('Close', () => close(), { id: `${id}-close`, variant: 'secondary' });
  const node = /** @type {HTMLDialogElement} */ (
    el('dialog', { id, class: 'file-viewer', 'aria-labelledby': `${id}-caption` }, [caption, drawHint, stage, actions([closeButton])])
  );

  /** @type {((bbox: { x: number, y: number, width: number, height: number }) => void) | null} 그리기가 켜졌을 때 */
  let onDraw = null;
  /** @type {{ x: number, y: number } | null} 끌기 시작한 곳 (그림 기준 0~1) */
  let start = null;
  /** 화면 좌표 → 그림 기준 0~1 좌표 @param {{ clientX: number, clientY: number }} e */
  const toImage = (e) => {
    const r = img.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    };
  };
  /** @param {{ x: number, y: number }} a @param {{ x: number, y: number }} b */
  const boxOf = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
  /** @param {{ x: number, y: number, width: number, height: number }} box */
  const showRect = (box) => {
    drawRect.hidden = false;
    drawRect.style.left = `${box.x * 100}%`;
    drawRect.style.top = `${box.y * 100}%`;
    drawRect.style.width = `${box.width * 100}%`;
    drawRect.style.height = `${box.height * 100}%`;
  };
  stage.addEventListener('pointerdown', (e) => {
    if (!onDraw) return;
    start = toImage(e);
    if (!start) return;
    e.preventDefault();
    // 손가락이 그림 밖으로 나가도 끝까지 받는다 (지원하지 않는 환경이면 그냥 넘어간다)
    try {
      stage.setPointerCapture?.(e.pointerId);
    } catch {
      // 무시
    }
    showRect({ ...start, width: 0, height: 0 });
  });
  stage.addEventListener('pointermove', (e) => {
    if (!onDraw || !start) return;
    const at = toImage(e);
    if (at) showRect(boxOf(start, at));
  });
  stage.addEventListener('pointerup', (e) => {
    if (!onDraw || !start) return;
    const at = toImage(e);
    const box = at ? boxOf(start, at) : null;
    start = null;
    drawRect.hidden = true;
    // 점처럼 작은 네모(그냥 누른 것)는 무시한다
    if (!box || box.width < 0.005 || box.height < 0.005) return;
    const done = onDraw;
    close();
    done(box);
  });
  stage.addEventListener('pointercancel', () => {
    start = null;
    drawRect.hidden = true;
  });

  return {
    node,
    /**
     * @param {string} url
     * @param {string} text
     * @param {{ onDraw?: (bbox: { x: number, y: number, width: number, height: number }) => void }} [options]
     *   onDraw: 주면 그림 위에 끌어서 네모를 그릴 수 있다 (그림 기준 0~1 좌표로 돌려준다, 그리면 창을 닫는다)
     */
    open(url, text, options = {}) {
      img.src = url;
      img.alt = text;
      caption.textContent = text;
      onDraw = options.onDraw ?? null;
      drawHint.hidden = !onDraw;
      stage.classList.toggle('viewer-stage-draw', Boolean(onDraw));
      drawRect.hidden = true;
      start = null;
      if (typeof node.showModal === 'function') node.showModal();
      else node.setAttribute('open', '');
      closeButton.focus();
    },
  };
}
