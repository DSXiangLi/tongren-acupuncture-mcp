/**
 * dock.ts — 浮层「停靠」算法
 *
 * 两种停靠，语义不同，不要混用：
 *
 *   `placeDocked()` — 详情卡。卡片大，必须让开身体 → 停到锚点对侧的屏幕边缘。
 *   `placeNear()`   — 名牌。26~32px 高，停在锚点旁边才有指认作用 → 近场偏移 + 引线。
 *
 * 规则（docs/design/26 Rule-Label）：任何停靠都不能把锚点压在矩形里。
 *
 * 为什么要抽出来：`callout-layer.tsx` 与 `name-tag-layer.tsx` 都要这套规则，
 * 各写一份就会「卡片的引线不压穴、名牌的引线压穴」——正是用户这次报的问题 1。
 */

/** 停靠边距 */
export const DOCK_MARGIN = 12;
/** 卡片/名牌与锚点之间要留的空隙：小于这个距离就算「压住穴位了」 */
export const ANCHOR_GAP = 18;

export interface DockInput {
  /** 锚点屏幕坐标 */
  ax: number;
  ay: number;
  /** 卡片尺寸 */
  w: number;
  h: number;
  canvasWidth: number;
  canvasHeight: number;
  leftInset?: number;
  rightInset?: number;
  topInset?: number;
  bottomInset?: number;
}

export interface DockResult {
  x: number;
  y: number;
  /** -1 = 卡片在左，1 = 卡片在右 */
  dock: -1 | 1;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 详情卡：停到锚点对侧的屏幕边缘 */
export function placeDocked(i: DockInput): DockResult {
  const {
    ax, ay, w, h, canvasWidth, canvasHeight,
    leftInset = 0, rightInset = 0, topInset = 12, bottomInset = 12,
  } = i;

  // 停靠到锚点的对侧：锚点在右半边 → 卡片停左边，保证卡片不压住穴位
  const dock: -1 | 1 = ax > canvasWidth * 0.55 ? -1 : 1;
  const x = dock === -1 ? leftInset + DOCK_MARGIN : canvasWidth - rightInset - w - DOCK_MARGIN;
  let y = clamp(ay - h / 2, topInset, canvasHeight - h - bottomInset);

  // 窄视口里边距可能让卡片横跨屏幕中线，锚点就被压在卡片下面了：
  // 只要锚点落进卡片矩形（外扩 ANCHOR_GAP），就把卡片整体推到锚点的另一侧。
  const spansX = ax > x - ANCHOR_GAP && ax < x + w + ANCHOR_GAP;
  if (spansX && ay > y - ANCHOR_GAP && ay < y + h + ANCHOR_GAP) {
    const below = ay + ANCHOR_GAP;
    const above = ay - h - ANCHOR_GAP;
    y = below + h <= canvasHeight - bottomInset ? below : above;
    y = clamp(y, topInset, canvasHeight - h - bottomInset);
  }

  return { x, y, dock };
}

/**
 * 近场停靠（名牌专用）：停在锚点旁边，而不是屏幕边缘。
 *
 * 为什么不能都用 placeDocked：那是给「详情卡」的——卡片大，必须让开身体，
 * 所以停到对侧边缘。26~32px 高的名字卡照做，引线会拉到 500px 外（实测 536px），
 * 「不压穴位」是解决了，但名字离开穴位也就失去了指认作用。
 *
 * 规则：
 *   1. 锚点在左 62% → 名字放右边，否则放左边；离锚点 gap 留空（默认 ANCHOR_GAP）；
 *   2. 放到屏幕外时翻到另一侧；
 *   3. 仍夹在可视区（扣掉抽屉/工具栏）；
 *   4. 若夹紧后名字矩形仍压住锚点（窄视口），推到锚点上方或下方。
 */
export function placeNear(i: DockInput & { gap?: number }): DockResult {
  const {
    ax, ay, w, h, canvasWidth, canvasHeight,
    leftInset = 0, rightInset = 0, topInset = 12, bottomInset = 12,
    gap = ANCHOR_GAP,
  } = i;

  const minX = leftInset + DOCK_MARGIN;
  const maxX = canvasWidth - rightInset - w - DOCK_MARGIN;
  const xFor = (dock: -1 | 1) => (dock === 1 ? ax + gap : ax - w - gap);

  // 锚点在左半边 → 放右侧；右半边 → 放左侧（尽量不横跨身体中线）
  let dock: -1 | 1 = ax < canvasWidth * 0.62 ? 1 : -1;
  let x = xFor(dock);
  if (x < minX || x > maxX) {
    dock = dock === 1 ? -1 : 1;
    x = xFor(dock);
  }
  x = clamp(x, minX, Math.max(minX, maxX));

  let y = clamp(ay - h / 2, topInset, canvasHeight - h - bottomInset);

  // 夹紧后仍可能横跨锚点（窄视口/锚点在边缘）：推到上方或下方
  const spansX = ax > x - ANCHOR_GAP && ax < x + w + ANCHOR_GAP;
  if (spansX && ay > y - ANCHOR_GAP && ay < y + h + ANCHOR_GAP) {
    const below = ay + gap;
    const above = ay - h - gap;
    y = below + h <= canvasHeight - bottomInset ? below : above;
    y = clamp(y, topInset, canvasHeight - h - bottomInset);
  }

  return { x, y, dock };
}
