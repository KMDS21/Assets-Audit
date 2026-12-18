/* In-memory XLSX and CSV generation shared by exports and reports. */
import ExcelJS from "exceljs";

export type Column = {
  key: string;
  header: string;
  width?: number;
};

export type Sheet = {
  name: string;
  columns: Column[];
  rows: Array<Record<string, unknown>>;
};

function cellValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export async function buildXlsx(sheets: Sheet[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "AssetFlow";
  workbook.created = new Date();
  for (const sheet of sheets) {
    const ws = workbook.addWorksheet(sheet.name, {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    ws.columns = sheet.columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.width ?? Math.min(Math.max(c.header.length + 4, 14), 42),
    }));
    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
    headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } };
    headerRow.alignment = { vertical: "middle" };
    headerRow.height = 20;
    for (const row of sheet.rows) {
      const values: Record<string, unknown> = {};
      for (const col of sheet.columns) values[col.key] = cellValue(row[col.key]);
      ws.addRow(values);
    }
    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: Math.max(sheet.columns.length, 1) },
    };
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

export function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = value instanceof Date ? value.toISOString() : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsv(columns: Column[], rows: Array<Record<string, unknown>>, opts: { bom?: boolean } = {}): string {
  const lines: string[] = [];
  lines.push(columns.map((c) => csvEscape(c.header)).join(","));
  for (const row of rows) {
    lines.push(columns.map((c) => csvEscape(row[c.key])).join(","));
  }
  const body = lines.join("\r\n") + "\r\n";
  return opts.bom === false ? body : "\uFEFF" + body;
}

export function attachmentHeaders(filename: string, contentType: string) {
  return {
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
    "Cache-Control": "no-store",
  };
}
