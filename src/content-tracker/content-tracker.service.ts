import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ContentTrackerRowDto } from '../dto/content-tracker.dto';
import {
  filterContentTrackerRows,
  paginateRows,
  summarizeContentTrackerRows,
} from './content-tracker.mapper';
import { parseWorkbookBuffer, type ParsedSheet } from './xlsx-parser';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 15;
const PREFERRED_DEFAULT_TAB = 'Blogs - AI mostly';

type TrackedUpload = {
  uploadId: string;
  fileName: string;
  sheets: ParsedSheet[];
  uploadedAt: Date;
};

/** In-memory upload store (per user). Cleared on server restart. */
const uploadsByUser = new Map<string, TrackedUpload>();

@Injectable()
export class ContentTrackerService {
  uploadWorkbook(
    userId: string,
    file: Express.Multer.File,
  ): {
    uploadId: string;
    fileName: string;
    sheets: { name: string; rowCount: number }[];
  } {
    if (!file?.buffer?.length) {
      throw new BadRequestException('No file uploaded');
    }

    const name = (file.originalname || '').toLowerCase();
    if (!/\.(xlsx|xls|csv)$/.test(name)) {
      throw new BadRequestException('Only .csv, .xlsx or .xls files are supported');
    }

    const parsed = parseWorkbookBuffer(file.buffer, file.originalname);
    if (parsed.sheets.length === 0) {
      throw new BadRequestException(
        'No usable tabs with blog rows found in this workbook',
      );
    }

    const uploadId = randomUUID();
    uploadsByUser.set(userId, {
      uploadId,
      fileName: parsed.fileName,
      sheets: parsed.sheets,
      uploadedAt: new Date(),
    });

    return {
      uploadId,
      fileName: parsed.fileName,
      sheets: parsed.sheets.map((s) => ({
        name: s.name,
        rowCount: s.rows.length,
      })),
    };
  }

  getMetadata(userId: string) {
    const upload = uploadsByUser.get(userId);
    if (!upload) {
      return { title: null, sheets: [], uploadId: null };
    }

    return {
      title: upload.fileName,
      uploadId: upload.uploadId,
      sheets: upload.sheets.map((s) => ({
        title: s.name,
        rowCount: s.rows.length,
      })),
    };
  }

  getRows(
    userId: string,
    query: {
      sheet?: string;
      status?: string;
      search?: string;
      page?: number;
      limit?: number;
      relevantOnly?: boolean;
    },
  ) {
    const upload = uploadsByUser.get(userId);
    if (!upload) {
      throw new NotFoundException(
        'No spreadsheet uploaded yet. Upload an .xlsx file first.',
      );
    }

    if (upload.sheets.length === 0) {
      throw new NotFoundException('Uploaded workbook has no sheets');
    }

    const preferred =
      upload.sheets.find((s) => s.name === PREFERRED_DEFAULT_TAB) ||
      upload.sheets[0];
    const sheetName = query.sheet || preferred.name;
    const sheet = upload.sheets.find(
      (s) => s.name.toLowerCase() === sheetName.toLowerCase(),
    );

    if (!sheet) {
      throw new NotFoundException(`Sheet tab "${sheetName}" not found`);
    }

    const rows: ContentTrackerRowDto[] = sheet.rows;
    const filtered = filterContentTrackerRows(rows, {
      status: query.status,
      search: query.search,
      relevantOnly: query.relevantOnly === true,
    });

    const page = query.page ?? DEFAULT_PAGE;
    const limit = query.limit ?? DEFAULT_LIMIT;
    const paginated = paginateRows(filtered, page, limit);
    const statuses = [
      ...new Set(rows.map((r) => r.status).filter(Boolean)),
    ].sort();

    return {
      sheet: sheet.name,
      fileName: upload.fileName,
      sheets: upload.sheets.map((s) => s.name),
      statuses,
      summary: summarizeContentTrackerRows(filtered),
      ...paginated,
    };
  }
}
