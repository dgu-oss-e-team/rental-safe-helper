// @ts-check
/**
 * 사진(OCR) 서류에서 표 한 줄이 여러 블록으로 나뉘었을 때, 같은 높이의 옆 블록을 찾는다.
 * PART 2 탐지(document-analysis/index.js)와 보내기 전 검사에 넘길 이웃 칸(app/pipeline.js)이 같이 쓴다. (#439 후속)
 */
import { isValidBBox } from './document-model.js';

/**
 * 같은 쪽에서 이 블록과 같은 높이에 있는 바로 왼쪽·오른쪽 블록 글. (사진 서류의 표 한 줄이 여러 블록으로 나뉜 경우)
 * - 같은 높이: 세로 구간이 겹치는 길이가 둘 중 낮은 블록 높이의 절반 이상
 * - 왼쪽: 오른쪽 끝이 이 블록 왼쪽 끝 근처(조금 겹쳐도 된다)보다 왼쪽인 블록 중 가장 가까운 것. 오른쪽도 같다.
 * bbox가 없거나 잘못된 블록은 보지 않는다.
 * @param {any[]} blocks 같은 쪽의 블록들
 * @param {any} block
 * @returns {{ left: string, right: string }}
 */
export function rowNeighbors(blocks, block) {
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
