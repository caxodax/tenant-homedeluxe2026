import zlib from 'node:zlib';
import type {
  AccountingBridgeResult,
  InventoryValuationLedgerResult,
} from '@/lib/plugins/local-venezuela';

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/**
 * Neutraliza Formula Injection (CWE-1236, CLI-06) y escapa caracteres XML inválidos.
 */
export function sanitizeXlsxCellText(value: unknown): string {
  const cleaned = String(value ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  const safe = /^[\t\r]|^\s*[=+\-@]/.test(cleaned) ? `'${cleaned}` : cleaned;
  return safe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(indexZeroBased: number): string {
  let n = indexZeroBased;
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

type CellSpec =
  | { v: string; t: 's'; s?: number }
  | { v: number; t: 'n'; s?: number };

function renderRow(rowIdx1: number, cells: CellSpec[]): string {
  const rendered = cells
    .map((c, idx) => {
      const ref = `${colLetter(idx)}${rowIdx1}`;
      const styleAttr = c.s ? ` s="${c.s}"` : '';
      if (c.t === 'n') {
        const num = Number.isFinite(c.v) ? c.v : 0;
        return `<c r="${ref}"${styleAttr}><v>${num}</v></c>`;
      }
      if (!c.v) return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t></t></is></c>`;
      return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${sanitizeXlsxCellText(c.v)}</t></is></c>`;
    })
    .join('');
  return `<row r="${rowIdx1}">${rendered}</row>`;
}

function buildZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = zlib.crc32(entry.data) >>> 0;
    const compressed = zlib.deflateRawSync(entry.data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function buildSingleSheetXlsx(options: {
  sheetName: string;
  rows: CellSpec[][];
  colWidths?: number[];
  freezeRows?: number;
}): Buffer {
  const safeSheetName = sanitizeXlsxCellText(options.sheetName.slice(0, 31));
  const freeze = options.freezeRows ?? 0;
  const sheetView =
    freeze > 0
      ? `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews>`;

  const colsXml = options.colWidths?.length
    ? `<cols>${options.colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';

  const rowsXml = options.rows.map((cells, idx) => renderRow(idx + 1, cells)).join('');

  const contentTypes = `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rels = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `${XML_HEADER}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${safeSheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const wbRels = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const styles = `${XML_HEADER}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="#,##0.000"/><numFmt numFmtId="166" formatCode="#,##0.00"/><numFmt numFmtId="167" formatCode="#,##0.0000"/></numFmts><fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/><xf numFmtId="165" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/></cellXfs></styleSheet>`;
  const sheet1 = `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheetView}${colsXml}<sheetData>${rowsXml}</sheetData></worksheet>`;

  return buildZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(wbRels, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(styles, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet1, 'utf8') },
  ]);
}

const ART177_HEADERS = [
  'Nro.',
  'Código / SKU',
  'Descripción de Mercancía',
  'Categoría',
  'Exist. Inicial (Cant.)',
  'Costo Unit. Inicial (Bs.)',
  'Exist. Inicial (Bs.)',
  'Compras / Entradas (Cant.)',
  'Compras / Entradas (Bs.)',
  'Dev. en Compras (Cant.)',
  'Dev. en Compras (Bs.)',
  'Ventas / Salidas (Cant.)',
  'Costo de Ventas Bruto (Bs.)',
  'Dev. en Ventas (Cant.)',
  'Dev. en Ventas (Bs.)',
  'Autoconsumo / Uso Interno (Cant.)',
  'Autoconsumo / Uso Interno (Bs.)',
  'Retiros y Mermas (Cant.)',
  'Retiros y Mermas (Bs.)',
  'Ajustes / Traslados Netos (Cant.)',
  'Ajustes / Traslados Netos (Bs.)',
  'Exist. Final (Cant.)',
  'Costo Unit. Final (Bs.)',
  'Exist. Final (Bs.)',
];

export function buildArt177InventoryXlsx(ledger: InventoryValuationLedgerResult): Buffer {
  const s = ledger.summary;
  const rows: CellSpec[][] = [
    [{ t: 's', v: 'REGISTRO DETALLADO DE ENTRADAS Y SALIDAS DE MERCANCÍAS — ART. 177 REGLAMENTO LISLR (SENIAT)', s: 1 }],
    [{ t: 's', v: `CONTRIBUYENTE: ${ledger.business_name || 'Comercio'} | RIF: ${ledger.tax_id || 'N/D'}` }],
    [{ t: 's', v: `ALCANCE / ESTABLECIMIENTO: ${ledger.is_consolidated ? 'CONSOLIDADO FISCAL RIF' : ledger.scope_label}` }],
    [{ t: 's', v: `PERÍODO FISCAL: ${ledger.period} | MÉTODO: PEPS Histórico por Lote / Costo Promedio Ponderado Histórico (VEN-NIF) | MONEDA: Bolívares (Bs.)` }],
    [],
    ART177_HEADERS.map((h) => ({ t: 's' as const, v: h, s: 1 })),
  ];

  for (const line of ledger.lines) {
    rows.push([
      { t: 'n', v: Number(line.line_no), s: 2 },
      { t: 's', v: line.sku || '' },
      { t: 's', v: line.description || '' },
      { t: 's', v: line.category_name || 'General' },
      { t: 'n', v: Number(line.opening_qty), s: 3 },
      { t: 'n', v: Number(line.opening_unit_cost_sec), s: 5 },
      { t: 'n', v: Number(line.opening_cost_sec), s: 4 },
      { t: 'n', v: Number(line.purchase_in_qty), s: 3 },
      { t: 'n', v: Number(line.purchase_in_sec), s: 4 },
      { t: 'n', v: Number(line.purchase_return_qty), s: 3 },
      { t: 'n', v: Number(line.purchase_return_sec), s: 4 },
      { t: 'n', v: Number(line.sale_out_qty), s: 3 },
      { t: 'n', v: Number(line.sale_out_sec), s: 4 },
      { t: 'n', v: Number(line.sale_return_qty), s: 3 },
      { t: 'n', v: Number(line.sale_return_sec), s: 4 },
      { t: 'n', v: Number(line.internal_use_qty), s: 3 },
      { t: 'n', v: Number(line.internal_use_sec), s: 4 },
      { t: 'n', v: Number(line.shrinkage_qty), s: 3 },
      { t: 'n', v: Number(line.shrinkage_sec), s: 4 },
      { t: 'n', v: Number(line.adjustment_qty), s: 3 },
      { t: 'n', v: Number(line.adjustment_sec), s: 4 },
      { t: 'n', v: Number(line.closing_qty), s: 3 },
      { t: 'n', v: Number(line.closing_unit_cost_sec), s: 5 },
      { t: 'n', v: Number(line.closing_cost_sec), s: 4 },
    ]);
  }

  rows.push([
    { t: 's', v: '', s: 1 },
    { t: 's', v: 'TOTALES DEL PERÍODO', s: 1 },
    { t: 's', v: `${ledger.lines.length} ítems`, s: 1 },
    { t: 's', v: '', s: 1 },
    { t: 'n', v: Number(s.opening_qty), s: 7 },
    { t: 's', v: '', s: 1 },
    { t: 'n', v: Number(s.opening_cost_sec), s: 6 },
    { t: 'n', v: Number(s.purchase_in_qty), s: 7 },
    { t: 'n', v: Number(s.purchase_in_sec), s: 6 },
    { t: 'n', v: Number(s.purchase_return_qty), s: 7 },
    { t: 'n', v: Number(s.purchase_return_sec), s: 6 },
    { t: 'n', v: Number(s.sale_out_qty), s: 7 },
    { t: 'n', v: Number(s.sale_out_sec), s: 6 },
    { t: 'n', v: Number(s.sale_return_qty), s: 7 },
    { t: 'n', v: Number(s.sale_return_sec), s: 6 },
    { t: 'n', v: Number(s.internal_use_qty), s: 7 },
    { t: 'n', v: Number(s.internal_use_sec), s: 6 },
    { t: 'n', v: Number(s.shrinkage_qty), s: 7 },
    { t: 'n', v: Number(s.shrinkage_sec), s: 6 },
    { t: 'n', v: Number(s.adjustment_qty), s: 7 },
    { t: 'n', v: Number(s.adjustment_sec), s: 6 },
    { t: 'n', v: Number(s.closing_qty), s: 7 },
    { t: 's', v: '', s: 1 },
    { t: 'n', v: Number(s.closing_cost_sec), s: 6 },
  ]);

  rows.push([]);
  rows.push([
    { t: 's', v: 'CUADRO RESUMEN COSTO DE VENTAS NETO DEL PERÍODO (ART. 177 RLISLR)', s: 1 },
    { t: 'n', v: Number(s.net_cogs_sec), s: 6 },
  ]);

  return buildSingleSheetXlsx({
    sheetName: 'Libro Inventario Art. 177',
    rows,
    freezeRows: 6,
    colWidths: [
      7, 16, 36, 18,
      15, 16, 18,
      15, 18,
      15, 18,
      15, 18,
      15, 18,
      16, 18,
      15, 18,
      16, 18,
      15, 16, 18,
    ],
  });
}

/**
 * Genera Excel (.xlsx) VEN-NIF de asientos contables mensuales (Puente Contable Universal).
 */
export function buildAccountingBridgeXlsx(result: AccountingBridgeResult): Buffer {
  const rows: CellSpec[][] = [
    [{ t: 's', v: `COMPROBANTE DE ASIENTOS CONTABLES VEN-NIF — PERÍODO ${result.period}`, s: 2 }],
    [{ t: 's', v: `CONTRIBUYENTE: ${result.business_name} | RIF: ${result.tax_id || 'S/N'}`, s: 3 }],
    [{ t: 's', v: `MONEDA: ${result.currency} | ESTADO: ${result.totals.is_balanced ? 'CUADRADO (DEBE = HABER)' : 'DESCUADRADO'}`, s: 3 }],
    [],
    [
      { t: 's', v: 'Fecha', s: 1 },
      { t: 's', v: 'Comprobante', s: 1 },
      { t: 's', v: 'Código Cuenta', s: 1 },
      { t: 's', v: 'Nombre de Cuenta', s: 1 },
      { t: 's', v: 'Descripción', s: 1 },
      { t: 's', v: `Debe (${result.currency})`, s: 1 },
      { t: 's', v: `Haber (${result.currency})`, s: 1 },
      { t: 's', v: 'Referencia', s: 1 },
    ],
  ];

  for (const e of result.entries) {
    rows.push([
      { t: 's', v: e.date },
      { t: 's', v: e.voucher },
      { t: 's', v: e.account_code },
      { t: 's', v: e.account_name },
      { t: 's', v: e.description },
      { t: 'n', v: Number(e.debit || 0), s: 4 },
      { t: 'n', v: Number(e.credit || 0), s: 4 },
      { t: 's', v: e.reference },
    ]);
  }

  rows.push([
    { t: 's', v: '', s: 1 },
    { t: 's', v: '', s: 1 },
    { t: 's', v: '', s: 1 },
    { t: 's', v: 'TOTALES', s: 1 },
    { t: 's', v: result.totals.is_balanced ? 'Asiento cuadrado' : 'Revisar cuadre', s: 1 },
    { t: 'n', v: Number(result.totals.total_debit || 0), s: 6 },
    { t: 'n', v: Number(result.totals.total_credit || 0), s: 6 },
    { t: 's', v: `${result.totals.entry_count} líneas`, s: 1 },
  ]);

  return buildSingleSheetXlsx({
    sheetName: 'Asientos VEN-NIF',
    rows,
    freezeRows: 5,
    colWidths: [14, 14, 16, 32, 42, 18, 18, 18],
  });
}
