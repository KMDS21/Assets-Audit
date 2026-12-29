/* In-memory PDF labels, movement passes and QR PNG generation. */
import PDFDocument from "pdfkit";
import QRCode from "qrcode";

const MM = 72 / 25.4;

function toBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}

export async function generateQrPng(text: string, size = 480, margin = 2): Promise<Buffer> {
  return QRCode.toBuffer(text, {
    type: "png",
    errorCorrectionLevel: "M",
    margin,
    width: size,
  });
}

export type LabelInput = {
  assetNumber: string;
  assetName?: string | null;
  companyName: string;
  categoryName?: string | null;
  typeName?: string | null;
  brand?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  qrUrl: string;
  locationName?: string | null;
  locationCode?: string | null;
  holderName?: string | null;
  holderEmployeeNo?: string | null;
  holderDepartment?: string | null;
};

/** Compact 60 x 35 mm asset sticker label with QR and structured asset details. */
export async function generateLabelsPdf(labels: LabelInput[]): Promise<Buffer> {
  if (!labels.length) throw new Error("At least one label is required.");
  const width = 60 * MM;
  const height = 35 * MM;
  const doc = new PDFDocument({ size: [width, height], margin: 0, autoFirstPage: true });

  for (let i = 0; i < labels.length; i++) {
    if (i > 0) doc.addPage({ size: [width, height], margin: 0 });
    const label = labels[i];

    // Outer rounded card border
    doc
      .lineWidth(0.55)
      .strokeColor("#cbd5e1")
      .roundedRect(1.2 * MM, 1.2 * MM, width - 2.4 * MM, height - 2.4 * MM, 1.6 * MM)
      .stroke();

    // Header: asset number (left) + company name (right)
    const headerY = 2.5 * MM;
    const companyColW = 19 * MM;
    const assetNumW = width - 5.2 * MM - companyColW;
    doc
      .fillColor("#0b1f3a")
      .font("Helvetica-Bold")
      .fontSize(8.2)
      .text(label.assetNumber, 2.6 * MM, headerY, {
        width: assetNumW,
        ellipsis: true,
        lineBreak: false,
      });
    doc
      .fillColor("#475569")
      .font("Helvetica-Bold")
      .fontSize(5.2)
      .text(label.companyName, width - 2.6 * MM - companyColW, headerY + 1.0 * MM, {
        width: companyColW,
        align: "right",
        ellipsis: true,
        lineBreak: false,
      });

    // Header divider
    const headerDividerY = 7.4 * MM;
    doc
      .lineWidth(0.45)
      .strokeColor("#cbd5e1")
      .moveTo(2.2 * MM, headerDividerY)
      .lineTo(width - 2.2 * MM, headerDividerY)
      .stroke();

    // Left column: scannable QR code + caption
    const qrSize = 20.5 * MM;
    const qrX = 2.5 * MM;
    const qrY = 9.0 * MM;
    const qrBuffer = await generateQrPng(label.qrUrl, 400, 1);
    doc.image(qrBuffer, qrX, qrY, { width: qrSize, height: qrSize });
    doc
      .fillColor("#64748b")
      .font("Helvetica")
      .fontSize(4.6)
      .text("Scan for details", qrX, qrY + qrSize + 1.1 * MM, {
        width: qrSize,
        align: "center",
        lineBreak: false,
      });

    // Vertical divider between QR and details
    const dividerX = 24.3 * MM;
    doc
      .lineWidth(0.35)
      .strokeColor("#e2e8f0")
      .moveTo(dividerX, 8.6 * MM)
      .lineTo(dividerX, height - 2.4 * MM)
      .stroke();

    // Right column: asset name, category/type subtitle, and aligned detail rows
    const textX = 25.5 * MM;
    const textW = width - textX - 2.4 * MM;

    const titleText = (label.assetName || label.typeName || "Asset").trim();
    doc
      .fillColor("#0b1f3a")
      .font("Helvetica-Bold")
      .fontSize(6.5)
      .text(titleText, textX, 8.8 * MM, {
        width: textW,
        ellipsis: true,
        lineBreak: false,
      });

    const subtitle = [label.categoryName, label.typeName].filter(Boolean).join(" / ");
    doc
      .fillColor("#475569")
      .font("Helvetica")
      .fontSize(5.0)
      .text(subtitle || "—", textX, 12.0 * MM, {
        width: textW,
        ellipsis: true,
        lineBreak: false,
      });

    const brandModel = [label.brand, label.model].filter(Boolean).join(" ");
    const locationText =
      label.locationName && label.locationCode && label.locationName !== label.locationCode
        ? `${label.locationName} (${label.locationCode})`
        : label.locationName || label.locationCode || "—";
    const empDept = [label.holderEmployeeNo, label.holderDepartment].filter(Boolean).join(" / ");

    const rows: Array<[string, string]> = [
      ["Model", brandModel || "—"],
      ["Serial", label.serialNumber || "—"],
      ["Location", locationText],
      ["Holder", label.holderName || "Unassigned"],
      ["Emp ID", empDept || "—"],
    ];

    const labelColW = 10.6 * MM;
    const valueX = textX + labelColW + 0.8 * MM;
    const valueW = textW - labelColW - 0.8 * MM;
    let rowY = 15.5 * MM;
    const rowStep = 3.35 * MM;

    for (const [k, v] of rows) {
      doc
        .fillColor("#64748b")
        .font("Helvetica-Bold")
        .fontSize(4.9)
        .text(`${k}:`, textX, rowY, {
          width: labelColW,
          lineBreak: false,
        });
      doc
        .fillColor("#0f172a")
        .font("Helvetica")
        .fontSize(4.9)
        .text(v, valueX, rowY, {
          width: valueW,
          ellipsis: true,
          lineBreak: false,
        });
      rowY += rowStep;
    }
  }
  return toBuffer(doc);
}

export type PassInput = {
  movementId: string;
  assetNumber: string;
  assetName: string;
  companyName: string;
  type: string;
  fromLocation: string | null;
  toLocation: string | null;
  fromHolder: string | null;
  toHolder: string | null;
  reason: string | null;
  occurredAt: string;
  performedBy: string | null;
  qrUrl: string;
};

/** Simple A5 movement pass (ledger record; read-only). */
export async function generateMovementPassPdf(pass: PassInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A5", margin: 36 });
  const qr = await generateQrPng(pass.qrUrl, 360);
  doc.font("Helvetica-Bold").fontSize(18).fillColor("#0b1f3a").text("Asset movement pass", { align: "left" });
  doc.moveDown(0.25);
  doc.font("Helvetica").fontSize(9).fillColor("#4b5f78").text(`${pass.companyName} · Ledger record ${pass.movementId}`);
  doc.moveDown(1);
  doc.image(qr, doc.page.width - 36 - 100, 36, { width: 100, height: 100 });
  const rows: Array<[string, string]> = [
    ["Asset", `${pass.assetNumber} — ${pass.assetName}`],
    ["Movement", pass.type],
    ["From location", pass.fromLocation || "—"],
    ["To location", pass.toLocation || "—"],
    ["From holder", pass.fromHolder || "—"],
    ["To holder", pass.toHolder || "—"],
    ["Occurred at", pass.occurredAt],
    ["Recorded by", pass.performedBy || "—"],
    ["Reason / note", pass.reason || "—"],
  ];
  let y = 155;
  for (const [label, value] of rows) {
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#1f3a5f").text(label, 36, y, { width: 110 });
    doc.font("Helvetica").fontSize(9).fillColor("#0b1f3a").text(value, 150, y, { width: doc.page.width - 186 });
    y += 22;
  }
  doc.fontSize(7).fillColor("#6b7f95").text("Read-only ledger record generated by the asset platform.", 36, doc.page.height - 48);
  return toBuffer(doc);
}

export type HoldersPdfColumn = { key: string; header: string; width: number };

/** Portrait holder directory table for the current filter set. */
export async function generateHoldersPdf(args: {
  companyName: string;
  generatedAt: string;
  rows: Array<Record<string, unknown>>;
}): Promise<Buffer> {
  const columns: HoldersPdfColumn[] = [
    { key: "name", header: "Name", width: 180 },
    { key: "employeeNo", header: "Employee no", width: 100 },
    { key: "department", header: "Department", width: 160 },
    { key: "status", header: "Status", width: 70 },
  ];
  const doc = new PDFDocument({ size: "A4", layout: "portrait", margin: 28, bufferPages: true });
  const left = 28;
  const tableWidth = columns.reduce((sum, col) => sum + col.width, 0);
  const rowHeight = 17;
  const top = 28;

  const drawHeader = (y: number) => {
    doc.save();
    doc.rect(left, y, tableWidth, rowHeight).fill("#0b1f3a");
    let x = left;
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff");
    for (const col of columns) {
      doc.text(col.header, x + 4, y + 5, { width: col.width - 8, lineBreak: false, ellipsis: true });
      x += col.width;
    }
    doc.restore();
    return y + rowHeight;
  };

  doc.font("Helvetica-Bold").fontSize(16).fillColor("#0b1f3a").text("Holder directory", left, top);
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor("#4b5f78")
    .text(
      `${args.companyName} | Generated ${args.generatedAt} | ${args.rows.length} holder${args.rows.length === 1 ? "" : "s"}`,
      left,
      top + 22,
      { width: tableWidth, lineBreak: false, ellipsis: true },
    );

  let y = drawHeader(top + 44);
  if (!args.rows.length) {
    doc.font("Helvetica").fontSize(9).fillColor("#4b5f78").text("No holders match the current filters.", left + 4, y + 10);
  }
  const bottomLimit = doc.page.height - 44;
  args.rows.forEach((row, index) => {
    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      y = drawHeader(top);
    }
    if (index % 2 === 1) {
      doc.save();
      doc.rect(left, y, tableWidth, rowHeight).fill("#f2f5f9");
      doc.restore();
    }
    let x = left;
    doc.font("Helvetica").fontSize(7.5).fillColor("#0b1f3a");
    for (const col of columns) {
      const value = row[col.key];
      doc.text(value === null || value === undefined ? "" : String(value), x + 4, y + 5, {
        width: col.width - 8,
        lineBreak: false,
        ellipsis: true,
      });
      x += col.width;
    }
    y += rowHeight;
  });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc
      .font("Helvetica")
      .fontSize(7)
      .fillColor("#6b7f95")
      .text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 30, {
        width: tableWidth,
        align: "right",
        lineBreak: false,
      });
  }
  return toBuffer(doc);
}

/** Portrait company people directory table. */
export async function generatePeoplePdf(args: {
  companyName: string;
  generatedAt: string;
  rows: Array<Record<string, unknown>>;
}): Promise<Buffer> {
  const columns: HoldersPdfColumn[] = [
    { key: "name", header: "Name", width: 112 },
    { key: "username", header: "Username", width: 86 },
    { key: "email", header: "Email", width: 122 },
    { key: "role", header: "Role", width: 76 },
    { key: "status", header: "Status", width: 48 },
    { key: "locationScope", header: "Location scope", width: 66 },
  ];
  const doc = new PDFDocument({ size: "A4", layout: "portrait", margin: 28, bufferPages: true });
  const left = 28;
  const tableWidth = columns.reduce((sum, col) => sum + col.width, 0);
  const rowHeight = 17;
  const top = 28;

  const drawHeader = (y: number) => {
    doc.save();
    doc.rect(left, y, tableWidth, rowHeight).fill("#0b1f3a");
    let x = left;
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff");
    for (const col of columns) {
      doc.text(col.header, x + 4, y + 5, { width: col.width - 8, lineBreak: false, ellipsis: true });
      x += col.width;
    }
    doc.restore();
    return y + rowHeight;
  };

  doc.font("Helvetica-Bold").fontSize(16).fillColor("#0b1f3a").text("People", left, top);
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor("#4b5f78")
    .text(
      `${args.companyName} | Generated ${args.generatedAt} | ${args.rows.length} account${args.rows.length === 1 ? "" : "s"}`,
      left,
      top + 22,
      { width: tableWidth, lineBreak: false, ellipsis: true },
    );

  let y = drawHeader(top + 44);
  if (!args.rows.length) {
    doc.font("Helvetica").fontSize(9).fillColor("#4b5f78").text("No accounts yet.", left + 4, y + 10);
  }
  const bottomLimit = doc.page.height - 44;
  args.rows.forEach((row, index) => {
    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      y = drawHeader(top);
    }
    if (index % 2 === 1) {
      doc.save();
      doc.rect(left, y, tableWidth, rowHeight).fill("#f2f5f9");
      doc.restore();
    }
    let x = left;
    doc.font("Helvetica").fontSize(7.5).fillColor("#0b1f3a");
    for (const col of columns) {
      const value = row[col.key];
      doc.text(value === null || value === undefined ? "" : String(value), x + 4, y + 5, {
        width: col.width - 8,
        lineBreak: false,
        ellipsis: true,
      });
      x += col.width;
    }
    y += rowHeight;
  });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc
      .font("Helvetica")
      .fontSize(7)
      .fillColor("#6b7f95")
      .text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 30, {
        width: tableWidth,
        align: "right",
        lineBreak: false,
      });
  }
  return toBuffer(doc);
}

export type SummaryReportPdfInput = {
  companyName: string;
  companyCode: string;
  generatedAt: string;
  summary: {
    totals: { assets: number; holders: number; users: number; locations: number };
    limits: {
      maxAssets: number;
      maxUsers: number;
      maxLocations: number;
      usage: { assets: number; users: number; locations: number };
    };
    warranty: { warnDays: number; expiringSoon: number; expired: number };
    byStatus: Record<string, number>;
    byCondition: Record<string, number>;
    byWarrantyState: Record<string, number>;
    byLocation: Array<{ code: string; name: string; assetCount: number; isActive?: boolean }>;
    byCategory: Array<{ code: string; name: string; assetCount: number }>;
  };
};

function humanizeReportKey(value: string): string {
  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Portrait company summary report: KPIs, breakdowns, locations and categories. */
export async function generateSummaryReportPdf(args: SummaryReportPdfInput): Promise<Buffer> {
  const { summary } = args;
  const doc = new PDFDocument({ size: "A4", layout: "portrait", margin: 36, bufferPages: true });
  const left = 36;
  const tableWidth = doc.page.width - left * 2;
  const rowHeight = 17;
  const bottomLimit = doc.page.height - 48;
  let y = 36;

  doc.font("Helvetica-Bold").fontSize(16).fillColor("#0b1f3a").text("Company report", left, y);
  y += 22;
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor("#4b5f78")
    .text(
      `${args.companyName} (${args.companyCode}) | Generated ${args.generatedAt} | ${summary.totals.assets} asset${summary.totals.assets === 1 ? "" : "s"}`,
      left,
      y,
      { width: tableWidth, lineBreak: false, ellipsis: true },
    );
  y += 26;

  const drawSection = (
    title: string,
    columns: Array<{ key: string; header: string; width: number }>,
    rows: Array<Record<string, unknown>>,
  ) => {
    const scale = tableWidth / columns.reduce((sum, col) => sum + col.width, 0);
    const scaled = columns.map((col) => ({ ...col, width: col.width * scale }));
    const drawHeader = (atY: number) => {
      doc.save();
      doc.rect(left, atY, tableWidth, rowHeight).fill("#0b1f3a");
      let x = left;
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff");
      for (const col of scaled) {
        doc.text(col.header, x + 4, atY + 5, { width: col.width - 8, lineBreak: false, ellipsis: true });
        x += col.width;
      }
      doc.restore();
      return atY + rowHeight;
    };
    if (y + 20 + rowHeight * 2 > bottomLimit) {
      doc.addPage();
      y = 36;
    }
    doc.font("Helvetica-Bold").fontSize(10.5).fillColor("#0b1f3a").text(title, left, y);
    y += 17;
    y = drawHeader(y);
    if (!rows.length) {
      doc.font("Helvetica").fontSize(8.5).fillColor("#4b5f78").text("No data.", left + 4, y + 5);
      y += rowHeight;
      y += 14;
      return;
    }
    rows.forEach((row, index) => {
      if (y + rowHeight > bottomLimit) {
        doc.addPage();
        y = drawHeader(36);
      }
      if (index % 2 === 1) {
        doc.save();
        doc.rect(left, y, tableWidth, rowHeight).fill("#f2f5f9");
        doc.restore();
      }
      let x = left;
      doc.font("Helvetica").fontSize(7.5).fillColor("#0b1f3a");
      for (const col of scaled) {
        const value = row[col.key];
        doc.text(value === null || value === undefined ? "" : String(value), x + 4, y + 5, {
          width: col.width - 8,
          lineBreak: false,
          ellipsis: true,
        });
        x += col.width;
      }
      y += rowHeight;
    });
    y += 14;
  };

  drawSection(
    "Overview",
    [
      { key: "metric", header: "Metric", width: 260 },
      { key: "value", header: "Value", width: 263 },
    ],
    [
      { metric: "Company", value: `${args.companyName} (${args.companyCode})` },
      { metric: "Generated at", value: args.generatedAt },
      { metric: "Total assets", value: summary.totals.assets },
      { metric: "Holders", value: summary.totals.holders },
      { metric: "Accounts", value: `${summary.limits.usage.users} / ${summary.limits.maxUsers}` },
      { metric: "Assets limit", value: `${summary.limits.usage.assets} / ${summary.limits.maxAssets}` },
      { metric: "Locations limit", value: `${summary.limits.usage.locations} / ${summary.limits.maxLocations}` },
      { metric: "Expiring soon", value: summary.warranty.expiringSoon },
      { metric: "Expired", value: summary.warranty.expired },
      { metric: "Warranty warning window (days)", value: summary.warranty.warnDays },
    ],
  );

  const breakdown = (header: string, map: Record<string, number>) =>
    Object.entries(map).map(([name, count]) => ({ name: humanizeReportKey(name), count }));

  drawSection(
    "Assets by status",
    [
      { key: "name", header: "Status", width: 260 },
      { key: "count", header: "Assets", width: 263 },
    ],
    breakdown("Status", summary.byStatus),
  );
  drawSection(
    "Assets by condition",
    [
      { key: "name", header: "Condition", width: 260 },
      { key: "count", header: "Assets", width: 263 },
    ],
    breakdown("Condition", summary.byCondition),
  );
  drawSection(
    "Assets by warranty state",
    [
      { key: "name", header: "Warranty state", width: 260 },
      { key: "count", header: "Assets", width: 263 },
    ],
    breakdown("Warranty state", summary.byWarrantyState),
  );
  drawSection(
    "By location",
    [
      { key: "code", header: "Code", width: 90 },
      { key: "name", header: "Location", width: 273 },
      { key: "assetCount", header: "Assets", width: 160 },
    ],
    summary.byLocation.map((l) => ({
      code: l.code,
      name: l.isActive === false ? `${l.name} (Inactive)` : l.name,
      assetCount: l.assetCount,
    })),
  );
  drawSection(
    "By category",
    [
      { key: "code", header: "Code", width: 90 },
      { key: "name", header: "Category", width: 273 },
      { key: "assetCount", header: "Assets", width: 160 },
    ],
    summary.byCategory,
  );

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc
      .font("Helvetica")
      .fontSize(7)
      .fillColor("#6b7f95")
      .text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 30, {
        width: tableWidth,
        align: "right",
        lineBreak: false,
      });
  }
  return toBuffer(doc);
}

export type LocationsReportPdfRow = {
  code: string;
  name: string;
  isActive?: boolean;
  assetCount: number;
};

/** Portrait assets-by-location breakdown report. */
export async function generateLocationsReportPdf(args: {
  companyName: string;
  companyCode: string;
  generatedAt: string;
  rows: LocationsReportPdfRow[];
}): Promise<Buffer> {
  const columns = [
    { key: "code", header: "Code", width: 90 },
    { key: "name", header: "Location", width: 273 },
    { key: "status", header: "Status", width: 80 },
    { key: "assetCount", header: "Assets", width: 80 },
  ];
  const doc = new PDFDocument({ size: "A4", layout: "portrait", margin: 36, bufferPages: true });
  const left = 36;
  const tableWidth = doc.page.width - left * 2;
  const rowHeight = 17;
  const top = 36;
  const totalAssets = args.rows.reduce((sum, row) => sum + row.assetCount, 0);

  const drawHeader = (y: number) => {
    doc.save();
    doc.rect(left, y, tableWidth, rowHeight).fill("#0b1f3a");
    let x = left;
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff");
    for (const col of columns) {
      doc.text(col.header, x + 4, y + 5, { width: col.width - 8, lineBreak: false, ellipsis: true });
      x += col.width;
    }
    doc.restore();
    return y + rowHeight;
  };

  doc.font("Helvetica-Bold").fontSize(16).fillColor("#0b1f3a").text("Assets by location", left, top);
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor("#4b5f78")
    .text(
      `${args.companyName} (${args.companyCode}) | Generated ${args.generatedAt} | ${args.rows.length} location${args.rows.length === 1 ? "" : "s"} | ${totalAssets} asset${totalAssets === 1 ? "" : "s"}`,
      left,
      top + 22,
      { width: tableWidth, lineBreak: false, ellipsis: true },
    );

  let y = drawHeader(top + 44);
  if (!args.rows.length) {
    doc.font("Helvetica").fontSize(9).fillColor("#4b5f78").text("No locations found.", left + 4, y + 10);
  }
  const bottomLimit = doc.page.height - 44;
  args.rows.forEach((row, index) => {
    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      y = drawHeader(top);
    }
    if (index % 2 === 1) {
      doc.save();
      doc.rect(left, y, tableWidth, rowHeight).fill("#f2f5f9");
      doc.restore();
    }
    const values: Record<string, unknown> = {
      code: row.code,
      name: row.name,
      status: row.isActive === false ? "Inactive" : "Active",
      assetCount: row.assetCount,
    };
    let x = left;
    for (const col of columns) {
      const value = values[col.key];
      doc
        .font(col.key === "assetNumber" ? "Helvetica-Bold" : "Helvetica")
        .fontSize(7.5)
        .fillColor("#0b1f3a")
        .text(value === null || value === undefined ? "" : String(value), x + 4, y + 5, {
          width: col.width - 8,
          lineBreak: false,
          ellipsis: true,
        });
      x += col.width;
    }
    y += rowHeight;
  });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc
      .font("Helvetica")
      .fontSize(7)
      .fillColor("#6b7f95")
      .text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 30, {
        width: tableWidth,
        align: "right",
        lineBreak: false,
      });
  }
  return toBuffer(doc);
}

export type WarrantyReportPdfRow = {
  assetNumber: string;
  name: string;
  type?: { name?: string | null } | null;
  location?: { name?: string | null } | null;
  holder?: { name?: string | null } | null;
  status: string;
  condition: string;
  warrantyEnd: string | null;
  warrantyState: string;
};

/** Landscape warranty watch table for the current filter set. */
export async function generateWarrantyReportPdf(args: {
  companyName: string;
  companyCode: string;
  generatedAt: string;
  warnDays: number;
  filterLabel: string;
  rows: WarrantyReportPdfRow[];
}): Promise<Buffer> {
  const columns: HoldersPdfColumn[] = [
    { key: "assetNumber", header: "Asset ID", width: 115 },
    { key: "name", header: "Name", width: 122 },
    { key: "type", header: "Type", width: 82 },
    { key: "location", header: "Location", width: 92 },
    { key: "holder", header: "Holder", width: 90 },
    { key: "status", header: "Status", width: 62 },
    { key: "condition", header: "Condition", width: 62 },
    { key: "warrantyEnd", header: "Warranty ends", width: 70 },
    { key: "state", header: "Warranty state", width: 70 },
  ];
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 28, bufferPages: true });
  const left = 28;
  const tableWidth = columns.reduce((sum, col) => sum + col.width, 0);
  const rowHeight = 17;
  const top = 28;

  const drawHeader = (y: number) => {
    doc.save();
    doc.rect(left, y, tableWidth, rowHeight).fill("#0b1f3a");
    let x = left;
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff");
    for (const col of columns) {
      doc.text(col.header, x + 4, y + 5, { width: col.width - 8, lineBreak: false, ellipsis: true });
      x += col.width;
    }
    doc.restore();
    return y + rowHeight;
  };

  doc.font("Helvetica-Bold").fontSize(16).fillColor("#0b1f3a").text("Warranty watch", left, top);
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor("#4b5f78")
    .text(
      `${args.companyName} (${args.companyCode}) | Generated ${args.generatedAt} | ${args.rows.length} asset${args.rows.length === 1 ? "" : "s"} | ${args.warnDays} day warning window | ${args.filterLabel}`,
      left,
      top + 22,
      { width: tableWidth, lineBreak: false, ellipsis: true },
    );

  let y = drawHeader(top + 44);
  if (!args.rows.length) {
    doc.font("Helvetica").fontSize(9).fillColor("#4b5f78").text("No assets match this warranty filter.", left + 4, y + 10);
  }
  const bottomLimit = doc.page.height - 44;
  args.rows.forEach((row, index) => {
    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      y = drawHeader(top);
    }
    if (index % 2 === 1) {
      doc.save();
      doc.rect(left, y, tableWidth, rowHeight).fill("#f2f5f9");
      doc.restore();
    }
    const values: Record<string, unknown> = {
      assetNumber: row.assetNumber,
      name: row.name,
      type: row.type?.name || "",
      location: row.location?.name || "",
      holder: row.holder?.name || "",
      status: humanizeReportKey(row.status),
      condition: humanizeReportKey(row.condition),
      warrantyEnd: row.warrantyEnd || "-",
      state: humanizeReportKey(row.warrantyState),
    };
    let x = left;
    for (const col of columns) {
      const value = values[col.key];
      doc
        .font(col.key === "assetNumber" ? "Helvetica-Bold" : "Helvetica")
        .fontSize(7.5)
        .fillColor("#0b1f3a")
        .text(value === null || value === undefined ? "" : String(value), x + 4, y + 5, {
          width: col.width - 8,
          lineBreak: false,
          ellipsis: true,
        });
      x += col.width;
    }
    y += rowHeight;
  });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc
      .font("Helvetica")
      .fontSize(7)
      .fillColor("#6b7f95")
      .text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 30, {
        width: tableWidth,
        align: "right",
        lineBreak: false,
      });
  }
  return toBuffer(doc);
}

export type AssetsPdfColumn = { key: string; header: string; width: number };

/** Landscape asset register table for the current filter set. */
export async function generateAssetsPdf(args: {
  companyName: string;
  generatedAt: string;
  rows: Array<Record<string, unknown>>;
  extraColumns?: AssetsPdfColumn[];
}): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 22, bufferPages: true });
  const left = 22;
  const top = 24;
  const availableWidth = doc.page.width - left * 2;
  const cellPadX = 4;
  const cellPadY = 4;
  const extraCount = args.extraColumns?.length ?? 0;
  const bodyFontSize = extraCount >= 4 ? 6.8 : 7.5;
  const idFontSize = extraCount >= 4 ? 7.2 : 7.8;

  // Measure the longest Asset ID so the primary ID column never truncates.
  doc.font("Helvetica-Bold").fontSize(idFontSize);
  let maxIdWidth = doc.widthOfString("Asset ID");
  for (const row of args.rows) {
    const text = row.assetNumber === null || row.assetNumber === undefined ? "" : String(row.assetNumber);
    if (!text) continue;
    const w = doc.widthOfString(text);
    if (w > maxIdWidth) maxIdWidth = w;
  }
  const assetIdWidth = Math.min(Math.max(Math.ceil(maxIdWidth) + cellPadX * 2 + 6, 110), 165);

  const otherColumns: AssetsPdfColumn[] = [
    { key: "name", header: "Name", width: 124 },
    { key: "category", header: "Category", width: 76 },
    { key: "type", header: "Type", width: 74 },
    { key: "location", header: "Location", width: 82 },
    { key: "statusLabel", header: "Status", width: 56 },
    { key: "conditionLabel", header: "Condition", width: 56 },
    { key: "holderName", header: "Holder", width: 96 },
    { key: "serialNumber", header: "Serial number", width: 88 },
    ...(args.extraColumns ?? []),
  ];

  // Keep Asset ID at its full measured width and scale only the remaining columns to fit.
  const remainingWidth = Math.max(availableWidth - assetIdWidth, 200);
  const rawOtherWidth = otherColumns.reduce((sum, col) => sum + col.width, 0);
  const otherScale = rawOtherWidth > 0 ? remainingWidth / rawOtherWidth : 1;
  const columns: AssetsPdfColumn[] = [
    { key: "assetNumber", header: "Asset ID", width: assetIdWidth },
    ...otherColumns.map((col) => ({
      ...col,
      width: col.width * otherScale,
    })),
  ];
  const tableWidth = columns.reduce((sum, col) => sum + col.width, 0);
  const headerHeight = 20;
  const minRowHeight = 19;

  const drawHeader = (y: number) => {
    doc.save();
    doc.rect(left, y, tableWidth, headerHeight).fill("#0b1f3a");
    let x = left;
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff");
    for (const col of columns) {
      doc.text(col.header, x + cellPadX, y + 6, {
        width: col.width - cellPadX * 2,
        lineBreak: false,
        ellipsis: true,
      });
      x += col.width;
    }
    doc.restore();
    return y + headerHeight;
  };

  doc.font("Helvetica-Bold").fontSize(16).fillColor("#0b1f3a").text("Asset register", left, top);
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor("#4b5f78")
    .text(
      `${args.companyName}  |  Generated ${args.generatedAt}  |  ${args.rows.length} asset${args.rows.length === 1 ? "" : "s"}`,
      left,
      top + 21,
      { width: tableWidth, lineBreak: false, ellipsis: true },
    );

  let y = drawHeader(top + 40);
  if (!args.rows.length) {
    doc.font("Helvetica").fontSize(9).fillColor("#4b5f78").text("No assets match the current filters.", left + 4, y + 10);
  }
  const bottomLimit = doc.page.height - 38;
  args.rows.forEach((row, index) => {
    // Compute dynamic row height so Asset ID and Name wrap cleanly instead of truncating.
    let contentHeight = minRowHeight - cellPadY * 2;
    for (const col of columns) {
      const raw = row[col.key];
      const text = raw === null || raw === undefined || String(raw).trim() === "" ? "—" : String(raw);
      const isId = col.key === "assetNumber";
      const wrap = isId || col.key === "name" || col.key === "serialNumber" || col.key === "holderName" || col.key === "location";
      if (!wrap) continue;
      doc.font(isId ? "Helvetica-Bold" : "Helvetica").fontSize(isId ? idFontSize : bodyFontSize);
      const h = doc.heightOfString(text, { width: Math.max(col.width - cellPadX * 2, 12) });
      if (h > contentHeight) contentHeight = h;
    }
    const rowHeight = Math.min(Math.max(Math.ceil(contentHeight) + cellPadY * 2, minRowHeight), 42);

    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      y = drawHeader(top);
    }

    if (index % 2 === 1) {
      doc.save();
      doc.rect(left, y, tableWidth, rowHeight).fill("#f8fafc");
      doc.restore();
    }

    let x = left;
    for (const col of columns) {
      const raw = row[col.key];
      const text = raw === null || raw === undefined || String(raw).trim() === "" ? "—" : String(raw);
      const isId = col.key === "assetNumber";
      const wrap = isId || col.key === "name" || col.key === "serialNumber" || col.key === "holderName" || col.key === "location";
      doc
        .font(isId ? "Helvetica-Bold" : "Helvetica")
        .fontSize(isId ? idFontSize : bodyFontSize)
        .fillColor(isId ? "#0b1f3a" : "#1e293b")
        .text(text, x + cellPadX, y + cellPadY, {
          width: Math.max(col.width - cellPadX * 2, 12),
          height: rowHeight - cellPadY * 2 + 1,
          lineBreak: wrap,
          ellipsis: true,
        });
      x += col.width;
    }

    // Subtle row separator line for clear scanning
    doc
      .save()
      .lineWidth(0.35)
      .strokeColor("#e2e8f0")
      .moveTo(left, y + rowHeight)
      .lineTo(left + tableWidth, y + rowHeight)
      .stroke()
      .restore();

    y += rowHeight;
  });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc
      .font("Helvetica")
      .fontSize(7)
      .fillColor("#6b7f95")
      .text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 26, {
        width: tableWidth,
        align: "right",
        lineBreak: false,
      });
  }
  return toBuffer(doc);
}

export type CompanyDetailsPdfInput = {
  company: {
    code: string;
    name: string;
    status: string;
    warrantyWarnDays: number;
    foundPageEnabled: boolean;
    maxUsers: number;
    maxAssets: number;
    maxLocations: number;
    createdAt: string;
    counts: { users: number; assets: number; locations: number; holders: number };
  };
  locations: Array<{ code: string; name: string; address: string | null; isActive: boolean }>;
  licenses: Array<{
    name: string;
    vendor: string | null;
    seats: number | null;
    startDate: string | null;
    endDate: string | null;
    status: string;
    daysLeft: number | null;
    notes: string | null;
  }>;
  generatedAt: string;
};

/** Portrait company details PDF: profile & limits, locations, and licenses. */
export async function generateCompanyDetailsPdf(args: CompanyDetailsPdfInput): Promise<Buffer> {
  const { company, locations, licenses } = args;
  const doc = new PDFDocument({ size: "A4", layout: "portrait", margin: 36, bufferPages: true });
  const left = 36;
  const tableWidth = doc.page.width - left * 2;
  const rowHeight = 17;
  const bottomLimit = doc.page.height - 48;
  let y = 36;

  doc.font("Helvetica-Bold").fontSize(16).fillColor("#0b1f3a").text(company.name, left, y);
  y += 22;
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor("#4b5f78")
    .text(
      `Company code: ${company.code}  |  Status: ${humanizeReportKey(company.status)}  |  Generated ${args.generatedAt}`,
      left,
      y,
      { width: tableWidth, lineBreak: false, ellipsis: true },
    );
  y += 24;

  const drawSection = (
    title: string,
    columns: Array<{ key: string; header: string; width: number }>,
    rows: Array<Record<string, unknown>>,
    emptyText: string,
  ) => {
    if (y + 52 > bottomLimit) {
      doc.addPage();
      y = 36;
    }
    doc.font("Helvetica-Bold").fontSize(11).fillColor("#0b1f3a").text(title, left, y);
    y += 16;

    const drawHeader = () => {
      doc.save();
      doc.rect(left, y, tableWidth, rowHeight).fill("#0b1f3a");
      let x = left;
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff");
      for (const col of columns) {
        doc.text(col.header, x + 4, y + 5, { width: col.width - 8, lineBreak: false, ellipsis: true });
        x += col.width;
      }
      doc.restore();
      y += rowHeight;
    };

    drawHeader();
    if (!rows.length) {
      doc.font("Helvetica").fontSize(8.5).fillColor("#4b5f78").text(emptyText, left + 4, y + 5);
      y += 22;
      return;
    }
    rows.forEach((row, index) => {
      if (y + rowHeight > bottomLimit) {
        doc.addPage();
        y = 36;
        drawHeader();
      }
      if (index % 2 === 1) {
        doc.save();
        doc.rect(left, y, tableWidth, rowHeight).fill("#f2f5f9");
        doc.restore();
      }
      let x = left;
      doc.font("Helvetica").fontSize(7.5).fillColor("#0b1f3a");
      for (const col of columns) {
        const value = row[col.key];
        doc.text(value === null || value === undefined ? "—" : String(value), x + 4, y + 5, {
          width: col.width - 8,
          lineBreak: false,
          ellipsis: true,
        });
        x += col.width;
      }
      y += rowHeight;
    });
    y += 16;
  };

  drawSection(
    "Company overview & plan usage",
    [
      { key: "field", header: "Detail", width: 180 },
      { key: "value", header: "Value", width: tableWidth - 180 },
    ],
    [
      { field: "Company name", value: company.name },
      { field: "Company code", value: company.code },
      { field: "Status", value: humanizeReportKey(company.status) },
      { field: "Accounts", value: `${company.counts.users} / ${company.maxUsers}` },
      { field: "Assets", value: `${company.counts.assets} / ${company.maxAssets}` },
      { field: "Locations", value: `${company.counts.locations} / ${company.maxLocations}` },
      { field: "Holders", value: String(company.counts.holders) },
      { field: "Warranty warning window", value: `${company.warrantyWarnDays} days` },
      { field: "Public QR found-asset page", value: company.foundPageEnabled ? "Enabled" : "Disabled" },
      { field: "Created", value: company.createdAt.slice(0, 10) },
    ],
    "",
  );

  drawSection(
    "Locations",
    [
      { key: "code", header: "Code", width: 70 },
      { key: "name", header: "Name", width: 155 },
      { key: "address", header: "Address", width: tableWidth - 290 },
      { key: "status", header: "Status", width: 65 },
    ],
    locations.map((l) => ({
      code: l.code,
      name: l.name,
      address: l.address || "—",
      status: l.isActive ? "Active" : "Inactive",
    })),
    "No locations added yet.",
  );

  drawSection(
    "Licenses",
    [
      { key: "name", header: "License", width: 145 },
      { key: "vendor", header: "Vendor", width: 95 },
      { key: "seats", header: "Seats", width: 42 },
      { key: "startDate", header: "Start", width: 66 },
      { key: "endDate", header: "End", width: 66 },
      { key: "status", header: "Status", width: tableWidth - 414 },
    ],
    licenses.map((lic) => {
      let statusLabel = humanizeReportKey(lic.status);
      if (lic.status === "expiring_soon" && lic.daysLeft !== null) {
        statusLabel = lic.daysLeft === 0 ? "Expires today" : `Expires in ${lic.daysLeft}d`;
      } else if (lic.status === "expired" && lic.daysLeft !== null) {
        statusLabel = `Expired ${Math.abs(lic.daysLeft)}d ago`;
      } else if (lic.status === "unknown" || lic.status === "none") {
        statusLabel = "No expiry";
      }
      return {
        name: lic.name,
        vendor: lic.vendor || "—",
        seats: lic.seats !== null ? String(lic.seats) : "—",
        startDate: lic.startDate || "—",
        endDate: lic.endDate || "—",
        status: statusLabel,
      };
    }),
    "No licenses tracked for this company.",
  );

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc
      .font("Helvetica")
      .fontSize(7)
      .fillColor("#6b7f95")
      .text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 30, {
        width: tableWidth,
        align: "right",
        lineBreak: false,
      });
  }
  return toBuffer(doc);
}
