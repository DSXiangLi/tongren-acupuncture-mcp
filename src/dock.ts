/**
 * dock.ts — 浮层「停靠」算法（详情卡与名牌共用一份实现）
 *
 * 规则（docs/design/26 Rule-Label）：
 *   1. 卡片/名牌停到锚点的对侧屏幕边缘 —— 绝不压在锚点（穴位）上；
 *   2. 若锚点仍落进卡片矩形（窄视口、卡片很宽），把卡片整体推到锚点上方或下方；
 *   3. 夹在可视区（扣掉左右抽屉与上下工具栏）。
 *
 * 为什么要抽出来：`callout-layer.tsx` 与 `name-tag-layer.tsx` 都要这套规则，
 * 各写一份就会「卡片的引线不压穴、名牌的引线压穴」——正是用户这次报的问题 1。
 */

/** 停靠边距 */
export const DOCK_MARGIN = 12;
/** 卡片与锚点之间要留的空隙：小于这个距离就算「压住穴位了」 */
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

export function placeDocked(i: DockInput): DockResult {
  const {
    ax, ay, w, h, canvasWidth, canvasHeight,
    leftInset = 0, rightInset = 0, topInset = 12, bottomInset = 12,
  } = i;

  // 停靠到锚点的对侧：锚点在右半边 → 卡片停左边，保证卡片不压住穴位
  const dock: -1 | 1 = ax > canvasWidth * 0.55 ? -1 : 1;
  const x = dock === -1 ? leftInset + DOCK_MARGIN : canvasWidth - rightInset - w - DOCK_MARGIN;
  let y = Math.max(topInset, Math.min(canvasHeight - h - bottomInset, ay - h / 2));

  // 窄视口里边距可能让卡片横跨屏幕中线，锚点就被压在卡片下面了：
  // 只要锚点落进卡片矩形（外扩 ANCHOR_GAP），就把卡片整体推到锚点的另一侧。
  const spansX = ax > x - ANCHOR_GAP && ax < x + w + ANCHOR_GAP;
  if (spansX && ay > y - ANCHOR_GAP && ay < y + h + ANCHOR_GAP) {
    const below = ay + ANCHOR_GAP;
    const above = ay - h - ANCHOR_GAP;
    y = below + h <= canvasHeight - bottomInset ? below : above;
    y = Math.max(topInset, Math.min(canvasHeight - h - bottomInset, y));
  }

  return { x, y, dock };
}
