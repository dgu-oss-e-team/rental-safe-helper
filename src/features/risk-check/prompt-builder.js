// @ts-check
/**
 * AI 상담용 프롬프트를 만든다.
 *
 * 규칙
 *  - 프롬프트에는 PART 4가 만든 "마스킹 완료 텍스트"와 범례만 넣는다. 원본 개인정보를 다시 넣지 않는다.
 *  - 위험 설명의 evidence(화면용 실제 값)는 넣지 않는다. 제목과 설명만 넣는다.
 *  - 사용자가 이름 가림을 해제하면 그 가명은 범례에서 빠진다. 그런데 위험 설명에는 가명이 남아 있으므로,
 *    범례에 없는 가명은 역할 이름("the landlord" 등)으로 바꿔서 넣는다. (AI가 모르는 가명이 남지 않게)
 */

import { ok, fail, ERROR_CODE, MASKING_PURPOSE, RISK_STATUS } from '../../shared/document-model.js';
import { getRecommendedQuestions } from './recommended-questions.js';
import { groupRiskResults, STATUS_ORDER } from './risk-result-model.js';

/** @typedef {import('../../shared/document-model.js').RiskResult} RiskResult */

const STATUS_LABEL = {
  [RISK_STATUS.STOP]: 'STOP',
  [RISK_STATUS.CHECK]: 'CHECK',
  [RISK_STATUS.NO_FLAG]: 'NO FLAG',
  [RISK_STATUS.UNVERIFIABLE]: 'UNVERIFIABLE',
};

/** 가명 "[Landlord_B]"의 역할 부분 → 풀어 쓴 말 (PART 4 alias-manager의 ROLE_LABEL과 같은 이름) */
const ROLE_PHRASE = {
  Owner: 'the owner',
  Landlord: 'the landlord',
  Tenant: 'the tenant',
  AccountHolder: 'the account holder',
  PrevOwner: 'the previous owner',
};

/** 역할을 알 수 없을 때 */
const UNKNOWN_ROLE_PHRASE = 'a person';

/**
 * 모든 목적의 프롬프트에 똑같이 넣는 답변 규칙 (#274)
 *  - AI가 가린 정보를 짐작하거나, 근거 없이 단정하거나, 법을 틀리게 말하는 것을 줄인다.
 *  - 가명 모양이나 실제 값은 쓰지 않고 고정 문구만 넣는다.
 */
export const ANSWER_RULES = [
  'Do not guess or reconstruct information that has been hidden. Treat [REDACTED] as unknown. Role names in square brackets hide real names, but the same role name always means the same person (see the role legend if one is given). Do not guess the real name behind a role name.',
  'Say which document your answer is based on, and the page number if the text shows one. Do not invent a page number.',
  'Separate facts from guesses. Label what the documents or the check results say as "Fact", and anything else as "Guess".',
  'When you mention a law, name it and say the date it came into effect if you know it. If you are not sure the law still applies or what the current rule is, say so instead of guessing.',
];

/**
 * 등기부 요약(Registry (extracted))이 들어갈 때만 넣는 규칙 (#361)
 *  - 요약의 "읽지 못함 / 확인 필요" 표시가 하나라도 있으면 AI가 안전하다고 답하지 못하게 한다.
 *  - 표시 문구는 PART 4 buildRegistrySummary()가 영어로 만든 것과 같아야 한다 (registry-summary.js).
 */
export const REGISTRY_SUMMARY_LABEL = 'Registry (extracted)';

export const REGISTRY_SUMMARY_RULE =
  'If the registry summary contains "Could not read", "could not check", "Unconfirmed register records", "details hidden", "cancellation unclear", or "check the original", do not state that the property or its registry is safe or free of problems. Tell the user to check the original registry for those items.';

/** 등기부 요약을 만들지 못해 등기부를 뺀 경우(사기 위험 확인만) 대신 넣는 한 줄 */
export const REGISTRY_NOT_PROVIDED_LINE =
  'Registry: not provided (summary unavailable). Do not make any statement about registry-based safety; tell the user to check the original registry.';

/** 맨 마지막 줄: 기본은 영어, 사용자가 다른 언어로 물으면 그 언어로 답하게 한다 */
export const ANSWER_LANGUAGE_LINE =
  'If I wrote in another language outside this prompt (for example, a short sentence before or after it), answer in that language, not English. If I wrote nothing else, please answer in English.';

/** 사진 OCR이 깨뜨려 빈 줄로 바꾼 줄이 있을 때 서류 제목 밑에 넣는 한 줄 */
export function omittedLinesNote(count) {
  return `Note: ${count} unreadable ${count === 1 ? 'line' : 'lines'} (photo text recognition noise) ${count === 1 ? 'was' : 'were'} left blank below. Do not guess what ${count === 1 ? 'it' : 'they'} said.`;
}

/** "[Landlord_B]" 같은 역할 가명 */
const ALIAS_PATTERN = /\[([A-Za-z]+)_[A-Z]\]/g;

/**
 * 범례에 없는 가명을 역할 이름으로 바꾼다.
 *  - "[Landlord_B] signs" → "The landlord signs" (문장 맨 앞이면 대문자)
 *  - "[Owner_A] and [Owner_E]" → "the owners" (같은 역할이 이어지면 복수로 합친다. 쉼표·셋 이상도 같다)
 * @param {string} text
 * @param {Record<string, string> | undefined} legend
 */
export function replaceUnlistedAliases(text, legend) {
  const known = legend ?? {};
  const replaced = text.replace(ALIAS_PATTERN, (alias, role, offset, whole) => {
    if (alias in known) return alias;
    const phrase = ROLE_PHRASE[/** @type {keyof typeof ROLE_PHRASE} */ (role)] ?? UNKNOWN_ROLE_PHRASE;
    const startsSentence = offset === 0 || /[.!?]\s+$/.test(whole.slice(0, offset));
    return startsSentence ? phrase.charAt(0).toUpperCase() + phrase.slice(1) : phrase;
  });
  // "the owner and the owner", "the owner, the owner and the owner" → "the owners"
  return replaced.replace(/\b([Tt]he) ([a-z ]+?)(?:(?:, and | and |, )the \2\b)+/g, (_, the, noun) => `${the} ${noun}s`);
}

/**
 * AI 상담용 프롬프트를 만든다.
 * @param {{ purpose: string, riskResults: RiskResult[], maskedText: Record<string, string>,
 *           legend: Record<string, string>, monthlyRent?: number | null,
 *           registry?: { summaryTitle?: string | null, unavailable?: boolean } }} input
 *   registry.summaryTitle: maskedText 중 "등기부 요약"인 글의 키. 있으면 이름표와 규칙을 붙인다 (#361)
 *   registry.unavailable: 등기부 요약을 못 만들어 뺐다는 뜻. 사기 위험 확인일 때만 "등기부 정보 없음" 한 줄을 넣는다
 */
export function buildPrompt({ purpose, riskResults, maskedText, legend, monthlyRent, registry, omittedLineCount }) {
  const questions = getRecommendedQuestions(purpose, riskResults, { monthlyRent });
  if (!questions) {
    return fail(ERROR_CODE.INVALID_INPUT, 'Unknown purpose.');
  }
  if (!maskedText || Object.keys(maskedText).length === 0) {
    return fail(ERROR_CODE.MISSING_REQUIRED_FIELD, 'Masked text is missing.');
  }

  const isFraudCheck = purpose === MASKING_PURPOSE.FRAUD_CHECK;
  const summaryTitle = registry?.summaryTitle && registry.summaryTitle in maskedText ? registry.summaryTitle : null;
  const registryMissing = isFraudCheck && registry?.unavailable === true && summaryTitle === null;
  const lines = [
    'I am an international student in Korea checking housing documents before signing a lease.',
    'Personal information has been removed or replaced with role names.',
    '',
    '## Answer rules',
    ...ANSWER_RULES.map((rule) => `- ${rule}`),
    '',
  ];

  if (summaryTitle !== null) {
    lines.push('## Registry summary rules', `- ${REGISTRY_SUMMARY_RULE}`, '');
  }

  if (isFraudCheck && legend && Object.keys(legend).length > 0) {
    lines.push('## Role legend');
    for (const [alias, meaning] of Object.entries(legend)) lines.push(`- ${alias} = ${meaning}`);
    lines.push('');
  }

  if (isFraudCheck && riskResults?.length) {
    lines.push('## Automatic check results');
    // STOP → CHECK → UNVERIFIABLE → NO_FLAG 순서. 같은 상태 안에서는 규칙 순서 그대로 (#250)
    const groups = groupRiskResults(riskResults);
    for (const r of STATUS_ORDER.flatMap((s) => groups[s])) {
      const title = replaceUnlistedAliases(r.title, legend);
      const explanation = replaceUnlistedAliases(r.explanation, legend);
      lines.push(`- [${STATUS_LABEL[r.status] ?? r.status}] ${title}: ${explanation}`);
    }
    lines.push('');
  }

  lines.push('## Documents (masked)');
  if (summaryTitle !== null) {
    lines.push(`Note: "${REGISTRY_SUMMARY_LABEL}" is a summary of items extracted from the register, not the original text. The other documents are masked text.`, '');
  }
  for (const [documentId, text] of Object.entries(maskedText)) {
  lines.push(`### ${documentId === summaryTitle ? REGISTRY_SUMMARY_LABEL : documentId}`);
  const omitted = documentId === summaryTitle ? 0 : Math.floor(Number(omittedLineCount?.[documentId]));
  if (Number.isFinite(omitted) && omitted > 0) lines.push(omittedLinesNote(omitted));
  lines.push(text, '');
  }
  if (registryMissing) lines.push(REGISTRY_NOT_PROVIDED_LINE, '');

  lines.push('## Questions');
  for (const q of questions) lines.push(`- ${q}`);
  lines.push('', ANSWER_LANGUAGE_LINE);

  return ok(lines.join('\n'));
}
