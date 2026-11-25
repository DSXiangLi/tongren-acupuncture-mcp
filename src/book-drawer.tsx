/**
 * book-drawer.tsx — 古籍抽屉（右边缘滑入）
 * Markdown 渲染 + 锚点跳转 + 穴位名链接化 + 高亮 + AI 注释
 */
import { useEffect, useRef, useState } from "react";
import type { App } from "@modelcontextprotocol/ext-apps";
import { renderMarkdown, scrollToAnchor, setPointNames, setMeridianNames } from "./markdown-renderer.ts";

export interface VolumeSection { title: string; paragraphs: string[] }
export interface VolumeData {
  bookId: string;
  bookName: string;
  vol: number;
  title: string;
  sections: VolumeSection[];
}
export interface BookMeta {
  id: string;
  name: string;
  author: string;
  dynasty?: string;
  volumes: Array<{ vol: number; title: string; sections: number; chars: number }>;
}

export interface BookDrawerProps {
  visible: boolean;
  app: App | null;
  /** 旧版摘录页内容（仅在书籍清单缺失时兜底） */
  content: string;
  classicId: string;
  classicName?: string;
  /** 新阅读器：书目清单 + 当前卷原文 */
  books?: BookMeta[];
  volume?: VolumeData | null;
  onPickVolume?: (bookId: string, vol: number) => void;
  anchor: string | null;
  highlightTerms: string[];
  pointNames: [string, string][];
  meridianNames: [string, string][];
  onClose: () => void;
  onPointLink: (code: string) => void;
  onMeridianLink: (id: string) => void;
  annotation?: string | null;
  onRequestAnnotation?: (text: string) => void;
  /** 书架实际宽度（占视口比例，可拖拽 0.2–0.9）：卡片停靠要避开它 */
  onWidthChange?: (fraction: number) => void;
}

const selectStyle: React.CSSProperties = {
  padding: "4px 6px", fontSize: 12.5, borderRadius: 4,
  border: "1px solid rgba(101,217,235,0.28)", background: "rgba(255,255,255,0.06)",
  color: "#cfd8e6", fontFamily: "'Noto Serif SC', serif", cursor: "pointer", maxWidth: 170,
};

export function BookDrawer(props: BookDrawerProps) {
  const {
    visible, content, anchor, highlightTerms, pointNames, meridianNames, classicName,
    annotation, onRequestAnnotation, books, volume, onPickVolume,
  } = props;
  const bookList = books ?? [];
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0.35);
  const [selectedText, setSelectedText] = useState("");

  // Update name maps
  useEffect(() => {
    setPointNames(pointNames);
    setMeridianNames(meridianNames);
  }, [pointNames, meridianNames]);

  // 宽度变化上报：卡片据此避让（硬编码 35% 在拖动后就会失效）
  useEffect(() => {
    props.onWidthChange?.(width);
  }, [width]);

  // Scroll to anchor when it changes
  useEffect(() => {
    if (visible && anchor && containerRef.current) {
      setTimeout(() => {
        if (containerRef.current) {
          scrollToAnchor(containerRef.current, anchor);
        }
      }, 100);
    }
  }, [visible, anchor, content]);

  // Handle link clicks
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.classList.contains("point-link")) {
        e.preventDefault();
        props.onPointLink(target.dataset.code || "");
      }
      if (target.classList.contains("meridian-link")) {
        e.preventDefault();
        props.onMeridianLink(target.dataset.id || "");
      }
    };
    if (containerRef.current) {
      containerRef.current.addEventListener("click", handler);
    }
    return () => {
      if (containerRef.current) {
        containerRef.current.removeEventListener("click", handler);
      }
    };
  }, [visible]);

  // Handle text selection for AI annotation
  useEffect(() => {
    const handler = () => {
      const sel = window.getSelection();
      if (sel && sel.toString().trim() && containerRef.current?.contains(sel.anchorNode)) {
        setSelectedText(sel.toString().trim());
      } else {
        setSelectedText("");
      }
    };
    document.addEventListener("selectionchange", handler);
    return () => document.removeEventListener("selectionchange", handler);
  }, [visible]);

  if (!visible) return null;

  // 新阅读器：把结构化原文拼成 markdown（篇名做标题），复用同一套渲染器，
  // 这样穴位名依然可点、highlight_terms 依然生效，但正文是干净的原文。
  const sourceMd = volume
    ? volume.sections.map((sec) => `## ${sec.title}\n\n${sec.paragraphs.join("\n\n")}`).join("\n\n")
    : content;
  const html = sourceMd ? renderMarkdown(sourceMd, highlightTerms) : "<p>暂无内容</p>";

  // Resize handle
  const onResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const onMove = (ev: MouseEvent) => {
      const delta = startX - ev.clientX;
      const newWidth = Math.min(0.9, Math.max(0.2, startWidth + delta / window.innerWidth));
      setWidth(newWidth);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

  // Request AI annotation（请求宿主 LLM 注释，回填经 write_analysis_cards 由 annotation prop 传入）
  function requestAnnotation() {
    if (!selectedText) return;
    onRequestAnnotation?.(selectedText);
  }

  return (
    <div style={{
      position: "absolute", top: 0, right: 0, height: "100%",
      width: `${width * 100}%`, background: "rgba(26,26,46,0.98)",
      borderLeft: "1px solid rgba(101,217,235,0.3)",
      boxShadow: "-4px 0 24px rgba(0,0,0,0.4)",
      transform: visible ? "translateX(0)" : "translateX(100%)",
      transition: "transform 0.3s ease", zIndex: 10,
      display: "flex", flexDirection: "column",
      backdropFilter: "blur(16px)",
    }} data-book-drawer="">
      {/* Resize handle */}
      <div onMouseDown={onResizeStart} style={{
        position: "absolute", left: 0, top: 0, width: 4, height: "100%",
        cursor: "col-resize", background: "rgba(101,217,235,0.2)",
      }} />

      {/* Header：书名 + 卷（原文阅读器要能换书换卷，而不是只给一本摘录） */}
      <div style={{
        display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
        padding: "10px 14px", borderBottom: "1px solid rgba(255,255,255,0.08)",
        flexShrink: 0,
      }}>
        {bookList.length > 0 ? (
          <>
            <select
              data-book-select=""
              value={volume?.bookId ?? bookList[0].id}
              onChange={(e) => {
                const b = bookList.find((x) => x.id === e.target.value);
                if (b) props.onPickVolume?.(b.id, b.volumes[0]?.vol ?? 1);
              }}
              style={selectStyle}
            >
              {bookList.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <select
              data-vol-select=""
              value={volume?.vol ?? 1}
              onChange={(e) => props.onPickVolume?.(volume?.bookId ?? bookList[0].id, Number(e.target.value))}
              style={selectStyle}
            >
              {(bookList.find((b) => b.id === (volume?.bookId ?? bookList[0].id))?.volumes ?? []).map((v) => (
                <option key={v.vol} value={v.vol}>{v.title}</option>
              ))}
            </select>
            {volume && (
              <span style={{ fontSize: 11, color: "#7c869b" }}>
                {volume.sections.length} 篇 · {volume.sections.reduce((n, x) => n + x.paragraphs.join("").length, 0)} 字
              </span>
            )}
          </>
        ) : (
          <span style={{ color: "#65d9eb", fontSize: 14, fontWeight: 600 }}>{classicName || "古籍"}</span>
        )}
        <div style={{ flex: 1 }} />
        <button onClick={props.onClose} aria-label="关闭典籍" style={{
          border: "none", background: "transparent", color: "#888",
          cursor: "pointer", fontSize: 20, lineHeight: 1, padding: "0 4px",
        }}>×</button>
      </div>

      {/* Content */}
      <div ref={containerRef} style={{
        flex: 1, overflow: "auto", padding: "16px 20px",
        color: "#ccc", fontSize: 14, lineHeight: 1.8,
        fontFamily: "'Noto Serif SC', serif",
      }}
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {/* AI annotation panel */}
      {(selectedText || annotation) && (
        <div style={{
          borderTop: "1px solid rgba(255,255,255,0.08)",
          padding: "12px 16px", maxHeight: 200, overflow: "auto",
          flexShrink: 0,
        }}>
          {selectedText && !annotation && (
            <button onClick={requestAnnotation} style={{
              padding: "4px 12px", border: "1px solid rgba(101,217,235,0.3)",
              borderRadius: 4, background: "rgba(101,217,235,0.1)",
              color: "#65d9eb", cursor: "pointer", fontSize: 12,
            }}>AI 注释选中文字</button>
          )}
          {selectedText && (
            <div style={{ marginTop: 8, fontSize: 12, color: "#888", fontStyle: "italic" }}>
              选中：{selectedText.substring(0, 50)}...
            </div>
          )}
          {annotation && (
            <div style={{ marginTop: 8, fontSize: 13, color: "#aaa", whiteSpace: "pre-wrap" }}>
              {annotation}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
