import * as XLSX from 'xlsx';
import { ContentTrackerRowDto } from '../dto/content-tracker.dto';
import { mapRawRowToContentTracker } from './content-tracker.mapper';

export type ParsedSheet = {
  name: string;
  rows: ContentTrackerRowDto[];
};

export type ParsedWorkbook = {
  fileName: string;
  sheets: ParsedSheet[];
};

function cellToString(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  return String(value).trim();
}

function sheetToRawObjects(
  worksheet: XLSX.WorkSheet,
): Record<string, string>[] {
  const rows = XLSX.utils.sheet_to_json<(string | number | null | undefined)[]>(
    worksheet,
    {
      header: 1,
      defval: '',
      raw: false,
      blankrows: false,
    },
  );

  if (!rows.length) return [];

  // Find first non-empty header row
  let headerIndex = -1;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const cells = (rows[i] || []).map(cellToString);
    if (cells.some((c) => c.length > 0)) {
      headerIndex = i;
      break;
    }
  }

  if (headerIndex < 0) return [];

  const headers = (rows[headerIndex] || []).map(cellToString);
  if (!headers.some((h) => h.length > 0)) return [];

  const dataRows = rows.slice(headerIndex + 1);
  return dataRows
    .map((row) => {
      const obj: Record<string, string> = {};
      headers.forEach((header, index) => {
        if (!header) return;
        obj[header] = cellToString(row?.[index]);
      });
      return obj;
    })
    .filter((obj) => Object.values(obj).some((v) => v.length > 0));
}

export function parseWorkbookBuffer(
  buffer: Buffer,
  fileName: string,
): ParsedWorkbook {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheets: ParsedSheet[] = [];

  for (const name of workbook.SheetNames) {
    const worksheet = workbook.Sheets[name];
    if (!worksheet) continue;

    const rawRows = sheetToRawObjects(worksheet);
    const mapped = rawRows
      .map(mapRawRowToContentTracker)
      .filter((r) => r.title.trim().length > 0);

    // Keep empty tabs out of the UI
    if (mapped.length === 0) continue;

    sheets.push({ name, rows: mapped });
  }

  return { fileName, sheets };
}
