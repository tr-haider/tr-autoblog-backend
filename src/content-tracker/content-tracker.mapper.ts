import { ContentTrackerRowDto } from '../dto/content-tracker.dto';

/** Normalize header text for alias matching */
function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Flexible aliases covering all TR_Content_Tracker tabs
 * (Blogs - AI mostly, HIPAAHealthcare, Webinar Topics, etc.)
 */
const HEADER_ALIASES: Record<string, keyof ContentTrackerRowDto> = {
  title: 'title',
  topic: 'title',
  'blog title': 'title',
  x: 'title',
  owner: 'owner',
  writer: 'writer',
  status: 'status',
  'primary keyword': 'primaryKeyword',
  'keyword cluster': 'primaryKeyword',
  'seo keyword clusters': 'primaryKeyword',
  'kinfotech - suggested keywords': 'primaryKeyword',
  'secondary keywords': 'secondaryKeywords',
  'kinfotech - suggest meta title': 'metaTitle',
  'meta title': 'metaTitle',
  'kinfotech - suggested meta description': 'metaDescription',
  'meta description': 'metaDescription',
  'service page': 'servicePage',
  'related blog': 'relatedBlog',
  'cross-linked blog': 'relatedBlog',
  'portfolio/case study': 'portfolioCaseStudy',
  'ebook link': 'ebookLink',
  'other internal links (webinar, podcast, speaking event etc.)':
    'otherInternalLinks',
  link: 'otherInternalLinks',
  cta: 'cta',
  angle: 'angle',
  year: 'secondaryKeywords',
};

export function emptyContentTrackerRow(): ContentTrackerRowDto {
  return {
    title: '',
    owner: '',
    writer: '',
    status: '',
    primaryKeyword: '',
    secondaryKeywords: '',
    metaTitle: '',
    metaDescription: '',
    servicePage: '',
    relatedBlog: '',
    portfolioCaseStudy: '',
    ebookLink: '',
    otherInternalLinks: '',
    cta: '',
    angle: '',
  };
}

export function mapRawRowToContentTracker(
  raw: Record<string, string>,
): ContentTrackerRowDto {
  const row = emptyContentTrackerRow();

  for (const [header, value] of Object.entries(raw)) {
    const key = HEADER_ALIASES[normalizeHeader(header)];
    if (!key) continue;

    const trimmed = String(value ?? '').trim();
    if (!trimmed) continue;

    // Prefer first non-empty value if multiple aliases map to same field
    if (!row[key]) {
      row[key] = trimmed;
    } else if (key === 'primaryKeyword' || key === 'secondaryKeywords') {
      row[key] = `${row[key]}, ${trimmed}`;
    }
  }

  return row;
}

export function filterRelevantContentTrackerRows(
  rows: ContentTrackerRowDto[],
): ContentTrackerRowDto[] {
  return rows.filter((r) => {
    if (!r.title.trim()) return false;
    const status = r.status.toLowerCase().trim();
    if (status === 'published') return false;
    return true;
  });
}

export function filterContentTrackerRows(
  rows: ContentTrackerRowDto[],
  options: { status?: string; search?: string; relevantOnly?: boolean },
): ContentTrackerRowDto[] {
  let filtered = options.relevantOnly
    ? filterRelevantContentTrackerRows(rows)
    : rows.filter((r) => r.title.length > 0);

  if (options.status) {
    const status = options.status.toLowerCase();
    filtered = filtered.filter((r) => r.status.toLowerCase() === status);
  }

  if (options.search) {
    const q = options.search.toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.primaryKeyword.toLowerCase().includes(q) ||
        r.secondaryKeywords.toLowerCase().includes(q) ||
        r.writer.toLowerCase().includes(q),
    );
  }

  return filtered;
}

export function paginateRows<T>(
  rows: T[],
  page: number,
  limit: number,
): {
  rows: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
} {
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(Math.max(page, 1), totalPages);
  const start = (safePage - 1) * limit;

  return {
    rows: rows.slice(start, start + limit),
    page: safePage,
    limit,
    total,
    totalPages,
  };
}

export function summarizeContentTrackerRows(rows: ContentTrackerRowDto[]) {
  return {
    published: rows.filter(
      (r) => r.status.toLowerCase().trim() === 'published',
    ).length,
    inProgress: rows.filter(
      (r) => r.status.toLowerCase().trim() === 'in progress',
    ).length,
  };
}
