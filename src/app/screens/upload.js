// @ts-check
/** PART 5. ① 서류 올리기 화면 */

import { el, button, card, actions, imageViewer } from '../ui.js';
import { resumeStep } from '../step-history.js';
import { addPicked, removePhoto, isPdf } from '../photo-pages.js';
import { uploadTypeNotices } from '../upload-check.js';
import { PURPOSES, NEED_LABEL, purposeInfo, missingDocNotices } from '../purposes.js';
// send-mode.json만 읽는 가벼운 함수 (masking/index.js는 무거워서 이 파일을 직접 불러온다)
import { getSendMode, SEND_MODE } from '../../features/masking/send-mode.js';
import { DOCUMENT_TYPE } from '../../shared/document-model.js';

/**
 * 꾸밈 그림(SVG). 코드에 적은 고정 그림만 넣는다 (서류 글자는 절대 넣지 않음). 화면 낭독기는 읽지 않는다.
 * @param {string} markup
 * @returns {Element}
 */
function icon(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  const svg = /** @type {Element} */ (t.content.firstElementChild);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  return svg;
}

const ICON = {
  shieldCheck:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.4 7.5 9.5 4.4-1.1 7.5-4.9 7.5-9.5V6L12 3Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="m8.8 12.2 2.3 2.3 4.3-4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  registry:
    '<svg width="34" height="34" viewBox="0 0 24 24" fill="none"><path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.8"/><path d="M14 3v4h4M9 12h6M9 15.5h6M9 9h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  lease:
    '<svg width="34" height="34" viewBox="0 0 24 24" fill="none"><path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="m18.5 5.5 1 1-6.5 6.5-1.8.6.6-1.8 6.7-6.3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 17h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  info: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5.5M12 7.6v.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  screen:
    '<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="13" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M8 21h8M12 17v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  lock: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><rect x="5" y="10.5" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" stroke="currentColor" stroke-width="1.8"/></svg>',
  shieldAlert:
    '<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.4 7.5 9.5 4.4-1.1 7.5-4.9 7.5-9.5V6L12 3Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 8.5v4.5M12 15.8v.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

/** 첫 화면 맨 위 큰 제목 (프로토타입 v2, #382) */
function hero() {
  return el('section', { class: 'hero', 'aria-labelledby': 'hero-title' }, [
    el('h2', { class: 'hero-title', id: 'hero-title' }, ['Check your rental documents ', el('span', {}, ['before you sign'])]),
    el('p', { class: 'lead' }, [
      'For international students renting in Korea. We point out warning signs to ask about, and hide personal details before you ask AI.',
    ]),
    el('p', { class: 'trust-line' }, [icon(ICON.shieldCheck), 'Read in your browser. Nothing is uploaded.']),
  ]);
}

/** 첫 화면 아래: 이용 방법 4단계 + 개인정보 약속 3가지 (프로토타입 v2, #382) */
function howItWorks() {
  /** @param {string} title @param {string} text @param {Node | null} [extra] */
  const step = (title, text, extra = null) =>
    el('li', {}, [el('span', { class: 'step-dot', 'aria-hidden': 'true' }), el('strong', {}, [title]), extra, el('p', {}, [text])]);
  return el('div', { class: 'home-more' }, [
    el('section', { class: 'how', id: 'how', 'aria-labelledby': 'how-title' }, [
      el('h2', { id: 'how-title' }, ['How it works']),
      el('ol', { class: 'how-steps' }, [
        step('Upload', 'Choose what you want to do, then add the documents it needs.'),
        step(
          'Check',
          'See warning signs from the documents you added. You can still change what to ask AI here.',
          el('span', { class: 'chip-row' }, [
            el('span', { class: 'chip chip-stop' }, ['Stop']),
            el('span', { class: 'chip chip-check' }, ['Check']),
            el('span', { class: 'chip chip-unverifiable' }, ['Could not check']),
          ]),
        ),
        step('Review', 'See what we hid. Names become roles like [Landlord_B]; ID numbers are always hidden.'),
        step('Done', 'After the privacy check passes, download the masked PDF and copy the prompt into the AI you use.'),
      ]),
    ]),
    el('section', { class: 'promises', 'aria-label': 'Our privacy promises' }, [
      promise(ICON.screen, 'Your files stay in this browser', 'Original documents are not sent away for analysis. You control the copies you download.'),
      promise(
        ICON.lock,
        'ID, phone and account numbers are always hidden',
        'We check the output again before creating materials for AI. Review every page yourself, too.',
      ),
      promise(ICON.shieldAlert, 'We never call a home "safe"', 'We show what to check, and tell you when we could not read something.'),
    ]),
  ]);
}

/** @param {string} svg @param {string} title @param {string} text */
function promise(svg, title, text) {
  return el('div', { class: 'promise' }, [icon(svg), el('div', {}, [el('strong', {}, [title]), el('p', {}, [text])])]);
}

/** @param {number} n @param {string} word */
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * 칸 상태 글 (#298): 사진만이면 "3 photos (3 pages)", 섞였으면 "2 PDFs, 1 photo"
 * @param {File[]} files
 */
function listStatus(files) {
  const pdfs = files.filter(isPdf).length;
  const photos = files.length - pdfs;
  if (pdfs === 0) return `${plural(photos, 'photo')} (${plural(photos, 'page')})`;
  return [pdfs ? plural(pdfs, 'PDF') : '', photos ? plural(photos, 'photo') : ''].filter(Boolean).join(', ');
}

/**
 * 이전 결과가 남아 있으면 ① 위쪽에 보여 주는 안내 (#124)
 * 제목·뒤로 가기로 ①에 오면 결과는 그대로인데, 그걸 몰라서 사라졌다고 생각하지 않게 한다.
 * 파일 이름 등 서류 정보는 넣지 않는다.
 * @param {ReturnType<typeof import('../app-state.js').initialState>} state
 * @param {import('../main.js').Actions} act
 */
function resumeCard(state, act) {
  const step = resumeStep(state);
  if (!step) return null;
  return card(
    'Your earlier results are still here',
    [
      el('p', {}, ['If you check new documents or try the sample, these results will be replaced.']),
      actions([button('Back to your results', () => act.goTo(step), { id: 'back-to-results', variant: 'secondary' })]),
    ],
    'resume-card',
  );
}

/**
 * 목적 고르기 (#380): 맨 위에서 먼저 고르면 아래 서류 칸 표시가 그 목적에 맞게 바뀐다.
 * 카드마다 예시 질문 2개와 필요한 서류를 보여 준다. 기본 선택은 사기 위험 확인.
 * @param {ReturnType<typeof import('../app-state.js').initialState>} state
 * @param {import('../main.js').Actions} act
 */
function purposeCard(state, act) {
  return el('section', { class: 'start-section purpose-card-section', 'aria-labelledby': 'purpose-title' }, [
    el('h2', { id: 'purpose-title' }, ['What do you want to do?']),
    el(
        'div',
        { class: 'purpose-cards', role: 'radiogroup', 'aria-labelledby': 'purpose-title' },
        PURPOSES.map((p) => {
          const id = `start-purpose-${p.value.toLowerCase()}`;
          const input = /** @type {HTMLInputElement} */ (
            el('input', { type: 'radio', name: 'start-purpose', id, value: p.value, checked: state.purpose === p.value })
          );
          input.addEventListener('change', () => act.setPurpose(p.value));
          return el('label', { class: 'purpose-card', for: id }, [
            input,
            el('span', { class: 'purpose-card-body' }, [
              el('span', { class: 'purpose-card-title' }, [
                el('strong', {}, [p.title]),
                p.recommended ? el('span', { class: 'chip chip-recommended' }, ['Recommended']) : null,
              ]),
              el('ul', { class: 'purpose-questions' }, p.questions.map((q) => el('li', {}, [`“${q}”`]))),
              el('span', { class: 'purpose-needs' }, [p.needsText]),
            ]),
          ]);
        }),
      ),
  ]);
}

/**
 * 등기부 받는 방법 + PDF 권장 안내
 * OCR은 사진·스캔을 그림으로 읽어 틀릴 수 있고, 인터넷등기소에서 받은 PDF는 글자를 바로 읽어 더 정확하다.
 * 안내만 하고 업로드를 막지 않는다. 발급 수수료 금액은 바뀔 수 있어 적지 않는다.
 */
function pdfGuide() {
  const siteLink = el('a', { href: 'https://www.iros.go.kr', target: '_blank', rel: 'noopener noreferrer', id: 'registry-guide-link' }, ['iros.go.kr']);
  return el('div', { class: 'pdf-guide' }, [
    el('p', { class: 'pdf-tip', id: 'pdf-tip' }, [
      el('strong', {}, ['PDF is more accurate than photos. ']),
      'A PDF saved from the Registry Office website has real text, so we read it directly. Photos and scans are read as pictures, so some letters or numbers may be misread.',
    ]),
    el('details', { class: 'registry-guide', id: 'registry-guide' }, [
      el('summary', {}, [
        el('span', { class: 'photo-tips-lead' }, [icon(ICON.info), 'Need a property register?']),
        ' ',
        el('strong', {}, ['How to get one (등기부등본)']),
      ]),
      el('ol', {}, [
        el('li', {}, ['Go to the Internet Registry Office (인터넷등기소): ', siteLink, '.']),
        el('li', {}, ['Search by the address of the home you plan to rent.']),
        el('li', {}, ['Choose “등기사항전부증명서” (Certificate of Registered Matters).']),
        el('li', {}, ['View or issue it and save it as a PDF. A small fee applies; check the site for the current fee.']),
      ]),
      el('p', { class: 'hint' }, ['You can also ask the real estate agent or the landlord to send you a copy issued today.']),
    ]),
  ]);
}

function photoTipsBox() {
  // 촬영 팁은 기본으로 접는다 (#380). 사진으로 올리는 사람만 펼쳐 본다.
  return el('details', { class: 'photo-tips' }, [
    el('summary', {}, [
      el('span', { class: 'photo-tips-lead' }, [icon(ICON.info), 'Using photos?']),
      ' ',
      el('strong', {}, ['Tips for taking a clear photo']),
    ]),
    el('p', { class: 'photo-tips-note' }, ['With photos, some checks may show "Could not check". A PDF gives more accurate results.']),
    el('ul', {}, [
      el('li', {}, ['Place the paper flat without folds or creases.']),
      el('li', {}, ['Shoot straight-on from the front so the page is not tilted.']),
      el('li', {}, ['Use bright, even lighting and avoid shadows over the text.']),
      el('li', {}, ['Fit the entire page inside the frame so no edges are cut off.']),
    ]),
    // 선택 팁 (#272): 앱은 배경 자르기·그림자 지우기까지만 한다. 휴대폰 문서 스캔은 비스듬한 종이도 펴 줘서 더 정확하다.
    el('p', { class: 'scan-tip', id: 'scan-tip' }, [
      "For the best results, you can use your phone's document scan feature (for example in Notes, Files or Google Drive) and upload the PDF it makes. Plain photos work too: we crop the page and remove shadows for you.",
    ]),
    // 여러 쪽을 한 번에 (#272): 휴대폰 카메라는 한 번에 한 장만 찍으므로, 먼저 다 찍고 사진 보관함에서 한꺼번에 고르게 안내한다.
    // 앱 안 연속 촬영은 화질이 낮아질 수 있어 넣지 않았다 (보고서 Future work)
    el('p', { class: 'scan-tip', id: 'many-pages-tip' }, [
      'To add several pages at once, take photos of all pages with your camera first, then tap "Choose file" and select them all from your photo library.',
    ]),
  ]);
}

/*
 * 올린 파일 미리 보기 (#268)
 * 사진·PDF를 이 브라우저 안에서만 보여 준다 (object URL). 칸에서 빠진 파일의 주소는 화면을 그릴 때마다 정리한다.
 */
/** @type {Map<File, string>} */
const previewUrls = new Map();

/**
 * 계약 조건 설명에서 사용자가 "Add property register"를 눌러 등기부 칸을 연 상태 (#380, 성연님 의견).
 * 화면을 다시 그려도(계약서를 넣는 등) 열린 칸이 닫히지 않게 기억한다. 다른 목적으로 바꾸면 처음으로 돌린다.
 */
let registryOptIn = false;

/** @param {File} file */
function urlOf(file) {
  let url = previewUrls.get(file);
  if (!url && typeof URL.createObjectURL === 'function') {
    url = URL.createObjectURL(file);
    previewUrls.set(file, url);
  }
  return url ?? '';
}

/**
 * 지금 칸에 없는 파일의 미리 보기 주소를 정리한다
 * @param {Set<File>} keep
 */
function releaseUnused(keep) {
  for (const [file, url] of previewUrls) {
    if (keep.has(file)) continue;
    if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    previewUrls.delete(file);
  }
}

/**
 * 파일 고르는 칸 하나
 * 칸에는 PDF 한 개 또는 사진 여러 장이 들어간다 (#268). 사진은 고를 때마다 뒤에 덧붙는다.
 * @param {{
 *   id: string,
 *   label: string,
 *   sub: string,
 *   kind: 'registry' | 'lease',
 *   hint: string,
 *   docName: string,
 *   current: import('../photo-pages.js').SlotValue,
 *   notice: string | null,
 *   typeNotices: string[],
 *   onChange: (value: import('../photo-pages.js').SlotValue, notice?: string | null) => void,
 *   viewer: ReturnType<typeof imageViewer>,
 *   need: import('../purposes.js').DocNeed,
 *   extra?: string | null,
 * }} opts
 *   label·sub: 칸 제목(영어)과 그 아래 작은 글(한국어 이름 등)
 *   kind: 칸 그림 종류
 *   docName: 화면 낭독기용 서류 이름 ("property register")
 *   typeNotices: 넣은 파일이 다른 서류로 보일 때 칸 아래 안내 (#365)
 *   need: 고른 목적에서 이 서류가 필요한 정도 (#380). 칸 이름 옆에 표시
 *   extra: 목적에 따라 칸에 덧붙이는 한 줄 (예: 계약 조건 설명에서 등기부 추천)
 */
function filePicker({ id, label, sub, kind, hint, docName, current, notice, typeNotices, onChange, viewer, need, extra = null }) {
  const statusId = `${id}-status`;
  const hintId = `${id}-hint`;
  const typeWarningId = `${id}-type-warning`;
  // 목록(사진만, 또는 PDF·사진 섞임 #298) / PDF 한 개
  const list = Array.isArray(current) ? current : null;
  const photosOnly = Boolean(list && !list.some(isPdf));
  const pdf = current && !Array.isArray(current) ? current : null;
  // 브라우저 기본 파일 칸은 컴퓨터 언어로 "파일 선택 / 선택된 파일 없음"이 나와서 영어 화면과 섞인다.
  // 기본 칸은 보이지 않게 두고(키보드·화면 낭독기로는 그대로 쓸 수 있음), 영어 버튼과 상태 글을 따로 보여 준다. (#188)
  const input = /** @type {HTMLInputElement} */ (
    el('input', {
      type: 'file',
      id,
      class: 'file-input',
      accept: 'application/pdf,image/jpeg,image/png',
      // 갤러리에서 여러 장을 한 번에 고를 수 있다. 카메라는 한 장씩 찍고 "Add another page"로 덧붙인다 (#268)
      multiple: true,
      // 화면 낭독기로도 칸 설명(특약 별지 안내 등)을 듣게 한다 (#234)
      'aria-describedby': typeNotices.length > 0 ? `${hintId} ${statusId} ${typeWarningId}` : `${hintId} ${statusId}`,
    })
  );
  // 고르기 창에서 취소하면 브라우저에 따라 빈 change가 온다. 그때 고른 파일이 지워지지 않게 한다 (지우기는 Remove로)
  input.addEventListener('change', () => {
    const picked = [...(input.files ?? [])];
    if (picked.length === 0) return;
    const r = addPicked(current, picked);
    onChange(r.value, r.notice);
  });

  // 지우기: 작은 글자 버튼 (주 버튼 "Check my documents"보다 눈에 덜 띄게)
  let remove = null;
  if (current) {
    remove = button(list ? 'Remove all' : 'Remove', () => {
      onChange(null);
      // 화면이 바로 다시 그려진다. 키보드 사용자가 길을 잃지 않게 같은 칸의 파일 선택으로 포커스를 옮긴다.
      document.getElementById(id)?.focus();
    }, { id: `${id}-remove` });
    remove.className = 'link-button';
    remove.setAttribute(
      'aria-label',
      photosOnly ? `Remove all photos of the ${docName}` : list ? `Remove all files of the ${docName}` : `Remove the ${docName} file`,
    );
  }

  // PDF는 새 탭에서 열어 모든 쪽을 확인한다 (브라우저의 PDF 보기, 이 기기 안에서만)
  let view = null;
  if (pdf) {
    view = button('View', () => window.open(urlOf(pdf), '_blank', 'noopener'), { id: `${id}-view` });
    view.className = 'link-button';
    view.setAttribute('aria-label', `View the ${docName} file`);
  }

  // PDF가 들어 있으면 새로 고른 파일은 바꾸지 않고 뒤에 덧붙인다 (특약 별지 PDF·사진, #298). 바꾸려면 Remove 후 다시 고른다.
  const buttonText = photosOnly ? 'Add another page' : current ? 'Add another file' : 'Choose file or photos';
  const statusText = list ? listStatus(list) : pdf ? pdf.name : 'No file chosen';

  // 파일이 들어 있으면 초록 칸. 다른 서류로 보이면(#365) 초록("됐어요")이 아니라 경고 색 칸으로 둔다
  const boxState = !current ? '' : typeNotices.length > 0 ? ' has-file has-type-warning' : ' has-file';
  return el('div', { class: `picker upbox${boxState}`, 'data-need': need }, [
    el('div', { class: 'picker-head' }, [
      icon(kind === 'registry' ? ICON.registry : ICON.lease),
      el('label', { for: id, class: 'picker-title' }, [el('strong', {}, [label]), el('small', {}, [sub])]),
      el('span', { class: `chip chip-need chip-${need}`, id: `${id}-need` }, [NEED_LABEL[need]]),
    ]),
    el('p', { class: 'hint picker-hint', id: hintId }, [hint]),
    extra ? el('p', { class: 'picker-extra', id: `${id}-extra` }, [extra]) : null,
    el('div', { class: 'file-row' }, [
      input,
      // 누르면 파일 고르기 창이 열린다 (label for)
      el('label', { for: id, class: 'file-button', 'aria-hidden': 'true' }, [buttonText]),
      // 파일 이름에는 개인정보가 있을 수 있어 화면에만 보여 준다 (브라우저 페이지 번역에서도 뺀다)
      el('span', { id: statusId, class: current ? 'file-name chosen' : 'file-name', translate: 'no' }, [statusText]),
      view,
      remove,
    ]),
    list ? photoList(id, docName, list, onChange, viewer) : null,
    // 다른 서류로 보이면 분석 전에 바로 알려 준다 (#365). 막지 않고 안내만 한다.
    typeNotices.length > 0
      ? el('div', { class: 'warning picker-type-warning', id: typeWarningId, role: 'status' }, typeNotices.map((t) => el('p', {}, [t])))
      : null,
    notice ? el('p', { class: 'picker-notice', role: 'status', id: `${id}-notice` }, [notice]) : null,
  ]);
}

/**
 * 올린 사진 미리 보기 목록: 쪽 순서대로, 누르면 크게 보기, 한 장씩 지우기 (#268)
 * @param {string} id
 * @param {string} docName
 * @param {File[]} photos
 * @param {(value: import('../photo-pages.js').SlotValue) => void} onChange
 * @param {ReturnType<typeof imageViewer>} viewer
 */
function photoList(id, docName, photos, onChange, viewer) {
  // 사진만이면 "Page 1, 2…", PDF가 섞이면 PDF 한 개가 여러 쪽일 수 있어 "File 1, 2…"로 센다 (#298)
  const photosOnly = !photos.some(isPdf);
  const unit = photosOnly ? 'page' : 'file';
  return el(
    'ol',
    {
      class: 'photo-pages',
      id: `${id}-pages`,
      'aria-label': photosOnly ? `Photos of the ${docName}` : `Files of the ${docName}, in page order`,
    },
    photos.map((file, i) => {
      const n = i + 1;
      const Unit = unit === 'page' ? 'Page' : 'File';
      /** @type {HTMLElement} */
      let thumb;
      if (isPdf(file)) {
        // PDF는 새 탭에서 열어 모든 쪽을 확인한다 (이 기기 안에서만). 파일 이름은 화면에만 보여 준다
        thumb = el('button', { type: 'button', class: 'photo-thumb pdf-thumb', id: `${id}-page-${i}`, 'aria-label': `View file ${n} (PDF)` }, [
          el('span', { class: 'pdf-mark', 'aria-hidden': 'true' }, ['PDF']),
          el('span', { class: 'pdf-name', translate: 'no' }, [file.name]),
        ]);
        thumb.addEventListener('click', () => window.open(urlOf(file), '_blank', 'noopener'));
      } else {
        const pageText = `${Unit} ${n} of the ${docName} (your photo)`;
        thumb = el('button', { type: 'button', class: 'photo-thumb', id: `${id}-page-${i}`, 'aria-label': `View ${unit} ${n}` }, [
          el('img', { src: urlOf(file), alt: '' }),
        ]);
        thumb.addEventListener('click', () => viewer.open(urlOf(file), pageText));
      }
      const rm = button('Remove', () => {
        onChange(removePhoto(photos, i));
        document.getElementById(id)?.focus();
      }, { id: `${id}-remove-${i}` });
      rm.className = 'link-button';
      rm.setAttribute('aria-label', `Remove ${unit} ${n} of the ${docName}`);
      return el('li', { class: 'photo-page' }, [thumb, el('span', { class: 'photo-page-label' }, [`${Unit} ${n}`]), rm]);
    }),
  );
}

/**
 * @param {ReturnType<typeof import('../app-state.js').initialState>} state
 * @param {import('../main.js').Actions} act
 */
export function uploadScreen(state, act) {
  const { registry, lease } = state.files;
  const hasFile = Boolean(registry || lease);
  const notice = state.uploadNotice ?? null;
  // 칸에 넣은 파일마다 바로 판별한 종류 (#365). 아직 보는 중이면 undefined, 사진·스캔은 null
  const typesOf = (/** @type {import('../photo-pages.js').SlotValue} */ value) =>
    (value === null ? [] : Array.isArray(value) ? value : [value]).map((f) => state.uploadTypes.get(f));
  // 칸에서 빠진 파일의 미리 보기 주소 정리
  releaseUnused(new Set([registry, lease].flat().filter((f) => f instanceof File)));
  const viewer = imageViewer();
  const info = purposeInfo(state.purpose);
  // 고른 목적에 필요한 서류가 빠졌을 때의 안내 (#380). 막지 않고 알려 주기만 한다.
  // 빈 칸의 서류가 다른 칸에 들어간 것으로 보이면(#365 판별) 그렇게 알린다
  const missing = missingDocNotices(state.purpose, state.files, {
    registry: typesOf(lease).includes(DOCUMENT_TYPE.REGISTRY),
    lease: typesOf(registry).includes(DOCUMENT_TYPE.LEASE_CONTRACT),
  });
  // 계약 조건 설명(등기부 Recommended): 처음엔 계약서 칸만 보이고, 등기부는 "Add property register"를 눌러야 칸이 나온다.
  // 다른 목적과 확실히 달라 보이게 한다 (성연님 v2 의견). 이미 등기부를 넣었으면 칸을 그대로 보여 준다.
  const registryOptional = info.needs.registry === 'recommended';
  if (!registryOptional) registryOptIn = false;
  // "AI로 보내지 않는다"는 글은 PART 4 설정(send-mode.json)이 실제로 OMIT일 때만 쓴다 (정연님 리뷰). 설정이 바뀌면 화면도 따라간다.
  const registryNotSent = getSendMode(state.purpose, DOCUMENT_TYPE.REGISTRY) === SEND_MODE.OMIT;
  const registryPicker = filePicker({
    id: 'registry-file',
    label: 'Property register',
    sub: '등기부등본 · all pages',
    kind: 'registry',
    // 등기부는 보통 여러 쪽이고, 근저당·압류·신탁은 뒤쪽 갑구·을구에 있다 (#243 리뷰)
    hint:
      'Shows who owns the home and any mortgage or seizure. Include every page: mortgages and seizures are often on the later pages. ' +
      'Upload one PDF with all pages, or take a photo of each page (after the first photo, use "Add another page"). ' +
      // 받는 곳 (#380): 외국인 유학생은 등기부를 어디서 받는지 모르는 경우가 많다
      'Where to get it: ask the agent for a copy issued today, or get one at iros.go.kr. PDF recommended.',
    docName: 'property register',
    current: registry,
    notice: notice?.slot === 'registry' ? notice.text : null,
    typeNotices: uploadTypeNotices('registry', typesOf(registry)),
    onChange: (value, n) => act.setFiles({ registry: value }, n ? { slot: 'registry', text: n } : null),
    viewer,
    need: info.needs.registry,
    // 계약 조건 설명: 등기부는 점검에만 쓰고 AI로는 보내지 않는다 (send-mode.json이 OMIT일 때만)
    extra:
      registryOptional && registryNotSent
        ? 'For this purpose the property register is used only for the checks on this website. It is not sent to AI.'
        : null,
  });
  const leasePicker = filePicker({
    id: 'lease-file',
    label: 'Lease contract',
    sub: '임대차계약서 · with special terms',
    kind: 'lease',
    // 특약을 별지에 따로 적은 계약서는 그 쪽이 빠지면 "특약 없음"으로 보일 수 있다 (#234)
    hint:
      'The contract you are about to sign. Include every page, including any separate special terms page (특약사항 별지). ' +
      'Upload one PDF with all pages, or take a photo of each page (after the first photo, use "Add another page"). ' +
      'If the special terms page is a separate PDF or photo, add it here too with "Add another file".',
    docName: 'lease contract',
    current: lease,
    notice: notice?.slot === 'lease' ? notice.text : null,
    typeNotices: uploadTypeNotices('lease', typesOf(lease)),
    onChange: (value, n) => act.setFiles({ lease: value }, n ? { slot: 'lease', text: n } : null),
    viewer,
    need: info.needs.lease,
  });
  /** @type {HTMLElement} */
  let registryArea = registryPicker;
  if (registryOptional && !registry) {
    // 화면 전체를 다시 그리지 않고 이 자리만 바꾼다. 바꾼 뒤에는 키보드 사용자를 위해 초점을 옮긴다.
    /** @param {HTMLElement} next @param {string} focusSelector */
    const swap = (next, focusSelector) => {
      registryArea.replaceWith(next);
      registryArea = next;
      /** @type {HTMLElement | null} */ (next.querySelector(focusSelector))?.focus();
    };
    const addButton = button('Add property register', () => {
      registryOptIn = true;
      swap(openArea, '#registry-file');
    }, { id: 'add-registry', variant: 'secondary' });
    // 연 칸 닫기 (정연님 의견). 파일을 넣은 뒤에는 "Remove"로 빼야 하므로 파일이 없을 때만 있다.
    const closeButton = button("Don't add the register", () => {
      registryOptIn = false;
      swap(box, '#add-registry');
    }, { id: 'close-registry' });
    closeButton.className = 'link-button';
    const box = el('div', { class: 'registry-optin', id: 'registry-optin' }, [
      el('div', { class: 'registry-optin-text' }, [
        el('strong', {}, ['Also check for fraud warning signs? (recommended)']),
        el('p', { id: 'registry-optin-text' }, [
          registryNotSent
            ? 'Add the property register too. We use it only for the checks on this website. It is not sent to AI for this purpose.'
            : 'Add the property register too, so we can also check the owner, mortgage and seizures.',
        ]),
        // 목적이 바뀌는 것으로 오해하지 않게 (정연님 의견)
        el('p', { class: 'hint', id: 'registry-optin-purpose' }, [`Your purpose stays "${info.title}".`]),
      ]),
      addButton,
    ]);
    const openArea = el('div', { class: 'registry-open', id: 'registry-open' }, [registryPicker, closeButton]);
    registryArea = registryOptIn ? openArea : box;
  }
  const sampleButton = button('Try with sample data', () => act.analyzeSample(), { id: 'run-sample', variant: 'secondary' });
  sampleButton.classList.add('text-button');
  return el('div', { class: 'home' }, [
    hero(),
    resumeCard(state, act),
    purposeCard(state, act),
    el('section', { class: 'start-section upload-section', 'aria-labelledby': 'upload-title' }, [
      el('h2', { id: 'upload-title' }, ['Add your documents']),
      el('p', { class: 'upload-intro' }, [
        // 조항·용어 설명은 서류 하나만으로도 된다
        info.needs.registry === 'optional' && info.needs.lease === 'optional'
          ? 'Add the document you want explained. One is enough, or add both. PDF files and photos (JPG, PNG) both work.'
          : registryOptional
            ? 'Add the lease contract you are about to sign. PDF files and photos (JPG, PNG) both work. On a phone, you can take a photo of each page.'
            : 'Add the property register and the lease contract you received. PDF files and photos (JPG, PNG) both work. On a phone, you can take a photo of each page.',
      ]),
      pdfGuide(),
      // 계약 조건 설명은 계약서가 주인공이라 계약서 칸을 먼저 둔다 (한 줄에 하나씩)
      el(
        'div',
        { class: `uploads${registryOptional ? ' lease-first' : ''}` },
        registryOptional ? [leasePicker, registryArea] : [registryPicker, leasePicker],
      ),
      photoTipsBox(),
      missing.length > 0
        ? el('div', { class: 'warning upload-missing', id: 'upload-missing', role: 'status' }, missing.map((t) => el('p', {}, [t])))
        : null,
      el('div', { class: 'start-actions' }, [
        sampleButton,
        button('Check my documents', () => act.analyze(), { id: 'run', disabled: !hasFile }),
      ]),
    ]),
    howItWorks(),
    viewer.node,
  ]);
}
