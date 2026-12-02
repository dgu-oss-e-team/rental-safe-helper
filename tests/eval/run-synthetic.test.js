// 합성 서류 대규모 평가 (docs/eval-synthetic/PLAN.md)
//
// 실행: npm run eval:synthetic   (= vitest run tests/eval/run-synthetic.test.js --mode eval-synthetic)
// 먼저 서류를 만든다: node scripts/make-synthetic-set.mjs "<Edge 경로>" --seed 20261202 --pairs 200
// 결과: docs/eval-synthetic/results.jsonl (쌍마다), docs/eval-synthetic/REPORT.md (요약)
//   EVAL_TAG=v2 이면 results-v2.jsonl, REPORT-v2.md (고친 뒤 다시 돌린 결과. v1은 덮어쓰지 않는다)
// 지표 정의는 npm run eval과 같다 (tests/eval/metrics.js). 서류·값은 모두 가짜다.
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { analyzeDocuments, prepareForAi } from '../../src/app/pipeline.js';
import { createMaskingPlan, applyMaskingPlan } from '../../src/features/masking/index.js';
import { emptyEdits, normalizeEdits } from '../../src/app/masking-edits.js';
import { findPatternPII } from '../../src/features/document-analysis/pii-patterns.js';
import { MASKING_PURPOSE, PII_TYPE, RISK_STATUS } from '../../src/shared/document-model.js';
import { isVisible, isFalsePositive, rate, percent, checkTruthDoc } from './metrics.js';

const ROOT = new URL('../../', import.meta.url);
const TRUTH = new URL('docs/eval-synthetic/truth.jsonl', ROOT);
const TAG = process.env.EVAL_TAG ? `-${process.env.EVAL_TAG}` : '';
const PURPOSES = Object.values(MASKING_PURPOSE);
const STRICT = MASKING_PURPOSE.CONTRACT_EXPLANATION;
const TYPE_ORDER = Object.values(PII_TYPE);
const RULES = ['OWNER_MISMATCH', 'ACCOUNT_HOLDER_MISMATCH', 'RISKY_SPECIAL_TERM'];

/**
 * 95% Wilson 신뢰구간
 * @param {number} k @param {number} n
 */
function wilson(k, n, z = 1.96) {
  if (n === 0) return [0, 1];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const ci = (k, n) => {
  const [lo, hi] = wilson(k, n);
  if (k === 0) return hi < 0.001 ? '상한 0.1% 미만' : `상한 ${percent(hi)}`;
  return `${percent(lo)} ~ ${percent(hi)}`;
};

const fileOf = (/** @type {any} */ doc) => new File([readFileSync(new URL(doc.file, ROOT))], `${doc.document}.pdf`, { type: 'application/pdf' });

/** 위험 점검 결과 전체 결론 */
const overallOf = (/** @type {any[]} */ results) =>
  results.some((r) => r.status === RISK_STATUS.STOP) ? 'STOP' : results.some((r) => r.status === RISK_STATUS.CHECK) ? 'CHECK' : 'NO_FLAG';
const matches = (/** @type {string} */ expected, /** @type {string} */ actual) => (expected === 'NOT_STOP' ? actual !== 'STOP' : expected === actual);

/** 정규식만 썼을 때 (기준선): 원문에서 findPatternPII가 찾은 곳만 가린 글 */
function regexOnlyMasked(/** @type {string} */ raw) {
  let out = '';
  let at = 0;
  for (const f of findPatternPII(raw)) {
    out += raw.slice(at, f.start) + '■';
    at = f.end;
  }
  return out + raw.slice(at);
}

describe.runIf(import.meta.env.MODE === 'eval-synthetic')('합성 서류 대규모 평가', () => {
  it('합성 서류를 모두 분석해 결과를 docs/eval-synthetic/에 쓴다', async () => {
    expect(existsSync(TRUTH), '먼저 scripts/make-synthetic-set.mjs로 서류를 만드세요').toBe(true);
    const pairs = readFileSync(TRUTH, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    for (const p of pairs) for (const d of p.documents) expect(checkTruthDoc(d, TYPE_ORDER), d.document).toEqual([]);

    const rows = [];
    const started = Date.now();
    for (const p of pairs) rows.push(await evaluatePair(p));
    const seconds = Math.round((Date.now() - started) / 1000);

    writeFileSync(new URL(`docs/eval-synthetic/results${TAG}.jsonl`, ROOT), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const md = report(pairs, rows, seconds);
    writeFileSync(new URL(`docs/eval-synthetic/REPORT${TAG}.md`, ROOT), md);
    console.log(md);
    expect(rows.length).toBe(pairs.length);
  }, 7_200_000);
});

/** 쌍 하나 평가 */
async function evaluatePair(/** @type {any} */ p) {
  const row = { pair: p.pair, family: p.scenario.family, scenario: p.scenario, expected: p.expected, ok: true };
  const analyzed = await analyzeDocuments({ files: p.documents.map(fileOf) });
  if (!analyzed.ok) return { ...row, ok: false, step: analyzed.step };
  const a = analyzed.data;
  const docTypes = a.documents.map((/** @type {any} */ d) => d.documentType);
  const idOf = Object.fromEntries(p.documents.map((/** @type {any} */ d, /** @type {number} */ i) => [d.document, a.documents[i]?.documentId]));

  // 1) 미탐지 (가장 많이 가리는 목적, 보내기 전 검사 전) + 기준선(정규식만)
  const edits = normalizeEdits(emptyEdits());
  const plan = createMaskingPlan(a.findings, a.personGroups, STRICT, edits);
  const masked = applyMaskingPlan(a.documents, plan.data, a.findings, a.personGroups, edits);
  const detection = [];
  const overMask = [];
  for (const [i, d] of p.documents.entries()) {
    const text = masked.data.maskedText[idOf[d.document]] ?? '';
    const raw = (a.documents[i]?.pages ?? []).flatMap((/** @type {any} */ pg) => pg.blocks.map((/** @type {any} */ b) => b.text)).join('\n');
    const regexMasked = regexOnlyMasked(raw);
    for (const item of d.pii) {
      detection.push({
        doc: d.documentType,
        type: item.type,
        field: item.field,
        value: item.value,
        missed: isVisible(item, text),
        regexMissed: isVisible(item, regexMasked),
        inRaw: isVisible(item, raw),
      });
    }
    // 2) 과잉 마스킹
    const findings = a.findings.filter((/** @type {any} */ f) => f.documentId === idOf[d.document]);
    const fps = findings.filter((/** @type {any} */ f) => isFalsePositive(f, d.pii));
    overMask.push({ doc: d.documentType, total: findings.length, fp: fps.map((/** @type {any} */ f) => `${f.type}:${f.value}`) });
  }

  // 3) AI 전송 직전 (목적마다, 보내기 전 검사 포함)
  const items = p.documents.flatMap((/** @type {any} */ d) => d.pii);
  /** @type {Record<string, { stopped: boolean, visible: string[] }>} */
  const residual = {};
  for (const purpose of PURPOSES) {
    const r = prepareForAi(a, purpose);
    if (!r.ok) {
      residual[purpose] = { stopped: true, visible: [] };
      continue;
    }
    const shared = [r.data.prompt, ...Object.values(r.data.maskedText)].join('\n');
    residual[purpose] = { stopped: false, visible: items.filter((/** @type {any} */ it) => isVisible(it, shared)).map((/** @type {any} */ it) => `${it.field}`) };
  }

  // 4) 위험 판정
  /** @type {Record<string, string>} */
  const actual = {};
  for (const id of RULES) actual[id] = a.riskResults.find((/** @type {any} */ r) => r.ruleId === id)?.status ?? 'MISSING';
  actual.overall = overallOf(a.riskResults);
  const allStatus = Object.fromEntries(a.riskResults.map((/** @type {any} */ r) => [r.ruleId, r.status]));
  return { ...row, docTypes, detection, overMask, residual, actual, allStatus };
}

/** REPORT.md */
function report(/** @type {any[]} */ pairs, /** @type {any[]} */ rows, /** @type {number} */ seconds) {
  let manifest = {};
  try {
    manifest = JSON.parse(readFileSync(new URL('docs/eval-synthetic/manifest.json', ROOT), 'utf8'));
  } catch {
    /* 없으면 비워 둔다 */
  }
  let head = '';
  let codeNote = '서비스 코드 기준 알 수 없음';
  try {
    head = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
    // 서비스 코드(src)가 main과 같은지 적는다 (브랜치에서 고친 코드로 돌렸는데 "main 기준"으로 읽히지 않게)
    const base = execSync('git merge-base HEAD origin/main', { cwd: ROOT }).toString().trim().slice(0, 7);
    let same = true;
    try {
      execSync(`git diff --quiet ${base} HEAD -- src`, { cwd: ROOT });
    } catch {
      same = false;
    }
    codeNote = same ? `서비스 코드는 main \`${base}\`과 같음` : `서비스 코드: main \`${base}\`에 이 브랜치의 수정 포함`;
  } catch {
    head = '(알 수 없음)';
  }
  const lines = [];
  const p = (s = '') => lines.push(s);
  const okRows = rows.filter((r) => r.ok);
  const det = okRows.flatMap((r) => r.detection.map((/** @type {any} */ d) => ({ ...d, pair: r.pair, family: r.family })));
  const fam = (/** @type {string} */ f) => okRows.filter((r) => r.family === f).length;
  const docCount = okRows.length * 2;

  p(`# 합성 서류 대규모 평가 결과${TAG ? ` (${TAG.slice(1)})` : ' (v1)'}`);
  p();
  p('> `npm run eval:synthetic`이 만든 파일이다. 직접 고치지 않는다. 계획(평가 기준)은 결과 전에 커밋한 `PLAN.md`.');
  p(`> 평가 코드 커밋 \`${head}\` (${codeNote}) · 시드 \`${/** @type {any} */ (manifest).seed ?? '?'}\` · Node ${process.version} · ${/** @type {any} */ (manifest).browser ?? ''}`);
  p(`> 서류 쌍 ${rows.length}개 (등기부 + 계약서 = 서류 ${rows.length * 2}건) · 계약서 A ${fam('A')}쌍, B ${fam('B')}쌍 · 분석 실패 ${rows.length - okRows.length}쌍 · 걸린 시간 ${seconds}초`);
  p('> 모든 서류와 값은 무작위로 지어낸 가짜다.');
  p();

  // 요약
  const missed = det.filter((d) => d.missed).length;
  const regexMissed = det.filter((d) => d.regexMissed).length;
  const fpTotal = okRows.reduce((s, r) => s + r.overMask.reduce((/** @type {number} */ t, /** @type {any} */ o) => t + o.fp.length, 0), 0);
  const findTotal = okRows.reduce((s, r) => s + r.overMask.reduce((/** @type {number} */ t, /** @type {any} */ o) => t + o.total, 0), 0);
  p('## 요약');
  p();
  p('| 지표 | 결과 | 95% 신뢰구간 |');
  p('|---|---|---|');
  p(`| 개인정보 미탐지 (가장 많이 가리는 목적, 보내기 전 검사 전) | ${missed} / ${det.length} (${percent(rate(missed, det.length))}) | ${ci(missed, det.length)} |`);
  p(`| 과잉 마스킹 (개인정보가 아닌데 가림) | ${fpTotal} / ${findTotal} (${percent(rate(fpTotal, findTotal))}) | ${ci(fpTotal, findTotal)} |`);
  for (const purpose of PURPOSES) {
    const sent = okRows.filter((r) => !r.residual[purpose].stopped);
    const leaked = sent.filter((r) => r.residual[purpose].visible.length > 0).length;
    const stopped = okRows.length - sent.length;
    p(`| AI 전송 직전 개인정보가 남은 쌍 (${purpose}) | ${leaked} / ${sent.length} (멈춤 ${stopped}) | ${ci(leaked, sent.length)} |`);
  }
  for (const id of [...RULES, 'overall']) {
    const right = okRows.filter((r) => matches(r.expected[id], r.actual[id])).length;
    p(`| 위험 판정 맞음: ${id === 'overall' ? '전체 결론' : id} | ${right} / ${okRows.length} (${percent(rate(right, okRows.length))}) | ${ci(okRows.length - right, okRows.length).replace('상한', '틀림 상한')} |`);
    if (id === 'ACCOUNT_HOLDER_MISMATCH') {
      // "맞음"에는 "STOP이 아님"을 기대한 쌍이 들어 있다 → 실제 결과를 나눠 적는다 (#430 리뷰)
      const stopRows = okRows.filter((r) => r.expected[id] === 'STOP');
      const sameRows = okRows.filter((r) => r.expected[id] === 'NOT_STOP');
      const by = (/** @type {string} */ s) => sameRows.filter((r) => r.actual[id] === s).length;
      p(
        `| ↳ 예금주 ≠ 임대인 → STOP | ${stopRows.filter((r) => r.actual[id] === 'STOP').length} / ${stopRows.length} | |`,
      );
      p(
        `| ↳ 예금주 = 임대인 → STOP 아님 | ${sameRows.length - by('STOP')} / ${sameRows.length} (확인 불가 ${by('UNVERIFIABLE')}, 경고 없음 ${by('NO_FLAG')}, CHECK ${by('CHECK')}) | |`,
      );
    }
  }
  p(`| 기준선: 정규식만 썼을 때 미탐지 | ${regexMissed} / ${det.length} (${percent(rate(regexMissed, det.length))}) | |`);
  p();
  p('위험 판정의 신뢰구간은 "틀린 비율"의 구간이다. 0건이면 Wilson 95% 상한만 적는다.');
  p(
    '예금주 = 임대인인 쌍은 계약서 예금주 칸에 생년월일이 없어 같은 이름이라도 같은 사람으로 확정하지 않는다. 그래서 "확인 불가"가 되고, 화면에서 사용자에게 "같은 사람인가요?"라고 묻는다. 이 평가는 사용자가 답하기 전의 결과다.',
  );
  p('정규식만 쓴 기준선의 미탐지는 대부분 이름·주소다 (정규식은 원래 번호만 찾는다). 번호는 정규식으로, 이름·주소는 서식 규칙(칸 이름·서명란·문맥)으로 찾는다.');
  p();

  // 1. 종류별 미탐지 + 기준선
  p('## 1. 개인정보 종류별 미탐지 (우리 규칙 vs 정규식만)');
  p();
  p('| 종류 | 정답 | 미탐지 | 미탐지율 | 95% 구간 | 정규식만 미탐지 |');
  p('|---|---|---|---|---|---|');
  for (const t of TYPE_ORDER) {
    const all = det.filter((d) => d.type === t);
    if (!all.length) continue;
    const m = all.filter((d) => d.missed).length;
    const rm = all.filter((d) => d.regexMissed).length;
    p(`| ${t} | ${all.length} | ${m} | ${percent(rate(m, all.length))} | ${ci(m, all.length)} | ${rm} (${percent(rate(rm, all.length))}) |`);
  }
  p(`| **전체** | **${det.length}** | **${missed}** | **${percent(rate(missed, det.length))}** | ${ci(missed, det.length)} | **${regexMissed} (${percent(rate(regexMissed, det.length))})** |`);
  p();
  p('계약서 종류별:');
  p();
  p('| 계약서 | 쌍 | 정답 | 미탐지 |');
  p('|---|---|---|---|');
  for (const f of ['A', 'B']) {
    const all = det.filter((d) => d.family === f);
    const m = all.filter((d) => d.missed).length;
    p(`| ${f === 'A' ? 'A 민간임대 표준임대차계약서' : 'B 법무부 주택임대차표준계약서'} | ${fam(f)} | ${all.length} | ${m} (${percent(rate(m, all.length))}) |`);
  }
  p();

  // 2. 위험 판정 상세
  p('## 2. 위험 판정 (상황으로 정한 기대값 vs 결과)');
  p();
  for (const id of [...RULES, 'overall']) {
    /** @type {Record<string, number>} */
    const table = {};
    for (const r of okRows) {
      const k = `${r.expected[id]} → ${r.actual[id]}`;
      table[k] = (table[k] ?? 0) + 1;
    }
    p(`**${id === 'overall' ? '전체 결론' : id}** (기대 → 결과: 쌍 수)`);
    p();
    for (const [k, n] of Object.entries(table).sort()) {
      const [e, act] = k.split(' → ');
      p(`- ${k}: ${n}${matches(e, act) ? '' : ' ❌'}`);
    }
    p();
  }
  const unver = okRows.reduce((s, r) => s + Object.values(r.allStatus).filter((x) => x === 'UNVERIFIABLE').length, 0);
  const allRes = okRows.reduce((s, r) => s + Object.keys(r.allStatus).length, 0);
  p(`위험 점검 결과 중 "확인 불가"(UNVERIFIABLE): ${unver} / ${allRes} (${percent(rate(unver, allRes))})`);
  p();

  // 3. 실패 목록
  p('## 3. 실패 목록 (고치지 않고 기록)');
  p();
  /** @type {Record<string, any[]>} */
  const byField = {};
  for (const d of det.filter((x) => x.missed)) (byField[`${d.family} · ${d.field}`] ??= []).push(d);
  if (Object.keys(byField).length) {
    p('### 미탐지 (계약서 종류 · 칸별)');
    p();
    p('| 계약서 · 칸 | 놓침 | 같은 칸 전체 | 예 (가짜 값) |');
    p('|---|---|---|---|');
    for (const [k, list] of Object.entries(byField).sort((x, y) => y[1].length - x[1].length)) {
      const [f, field] = k.split(' · ');
      const total = det.filter((d) => d.family === f && d.field === field).length;
      const ex = [...new Set(list.map((d) => d.value))].slice(0, 3).map((v) => `\`${v}\``).join(', ');
      p(`| ${k} | ${list.length} | ${total} | ${ex} |`);
    }
    p();
  }
  const fpCount = /** @type {Record<string, number>} */ ({});
  for (const r of okRows) for (const o of r.overMask) for (const v of o.fp) fpCount[`${r.family} · ${o.doc} · ${v.replace(/\d/g, '0')}`] = (fpCount[`${r.family} · ${o.doc} · ${v.replace(/\d/g, '0')}`] ?? 0) + 1;
  if (Object.keys(fpCount).length) {
    p('### 과잉 마스킹 (숫자는 0으로 묶음)');
    p();
    for (const [k, n] of Object.entries(fpCount).sort((x, y) => y[1] - x[1]).slice(0, 30)) p(`- \`${k}\`: ${n}`);
    p();
  }
  const leaks = okRows.flatMap((r) => PURPOSES.flatMap((pu) => r.residual[pu].visible.map((/** @type {string} */ f) => `${pu} · ${r.family} · ${f}`)));
  if (leaks.length) {
    p('### AI 전송 직전 남은 개인정보 (목적 · 계약서 · 칸)');
    p();
    /** @type {Record<string, number>} */
    const c = {};
    for (const l of leaks) c[l] = (c[l] ?? 0) + 1;
    for (const [k, n] of Object.entries(c).sort((x, y) => y[1] - x[1])) p(`- ${k}: ${n}`);
    p();
  }
  const wrong = okRows.filter((r) => [...RULES, 'overall'].some((id) => !matches(r.expected[id], r.actual[id])));
  if (wrong.length) {
    p('### 위험 판정이 기대와 다른 쌍');
    p();
    p('| 쌍 | 계약서 | 상황 | 틀린 규칙 (기대 → 결과) |');
    p('|---|---|---|---|');
    for (const r of wrong) {
      const s = r.scenario;
      const sc = [`임대인=${s.landlordRole}`, s.coOwner ? '공유' : '단독', s.holderSame ? '예금주=임대인' : '예금주 다름', s.riskyTerms.length ? `위험특약 ${s.riskyTerms.join('+')}` : '평범한 특약', s.foreignTenant ? '외국인 임차인' : ''].filter(Boolean).join(', ');
      const bad = [...RULES, 'overall'].filter((id) => !matches(r.expected[id], r.actual[id])).map((id) => `${id} ${r.expected[id]}→${r.actual[id]}`).join('; ');
      p(`| ${r.pair} | ${r.family} | ${sc} | ${bad} |`);
    }
    p();
  }
  const failed = rows.filter((r) => !r.ok);
  if (failed.length) {
    p('### 분석 실패');
    p();
    for (const r of failed) p(`- ${r.pair} (${r.family}): ${r.step}`);
    p();
  }
  if (!Object.keys(byField).length && !Object.keys(fpCount).length && !leaks.length && !wrong.length && !failed.length) p('(실패 없음)');

  p('## 한계');
  p();
  p('- 서식은 두 가지 계약서(민간임대 표준, 법무부 주택임대차 표준)와 등기부 열람본 한 가지다. 처음 보는 서식은 이 평가로 말할 수 없다.');
  p('- 글자가 들어 있는 PDF만 평가했다. 사진(OCR)은 `docs/EVALUATION.md` 5번(사진 19장)에서 따로 말한다.');
  p('- 주민·외국인등록번호는 검증 숫자가 틀리게, 전화는 가운데가 0으로 시작하게 만들어 실제로 존재할 수 없는 번호다. 계좌번호는 은행마다 규칙이 달라 모양만 맞춘 무작위 숫자라서 우연히 실제 계좌와 같을 수는 있다 (이름·주소가 무작위라 사람과 이어지지 않는다).');
  p('- 미탐지는 "가린 글에 값이 남았는지"로 본다. PDF 위 가림 상자의 위치·넓이는 따로 평가하지 않는다.');
  p('- 값과 상황은 무작위지만 같은 틀에서 나왔다. 서류마다 독립적인 사례라기보다 "같은 서식 안에서 값·상황이 바뀌어도 되는가"를 보여 준다.');
  p(`- 서류 ${docCount}건 · 정답 개인정보 ${det.length}개.`);
  p();
  return lines.join('\n');
}
