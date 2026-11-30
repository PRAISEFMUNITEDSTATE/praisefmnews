import { writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function text(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}
// Reuse supplied descriptions; never fabricate text or copy the article body.
function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (all, key) => {
    const k = key.toLowerCase();
    if (k.startsWith('#')) {
      const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : Number(k.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
    }
    return ({amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '})[k] ?? all;
  });
}
function previewText(value, title = '', maxChars = 260) {
  const clean = text(decodeEntities(text(value).replace(/<[^>]*>/g, ' '))).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length < 15 || normalize(clean) === normalize(title) || /^Read the original report from .+ for full details\.?$/i.test(clean) || /^(?:access denied|just a moment|subscribe to|enable javascript|please log in|sign in to|verify (?:that )?you are human|page not found)/i.test(clean)) return '';
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars - 3);
  return (cut.replace(/\s+\S*$/, '').trim() || cut.trim()) + '...';
}

// Optional metadata lookup only on explicitly approved, known publisher hosts.
// No redirect following, no body extraction, no paywall bypass.
const knownHosts = new Set(['www.npr.org','npr.org','www.nytimes.com','nytimes.com','www.cbsnews.com','www.espn.com','www.nbcnews.com','abcnews.go.com','www.cnbc.com','www.nasa.gov','www.christianpost.com','www2.cbn.com','www.pbs.org','www.washingtonpost.com']);
export function extractDescription(html, title = '', maxChars = 260) {
  const head = html.split(/<\/head\s*>/i)[0].split(/<body\b/i)[0];
  const meta = new Map();
  for (const tag of head.match(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) || []) {
    const attrs = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4];
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (attrs.content && !meta.has(key)) meta.set(key, attrs.content);
  }
  for (const key of ['og:description','twitter:description','description']) {
    const value = previewText(meta.get(key), title, maxChars);
    if (value) return value;
  }
  return '';
}
const CACHE_URL = 'https://raw.githubusercontent.com/PRAISEFMUNITEDSTATE/praisefmnews/news-data/serpapi.json';
const CACHE_TTL = 24 * 3600000;
const MAX_LOOKUPS = 96;

async function loadPreviousSnapshot(fetcher = fetch) {
  try {
    const res = await fetcher(CACHE_URL, {redirect:'error', signal:AbortSignal.timeout(5000), headers:{Accept:'application/json'}});
    if (!res.ok || !res.body) { await res.body?.cancel(); return null; }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let json = '', bytes = 0;
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 512000) return null;
        json += decoder.decode(value,{stream:true});
      }
      json += decoder.decode();
      const data = JSON.parse(json);
      return Array.isArray(data?.articles) && data.articles.length <= 100 ? data : null;
    } finally { await reader.cancel().catch(()=>{}); }
  } catch { return null; }
}
async function fetchDescription(article, approved, fetcher, maxChars) {
  const url = new URL(article.link);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !knownHosts.has(url.hostname) || !approved.has(url.hostname)) return {status:'skipped'};
  try {
    const res = await fetcher(url, {redirect:'error', signal:AbortSignal.timeout(3000), headers:{Accept:'text/html','User-Agent':'PraiseFMNews/2.7 (+https://praisefmnews.vercel.app)'}});
    if (!res.ok || !res.headers.get('content-type')?.includes('text/html') || !res.body) {
      await res.body?.cancel(); return {status:!res.ok ? `http_${res.status}` : 'not_html'};
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let html = '', bytes = 0;
    try {
      while (bytes < 196608) {
        const {done,value} = await reader.read();
        if (done) break;
        const chunk = value.subarray(0,196608-bytes);
        bytes += chunk.byteLength;
        html += decoder.decode(chunk,{stream:true});
        if (/<\/head\s*>|<body\b/i.test(html)) break;
      }
      const summary = extractDescription(html,article.title,maxChars);
      return summary ? {status:'added',summary} : {status:'no_description'};
    } finally { await reader.cancel().catch(()=>{}); }
  } catch (error) { return {status: error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'request_failed'}; }
}
export async function enrichPreviews(articles, hosts = '', fetcher = fetch, previous = null, maxChars = 260, now = Date.now()) {
  const approved = new Set(hosts.toLowerCase().split(',').map(h=>h.trim()).filter(h=>knownHosts.has(h)));
  maxChars = Number.isFinite(maxChars) ? Math.max(60,Math.min(500,Math.floor(maxChars))) : 260;
  const stats = Object.create(null);
  const previousByLink = new Map((previous?.articles || []).filter(a=>a && typeof a.link === 'string').map(a=>[a.link,a]));
  const candidates = [];
  let enriched = 0, reused = 0, supplied = 0, attempted = 0;
  for (const article of articles) {
    const host = new URL(article.link).hostname;
    const row = stats[host] ||= {total:0,supplied:0,reused:0,attempted:0,added:0,not_approved:0,limit:0,failures:{}};
    row.total++;
    if (previewText(article.summary,article.title)) { row.supplied++; supplied++; continue; }
    if (!approved.has(host)) {row.not_approved++; continue;}
    const old = previousByLink.get(article.link);
    const oldDate = Date.parse(old?.previewFetchedAt || previous?.fetchedAt || '');
    const oldSummary = old && typeof old.title === 'string' && normalize(old.title) === normalize(article.title) && now-oldDate >= 0 && now-oldDate <= CACHE_TTL ? previewText(old.summary,article.title,maxChars) : '';
    if (oldSummary) {
      article.summary = oldSummary;
      article.previewFetchedAt = new Date(oldDate).toISOString();
      row.reused++; reused++; continue;
    }
    if (candidates.length >= MAX_LOOKUPS) {row.limit++; continue;}
    candidates.push({article,row});
  }
  for (let i=0;i<candidates.length;i+=4) {
    await Promise.all(candidates.slice(i,i+4).map(async ({article,row})=>{
      row.attempted++; attempted++;
      const result = await fetchDescription(article,approved,fetcher,maxChars);
      if (result.summary) {
        article.summary=result.summary;
        article.previewFetchedAt=new Date(now).toISOString();
        row.added++; enriched++;
      } else {row.failures[result.status]=(row.failures[result.status]||0)+1;}
    }));
  }
  return {enriched,reused,supplied,attempted,stats,approved:[...approved],maxChars};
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
    const suppliedSummary = previewText(row.snippet, title) || previewText(row.description, title);
    const summary = suppliedSummary ? suppliedSummary : `Read the original report from ${source} for full details.`;
    if (!unique.has(id)) unique.set(id, { id, title, source, link, imageUrl, publishedAt: new Date(published).toISOString(), category: categoryOf(title), summary, readTimeMin: 1 });
    else if (suppliedSummary && !previewText(unique.get(id).summary, title)) unique.get(id).summary = suppliedSummary;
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
  const previous = await loadPreviousSnapshot();
  const report = await enrichPreviews(articles, process.env.PREVIEW_METADATA_HOSTS || '', fetch, previous, Number(process.env.PREVIEW_MAX_CHARS || 260));
  console.log(`Article previews: ${articles.filter(a=>previewText(a.summary,a.title)).length}/${articles.length} (metadata added: ${report.enriched}, cache reused: ${report.reused}, supplied: ${report.supplied}, attempted: ${report.attempted}).`);
  console.log(`Preview settings: ${report.approved.length} approved hosts; ${report.maxChars} characters maximum; previous snapshot ${previous ? 'available' : 'unavailable'}.`);
  for (const [host,stats] of Object.entries(report.stats).sort(([a],[b])=>a.localeCompare(b))) {
    console.log(`Preview domain ${host}: ${JSON.stringify(stats)}`);
  }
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
