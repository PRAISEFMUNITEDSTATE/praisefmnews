import { writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function text(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}
function httpsUrl(value, image = false) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (image && /(?:\.(?:svg|mp4|mp3|pdf|ico)(?:$|[?#])|1x1|tracking[-_]?pixel|\/favicon[./]|\/logo[./])/i.test(url.pathname)) return null;
    return url.href;
  } catch { return null; }
}
function hashId(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return `pfm_${(hash >>> 0).toString(36)}`;
}
function categoryOf(title) {
  const t = normalize(title);
  if (/\b(church|christian|christianity|bible|pastor|gospel|faith|worship)\b/.test(t)) return 'Christian News';
  if (/\b(nfl|nba|nhl|mlb|ncaa|football|basketball|hockey|baseball|touchdown|playoffs|olympics|championship)\b/.test(t)) return 'Sports';
  if (/\b(white house|congress|senate|supreme court|trump|biden|gop|democrat|republican|election|capitol|governor)\b/.test(t)) return 'Politics';
  if (/\b(wall street|dow|nasdaq|federal reserve|inflation|stocks?|markets?|economy|gdp|treasury|tariffs?|earnings|retail)\b/.test(t)) return 'Business';
  if (/\b(artificial intelligence|ai|apple|google|microsoft|meta|nvidia|tesla|nasa|spacex|software|iphone|cybersecurity)\b/.test(t)) return 'Technology';
  if (/\b(hollywood|movie|film|broadway|grammy|oscar|album|concert|museum|netflix|festival)\b/.test(t)) return 'Culture';
  return 'U.S. News';
}
export function convertResults(payload, now = Date.now()) {
  if (!Array.isArray(payload?.news_results)) throw new Error('No news_results array in API response.');
  const rows = [];
  const walk = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 5) return;
    if (Array.isArray(node)) { for (const item of node) walk(item, depth + 1); return; }
    if (node.title && node.link) rows.push(node);
    walk(node.highlight, depth + 1);
    walk(node.stories, depth + 1);
    walk(node.news_results, depth + 1);
  };
  walk(payload.news_results);
  const unique = new Map();
  for (const row of rows) {
    const title = text(row.title);
    const source = text(typeof row.source === 'string' ? row.source : row.source?.name);
    const link = httpsUrl(row.link);
    const imageUrl = httpsUrl(row.thumbnail, true) || httpsUrl(row.thumbnail_small, true);
    const published = Date.parse(row.iso_date || row.published_at || '');
    if (!title || !source || !link || !imageUrl || !Number.isFinite(published) || published > now + 300000 || now - published > 7*86400000) continue;
    const id = hashId(`${normalize(title).replace(/[^a-z0-9]+/g, ' ').trim()}::${normalize(source).trim()}`);
    const suppliedSummary = text(row.snippet || row.description);
    const summary = suppliedSummary ? suppliedSummary.slice(0, 260) : `Read the original report from ${source} for full details.`;
    if (!unique.has(id)) unique.set(id, { id, title, source, link, imageUrl, publishedAt: new Date(published).toISOString(), category: categoryOf(title), summary, readTimeMin: 1 });
  }
  return [...unique.values()].sort((a,b) => Date.parse(b.publishedAt)-Date.parse(a.publishedAt)).slice(0, 100);
}
async function main() {
  const key = process.env.SERPAPI_API_KEY?.trim();
  if (!key) throw new Error('Set SERPAPI_API_KEY in the terminal before running this script.');
  const query = process.env.SERPAPI_QUERY?.trim() || 'United States';
  const url = new URL('https://serpapi.com/search.json');
  url.search = new URLSearchParams({engine:'google_news', gl:'us', hl:'en', q:query, api_key:key}).toString();
  const response = await fetch(url, {signal: AbortSignal.timeout(20000), redirect:'error'}).catch(() => { throw new Error('SerpApi connection failed. No snapshot changed.'); });
  if (!response.ok) throw new Error(`SerpApi returned HTTP ${response.status}. No snapshot changed.`);
  const payload = await response.json();
  if (payload.error || (payload.search_metadata?.status && payload.search_metadata.status !== 'Success')) throw new Error('SerpApi did not report success. No snapshot changed.');
  const articles = convertResults(payload);
  if (!articles.length) throw new Error('No recent articles with valid image URLs. No snapshot changed.');
  const jsonOutput = process.env.SERPAPI_JSON_OUTPUT?.trim();
  const target = jsonOutput ? resolve(jsonOutput) : resolve(dirname(fileURLToPath(import.meta.url)), '../backend/serpapi-snapshot.ts');
  const snapshot = { fetchedAt: new Date().toISOString(), articles };
  // No raw API response, secret, account metadata or request URL is persisted.
  const serialized = JSON.stringify(snapshot, null, 2).replace(/[\u2028\u2029]/g, c => c === '\u2028' ? '\\u2028' : '\\u2029');
  const contents = jsonOutput ? serialized + '\n' : '// Generated by scripts/import-serpapi.mjs. Contains no API keys.\nimport type { NewsArticle } from "../src/types.ts";\nexport const serpapiSnapshot: { fetchedAt: string; articles: NewsArticle[] } = '+serialized+';\n';
  await writeFile(target+'.tmp', contents);
  await rename(target+'.tmp', target);
  console.log(`SerpApi: ${articles.length} unique recent articles with image URLs. Snapshot written.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
