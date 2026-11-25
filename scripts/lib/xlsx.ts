/**
 * xlsx.ts — 最小 xlsx 读取（只读单元格，不引第三方库）
 *
 * 为什么自己写：项目不引不必要依赖（AGENTS.md「不引入 ORM/向量库」同理），
 * 而这里只需要读一个 210KB 的 xlsx。xlsx 本质是 zip + XML，Node 自带 zlib 足够。
 *
 * 支持：store / deflate 两种压缩；sharedStrings；inlineStr；按列字母定位（**关键**：
 *   xlsx 会跳过空单元格，按顺序 append 会错列，第 1 版就踩过，把「疗程」读成「操作」）。
 */
import { inflateRawSync } from "node:zlib";

/** 读 zip 中央目录，返回 name → Buffer */
function readZip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  // EOCD: 0x06054b50，从尾部往前找（注释最长 64KB）
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("不是合法 zip/xlsx（找不到 EOCD）");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("中央目录损坏");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    // 本地头：名字长度/扩展长度可能与中央目录不同，必须重读
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) out.set(name, Buffer.from(raw));
    else if (method === 8) out.set(name, inflateRawSync(raw));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** sharedStrings.xml → 字符串数组（一个 <si> 内可能有多段 <t>，要拼） */
function parseShared(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml))) {
    const body = m[1];
    const parts: string[] = [];
    const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g;
    let t: RegExpExecArray | null;
    while ((t = tRe.exec(body))) parts.push(decodeXml(t[1]));
    out.push(parts.join(""));
  }
  return out;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

function colIndex(ref: string): number {
  const m = /^([A-Z]+)/.exec(ref);
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export type Sheet = { rows: string[][] };

/** 读第一张工作表，返回二维字符串数组（按列字母定位，空单元格补 ""） */
export function readXlsx(buf: Buffer, sheetPath = "xl/worksheets/sheet1.xml"): Sheet {
  const files = readZip(buf);
  const sharedXml = files.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  const shared = parseShared(sharedXml);
  const sheetXml = files.get(sheetPath)?.toString("utf8");
  if (!sheetXml) throw new Error(`xlsx 里找不到 ${sheetPath}`);

  const rows: string[][] = [];
  const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(sheetXml))) {
    const cells: string[] = [];
    const cRe = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cRe.exec(rm[1]))) {
      const attrs = cm[1];
      const inner = cm[2] ?? "";
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1] ?? "";
      const type = /t="([^"]+)"/.exec(attrs)?.[1] ?? "";
      const idx = colIndex(ref);
      if (idx < 0) continue;
      let val = "";
      if (type === "s") {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        if (v != null) val = shared[Number(v)] ?? "";
      } else if (type === "inlineStr") {
        val = decodeXml(/<t[^>]*>([\s\S]*?)<\/t>/.exec(inner)?.[1] ?? "");
      } else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        if (v != null) val = decodeXml(v);
      }
      while (cells.length < idx) cells.push("");
      cells[idx] = val;
    }
    rows.push(cells);
  }
  return { rows };
}
