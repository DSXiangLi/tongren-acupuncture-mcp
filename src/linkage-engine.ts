/**
 * linkage-engine.ts — 联动引擎核心
 * 统一分发三栏（3D ↔ 标注卡 ↔ 古籍抽屉）联动事件
 *
 * 数据策略：穴位信息（名称/定位/主治/穴类）由 data://points resource 本地加载，
 * 点击穴位时直接从本地 pointDetails 构建标注卡，不再反向 callServerTool，
 * 因此不会触发 WorkBuddy 授权弹窗，也不会在对话里产生工具调用记录。
 */
import type { App } from "@modelcontextprotocol/ext-apps";
import type { ToolId } from "./bottom-bar.tsx";
import type { PointCalloutData, PointDetail } from "./point-callout.tsx";

const MERIDIAN_NAMES: Record<string, string> = {
  LU: "手太阴肺经", LI: "手阳明大肠经", ST: "足阳明胃经", SP: "足太阴脾经",
  HT: "手少阴心经", SI: "手太阳小肠经", BL: "足太阳膀胱经", KI: "足少阴肾经",
  PC: "手厥阴心包经", TE: "手少阳三焦经", GB: "足少阳胆经", LR: "足厥阴肝经",
  CV: "任脉", GV: "督脉",
};

export type MeridianSource = "3d" | "card" | "browse" | "relations" | "book" | "ai";

export type LinkageEvent =
  | { type: "point_selected"; code: string; source: "3d" | "card" | "book" | "ai" | "browse"; mode?: "compact" | "expanded"; keepHighlight?: boolean; side?: 1 | -1 }
  | { type: "meridian_selected"; id: string | null; source: MeridianSource }
  | { type: "points_selected"; codes: string[]; source: "3d" | "ai" }
  | { type: "book_requested"; pointCode?: string; meridianId?: string; book?: string }
  | { type: "tool_applied"; tool: ToolId; pointCode: string };

export interface LinkageCallbacks {
  highlightPoint: (code: string) => void;
  highlightPoints: (codes: string[]) => void;
  /** source 必须传下去：界面要按「从哪来」决定是否自动独显（docs/design/26 §5） */
  highlightMeridian: (id: string | null, source: MeridianSource) => void;
  focusCamera: (code: string) => void;
  showCallout: (data: Partial<PointCalloutData> & { code: string }) => void;
  closeCallout: (code: string) => void;
  setCalloutMode: (code: string, mode: "compact" | "expanded") => void;
  setCalloutTab: (code: string, tab: "basic" | "indications" | "classics" | "relations") => void;
  openBookDrawer: (data?: any) => void;
  scrollBookToPoint: (code: string) => void;
  scrollBookToMeridian: (id: string) => void;
  isBookOpen: () => boolean;
  traceMeridian: (id: string) => void;
  writeAnalysisCards: (cards: any[], analysisType?: string) => void;
}

export class LinkageEngine {
  private app: App | null;
  private callbacks: LinkageCallbacks;
  private pointDetails: Map<string, PointDetail>;
  private isPropagating = false;

  constructor(app: App | null, callbacks: LinkageCallbacks, pointDetails: Map<string, PointDetail>) {
    this.app = app;
    this.callbacks = callbacks;
    this.pointDetails = pointDetails;
  }

  async dispatch(event: LinkageEvent): Promise<void> {
    if (this.isPropagating) return;
    this.isPropagating = true;
    try {
      switch (event.type) {
        case "point_selected":
          await this.handlePointSelected(event.code, event.source, event.mode, event.keepHighlight, event.side);
          break;
        case "meridian_selected":
          await this.handleMeridianSelected(event.id, event.source);
          break;
        case "points_selected":
          this.handlePointsSelected(event.codes);
          break;
        case "book_requested":
          await this.handleBookRequested(event.pointCode, event.meridianId, event.book);
          break;
        case "tool_applied":
          break;
      }
    } finally {
      this.isPropagating = false;
    }
  }

  /**
   * @param keepHighlight 保留批量高亮（如整方点亮后点单个穴看详情，不要清掉那一方）
   */
  private async handlePointSelected(
    code: string, source: string, mode?: "compact" | "expanded", keepHighlight?: boolean, side?: 1 | -1,
  ): Promise<void> {
    // 1. 3D highlight（3D 自身触发的点击不再重复高亮）
    if (source !== "3d" && !keepHighlight) {
      this.callbacks.highlightPoint(code);
      this.callbacks.focusCamera(code);
    }

    // 2. 从本地数据构建标注卡（零网络往返）
    const d = this.pointDetails.get(code);
    if (d) {
      this.callbacks.showCallout({
        code: d.code,
        name: d.name,
        meridianId: d.meridianId,
        meridianName: d.catalog === "extra"
          ? `经外奇穴 · ${d.meridianId}`
          : (MERIDIAN_NAMES[d.meridianId] ?? d.meridianId),
        categories: d.categories || [],
        aliases: d.aliases || [],
        standardClause: d.standardClause,
        standardPage: d.standardPage,
        locationRelations: d.locationRelations || [],
        postureNote: d.postureNote || "",
        locationSteps: d.locationSteps || [],
        locationSource: d.locationSource || "",
        locationPdfPage: d.locationPdfPage ?? null,
        indicationsModern: d.indicationsModern,
        indicationsModernPage: d.indicationsModernPage,
        // 少了这一行，卡片会退回写死的「WHO 2008」，把二手关键词摘录说成 WHO 定位标准（2026-11-26 审计发现）
        indicationsModernSource: d.indicationsModernSource,
        classics: d.classics || [],
        technique: d.technique ?? null,
        confluent: d.confluent ?? null,
        luo: d.luo ?? null,
        duplicateOf: d.duplicateOf ?? null,
        keyIndications: d.keyIndications || "",
        location: d.location || d.region || "",
        position: d.position,
        ...(side ? { side } : {}),
        mode: mode ?? "compact",
        activeTab: "basic",
      });
    }

    // 3. 古籍抽屉打开时自动跟随
    if (this.callbacks.isBookOpen()) {
      this.callbacks.scrollBookToPoint(code);
    }
  }

  private async handleMeridianSelected(id: string | null, source: MeridianSource): Promise<void> {
    if (source !== "3d") {
      this.callbacks.highlightMeridian(id, source);
    }
    if (id && this.callbacks.isBookOpen()) {
      this.callbacks.scrollBookToMeridian(id);
    }
  }

  private handlePointsSelected(codes: string[]): void {
    // 批量点亮（症状/配伍/原理跳转）：只高亮 3D，不弹卡片（避免几十张卡片堆叠）
    this.callbacks.highlightPoints(codes);
  }

  private async handleBookRequested(pointCode?: string, meridianId?: string, book?: string): Promise<void> {
    // 打开抽屉时就把书和卷定好：否则抽屉停在默认卷一，锚点找不到 → 用户看到的是空页
    const detail = pointCode ? this.pointDetails.get(pointCode) : undefined;
    const list = detail?.classics ?? [];
    const pick = (book ? list.find((c) => c.book === book) : undefined) ?? list[0];
    this.callbacks.openBookDrawer(
      pick?.bookId && pick?.vol != null ? { anchor: pointCode, bookId: pick.bookId, vol: pick.vol } : undefined,
    );
    if (pointCode) this.callbacks.scrollBookToPoint(pointCode);
    else if (meridianId) this.callbacks.scrollBookToMeridian(meridianId);
  }
}
