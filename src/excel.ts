import { unzipSync } from "fflate";

function decodeXml(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of tag.matchAll(/([A-Za-z0-9:]+)="([^"]*)"/g)) out[match[1]] = decodeXml(match[2]);
  return out;
}

function zipMap(files: Record<string, Uint8Array>): Map<string, Uint8Array> {
  const map = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(files)) map.set(name.replace(/^\/+/, "").toLowerCase(), data);
  return map;
}

function textOf(map: Map<string, Uint8Array>, name: string): string {
  const data = map.get(name.toLowerCase());
  return data ? new TextDecoder().decode(data) : "";
}

function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  for (const item of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const parts = [...item[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeXml(match[1]));
    strings.push(parts.join(""));
  }
  return strings;
}

function columnIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, "").toUpperCase();
  let value = 0;
  for (const char of letters) value = value * 26 + (char.charCodeAt(0) - 64);
  return value - 1;
}

function rowsFromSheet(xml: string, strings: string[]): string[] {
  const rows: string[] = [];
  for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: { index: number; value: string }[] = [];
    for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const meta = attrs(cell[1]);
      const body = cell[2] || "";
      let value = "";
      if (meta.t === "s") {
        value = strings[Number(body.match(/<v>([\s\S]*?)<\/v>/)?.[1] || "")] || "";
      } else if (meta.t === "inlineStr") {
        value = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeXml(match[1])).join("");
      } else if (meta.t === "b") {
        value = (body.match(/<v>([\s\S]*?)<\/v>/)?.[1] || "") === "1" ? "TRUE" : "FALSE";
      } else {
        value = decodeXml(body.match(/<v>([\s\S]*?)<\/v>/)?.[1] || "");
      }
      value = value.trim();
      if (!value) continue;
      cells.push({ index: columnIndex(meta.r || "A1"), value });
    }
    cells.sort((a, b) => a.index - b.index);
    if (cells.length) rows.push(cells.map((cell) => cell.value).join(" | "));
  }
  return rows;
}

function resolveSheetPath(target: string): string {
  const clean = target.replace(/\\/g, "/").replace(/^\//, "");
  if (clean.startsWith("xl/")) return clean;
  return `xl/${clean.replace(/^\.\//, "")}`;
}

export function parseXlsx(data: Uint8Array): string {
  const files = zipMap(unzipSync(data));
  const strings = sharedStrings(textOf(files, "xl/sharedStrings.xml"));
  const workbook = textOf(files, "xl/workbook.xml");
  const rels = textOf(files, "xl/_rels/workbook.xml.rels");
  const relMap = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const meta = attrs(match[0]);
    if (meta.Id && meta.Target) relMap.set(meta.Id, meta.Target);
  }
  const blocks: string[] = [];
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)];
  for (const sheet of sheets) {
    const meta = attrs(sheet[0]);
    const target = relMap.get(meta["r:id"] || meta.id || "");
    if (!target) continue;
    const xml = textOf(files, resolveSheetPath(target));
    const rows = rowsFromSheet(xml, strings);
    blocks.push(`## ${meta.name || "Sheet"}`);
    blocks.push(...rows);
    blocks.push("");
  }
  return blocks.join("\n").trim();
}

function u16(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8);
}

function u32(buf: Uint8Array, offset: number): number {
  return (buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24)) >>> 0;
}

function i32(buf: Uint8Array, offset: number): number {
  return new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getInt32(offset, true);
}

function f64(buf: Uint8Array, offset: number): number {
  return new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getFloat64(offset, true);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function latin1(buf: Uint8Array): string {
  let out = "";
  for (const byte of buf) out += String.fromCharCode(byte);
  return out;
}

function utf16(buf: Uint8Array): string {
  return new TextDecoder("utf-16le").decode(buf);
}

class BiffReader {
  private part = 0;
  private offset = 0;

  constructor(private readonly parts: Uint8Array[]) {}

  private skipEmpty(): void {
    while (this.part < this.parts.length && this.offset >= this.parts[this.part].length) {
      this.part += 1;
      this.offset = 0;
    }
  }

  read(size: number): Uint8Array {
    const out = new Uint8Array(size);
    let filled = 0;
    while (filled < size) {
      this.skipEmpty();
      if (this.part >= this.parts.length) break;
      const take = Math.min(size - filled, this.parts[this.part].length - this.offset);
      out.set(this.parts[this.part].subarray(this.offset, this.offset + take), filled);
      this.offset += take;
      filled += take;
    }
    return out;
  }

  readChars(count: number, wide: boolean): string {
    let out = "";
    let left = count;
    let isWide = wide;
    let guard = 0;
    while (left > 0 && guard++ < count + 8) {
      this.skipEmpty();
      if (this.part >= this.parts.length) break;
      const available = this.parts[this.part].length - this.offset;
      const width = isWide ? 2 : 1;
      const can = Math.floor(available / width);
      if (can <= 0) {
        this.part += 1;
        this.offset = 0;
        if (this.part < this.parts.length && this.parts[this.part].length) {
          isWide = (this.parts[this.part][0] & 1) === 1;
          this.offset = 1;
        }
        continue;
      }
      const take = Math.min(left, can);
      const raw = this.parts[this.part].subarray(this.offset, this.offset + take * width);
      this.offset += take * width;
      out += isWide ? utf16(raw) : latin1(raw);
      left -= take;
    }
    return out;
  }
}

function readUnicode(reader: BiffReader, byteLengthForCount: 1 | 2): string {
  const countBytes = reader.read(byteLengthForCount);
  const count = byteLengthForCount === 1 ? countBytes[0] : u16(countBytes, 0);
  const flags = reader.read(1)[0] || 0;
  const rich = flags & 0x08 ? u16(reader.read(2), 0) : 0;
  const ext = flags & 0x04 ? u32(reader.read(4), 0) : 0;
  const text = reader.readChars(count, (flags & 1) === 1);
  if (rich) reader.read(rich * 4);
  if (ext) reader.read(ext);
  return text;
}

function rkNumber(value: number): number {
  let number: number;
  if (value & 2) number = value >> 2;
  else {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setUint32(4, value & 0xfffffffc, true);
    number = new DataView(buf).getFloat64(0, true);
  }
  if (value & 1) number /= 100;
  return number;
}

interface BiffRecord {
  type: number;
  data: Uint8Array;
}

function recordsOf(stream: Uint8Array): BiffRecord[] {
  const records: BiffRecord[] = [];
  let offset = 0;
  while (offset + 4 <= stream.length) {
    const type = u16(stream, offset);
    const length = u16(stream, offset + 2);
    const data = stream.subarray(offset + 4, offset + 4 + length);
    records.push({ type, data });
    offset += 4 + length;
    if (length < 0) break;
  }
  return records;
}

function sstStrings(records: BiffRecord[], start: number): string[] {
  const parts = [records[start].data];
  for (let i = start + 1; i < records.length && records[i].type === 0x003c; i++) parts.push(records[i].data);
  const reader = new BiffReader(parts);
  reader.read(8);
  const strings: string[] = [];
  try {
    const unique = u32(parts[0], 4);
    while (strings.length < unique && strings.length < 100000) strings.push(readUnicode(reader, 2));
  } catch {
    return strings;
  }
  return strings;
}

export function parseBiffWorkbook(stream: Uint8Array): string {
  const records = recordsOf(stream);
  const sheetNames: string[] = [];
  let strings: string[] = [];
  const sheets: string[][] = [];
  let sheetIndex = -1;

  const ensureSheet = () => {
    if (sheetIndex < 0) {
      sheetIndex = 0;
      sheets[0] = sheets[0] || [];
    }
  };
  const put = (row: number, col: number, value: string) => {
    ensureSheet();
    const text = value.trim();
    if (!text) return;
    const bucket = sheets[sheetIndex] || (sheets[sheetIndex] = []);
    bucket.push(`${row}:${col}:${text}`);
  };

  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record.type === 0x0085 && record.data.length >= 8) {
      const reader = new BiffReader([record.data.subarray(7)]);
      try {
        sheetNames.push(readUnicode(reader, 1).trim() || `Sheet${sheetNames.length + 1}`);
      } catch {
        sheetNames.push(`Sheet${sheetNames.length + 1}`);
      }
    } else if (record.type === 0x00fc) {
      strings = sstStrings(records, i);
    } else if (record.type === 0x0809 && record.data.length >= 4 && u16(record.data, 2) === 0x0010) {
      sheetIndex += 1;
      sheets[sheetIndex] = sheets[sheetIndex] || [];
    } else if (record.type === 0x00fd && record.data.length >= 10) {
      put(u16(record.data, 0), u16(record.data, 2), strings[u32(record.data, 6)] || "");
    } else if (record.type === 0x0204 && record.data.length >= 8) {
      try {
        put(u16(record.data, 0), u16(record.data, 2), readUnicode(new BiffReader([record.data.subarray(6)]), 2));
      } catch { /* 跳过损坏的文本单元格 */ }
    } else if (record.type === 0x0203 && record.data.length >= 14) {
      put(u16(record.data, 0), u16(record.data, 2), String(f64(record.data, 6)));
    } else if (record.type === 0x027e && record.data.length >= 10) {
      put(u16(record.data, 0), u16(record.data, 2), String(rkNumber(i32(record.data, 6))));
    } else if (record.type === 0x00bd && record.data.length >= 6) {
      const row = u16(record.data, 0);
      let col = u16(record.data, 2);
      let offset = 4;
      while (offset + 6 <= record.data.length - 2) {
        put(row, col, String(rkNumber(i32(record.data, offset + 2))));
        col += 1;
        offset += 6;
      }
    }
  }

  const blocks: string[] = [];
  sheets.forEach((cells, index) => {
    blocks.push(`## ${sheetNames[index] || `Sheet${index + 1}`}`);
    const byRow = new Map<number, { col: number; value: string }[]>();
    for (const item of cells) {
      const [rowText, colText, ...rest] = item.split(":");
      const row = Number(rowText);
      const list = byRow.get(row) || [];
      list.push({ col: Number(colText), value: rest.join(":") });
      byRow.set(row, list);
    }
    for (const row of [...byRow.keys()].sort((a, b) => a - b)) {
      const values = (byRow.get(row) || []).sort((a, b) => a.col - b.col).map((cell) => cell.value).filter(Boolean);
      if (values.length) blocks.push(values.join(" | "));
    }
    blocks.push("");
  });
  return blocks.join("\n").trim();
}

function readSectorChain(buf: Uint8Array, start: number, fat: Int32Array, sectorSize: number, length: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let sector = start;
  const seen = new Set<number>();
  while (sector >= 0 && sector < 0xfffffff0 && !seen.has(sector) && parts.length < 100000) {
    seen.add(sector);
    const offset = (sector + 1) * sectorSize;
    parts.push(buf.subarray(offset, Math.min(buf.length, offset + sectorSize)));
    sector = fat[sector];
  }
  return concat(parts).subarray(0, length);
}

function buildFat(buf: Uint8Array, sectorSize: number): Int32Array {
  const difat: number[] = [];
  for (let i = 0; i < 109; i++) {
    const sector = i32(buf, 0x4c + i * 4);
    if (sector >= 0) difat.push(sector);
  }
  let difatSector = i32(buf, 0x44);
  let guard = 0;
  while (difatSector >= 0 && difatSector < 0xfffffff0 && guard++ < 10000) {
    const offset = (difatSector + 1) * sectorSize;
    for (let i = 0; i < sectorSize - 4; i += 4) {
      const sector = i32(buf, offset + i);
      if (sector >= 0) difat.push(sector);
    }
    difatSector = i32(buf, offset + sectorSize - 4);
  }
  const values: number[] = [];
  for (const sector of difat) {
    const offset = (sector + 1) * sectorSize;
    for (let i = 0; i < sectorSize; i += 4) values.push(i32(buf, offset + i));
  }
  return Int32Array.from(values);
}

function directoryEntries(dir: Uint8Array): { name: string; type: number; start: number; size: number }[] {
  const entries = [];
  for (let offset = 0; offset + 128 <= dir.length; offset += 128) {
    const nameBytes = u16(dir, offset + 64);
    const chars = Math.max(0, Math.floor(nameBytes / 2) - 1);
    entries.push({
      name: utf16(dir.subarray(offset, offset + chars * 2)),
      type: dir[offset + 66],
      start: u32(dir, offset + 116),
      size: u32(dir, offset + 120),
    });
  }
  return entries;
}

function parseCfb(data: Uint8Array): string {
  if (u32(data, 0) !== 0xe011cfd0) throw new Error("不是 Excel 97-2003 文件");
  const sectorSize = 1 << u16(data, 0x1e);
  const miniSize = 1 << u16(data, 0x20);
  const fat = buildFat(data, sectorSize);
  const dir = readSectorChain(data, i32(data, 0x30), fat, sectorSize, 1024 * 1024);
  const entries = directoryEntries(dir);
  const root = entries[0];
  const miniFat = readSectorChain(data, i32(data, 0x3c), fat, sectorSize, u32(data, 0x40) * sectorSize);
  const miniFatValues = new Int32Array(Math.floor(miniFat.length / 4));
  for (let i = 0; i < miniFatValues.length; i++) miniFatValues[i] = i32(miniFat, i * 4);
  const miniStream = root ? readSectorChain(data, root.start, fat, sectorSize, root.size) : new Uint8Array();
  const cutoff = u32(data, 0x38) || 4096;
  const workbook = entries.find((entry) => entry.type === 2 && (entry.name === "Workbook" || entry.name === "Book"));
  if (!workbook) throw new Error("工作簿中没有数据");
  const stream = workbook.size < cutoff
    ? readMiniChain(miniStream, workbook.start, miniFatValues, miniSize, workbook.size)
    : readSectorChain(data, workbook.start, fat, sectorSize, workbook.size);
  return parseBiffWorkbook(stream);
}

function readMiniChain(stream: Uint8Array, start: number, fat: Int32Array, size: number, length: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let sector = start;
  const seen = new Set<number>();
  while (sector >= 0 && sector < 0xfffffff0 && !seen.has(sector) && parts.length < 100000) {
    seen.add(sector);
    parts.push(stream.subarray(sector * size, sector * size + size));
    sector = fat[sector] ?? -2;
  }
  return concat(parts).subarray(0, length);
}

export function parseSpreadsheet(filename: string, data: Uint8Array): string {
  if (data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b) return parseXlsx(data);
  if (data.length >= 8 && data[0] === 0xd0 && data[1] === 0xcf) return parseCfb(data);
  const lower = filename.toLowerCase();
  if (lower.endsWith(".xlsx")) return parseXlsx(data);
  if (lower.endsWith(".xls")) return parseCfb(data);
  throw new Error("无法识别的表格文件");
}
