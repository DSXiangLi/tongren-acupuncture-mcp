/**
 * linkage-engine.ts — 联动引擎核心
 * 统一分发三栏（3D ↔ 标注卡 ↔ 古籍抽屉）联动事件
 * 六种联动事件 + isPropagating 防循环
 */
import type { App } from "@modelcontextprotocol/ext-apps";
import type { ToolId } from "./bottom-bar.tsx";
import type { PointCalloutData } from "./point-callout.tsx";

const MERIDIAN_NAMES: Record<string, string> = {
  LU: "手太阴肺经", LI: "手阳明大肠经", ST: "足阳明胃经", SP: "足太阴脾经",
  HT: "手少阴心经", SI: "手太阳小肠经", BL: "足太阳膀胱经", KI: "足少阴肾经",
  PC: "手厥阴心包经", TE: "手少阳三焦经", GB: "足少阳胆经", LR: "足厥阴肝经",
  CV: "任脉", GV: "督脉",
};

export type LinkageEvent =
  | { type: "point_selected"; code: string; source: "3d" | "card" | "book" | "ai" }
  | { type: "meridian_selected"; id: string; source: "3d" | "card" | "book" | "ai" }
  | { type: "points_selected"; codes: string[]; source: "3d" | "ai" }
  | { type: "book_requested"; pointCode?: string; meridianId?: string }
  | { type: "tool_applied"; tool: ToolId; pointCode: string };

export interface LinkageCallbacks {
  highlightPoint: (code: string) => void;
  highlightPoints: (codes: string[]) => void;
  highlightMeridian: (id: string) => void;
  focusCamera: (code: string) => void;
  showCallout: (data: Partial<PointCalloutData> & { code: string }) => void;
  closeCallout: (code: string) => void;
  setCalloutMode: (code: string, mode: "compact" | "expanded") => void;
  setCalloutTab: (code: string, tab: "basic" | "ai" | "innervation") => void;
  openBookDrawer: (data?: any) => void;
  scrollBookToPoint: (code: string) => void;
  scrollBookToMeridian: (id: string) => void;
  isBookOpen: () => boolean;
  traceMeridian: (id: string) => void;
  writeAnalysisCards: (cards: any[]) => void;
}

export class LinkageEngine {
  private app: App | null;
  private callbacks: LinkageCallbacks;
  private isPropagating = false;

  constructor(app: App | null, callbacks: LinkageCallbacks) {
    this.app = app;
    this.callbacks = callbacks;
  }

  async dispatch(event: LinkageEvent): Promise<void> {
    if (this.isPropagating) return;
    this.isPropagating = true;
    try {
      switch (event.type) {
        case "point_selected":
          await this.handlePointSelected(event.code, event.source);
          break;
        case "meridian_selected":
          await this.handleMeridianSelected(event.id, event.source);
          break;
        case "points_selected":
          await this.handlePointsSelected(event.codes);
          break;
        case "book_requested":
          await this.handleBookRequested(event.pointCode, event.meridianId);
          break;
        case "tool_applied":
          // Tool applied to point — just notify AI
          break;
      }
    } finally {
      this.isPropagating = false;
    }
    this.notifyAI(event);
  }

  private async handlePointSelected(code: string, source: string): Promise<void> {
    // 1. 3D highlight (unless 3D triggered)
    if (source !== "3d") {
      this.callbacks.highlightPoint(code);
      this.callbacks.focusCamera(code);
    }

    // 2. Callout via UI2UI tool call
    if (this.app) {
      try {
        const result = await this.app.callServerTool({ name: "query_point", arguments: { code } });
        const sc = result.structuredContent as any;
        if (sc) {
          this.callbacks.showCallout({
            code: sc.code,
            name: sc.name,
            meridianId: sc.meridian,
            meridianName: MERIDIAN_NAMES[sc.meridian] ?? sc.meridian,
            categories: sc.categories || [],
            keyIndications: sc.wiki || "",
            location: sc.location?.region || "",
            position: sc.position ? [sc.position.x, sc.position.y, sc.position.z] : [0, 0, 0],
            mode: "compact",
            activeTab: "basic",
          });
        }
      } catch (e) {
        console.error("query_point failed:", e);
      }
    }

    // 3. Book auto-scroll if open
    if (this.callbacks.isBookOpen()) {
      this.callbacks.scrollBookToPoint(code);
    }
  }

  private async handleMeridianSelected(id: string, source: string): Promise<void> {
    if (source !== "3d") {
      this.callbacks.highlightMeridian(id);
    }
    if (this.callbacks.isBookOpen()) {
      this.callbacks.scrollBookToMeridian(id);
    }
  }

  private async handlePointsSelected(codes: string[]): Promise<void> {
    this.callbacks.highlightPoints(codes);
    if (this.app) {
      const results = await Promise.all(
        codes.map((code) =>
          this.app!.callServerTool({ name: "query_point", arguments: { code } })
            .catch(() => null)
        )
      );
      for (const result of results) {
        if (!result) continue;
        const sc = (result as any).structuredContent;
        if (sc) {
          this.callbacks.showCallout({
            code: sc.code, name: sc.name, meridianId: sc.meridian,
            meridianName: MERIDIAN_NAMES[sc.meridian] ?? sc.meridian,
            categories: sc.categories || [], keyIndications: sc.wiki || "",
            location: sc.location?.region || "",
            position: sc.position ? [sc.position.x, sc.position.y, sc.position.z] : [0, 0, 0],
            mode: "compact", activeTab: "basic",
          });
        }
      }
    }
  }

  private async handleBookRequested(pointCode?: string, meridianId?: string): Promise<void> {
    if (pointCode && this.app) {
      try {
        const result = await this.app.callServerTool({
          name: "get_classic_text", arguments: { point_code: pointCode },
        });
        this.callbacks.openBookDrawer((result as any).structuredContent);
        this.callbacks.scrollBookToPoint(pointCode);
      } catch (e) {
        console.error("get_classic_text failed:", e);
      }
    } else {
      this.callbacks.openBookDrawer();
    }
  }

  private notifyAI(event: LinkageEvent): void {
    if (!this.app) return;
    let context = "";
    switch (event.type) {
      case "point_selected":
        context = `用户选中穴位: ${event.code} (来源: ${event.source})`;
        break;
      case "meridian_selected":
        context = `用户选中经络: ${event.id} (来源: ${event.source})`;
        break;
      case "points_selected":
        context = `用户选中穴位组: ${event.codes.join(", ")}`;
        break;
      case "book_requested":
        context = `用户打开古籍: ${event.pointCode || event.meridianId}`;
        break;
      case "tool_applied":
        context = `用户使用工具 ${event.tool} 于穴位 ${event.pointCode}`;
        break;
    }
    this.app.updateModelContext({
      content: [{ type: "text", text: context }],
    }).catch(() => {});
  }
}
