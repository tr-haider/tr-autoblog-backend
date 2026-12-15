import axios from 'axios';

export interface MediaCard {
  url: string;
  title: string;
  image?: string;
  host: string;
  kind: 'Podcast' | 'Video';
}

const PODCAST_RE =
  /ghazenfer\.com|podcast|spotify\.com\/(show|episode)|podcasts\.apple\.com|anchor\.fm|buzzsprout|libsyn|simplecast|transistor\.fm|megaphone\.fm/i;
const VIDEO_RE = /youtube\.com\/watch|youtu\.be\//i;

export function isMediaUrl(url: string): boolean {
  return PODCAST_RE.test(url) || VIDEO_RE.test(url);
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function youtubeId(url: string): string | undefined {
  const m = url.match(/(?:v=|youtu\.be\/)([\w-]{11})/);
  return m?.[1];
}

function metaContent(html: string, prop: string): string | undefined {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`,
    'i',
  );
  const m = html.match(re);
  return m?.[1] ?? m?.[2];
}

/** Looks up a title and preview image for a podcast or video URL. Never throws. */
export async function buildMediaCard(url: string, fallbackTitle: string): Promise<MediaCard> {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const card: MediaCard = {
    url,
    title: fallbackTitle,
    host,
    kind: VIDEO_RE.test(url) ? 'Video' : 'Podcast',
  };
  const yt = youtubeId(url);
  if (yt) card.image = `https://img.youtube.com/vi/${yt}/hqdefault.jpg`;
  try {
    const res = await axios.get<string>(url, {
      timeout: 6000,
      maxContentLength: 2_000_000,
      responseType: 'text',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)' },
    });
    const html = String(res.data);
    const title = metaContent(html, 'og:title') ?? html.match(/<title[^>]*>([^<]+)</i)?.[1];
    if (title) card.title = title.trim();
    const img = metaContent(html, 'og:image');
    if (img && !card.image) card.image = new URL(img, url).toString();
  } catch {
    // Keep the fallback card.
  }
  return card;
}

/** Inline-styled so it survives HTML and DOCX export as well as the preview. */
export function renderMediaCard(card: MediaCard): string {
  const thumb = card.image
    ? `<img src="${esc(card.image)}" alt="${esc(card.title)}" style="display:block;width:100%;max-height:340px;object-fit:cover;" />`
    : `<div style="height:200px;background:#0f172a;"></div>`;
  return `
<div class="media-card" style="margin:28px 0;">
<a href="${esc(card.url)}" target="_blank" rel="noopener noreferrer" style="display:block;position:relative;max-width:640px;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;background:#fff;">
<div style="position:relative;">${thumb}<span style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:64px;height:64px;border-radius:50%;background:rgba(0,0,0,0.7);color:#fff;font-size:28px;line-height:64px;text-align:center;">&#9654;</span></div>
<div style="padding:12px 16px;"><div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#64748b;">${card.kind} &middot; ${esc(card.host)}</div><div style="font-size:16px;font-weight:600;margin-top:4px;">${esc(card.title)}</div></div>
</a>
</div>`;
}

/** Places the card after the paragraph or list that links to it, or before the last section. */
export function insertMediaCard(html: string, card: MediaCard): string {
  const block = renderMediaCard(card);
  const idx = html.indexOf(card.url);
  if (idx >= 0) {
    const close = /<\/(p|ul|ol)>/i.exec(html.slice(idx));
    if (close) {
      const at = idx + close.index + close[0].length;
      return html.slice(0, at) + block + html.slice(at);
    }
  }
  const last = html.lastIndexOf('<h2');
  return last > 0 ? html.slice(0, last) + block + '\n' + html.slice(last) : html + block;
}
