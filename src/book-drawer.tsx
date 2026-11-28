/**
 * book-drawer.tsx — 古籍阅读器（右侧抽屉）
 *
 * 2026-11-28 重做版式（问题 8）。根因不是配色，是**正文没有进入版式层**：
 * 旧实现把 marked 生成的 HTML 直接塞进 `dangerouslySetInnerHTML`，没有挂 `.md` 类，
 * 于是 h2 回落到浏览器默认 21px、p 回落到 UA margin、point-link 回落到默认蓝色——
 * 和旁边的宋体/铜金完全不是一套语言，所以「说不出哪里简陋，但就是简陋」。
 *
 * 现在的阅读器：
 *   - 头部：书名 / 朝代·作者 / 卷名 / 字数，选择器是带标签的重绘控件；
 *   - 卷内目录：篇名 chips，点击滚到该篇；
 *   - 版心：max-width 720px 居中，15.5px / 2.05 行高，首行缩进 2em；
 *   - 穴位名 / 经络名 / 高亮词有各自的语义样式；
 *   - 顶部阅读进度条 + 底部卷次信息。
 *
 * 保留原有能力：Markdown 渲染、锚点跳转、穴位名链接化、highlight_terms、AI 注释、宽度拖拽。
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

const SERIF = "'Noto Serif SC', 'Songti SC', serif";
const SANS = "system-ui, -apple-system, 'PingFang SC', sans-serif";
const INK = "#D8CFBC";
const MUTED = "#8F8577";
const COPPER = "#C8A86B";
const BAMBOO = "#7FA08C";

const selectStyle: React.CSSProperties = {
  appearance: "none", WebkitAppearance: "none",
  padding: "5px 26px 5px 9px", fontSize: 12.5, borderRadius: 6,
  border: "1px solid rgba(200,168,107,0.28)", background: "rgba(255,255,255,0.04)",
  color: "#D8CFBC", fontFamily: SERIF, cursor: "pointer",
  maxWidth: 190, outline: "none",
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
  const [progress, setProgress] = useState(0);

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
      const t = setTimeout(() => {
        if (containerRef.current) scrollToAnchor(containerRef.current, anchor);
      }, 100);
      return () => clearTimeout(t);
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
    const el = containerRef.current;
    if (el) el.addEventListener("click", handler);
    return () => { if (el) el.removeEventListener("click", handler); };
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

  const currentBook = bookList.find((b) => b.id === (volume?.bookId ?? props.classicId)) ?? bookList[0];
  const volumeCount = currentBook?.volumes.length ?? 0;
  const charCount = volume ? volume.sections.reduce((n, x) => n + x.paragraphs.join("").length, 0) : 0;

  // 新阅读器：把结构化原文拼成 markdown（篇名做标题 + 锚点），复用同一套渲染器，
  // 这样穴位名依然可点、highlight_terms 依然生效，但正文是干净的原文。
  const sourceMd = volume
    ? volume.sections.map((sec, i) => `<a id="book-sec-${i}"></a>\n\n## ${sec.title}\n\n${sec.paragraphs.join("\n\n")}`).join("\n\n")
    : content;
  const html = sourceMd ? renderMarkdown(sourceMd, highlightTerms) : "<p>暂无内容</p>";

  const onScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max > 0 ? Math.min(1, el.scrollTop / max) : 0);
  };

  const jumpToSection = (i: number) => {
    const el = containerRef.current?.querySelector(`#book-sec-${i}`) as HTMLElement | null;
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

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

  function requestAnnotation() {
    if (!selectedText) return;
    onRequestAnnotation?.(selectedText);
  }

  return (
    <div style={{
      position: "absolute", top: 0, right: 0, height: "100%",
      width: `${width * 100}%`,
      background: "linear-gradient(160deg, #211E19 0%, #191713 55%, #15130F 100%)",
      borderLeft: "1px solid rgba(200,168,107,0.30)",
      boxShadow: "-8px 0 40px rgba(0,0,0,0.5)",
      transform: visible ? "translateX(0)" : "translateX(100%)",
      transition: "transform 0.3s cubic-bezier(.2,.7,.2,1)", zIndex: 10,
      display: "flex", flexDirection: "column",
      backdropFilter: "blur(16px)",
    }} data-book-drawer="">
      <style>{`
        .book-reader { max-width: 720px; margin: 0 auto; padding: 26px clamp(20px, 4vw, 56px) 72px;
          color: ${INK}; font-family: ${SERIF}; font-size: 15.5px; line-height: 2.05;
          letter-spacing: .01em; word-break: break-word;
          background-image: radial-gradient(ellipse at top, rgba(200,168,107,.045), transparent 60%);
        }
        .book-reader h2 { position: relative; font-size: 20px; font-weight: 600; color: #D9B46A;
          margin: 34px 0 16px; padding-left: 12px; border-left: 3px solid ${COPPER};
          scroll-margin-top: 16px; letter-spacing: .04em; }
        .book-reader h2:first-of-type { margin-top: 6px; }
        .book-reader h3 { font-size: 17px; font-weight: 600; color: #CDBE9E; margin: 24px 0 10px; }
        .book-reader p { margin: 0 0 .85em; text-indent: 2em; }
        .book-reader p + p { margin-top: -.1em; }
        .book-reader blockquote { margin: 12px 0; padding: 8px 14px; border-left: 2px solid rgba(200,168,107,.4);
          background: rgba(200,168,107,.06); color: #C9BEA8; text-indent: 0; }
        .book-reader ul, .book-reader ol { margin: 0 0 .9em; padding-left: 1.6em; }
        .book-reader li { margin: .2em 0; }
        .book-reader a { text-indent: 0; }
        .book-reader a.point-link { color: ${BAMBOO}; text-decoration: none; cursor: pointer;
          border-bottom: 1px dashed rgba(127,160,140,.55); padding: 0 1px; }
        .book-reader a.point-link:hover { color: #A8C9B8; background: rgba(127,160,140,.10); }
        .book-reader a.meridian-link { color: ${COPPER}; text-decoration: none; cursor: pointer;
          border-bottom: 1px dotted rgba(200,168,107,.55); }
        .book-reader mark.highlight { background: rgba(200,168,107,.24); color: #F0D49A;
          padding: 0 2px; border-radius: 2px; }
        .book-reader strong { color: #EADFCB; font-weight: 600; }
        .book-reader hr { border: none; border-top: 1px solid rgba(200,168,107,.18); margin: 22px 0; }
        .book-reader ::selection { background: rgba(200,168,107,.28); }
      `}</style>

      {/* Resize handle */}
      <div onMouseDown={onResizeStart} title="拖动调整宽度" style={{
        position: "absolute", left: 0, top: 0, width: 5, height: "100%",
        cursor: "col-resize", background: "rgba(200,168,107,0.16)",
      }} />

      {/* 阅读器头部：书名 / 朝代·作者 / 卷名；两个选择器改为带标签控件 */}
      <div style={{
        display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
        padding: "12px 16px 10px", borderBottom: "1px solid rgba(200,168,107,0.16)", flexShrink: 0,
      }}>
        <div data-book-meta="" style={{ minWidth: 0, flex: "1 1 180px" }}>
          <div style={{ fontFamily: SERIF, fontSize: 18, color: "#EFE4CE", letterSpacing: 1, lineHeight: 1.25 }}>
            {currentBook?.name ?? classicName ?? "古籍"}
          </div>
          <div style={{ fontSize: 11, color: MUTED, marginTop: 2, fontFamily: SANS, letterSpacing: .3 }}>
            {[currentBook?.dynasty, currentBook?.author].filter(Boolean).join(" · ") || "原文"}
            {volume ? ` · 第 ${volume.vol} 卷` : ""}
            {volume ? ` · ${volume.title}` : ""}
          </div>
        </div>

        {bookList.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: MUTED, fontFamily: SANS }}>
              书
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
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: MUTED, fontFamily: SANS }}>
              卷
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
            </label>
          </div>
        )}
        {volume && (
          <span style={{ fontSize: 10.5, color: MUTED, fontFamily: SANS }}>
            {volume.sections.length} 篇 · {charCount} 字
          </span>
        )}
        <button onClick={props.onClose} aria-label="关闭典籍" style={{
          marginLeft: "auto", width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center",
          border: "1px solid rgba(200,168,107,0.22)", borderRadius: 8, background: "rgba(200,168,107,0.06)",
          color: "#C9BEA8", cursor: "pointer", fontSize: 17, lineHeight: 1, padding: 0,
        }}>×</button>
      </div>

      {/* 卷内目录 */}
      {volume && volume.sections.length > 1 && (
        <div data-book-toc="" style={{
          display: "flex", gap: 6, overflowX: "auto", flexShrink: 0,
          padding: "7px 14px", borderBottom: "1px solid rgba(200,168,107,0.12)",
          scrollbarWidth: "thin",
        }}>
          {volume.sections.map((sec, i) => (
            <button
              key={`${sec.title}-${i}`}
              data-book-toc-item={i}
              onClick={() => jumpToSection(i)}
              title={sec.title}
              style={{
                flex: "0 0 auto", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                padding: "3px 9px", borderRadius: 11, cursor: "pointer", fontFamily: SERIF, fontSize: 11.5,
                border: "1px solid rgba(200,168,107,0.22)", background: "rgba(200,168,107,0.05)",
                color: "#B8AC94",
              }}
            >{sec.title}</button>
          ))}
        </div>
      )}

      {/* 阅读进度 */}
      <div style={{ height: 2, flexShrink: 0, background: "rgba(200,168,107,0.10)" }} data-book-progress={Math.round(progress * 100)}>
        <div style={{ width: `${Math.round(progress * 100)}%`, height: "100%", background: `linear-gradient(90deg, ${COPPER}, #E8C98E)`, transition: "width 120ms linear" }} />
      </div>

      {/* 正文 */}
      <div
        ref={containerRef}
        className="book-reader"
        onScroll={onScroll}
        style={{ flex: 1, overflow: "auto", overscrollBehavior: "contain", scrollbarColor: "rgba(200,168,107,.35) transparent" }}
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {/* 底部卷次信息 */}
      {volume && (
        <div style={{
          flexShrink: 0, display: "flex", alignItems: "center", gap: 10,
          padding: "6px 16px", borderTop: "1px solid rgba(200,168,107,0.14)",
          fontSize: 10.5, color: MUTED, fontFamily: SANS, letterSpacing: .3,
        }}>
          <span>第 {volume.vol} / {volumeCount} 卷</span>
          <span>·</span>
          <span>{volume.sections.length} 篇 · {charCount} 字</span>
          <div style={{ flex: 1 }} />
          <button
            onClick={() => containerRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
            style={{ border: "none", background: "transparent", color: COPPER, cursor: "pointer", fontSize: 10.5, fontFamily: SANS }}
          >回到卷首 ↑</button>
        </div>
      )}

      {/* AI annotation panel */}
      {(selectedText || annotation) && (
        <div style={{
          borderTop: "1px solid rgba(200,168,107,0.20)",
          padding: "10px 16px 12px", maxHeight: 180, overflow: "auto",
          flexShrink: 0, background: "rgba(200,168,107,0.04)",
        }}>
          {selectedText && !annotation && (
            <button onClick={requestAnnotation} style={{
              padding: "5px 14px", border: "1px solid rgba(127,160,140,0.45)",
              borderRadius: 14, background: "rgba(127,160,140,0.12)",
              color: "#A8C9B8", cursor: "pointer", fontSize: 12, fontFamily: SANS,
            }}>AI 注释选中文字</button>
          )}
          {selectedText && (
            <div style={{ marginTop: 8, fontSize: 11.5, color: MUTED, fontStyle: "italic", fontFamily: SANS }}>
              选中：{selectedText.substring(0, 50)}...
            </div>
          )}
          {annotation && (
            <div style={{ marginTop: 8, fontSize: 13, color: "#C9BEA8", whiteSpace: "pre-wrap", fontFamily: SANS, lineHeight: 1.8 }}>
              {annotation}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
