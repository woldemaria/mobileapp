import { Injectable, BadRequestException } from '@nestjs/common';
import * as ExcelJSNamespace from 'exceljs';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { runSql } from '../prisma/db-queries.js';

/**
 * The `exceljs` package is CommonJS; under ESM `import * as ExcelJS` exposes
 * the module as `{ default: module.exports }`, so `ExcelJS.Workbook` is
 * undefined. Resolve the real constructor either way.
 */
export const ExcelJS =
  ((ExcelJSNamespace as unknown as { default?: typeof ExcelJSNamespace })
    .default ?? ExcelJSNamespace) as typeof ExcelJSNamespace;

export type ImportResult = {
  totalRows: number;
  successCount: number;
  failedCount: number;
  batchId: string;
  status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
  rows: Array<{
    rowNumber: number;
    isSuccess: boolean;
    errorMessage?: string;
    data?: unknown;
  }>;
};

export function buildCsvBuffer(
  headers: string[],
  rows: Array<Record<string, unknown>>,
): Buffer {
  const records = rows.map((row) =>
    Object.fromEntries(headers.map((h) => [h, row[h] ?? ''])),
  );
  return Buffer.from(stringify(records, { header: true, columns: headers }));
}

export function parseCsvFile(buffer: Buffer): Array<Record<string, unknown>> {
  const content = buffer.toString('utf-8');
  try {
    return parse(content, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as Array<Record<string, unknown>>;
  } catch (e) {
    throw new BadRequestException('Invalid CSV file format');
  }
}

export function cellText(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if ('richText' in rec && Array.isArray(rec['richText'])) {
      return (rec['richText'] as Array<{ text?: string }>)
        .map((t) => t?.text ?? '')
        .join('')
        .trim();
    }
    if ('text' in rec && typeof rec['text'] === 'string') {
      return rec['text'].trim();
    }
    if ('result' in rec) return cellText(rec['result']);
    if ('hyperlink' in rec && typeof rec['hyperlink'] === 'string') {
      return cellText(rec['text'] ?? rec['hyperlink']);
    }
    return String(value);
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : String(value);
  }
  return String(value).trim();
}

export async function parseXlsxFile(buffer: Buffer): Promise<Array<Record<string, unknown>>> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException('Invalid Excel file format');
  }
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw new BadRequestException('Empty workbook');

  const headers: string[] = [];
  const rows: Array<Record<string, unknown>> = [];
  let headerRowFound = false;

  // Iterate rows by index so empty leading rows and column offsets are kept
  // aligned (row.eachCell skips empty cells and shifts subsequent columns).
  for (let rowIndex = 1; rowIndex <= worksheet.rowCount; rowIndex++) {
    const row = worksheet.getRow(rowIndex);
    const values: unknown[] = [];
    for (let colIndex = 1; colIndex <= row.cellCount; colIndex++) {
      values.push(row.getCell(colIndex).value);
    }

    if (!headerRowFound) {
      const candidate = values.map((v) => cellText(v));
      if (candidate.every((v) => v === '')) continue;
      candidate.forEach((v, i) => {
        if (i >= headers.length) headers.push(v);
      });
      headerRowFound = true;
      continue;
    }

    const cells = values.map((v) => cellText(v));
    if (cells.every((v) => v === '')) continue;

    const obj: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      if (!h) return;
      obj[h] = cells[i] ?? '';
    });
    rows.push(obj);
  }

  if (!headerRowFound) throw new BadRequestException('No header row found');
  return rows;
}

export async function buildXlsxBuffer(
  sheetName: string,
  headers: string[],
  rows: Array<Record<string, unknown>>,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName);
  worksheet.columns = headers.map((h) => ({ header: h, key: h }));
  worksheet.addRows(rows.map((r) => Object.fromEntries(headers.map((h) => [h, r[h] ?? '']))));
  const buf = await workbook.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

export async function validateUuid(
  value: unknown,
  field: string,
  rowNumber: number,
): Promise<string> {
  if (value == null || String(value).trim() === '') {
    throw new BadRequestException(`Row ${rowNumber}: ${field} is required`);
  }
  const id = String(value).trim();
  const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
  if (!uuidRegex.test(id)) {
    throw new BadRequestException(`Row ${rowNumber}: Invalid ${field} format`);
  }
  return id;
}

export async function requireExisting(
  id: string,
  table: string,
  field: string,
  rowNumber: number,
  extraWhere = '',
  extraParams: unknown[] = [],
): Promise<void> {
  const rows = await runSql(
    `SELECT id FROM ${table} WHERE id = $1 ${extraWhere}`,
    [id, ...extraParams],
  );
  if (!rows[0]) {
    throw new BadRequestException(
      `Row ${rowNumber}: ${field} '${id}' not found in ${table}`,
    );
  }
}

export async function requireUnique(
  table: string,
  column: string,
  value: unknown,
  rowNumber: number,
  field: string,
  extraWhere = '',
  extraParams: unknown[] = [],
): Promise<void> {
  const rows = await runSql(
    `SELECT id FROM ${table} WHERE ${column} = $1 ${extraWhere}`,
    [value, ...extraParams],
  );
  if (rows.length > 0) {
    throw new BadRequestException(
      `Row ${rowNumber}: Duplicate ${field} '${value}' already exists`,
    );
  }
}
