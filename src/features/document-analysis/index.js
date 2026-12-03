// @ts-check
/**
 * PART 2. 문서 분석 및 개인정보 탐지
 * 담당: docs/OWNERS.md 참고
 *
 * 공개 함수
 *   classifyDocument(document)          → Result<{ documentId, documentType, score }>
 *   detectPII(document)                 → Result<PiiFinding[]>
 *   extractFields(documents, findings)  → Result<ExtractedFields>   (비교용 추출 데이터, PART 3·4가 사용)
 *
 * 현재 상태: detectPII()는 번호류(pii-patterns.js) + 이름·주소(name-detector.js)를 실제로 찾는다.
 *           classifyDocument()는 키워드 개수 비교(띄어쓰기 무시, 동점이면 UNKNOWN).
 *           extractFields()는 사람 정보·주소(탐지 결과)와 보증금·월세·특약·권리(field-extractor.js)를 실제 문서에서 만든다.
 */

import { ok, fail, ERROR_CODE, DOCUMENT_TYPE, PII_TYPE, REVIEW_STATUS, SOURCE_TYPE, isValidBBox } from '../../shared/document-model.js';
import { findPatternPII, findDanglingNumberHeads, findDanglingNumberTails } from './pii-patterns.js';
import { toFormalAddress } from './address-normalizer.js';
import {
  findPeople,
  findKnownNames,
  findKnownAddresses,
  unitTailsOf,
  corporateNameInField,
  findCorporateNames,
  findAddresses,
  lastRoleIn,
  findAddressContinuation,
  findTrailingRegion,
  findOrphanUnitTail,
  reachesLineEnd,
  hasOpenParen,
  findMixedContinuation,
  findNameAfterFieldBlock,
  followsNameField,
  roleAnchorsIn,
  findSignatureNames,
  findSignatureCellNames,
  findNameBesideRowLabel,
  verticalRoleOf,
  isAgentRow,
  findFloorUnits,
  addressPiecesOf,
} from './name-detector.js';
import {
  findDeposit,
  findMonthlyRent,
  findSpecialTerms,
  findSpecialTermLines,
  findPersonalInfoRanges,
  findRegistryRights,
  findUnknownActiveCount,
  findLastTransferDate,
  findContractDate,
  findCurrentOwnerLines,
  findPreviousOwnerLines,
  findCurrentOwnerCompanies,
} from './field-extractor.js';

/** @typedef {import('../../shared/document-model.js').DocumentModel} DocumentModel */
/** @typedef {import('../../shared/document-model.js').PiiFinding} PiiFinding */
/**
 * confidence: 이름이 있는 줄의 OCR 신뢰도(0~1). 글자 PDF는 null. (#277 후속)
 * @typedef {{ findingId: string, name: string, birthDate: string | null, role: string | null, confidence: number | null }} Person
 */

/**
 * 판별 키워드 (TODO(PART 2): src/config/templates/*.yaml로 옮기기)
 * 띄어쓰기를 지우고 비교하므로 '갑 구'와 '갑구'를 따로 넣지 않는다(두 번 세어짐).
 * 키워드·띄어쓰기 처리 참고: PR #18 (Garid1016)
 */
const KEYWORDS = {
  [DOCUMENT_TYPE.REGISTRY]: ['등기사항', '등기부등본', '표제부', '갑구', '을구', '고유번호'],
  [DOCUMENT_TYPE.LEASE_CONTRACT]: ['임대차', '부동산임대차계약서', '임대인', '임차인', '보증금', '특약'],
};

/** @param {string} s */
const removeSpaces = (s) => s.replace(/\s+/g, '');

/**
 * @param {DocumentModel} document
 * @returns {string}
 */
function fullText(document) {
  return document.pages.flatMap((p) => p.blocks.map((b) => b.text)).join('\n');
}

/**
 * 등기부인지 계약서인지 판별한다.
 * 문서 종류별 키워드가 몇 개 들어 있는지 세서 더 많은 쪽으로 정한다.
 * 계약서에 "등기사항전부증명서 확인"이 들어가도 계약서 키워드가 더 많으면 계약서가 된다.
 * OCR이 "갑 구"처럼 띄어 읽어도 잡히도록 띄어쓰기를 지우고 비교한다.
 * 개수가 같으면(0개 포함) 어느 쪽인지 알 수 없으므로 UNKNOWN.
 * @param {DocumentModel} document
 */
export function classifyDocument(document) {
  if (!document?.pages) return fail(ERROR_CODE.INVALID_INPUT, 'Document is missing.');

  const text = removeSpaces(fullText(document));
  const scores = Object.entries(KEYWORDS).map(([type, words]) => ({
    type,
    score: words.filter((w) => text.includes(removeSpaces(w))).length,
  }));
  scores.sort((a, b) => b.score - a.score);
  const [best, second] = scores;
  const isTie = best.score === second.score;
  const documentType = best.score > 0 && !isTie ? best.type : DOCUMENT_TYPE.UNKNOWN;

  return ok({ documentId: document.documentId, documentType, score: best.score });
}

/**
 * 같은 쪽에서 이 블록과 같은 높이에 있는 바로 왼쪽·오른쪽 블록 글. (사진 서류의 표 한 줄이 여러 블록으로 나뉜 경우)
 * - 같은 높이: 세로 구간이 겹치는 길이가 둘 중 낮은 블록 높이의 절반 이상
 * - 왼쪽: 오른쪽 끝이 이 블록 왼쪽 끝 근처(조금 겹쳐도 된다)보다 왼쪽인 블록 중 가장 가까운 것. 오른쪽도 같다.
 * bbox가 없거나 잘못된 블록은 보지 않는다.
 * @param {any[]} blocks 같은 쪽의 블록들
 * @param {any} block
 * @returns {{ left: string, right: string }}
 */
function rowNeighbors(blocks, block) {
  const none = { left: '', right: '' };
  const b = block?.bbox;
  if (!isValidBBox(b) || b.height <= 0) return none;
  const SLACK = 0.01;
  let left = null;
  let right = null;
  for (const other of blocks) {
    const o = other?.bbox;
    if (other === block || !isValidBBox(o) || o.height <= 0) continue;
    const overlap = Math.min(b.y + b.height, o.y + o.height) - Math.max(b.y, o.y);
    if (overlap < Math.min(b.height, o.height) / 2) continue;
    if (o.x + o.width <= b.x + SLACK && (!left || o.x + o.width > left.bbox.x + left.bbox.width)) left = other;
    if (o.x >= b.x + b.width - SLACK && (!right || o.x < right.bbox.x)) right = other;
  }
  return { left: left?.text ?? '', right: right?.text ?? '' };
}

/** OCR 신뢰도가 이 값보다 낮으면 사용자 확인이 필요하다고 표시한다. */
const LOW_CONFIDENCE = 0.8;

/**
 * 문서 하나를 훑어서 개인정보 위치를 모두 찾는다. detectPII()와 extractFields()가 같이 쓴다.
 * - 블록마다 번호류(정규식) → 이름(라벨) → 주소 순서로 찾고, 이미 찾은 구간과 겹치면 버린다.
 * - ID는 문서에 나오는 순서대로 PII_{documentId}_{001, 002 ...}로 붙인다.
 *   같은 문서를 다시 훑으면 항상 같은 ID가 나와서, 두 함수의 결과가 서로 맞는다.
 * - 역할 라벨("임대인")과 "성명" 칸이 다른 블록에 있어도 이어지도록, 앞 블록의 마지막 역할을 다음 블록에 넘긴다.
 * - 두 줄 주소: 주소가 줄 끝까지 오고 아랫줄(같은 블록이든 다음 블록이든)이 주소 뒷부분으로 시작하면,
 *   줄마다 결과를 하나씩 만들고 같은 groupId를 붙인다. 한 줄 주소에는 groupId가 없다. (INTERFACES.md 4번)
 * @param {DocumentModel} document
 */
function scanDocument(document) {
  /** @type {any[]} */
  const hits = [];
  let order = 0;
  /** @type {string | null} 앞 블록에서 이어받은 역할 ("성명" 칸 이름에 붙인다) */
  let role = null;
  /**
   * 윗줄에서 열린 주소: 줄 끝까지 온 주소 조각, 또는 줄 끝의 시·도 이름(아직 결과에 넣지 않은 후보)
   * mixed: 줄 끝까지 오지 않은 주소 (표 칸이 섞임, findMixedContinuation으로 잇는다)
   * @type {{ hit: any, regionOnly: boolean, mixed?: boolean } | null}
   */
  let open = null;
  let groupSeq = 0;
  /** @param {any[]} list @param {{ start: number, end: number }} r */
  const overlapsAny = (list, r) => list.some((prev) => r.start < prev.end && prev.start < r.end);
  /**
   * 특약 줄 번호 (linesOf 기준). 특약은 서명란이 아니라 문장이라서 "임대인 ○○" 뒤가 이름이 아닐 때가 많다.
   * 특약 속 이름은 가리기만 하고 역할은 붙이지 않는다(role: null). 위험 점검용 사람 명단은 서명란 등에서 만든다. (#158)
   */
  const termLines = new Set(findSpecialTermLines(linesOf(document)));
  /** linesOf 기준으로 지금 블록의 첫 줄 번호 */
  let firstLine = 0;
  /** 윗 블록 글 ("성명(법인명)"만 있는 블록 다음의 이름을 찾는 데 쓴다, #205) */
  let prevText = '';
  /** @type {{ order: number, index: number, role: string }[]} 문서 전체의 역할 칸 위치 (#205) */
  const anchors = [];
  /** @type {string[]} 블록 순서(order) → 블록 글 (#205) */
  const texts = [];
  /** @type {{ order: number, start: number, role: string | null, anchorBefore: boolean }[]} "성명(법인명)" 칸의 회사 이름 위치 */
  const corporateFields = [];
  const ocr = document.sourceType === SOURCE_TYPE.IMAGE || document.sourceType === SOURCE_TYPE.IMAGE_PDF;
  /** 블록 순서대로 (아랫 블록 글을 보려고) */
  const allBlocks = document.pages.flatMap((p) => p.blocks);
  /**
   * 좁은 칸에서 두 줄로 나뉜 번호: 윗조각("11140-2019-")의 종류와, 아랫조각("00321")을 기다릴 남은 블록 수
   * (법무부 주택임대차표준계약서 중개사 칸)
   * @type {{ types: string[], left: number }}
   */
  let dangling = { types: [], left: 0 };

  for (const page of document.pages) {
    for (const block of page.blocks) {
      order += 1;
      const text = block.text ?? '';
      texts[order] = text;
      /** @type {any[]} */
      const found = [...findPatternPII(text)];
      // 나뉜 번호의 아랫조각 (윗조각 뒤 몇 줄 안, 줄 전체가 숫자 조각일 때만)
      if (dangling.left > 0) {
        const tails = findDanglingNumberTails(text, dangling.types).filter((t) => !overlapsAny(found, t));
        found.push(...tails);
        dangling = tails.length > 0 ? { types: [], left: 0 } : { ...dangling, left: dangling.left - 1 };
      }
      const heads = findDanglingNumberHeads(text).filter((h) => !overlapsAny(found, h));
      if (heads.length > 0) {
        found.push(...heads);
        dangling = { types: heads.map((h) => h.type), left: 4 };
      }
      // 세로로 쓴 역할 칸("임 / 대 / 인")의 줄이면 그 역할을 이어받게 한다 (주택임대차표준계약서 서명란)
      // 바로 아래 "대 리 인" 줄은 역할을 지운다: 대리인이 임대인·임차인으로 잡히지 않게 (#410 정연님 리뷰)
      role = isAgentRow(text) ? null : (verticalRoleOf(prevText, text) ?? role);
      const people = findPeople(text, role);
      const afterField = findNameAfterFieldBlock(prevText, text, role);
      const split = afterField.filter((p) => !people.some((q) => q.start === p.start));
      // 사진 서류: 칸 이름 없이 "전우치 (서명 또는 인)"만 남은 서명란 이름 (역할 없이 가리기만 한다)
      const signed = ocr
        ? findSignatureNames(text).filter((p) => ![...people, ...split].some((q) => p.start < q.end && q.start < p.end))
        : [];
      // 주택임대차표준계약서 서명란: 칸 이름과 다른 줄에 온 이름, 두 줄로 나뉜 이름 조각
      const cellNames = findSignatureCellNames(text, allBlocks[order]?.text ?? '').filter(
        (p) => ![...people, ...split, ...signed].some((q) => p.start < q.end && q.start < p.end),
      );
      // 사진 서류: 표 한 줄이 "소속공인중개사" / "백소윤" / "(서명 및 인)"으로 나뉘어 이름만 혼자 남은 블록
      const besideLabel = ocr
        ? findNameBesideRowLabel(text, () => rowNeighbors(page.blocks, block), role).filter(
            (p) => ![...people, ...split, ...signed, ...cellNames].some((q) => p.start < q.end && q.start < p.end),
          )
        : [];
      const blockAnchors = roleAnchorsIn(text);
      // 괄호 안 낱말은 칸 설명이라 역할 칸이 아니다: "(대표 사무소 소재지)"의 "대표"
      for (const a of blockAnchors) {
        const before = text.slice(0, a.index);
        if (before.lastIndexOf('(') <= before.lastIndexOf(')')) anchors.push({ order, index: a.index, role: a.role });
      }
      // 이름에는 fieldName·anchorBefore를 더 붙이므로 any로 둔다
      // 사진 서류: 전유부분 표의 층·호수 ("제3충 제203호"처럼 OCR이 잘못 읽어 위쪽 주소와 글자가 달라도)
      const floorUnits = ocr ? findFloorUnits(text) : [];
      for (const r of /** @type {any[]} */ ([...people, ...split, ...signed, ...cellNames, ...besideLabel, ...findAddresses(text), ...floorUnits])) {
        if (overlapsAny(found, r)) continue;
        const line = firstLine + (text.slice(0, r.start).match(/\n/g)?.length ?? 0);
        if (r.type === PII_TYPE.PERSON_NAME && termLines.has(line)) Object.assign(r, { role: null, birthDate: null });
        if (r.type === PII_TYPE.PERSON_NAME) {
          // "성명" 칸의 이름인지, 같은 블록에서 역할 칸 뒤에 왔는지 (fixLateRoleLabels가 쓴다)
          r.fieldName = afterField.some((p) => p.start === r.start) || followsNameField(text, r.start);
          // "성명(법인명)" 칸: 민간임대 표준계약서에만 있는 칸 이름 (역할 칸이 이름 뒤에 나오는 서식)
          r.corpNoteField = r.fieldName && CORP_NOTE_BEFORE.test(`${prevText}\n${text.slice(0, r.start)}`);
          r.anchorBefore = blockAnchors.some((a) => a.index < r.start);
        }
        found.push(r);
      }
      // "성명(법인명)" 칸의 회사 이름: 찾지는 않지만, 역할 칸 순서를 판단할 때 성명 칸 하나로 센다
      const corpAt = corporateNameInField(prevText, text);
      if (corpAt >= 0) {
        corporateFields.push({
          order,
          start: corpAt,
          role,
          anchorBefore: blockAnchors.some((a) => a.index < corpAt),
          corpNoteField: CORP_NOTE_BEFORE.test(`${prevText}\n${text.slice(0, corpAt)}`),
        });
      }
      firstLine += text.split('\n').length;
      role = lastRoleIn(text, role);
      prevText = text;

      // 줄 단위로 훑으며 윗줄 주소와 이어지는 조각을 찾는다.
      let offset = 0;
      for (const line of text.split('\n')) {
        const lineEnd = offset + line.length;
        /** @type {{ hit: any, regionOnly: boolean, mixed?: boolean } | null} */
        let next = null;

        if (open) {
          const c = open.mixed
            ? findMixedContinuation(line, open.hit.value, open.hit.tableCut === true)
            : findAddressContinuation(
                line,
                open.regionOnly,
                hasOpenParen(open.hit.value),
                /[로길]$/.test(open.hit.value.trim()),
                /\d호$/.test(open.hit.value.trim()),
              );
          /** @type {any} */
          const piece = c && { ...c, start: c.start + offset, end: c.end + offset };
          if (piece && !overlapsAny(found, piece)) {
            if (open.regionOnly) hits.push(open.hit); // 시·도 이름 조각을 이제 결과에 넣는다
            open.hit.groupId ??= `ADDR_${document.documentId}_${++groupSeq}`;
            piece.groupId = open.hit.groupId;
            found.push(piece);
            if (reachesLineEnd(piece.value, text.slice(piece.end, lineEnd))) {
              next = { hit: piece, regionOnly: false };
            } else if (open.mixed) {
              // 칸이 섞인 주소는 아랫줄로 계속 이어질 수 있다 ("123" 다음 줄의 건물 이름)
              if (open.hit.tableCut) piece.tableCut = true;
              next = { hit: piece, regionOnly: false, mixed: true };
            }
          }
        }

        if (!next) {
          // 윗줄과 이어지지 못한 "번지, 동·호수" 줄 (윗줄 주소를 OCR이 깨서 읽은 경우). 확인 필요로 표시한다.
          const tail = findOrphanUnitTail(line);
          /** @type {any} */
          const orphan = tail && { ...tail, start: tail.start + offset, end: tail.end + offset, uncertain: true };
          if (orphan && !overlapsAny(found, orphan)) found.push(orphan);
        }

        if (!next) {
          // 이 줄에서 끝나는 주소 중 줄 끝까지 온 것이 있으면 아랫줄과 이어질 수 있다.
          const onLine = found.filter((h) => h.type === PII_TYPE.ADDRESS && h.end > offset && h.end <= lineEnd);
          const ending = onLine.filter((h) => reachesLineEnd(h.value, text.slice(h.end, lineEnd))).pop();
          if (ending) next = { hit: ending, regionOnly: false };
          // 줄 끝까지 오지 않은 주소: 표 칸이 섞였을 수 있다 (#196)
          else if (onLine.length > 0) next = { hit: onLine[onLine.length - 1], regionOnly: false, mixed: true };
        }

        if (!next) {
          const region = findTrailingRegion(line);
          const candidate = region && { ...region, start: region.start + offset, end: region.end + offset };
          if (candidate && !overlapsAny(found, candidate)) {
            next = { hit: { ...candidate, page, block, order }, regionOnly: true };
          }
        }

        open = next;
        offset = lineEnd + 1;
      }

      // 복사하지 않고 원본에 위치 정보를 붙인다. 다음 블록에서 이어지는 조각이 나오면
      // 이 원본에 groupId를 나중에 붙여야 하기 때문이다.
      for (const hit of found) hits.push(Object.assign(hit, { page, block, order }));
    }
  }

  markCorporateNumbers(hits, corporateFields);
  fixLateRoleLabels(hits, anchors, texts, corporateFields);

  // 2단계: 이미 찾은 이름이 라벨 없이 또 나오는 곳도 가린다. (#142)
  // 예: 갑구 "소유자 김철수"를 찾았으면 을구 "채무자 김철수", 계약서 첫 줄 "임대인(김철수)과"도.
  // 역할은 모르므로 null이다. (위험 점검용 사람 목록에는 영향이 없다)
  // 주소 조각도 같다: 표제부에서 찾은 지번 "39-30"이 대지권 칸 둘째 줄에 혼자 또 나오는 곳 (실제 개인 등기부)
  const names = hits.filter((h) => h.type === PII_TYPE.PERSON_NAME).map((h) => h.value);
  // 주소 끝의 "제3층 제304호"도 따로 다시 찾는다: 전유부분 표에는 호수만 나온다 (#221 후속)
  const addressValues = hits.filter((h) => h.type === PII_TYPE.ADDRESS).map((h) => h.value);
  // 사진 서류: 표제부 칸에 따로 읽힌 지번·건물 이름("212-5", "가상스테이")도 다시 찾는다 (상욱님 가짜세트4 사진)
  const pieces = ocr ? addressValues.flatMap(addressPiecesOf) : [];
  const addresses = [...addressValues, ...addressValues.flatMap(unitTailsOf), ...pieces];
  if (names.length > 0 || addresses.length > 0) {
    /** @type {Map<any, any[]>} 블록 → 그 블록에서 찾은 결과 */
    const byBlock = new Map();
    for (const h of hits) byBlock.set(h.block, [...(byBlock.get(h.block) ?? []), h]);
    let blockOrder = 0;
    for (const page of document.pages) {
      for (const block of page.blocks) {
        blockOrder += 1;
        const inBlock = byBlock.get(block) ?? [];
        const text = block.text ?? '';
        for (const r of [...findKnownNames(text, names), ...findKnownAddresses(text, addresses)]) {
          if (overlapsAny(inBlock, r)) continue;
          const hit = Object.assign(r, { page, block, order: blockOrder });
          inBlock.push(hit);
          hits.push(hit);
        }
      }
    }
  }

  // 문서에 나오는 순서(블록 순서 → 블록 안 위치)대로 ID를 붙인다.
  hits.sort((a, b) => a.order - b.order || a.start - b.start);
  return hits.map((hit, i) => ({ ...hit, id: `PII_${document.documentId}_${String(i + 1).padStart(3, '0')}` }));
}

/** 이름 뒤 역할 칸·주민번호를 찾는 범위 (블록 수) */
const LATE_LABEL_WINDOW = 8;

/**
 * "성명(법인명)" 칸에 회사 이름이 있으면, 그 아래 당사자 칸의 첫 주민번호 모양 번호는 법인등록번호다.
 * 민간임대 표준계약서는 회사 이름과 번호가 몇 칸 떨어져 있어서, 바로 앞 글자로 보는 isCorporateNumber()가 못 알아본다.
 *   "성명(법인명)" / "주식회사가상리츠 (서명 또는 인)" / "주소" / … / "주민등록번호" / "110111-6000000 전화번호 …"
 * 그러면 뒷자리 첫 숫자(5-8)에 따라 외국인등록번호로 분류돼, ④ 목록·AI 범례에 "외국인등록번호"로 나간다.
 * 사람 번호를 법인 번호로 잘못 보면 생년월일이 빠지고 ④에서 가림을 풀 수 있게 되므로 좁게 본다. (#197 리뷰)
 * - 회사 이름 칸 뒤 LATE_LABEL_WINDOW 블록 안의 첫 번호 하나만
 * - 그 사이에 사람 이름이 없을 때만 (대표자 이름 뒤 번호는 대표자 번호일 수 있다)
 * 가리는 건 같다(REDACT). 종류만 REGISTRY_ID("Other registration no.")로 바뀐다.
 * @param {any[]} hits
 * @param {{ order: number, start: number }[]} corporateFields
 */
function markCorporateNumbers(hits, corporateFields) {
  /** @param {any} a @param {{ order: number, start: number }} b */
  const after = (a, b) => a.order > b.order || (a.order === b.order && a.start > b.start);
  for (const corp of corporateFields) {
    const later = hits
      .filter((h) => after(h, corp) && h.order - corp.order <= LATE_LABEL_WINDOW)
      .sort((a, b) => a.order - b.order || a.start - b.start);
    for (const h of later) {
      if (h.type === PII_TYPE.PERSON_NAME) break;
      if (h.type === PII_TYPE.RESIDENT_ID || h.type === PII_TYPE.FOREIGNER_ID) {
        h.type = PII_TYPE.REGISTRY_ID;
        delete h.uncertain;
        break;
      }
    }
  }
}
/** 이름 바로 앞 역할 칸으로 보는 범위 (블록 수). "임대인" / "성명 김철수" */
const NEAR_BEFORE = 2;
/** 번호 칸 이름: "임대사업자 등록번호", "임대사업자" / "2017-서울중구-…" / "등록번호" */
const REGISTRATION_FIELD = /^\s*등\s*록\s*번\s*호/;
/** 이름 바로 앞이 "성명(법인명)" 칸 이름 (같은 블록 또는 윗 블록 끝) */
const CORP_NOTE_BEFORE = /성\s*명\s*[(（]\s*법\s*인\s*명\s*[)）]\s*[:：]?\s*$/;

/**
 * 역할 칸이 이름보다 뒤에 나오는 표에서 역할과 생년월일을 고친다. (#205)
 * 민간임대 표준계약서는 "임대사업자"·"임차인" 칸이 세로로 합친 칸이라서 PDF 글자 순서로는 이름 뒤에 나온다.
 *   "성명(법인명)" / "김철수 (서명 또는 인)" / 주소 / "임대사업자" / 주민등록번호 750315-1…
 *   "성명(법인명) 박지훈 (서명 또는 인)" / "임차인 주소 …" / 주민등록번호 …
 * 위에서 역할을 이어받으면 첫 이름은 역할이 없고, 둘째 이름(임차인)은 "임대사업자"를 이어받아 임대인이 된다.
 * - 이 순서인 서류인지: 첫 "성명" 칸 이름에 역할이 없고, 다음 "성명" 칸 이름 전에(가까이에) 역할 칸이 나온다.
 *   원래 순서("임대인" → "성명 김철수") 서류는 첫 이름에 역할이 있으므로 아무것도 바꾸지 않는다.
 * - 그렇다면 "성명" 칸 이름마다 뒤에 처음 나오는 역할 칸으로 역할을 정하고(다음 "성명" 칸 이름 전까지),
 *   생년월일이 없으면 뒤에 처음 나오는 주민·외국인등록번호로 읽는다.
 * - 같은 블록에서 역할 라벨 바로 뒤의 이름("임차인 성명: 박지훈"), 바로 앞 1-2블록에 역할 칸이 있는 이름
 *   ("임대인" / "성명 김철수")은 역할이 분명하므로 그대로 둔다.
 * - 원래 순서 서류 위쪽에 역할 없는 "확인자 성명 최작성"이 있어도 밀리지 않게, 둘째 "성명" 칸 이름 바로 앞에
 *   역할 칸이 있으면 이 순서의 서류로 보지 않는다. (#207 리뷰)
 * - "임대사업자 등록번호"처럼 번호 칸 이름으로 쓰인 역할 낱말은 역할 칸이 아니다.
 * - 이 순서의 서류에서 뒤에 역할 칸을 못 찾은 이름은 역할을 비운다. (이어받은 역할로 거짓 STOP이 나지 않게)
 * - 이 순서의 서류 위쪽에 역할 칸 없는 "확인자 성명 최작성"이 있으면 그 이름은 건너뛰고 판단한다.
 * @param {any[]} hits
 * @param {{ order: number, index: number, role: string }[]} allAnchors
 * @param {string[]} texts 블록 순서(order) → 블록 글
 * @param {any[]} [corporateFields] "성명(법인명)" 칸의 회사 이름 위치. 사람 이름은 아니지만 성명 칸 하나로 센다.
 *   법인 임대사업자 계약서에서 첫 성명 칸이 회사라서 빠지면, 임차인이 위의 "임대사업자"를 이어받아 임대인이 된다.
 */
function fixLateRoleLabels(hits, allAnchors, texts, corporateFields = []) {
  /** @param {{ order: number, index: number }} a */
  const isRegistrationField = (a) => {
    const rest = (texts[a.order] ?? '').slice(a.index).replace(/^\S+/, '');
    if (REGISTRATION_FIELD.test(rest)) return true;
    if (rest.trim() !== '') return false;
    return [1, 2].some((k) => REGISTRATION_FIELD.test(texts[a.order + k] ?? ''));
  };
  const anchors = allAnchors.filter((a) => !isRegistrationField(a));
  /** @param {{ order: number, start?: number, index?: number }} x */
  const pos = (x) => [x.order, x.start ?? x.index ?? 0];
  /** a가 b보다 앞인지 @param {any} a @param {any} b */
  const isBefore = (a, b) => {
    const [ao, ai] = pos(a);
    const [bo, bi] = pos(b);
    return ao < bo || (ao === bo && ai < bi);
  };
  const byPos = (/** @type {any} */ a, /** @type {any} */ b) => (isBefore(a, b) ? -1 : isBefore(b, a) ? 1 : 0);
  /** 이름 h 뒤, 다음 "성명" 칸 이름 전, 가까이에 있는 첫 항목 @param {any[]} list @param {any} h @param {any} next */
  const firstAfter = (list, h, next) =>
    list.find((x) => isBefore(h, x) && x.order - h.order <= LATE_LABEL_WINDOW && (!next || isBefore(x, next)));

  // 회사 칸은 복사본으로 넣는다 (역할을 정해도 탐지 결과에는 들어가지 않는다)
  const allNames = [
    ...hits.filter((h) => h.type === PII_TYPE.PERSON_NAME && h.fieldName),
    ...corporateFields.map((c) => ({ ...c, corporate: true })),
  ].sort(byPos);
  // 위쪽의 역할 없는 "확인자 성명 최작성"처럼, 다음 이름 전까지 역할 칸이 하나도 없는 이름은 당사자 칸이 아니라서 건너뛴다. (#207 리뷰)
  let first = 0;
  while (
    allNames[first + 1] &&
    allNames[first].role === null &&
    !firstAfter(anchors, allNames[first], allNames[first + 1])
  ) {
    first++;
  }
  const names = allNames.slice(first);
  if (names.length === 0 || names[0].role !== null) return;

  /** 이름 h 바로 앞(앞 이름보다 뒤, 1-2블록 안)에 역할 칸이 있는지 @param {any} h @param {any} prev */
  const nearAnchorBefore = (h, prev) =>
    anchors.some((x) => isBefore(x, h) && (!prev || isBefore(prev, x)) && h.order - x.order <= NEAR_BEFORE);
  if (!firstAfter(anchors, names[0], names[1])) return;
  // 단, 첫 이름이 "성명(법인명)" 칸이면 민간임대 서식이라 이 순서가 맞다. 줄이 짧게 읽혀 첫 이름 뒤 "임대사업자" 칸이
  // 둘째 이름 바로 앞에 와도 둘째 이름(임차인)이 "임대사업자"를 이어받지 않게 한다. (PR #238 병합 후 리뷰)
  if (names[1] && !names[0].corpNoteField && nearAnchorBefore(names[1], names[0])) return;

  const ids = hits.filter((h) => h.type === PII_TYPE.RESIDENT_ID || h.type === PII_TYPE.FOREIGNER_ID).sort(byPos);
  // 앞 이름이 이미 가져간 역할 칸은 다음 이름 "앞의 역할 칸"으로 다시 보지 않는다. (PR #238 병합 후 리뷰)
  // "성명(법인명) 김가상" / "임대사업자" / "주민등록번호 …" / "성명(법인명) 이가상" / "임차인 …"에서
  // "임대사업자"는 김가상의 칸이라, 이가상 바로 앞에 있어도 이가상의 역할이 아니다.
  const used = new Set();
  /** @param {any} h @param {any} prev */
  const freeAnchorBefore = (h, prev) =>
    anchors.some((x) => !used.has(x) && isBefore(x, h) && (!prev || isBefore(prev, x)) && h.order - x.order <= NEAR_BEFORE);
  names.forEach((h, i) => {
    if (h.anchorBefore || freeAnchorBefore(h, names[i - 1])) return;
    const next = names[i + 1];
    const anchor = firstAfter(anchors, h, next);
    if (anchor) used.add(anchor);
    // 뒤에서 역할 칸을 못 찾으면(OCR이 놓침, 너무 멂) 위에서 이어받은 역할을 믿지 않는다.
    // 임차인이 위의 "임대사업자"를 이어받아 임대인이 되면 거짓 STOP이 나므로, 모르는 채로 둔다. (#207 리뷰)
    if (!anchor) {
      h.role = null;
      return;
    }
    h.role = anchor.role;
    if (h.birthDate) return;
    const digits = firstAfter(ids, h, next)?.value.replace(/\D/g, '').slice(0, 6) ?? '';
    if (digits.length === 6) h.birthDate = digits;
  });
}

/**
 * 개인정보를 가릴 상자: 개인정보 글자 [start, end)와 겹치는 글자 조각(block.spans)의 상자를 합친다. (PR #252)
 * 등기부 표 한 줄에 법인번호 하나가 있어도 블록 전체(접수일·등기원인까지)가 가려지던 문제를 줄인다.
 * - 조각이 일부만 겹쳐도 그 조각 전체를 가린다. (넓게 가리는 쪽)
 * - 아래 경우는 지금처럼 블록 전체를 가린다. 상자가 개인정보를 다 덮는지 확신할 수 없으면 좁히지 않는다.
 *   spans가 없음(OCR, 예전 데이터) / 조각 위치가 글 길이를 넘음 / 좌표가 이상함 /
 *   그 위치의 글자가 탐지한 값과 다름 / 개인정보 글자 중 어느 조각에도 속하지 않는 글자가 있음(띄어쓰기 제외)
 * @param {any} block
 * @param {number | undefined} start
 * @param {number | undefined} end
 * @param {string} value 탐지한 값 (block.text.slice(start, end)와 같아야 좁힌다)
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
export function maskBoxFor(block, start, end, value) {
  const whole = { ...block.bbox };
  /** @type {unknown} */
  const spans = block.spans;
  const text = typeof block.text === 'string' ? block.text : '';
  if (!Array.isArray(spans) || spans.length === 0) return whole;
  if (typeof start !== 'number' || typeof end !== 'number' || start < 0 || end > text.length || start >= end) return whole;
  if (text.slice(start, end) !== value) return whole;
  /** @type {{ start: number, end: number, bbox: { x: number, y: number, width: number, height: number } }[]} */
  const valid = [];
  for (const s of spans) {
    const ok =
      s && Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 && s.start < s.end && s.end <= text.length;
    if (!ok || !isValidBBox(s.bbox)) return whole; // 조각 하나라도 이상하면 글과 조각이 안 맞는 것이다
    valid.push(s);
  }
  const overlapping = valid.filter((s) => s.start < end && start < s.end);
  // 개인정보의 모든 글자(띄어쓰기 제외)가 겹친 조각 안에 있어야 한다
  for (let i = start; i < end; i += 1) {
    if (/\s/.test(text[i])) continue;
    if (!overlapping.some((s) => s.start <= i && i < s.end)) return whole;
  }
  const x1 = Math.min(...overlapping.map((s) => s.bbox.x));
  const y1 = Math.min(...overlapping.map((s) => s.bbox.y));
  const x2 = Math.max(...overlapping.map((s) => s.bbox.x + s.bbox.width));
  const y2 = Math.max(...overlapping.map((s) => s.bbox.y + s.bbox.height));
  // 0.0001 단위로 맞출 때 시작(왼쪽·위)은 내림, 끝(오른쪽·아래)은 올림: 상자가 줄어들지 않게 한다 (#257 상욱님 리뷰)
  // 1e-9는 0.3 * 10000 = 3000.0000000000005 같은 소수 오차로 한 칸 더 커지는 것을 막는다
  /** @param {number} n */
  const down = (n) => Math.max(0, Math.floor(n * 1e4 + 1e-9) / 1e4);
  /** @param {number} n */
  const up = (n) => Math.min(1, Math.ceil(n * 1e4 - 1e-9) / 1e4);
  /** @param {number} n */
  const clean = (n) => Number(n.toFixed(4));
  const [left, top, right, bottom] = [down(x1), down(y1), up(x2), up(y2)];
  return { x: left, y: top, width: clean(right - left), height: clean(bottom - top) };
}

/**
 * 문서에서 개인정보를 찾는다.
 * @param {DocumentModel} document
 */
export function detectPII(document) {
  if (!document?.pages) return fail(ERROR_CODE.INVALID_INPUT, 'Document is missing.');

  /** @type {PiiFinding[]} */
  const findings = scanDocument(document).map((hit) => {
    const { block, page } = hit;
    const lowConfidence = block.confidence !== null && block.confidence < LOW_CONFIDENCE;
    return {
      id: hit.id,
      type: hit.type,
      value: hit.value,
      documentId: document.documentId,
      pageIndex: page.pageIndex,
      blockId: block.blockId,
      // 글자 조각 좌표(spans)가 있으면 개인정보 부분만, 없으면 블록 전체를 가린다 (maskBoxFor)
      bbox: maskBoxFor(block, hit.start, hit.end, hit.value),
      confidence: block.confidence,
      reviewStatus:
        hit.uncertain || lowConfidence ? REVIEW_STATUS.NEEDS_REVIEW : REVIEW_STATUS.DETECTED,
      // 두 줄 이상에 걸친 주소 조각에만 붙는다. (INTERFACES.md 4번 groupId)
      ...(hit.groupId ? { groupId: hit.groupId } : {}),
    };
  });

  return ok(findings);
}

/**
 * 문서 안의 사람 목록을 만든다. (INTERFACES.md 5번 형식: findingId, name, birthDate, role, confidence)
 * 같은 문서에서 역할과 이름이 같으면 같은 사람이므로, 한쪽에만 있는 생년월일을 다른 쪽에도 채운다.
 * 예: 위쪽 "임대인 김철수 750315-1******"과 서명란 "임대인 김철수" → 둘 다 750315
 * @param {any[]} hits scanDocument() 결과
 * @param {Set<string>} rejectedIds 사용자가 "개인정보 아님"으로 해제한 결과의 id
 */
function collectPeople(hits, rejectedIds) {
  const people = hits
    .filter((h) => h.type === PII_TYPE.PERSON_NAME && !rejectedIds.has(h.id))
    .map((h) => ({
      findingId: h.id,
      name: h.value,
      birthDate: h.birthDate ?? null,
      role: h.role,
      // 이름이 있는 줄의 OCR 신뢰도 (0~1). 글자 PDF는 null. PART 3이 흐리게 읽힌 이름이면 STOP 대신 확인 불가로 본다 (#277)
      confidence: typeof h.block?.confidence === 'number' ? h.block.confidence : null,
    }));

  /** @param {{ role: string | null, name: string }} p */
  const key = (p) => `${p.role}|${p.name.replace(/\s/g, '').toUpperCase()}`;
  /** @type {Map<string, Set<string>>} */
  const birthDatesByKey = new Map();
  for (const p of people) {
    if (!p.birthDate) continue;
    const dates = birthDatesByKey.get(key(p)) ?? new Set();
    dates.add(p.birthDate);
    birthDatesByKey.set(key(p), dates);
  }
  // 생년월일이 딱 하나로 정해질 때만 채운다. 서로 다른 값이 있으면 추측하지 않고 null로 둔다.
  return people.map((p) => {
    const dates = birthDatesByKey.get(key(p));
    return p.birthDate || !dates || dates.size !== 1 ? p : { ...p, birthDate: [...dates][0] };
  });
}

/** 집 주소 앞에 붙는 라벨. 임대인·임차인 본인 주소보다 이 라벨이 붙은 주소를 먼저 고른다. */
const PROPERTY_ADDRESS_LABEL = /(?<!사\s*무\s*소\s*)소\s*재\s*지|도\s*로\s*명\s*주\s*소|지\s*번\s*주\s*소/;
// "(대표 사무소 소재지)"(임대사업자 사무실), "사무소소재지"(중개사무소)는 집 주소가 아니다. (#165 민간임대 계약서)
/**
 * 등기부 맨 위(페이지마다)의 부동산 표시: "[집합건물] 서울특별시 중구 … 제702호".
 * 표 안의 주소는 좁은 칸끼리 섞여 읽힐 수 있어서("가상로 1층 410.52㎡"), 이 줄을 가장 먼저 고른다.
 */
const REGISTRY_HEADER_LABEL = /\[\s*(?:집\s*합\s*건\s*물|건\s*물|토\s*지)\s*\]\s*$/;

/**
 * 문서의 모든 블록 글자를 줄 단위로 나눈다. (field-extractor.js의 함수들이 줄 목록을 받는다)
 * @param {DocumentModel} document
 * @returns {string[]}
 */
function linesOf(document) {
  return document.pages.flatMap((p) => p.blocks.flatMap((b) => b.text.split('\n')));
}

/** 블록 끝이 집 주소 라벨인지: 사진(OCR)에서 "주택 소재지"가 주소와 따로 한 줄로 읽힌 경우 */
const PROPERTY_ADDRESS_LABEL_END = new RegExp(`(?:${PROPERTY_ADDRESS_LABEL.source})\\s*[:：]?\\s*$`);

/**
 * 계약·등기 대상 집의 주소를 고른다.
 * 1순위: 등기부 맨 위 "[집합건물]", "[건물]", "[토지]" 바로 뒤의 주소
 * 2순위: 주소 앞에 "소재지", "도로명주소", "지번주소" 라벨이 있는 주소
 *   - 같은 블록에서 주소 앞에 라벨이 있거나, 바로 윗블록이 라벨로 끝나는 경우 (사진에서 라벨이 따로 읽힘)
 * 3순위: 문서에 처음 나오는 주소 (등기부 표제부처럼 라벨 없이 주소만 있는 경우). 등기부에서만 쓴다.
 *   계약서에서 처음 나오는 주소는 보통 1쪽 당사자 칸의 임대인 주소다. 집 주소 줄을 못 읽었을 때(사진 OCR)
 *   임대인 주소를 집 주소로 쓰면 소재지 비교가 "주소 다름"으로 잘못 나온다. 그래서 계약서는 null(확인 불가)로 둔다. (상욱님 OCR 점검)
 * 두 줄에 걸친 주소면 같은 groupId 조각을 순서대로 이어 붙인다. (PART 3이 동·호수까지 비교하므로)
 * 시·도 이름은 정식 이름으로 바꾼다. ("서울 중구" → "서울특별시 중구", PART 3이 글자 그대로 비교하므로)
 * 바꿀 수 없는 주소는 원문 그대로 둔다. 탐지 결과(findings)의 주소 값은 마스킹용이라 원문 그대로 둔다.
 * 주소가 하나도 없으면 null (못 읽음)
 * @param {any[]} hits scanDocument() 결과
 * @param {{ firstAddressFallback: boolean }} options 3순위를 쓸지 (등기부 true, 계약서 false)
 */
function pickPropertyAddress(hits, { firstAddressFallback }) {
  const addresses = hits.filter((h) => h.type === PII_TYPE.ADDRESS);
  /** @param {RegExp} label */
  const after = (label) => addresses.find((h) => label.test((h.block.text ?? '').slice(0, h.start)));
  const afterLabelBlock = () =>
    addresses.find((h) => {
      const blocks = h.page?.blocks ?? [];
      const i = blocks.indexOf(h.block);
      return i > 0 && h.start === 0 && PROPERTY_ADDRESS_LABEL_END.test(blocks[i - 1].text ?? '');
    });
  const picked =
    after(REGISTRY_HEADER_LABEL) ??
    after(PROPERTY_ADDRESS_LABEL) ??
    afterLabelBlock() ??
    (firstAddressFallback ? addresses[0] : undefined);
  if (!picked) return null;
  if (!picked.groupId) return toFormalAddress(picked.value);
  return toFormalAddress(
    addresses
      .filter((h) => h.groupId === picked.groupId)
      .map((h) => h.value.trim())
      .join(' '),
  );
}

/** 등기부 표제부의 "[도로명주소]" 라벨 */
const ROAD_ADDRESS_LABEL = /\[\s*도\s*로\s*명\s*주\s*소\s*\]/;
const SIDO =
  '(?:서울특별시|부산광역시|대구광역시|인천광역시|광주광역시|대전광역시|울산광역시|세종특별자치시|경기도|강원특별자치도|강원도|충청북도|충청남도|전북특별자치도|전라북도|전라남도|경상북도|경상남도|제주특별자치도)';
/** "서울특별시 성동구", "경기도 수원시 영통구" → [1] 시·도 [2] 시·군·구 [3] 구(있으면) */
const ROAD_REGION = new RegExp(`(${SIDO})\\s*([가-힣]+(?:시|군|구))(?:\\s+([가-힣]+구))?`, 'g');
/**
 * "가상로 00", "판교역로 235", "광교로 315-2" → [1] 도로명 [2] 번호
 * 표는 도로명주소 칸 옆에 층별 면적 칸이 붙어 읽힐 수 있다. (#202 리뷰)
 *   "가상로1길 2층138.48㎡" / "15 3층 138.6㎡"  → 도로 번호는 "2"가 아니라 "15"
 *  - 도로명 바로 뒤의 "N층 면적㎡" 조각은 건너뛰고 그 다음 숫자를 번호로 본다.
 *  - 번호 뒤에 "층"·"㎡"(면적)·한글이 바로 붙으면 번호가 아니다. 그런 숫자만 있으면 못 찾은 것(null)이 된다.
 */
const ROAD_NAME_NUMBER =
  /([가-힣0-9]+(?:로|길))\s*(?:\d+\s*층\s*[\d.,]+\s*㎡\s*)*(\d+(?:-\d+)?)(?![0-9-]|[\d.,]*\s*㎡|\s*층|[가-힣])/g;
/** [도로명주소] 줄부터 몇 줄까지 볼지. 더 늘리면 아래의 소유자 주소를 집을 수 있다. */
const ROAD_ADDRESS_LINES = 4;

/**
 * 등기부 표제부의 [도로명주소]를 읽는다. (지번 주소로 적힌 등기부와 도로명 계약서를 비교하기 위해, #177)
 * 표제부는 표라서 소재지 칸이 여러 줄로 나뉘고 옆 칸(건물내역) 글자와 섞여 읽힐 수 있다. (#196)
 *   "[도로명주소] 서울특별시 성동구 22층 공동주택(아파트) 및" / "가상로 00 근린생활시설"
 * 그래서 줄 순서에 기대지 않고, 라벨 뒤 몇 줄에서 "시·도 + 시·군·구"와 "도로명 + 번호" 두 조각만 골라 이어 붙인다.
 * 옆 칸 글자는 어느 조각에도 걸리지 않아 버려진다.
 * 확실하지 않으면(조각을 못 찾음, 후보가 둘 이상, 도로명이 시·군·구보다 앞) null → 소재지 비교는 확인 불가가 된다.
 * @param {string[]} lines
 * @returns {string | null}
 */
function findRegistryRoadAddress(lines) {
  for (let i = 0; i < lines.length; i++) {
    const label = ROAD_ADDRESS_LABEL.exec(lines[i]);
    if (!label) continue;
    const text = [lines[i].slice(label.index + label[0].length), ...lines.slice(i + 1, i + ROAD_ADDRESS_LINES)].join(' ');
    const regions = [...text.matchAll(ROAD_REGION)];
    const roads = [...text.matchAll(ROAD_NAME_NUMBER)];
    if (regions.length !== 1 || roads.length !== 1) return null;
    const [region, road] = [regions[0], roads[0]];
    if (/** @type {number} */ (road.index) < /** @type {number} */ (region.index)) return null;
    const gu = region[3] ? ` ${region[3]}` : '';
    return toFormalAddress(`${region[1]} ${region[2]}${gu} ${road[1]} ${road[2]}`);
  }
  return null;
}

/**
 * 탐지 결과마다 linesOf() 기준 줄 번호를 구한다. (몇 번째 줄에서 찾은 이름인지)
 * @param {DocumentModel} document
 * @param {any[]} hits scanDocument() 결과
 * @returns {Map<string, number>} 탐지 결과 id → 줄 번호
 */
function lineIndexById(document, hits) {
  /** @type {Map<any, number>} 블록 → 그 블록 첫 줄의 번호 */
  const firstLine = new Map();
  let n = 0;
  for (const page of document.pages) {
    for (const block of page.blocks) {
      firstLine.set(block, n);
      n += block.text.split('\n').length;
    }
  }
  return new Map(
    hits.map((h) => [h.id, firstLine.get(h.block) + h.block.text.slice(0, h.start).split('\n').length - 1]),
  );
}

/**
 * 등기부 소유자를 지금 소유자와 예전 소유자(갑구에 남아 있는, 이미 판 사람)로 나눈다.
 * (예전 소유자가 임대인으로 서명해도 "소유자와 같음"으로 보이지 않게, 공동 소유로 잘못 보이지 않게)
 * - current: 지금 소유자 줄을 정할 근거가 없으면('ALL') 지금처럼 전부 쓴다. (예: 순위번호 없는 등기부, Mock)
 *   단, 사진·스캔(OCR) 서류에서 근거가 없는데 소유자가 2명 이상이면 null. 순위번호·등기목적을 못 읽은 것이라
 *   예전 공유자까지 지금 소유자로 들어가 "공동 소유"로 잘못 보인다. (상욱님 사진 점검: 김선달·박흥부·홍길동이 모두 소유자)
 *   지금 소유자를 정할 수 없거나 그 줄에서 소유자 이름을 못 찾으면 null (못 읽음, 추측하지 않음)
 * - previous: 지금 소유자를 정했을 때만 만든다. 없으면 [], current가 정해지지 않았거나 'ALL'이면 null.
 *   role은 'PREVIOUS_OWNER' (PART 4가 [PrevOwner_E] 같은 가명을 붙인다)
 * 예전 소유자의 이름은 탐지 결과(findings)에도 그대로 있어서 마스킹에서 가려진다.
 * @param {Person[]} owners role이 OWNER인 사람 전부
 * @param {DocumentModel} document
 * @param {any[]} hits
 * @param {string[]} lines
 * @returns {{ current: Person[] | null, previous: Person[] | null }}
 */
function splitOwners(owners, document, hits, lines) {
  const currentLines = findCurrentOwnerLines(lines);
  const ocr = document.sourceType === SOURCE_TYPE.IMAGE || document.sourceType === SOURCE_TYPE.IMAGE_PDF;
  if (currentLines === 'ALL' && ocr && owners.length > 1) return { current: null, previous: null };
  if (currentLines === 'ALL') return { current: owners, previous: null };
  if (currentLines === null) return { current: null, previous: null };
  const lineOf = lineIndexById(document, hits);
  /** @param {number[] | null} wantedLines */
  const onLines = (wantedLines) => {
    const wanted = new Set(wantedLines ?? []);
    return owners.filter((p) => wanted.has(/** @type {number} */ (lineOf.get(p.findingId))));
  };
  const current = onLines(currentLines);
  if (current.length === 0) return { current: null, previous: null };
  const previous = onLines(findPreviousOwnerLines(lines)).map((p) => ({ ...p, role: 'PREVIOUS_OWNER' }));
  return { current, previous };
}

/**
 * 위험 점검·인물 판별에 필요한 항목(소유자, 임대인, 소재지, 보증금 등)을 뽑는다.
 * 노션 함수 표에는 없지만 assessRisks()의 입력("비교용 추출 데이터")을 만들기 위해 추가한 함수 (docs/INTERFACES.md 참고)
 * - 사람 정보와 주소: 실제 탐지 결과에서 만든다. (findingId = detectPII() 결과의 id)
 * - 사용자가 해제(REJECTED)한 이름은 사람 목록에서 뺀다.
 *   TODO(PART 2): 사용자가 직접 추가(USER_ADDED)한 이름은 역할을 알 수 없어서 아직 넣지 않는다.
 *   PART 5 검토 화면에서 역할을 고르게 되면 그때 반영한다.
 * - 등기부 소유자(registry.owners)는 지금 소유자만 넣고, 갑구의 예전 소유자는
 *   registry.previousOwners(role 'PREVIOUS_OWNER')로 따로 넣는다. (splitOwners 참고)
 * - 문서가 없으면 그 문서의 항목은 null (못 읽음), 문서는 있는데 사람이 없으면 [] (없음)
 * - 등기부 권리, 보증금·월세·특약: field-extractor.js의 함수로 실제 문서에서 읽는다. 못 읽으면 null.
 * - 마지막 소유권이전 접수일(registry.lastTransferDate), 계약일(contract.contractDate): 'YYYY-MM-DD' 문자열, 못 읽으면 null.
 * @param {DocumentModel[]} documents
 * @param {PiiFinding[]} findings
 */
export function extractFields(documents, findings) {
  if (!Array.isArray(documents)) return fail(ERROR_CODE.INVALID_INPUT, 'Documents are missing.');

  const rejectedIds = new Set(
    (findings ?? []).filter((f) => f?.reviewStatus === REVIEW_STATUS.REJECTED).map((f) => f.id),
  );

  /** @param {string} type */
  const findDoc = (type) =>
    documents.find((d) => {
      if (!d?.pages) return false;
      const r = classifyDocument(d);
      return r.ok && r.data.documentType === type;
    }) ?? null;
  const registryDoc = findDoc(DOCUMENT_TYPE.REGISTRY);
  const leaseDoc = findDoc(DOCUMENT_TYPE.LEASE_CONTRACT);

  /** @param {any[]} people @param {string} role */
  const byRole = (people, role) => people.filter((p) => p.role === role);

  /**
   * @type {{ documentId: string | null, address: string | null, roadAddress: string | null, owners: Person[] | null,
   *   previousOwners: Person[] | null, rights: any[] | null, lastTransferDate: string | null }}
   */
  let registry = {
    documentId: null,
    address: null,
    roadAddress: null,
    owners: null,
    previousOwners: null,
    rights: null,
    unknownActiveCount: null,
    lastTransferDate: null,
    ownerCompanies: null,
  };
  if (registryDoc) {
    const hits = scanDocument(registryDoc);
    const people = collectPeople(hits, rejectedIds);
    const lines = linesOf(registryDoc);
    const owners = splitOwners(byRole(people, 'OWNER'), registryDoc, hits, lines);
    registry = {
      documentId: registryDoc.documentId,
      address: pickPropertyAddress(hits, { firstAddressFallback: true }),
      roadAddress: findRegistryRoadAddress(lines),
      owners: owners.current,
      previousOwners: owners.previous,
      rights: findRegistryRights(lines),
      unknownActiveCount: findUnknownActiveCount(lines),
      lastTransferDate: findLastTransferDate(lines),
      ownerCompanies: findCurrentOwnerCompanies(lines),
    };
  }

  /**
   * @type {{ documentId: string | null, sourceType?: string | null, address: string | null,
   *   landlords: Person[] | null, tenants: Person[] | null, accountHolders: Person[] | null,
   *   deposit: number | null, monthlyRent: number | null, specialTerms: string[] | null,
   *   contractDate: string | null }}
   */
  let contract = {
    documentId: null,
    address: null,
    landlords: null,
    tenants: null,
    accountHolders: null,
    deposit: null,
    monthlyRent: null,
    specialTerms: null,
    personalInfoRanges: null,
    contractDate: null,
    landlordCompanies: null,
  };
  if (leaseDoc) {
    const hits = scanDocument(leaseDoc);
    const people = collectPeople(hits, rejectedIds);
    const lines = linesOf(leaseDoc);
    contract = {
      documentId: leaseDoc.documentId,
      sourceType: leaseDoc.sourceType,
      address: pickPropertyAddress(hits, { firstAddressFallback: false }),
      landlords: byRole(people, 'LANDLORD'),
      tenants: byRole(people, 'TENANT'),
      accountHolders: byRole(people, 'ACCOUNT_HOLDER'),
      deposit: findDeposit(lines),
      monthlyRent: findMonthlyRent(lines),
      specialTerms: findSpecialTerms(lines),
      personalInfoRanges: findPersonalInfoRanges(lines),
      contractDate: findContractDate(lines),
      landlordCompanies: findCorporateNames(lines),
    };
  }

  return ok({ registry, contract });
}
