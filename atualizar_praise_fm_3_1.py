#!/usr/bin/env python3
"""Praise FM News 3.1 — atualização visual. Executar na raiz do projeto 3.0."""
from pathlib import Path
import sys

root = Path.cwd()
changes = {}

def edit(filename, replacements):
    p = root / filename
    s = p.read_text(encoding='utf-8')
    for old, new in replacements:
        n = s.count(old)
        if n != 1:
            raise ValueError(f'{filename}: trecho esperado encontrado {n} vez(es). Nenhum arquivo alterado.')
        s = s.replace(old, new, 1)
    changes[p] = s

ranking = r'''// Front-page selection only: prefer recent U.S. public-interest news.
// This is an editorial heuristic, not a factual importance rating.
function selectEditorialLead(
  articles: NewsArticle[],
  hasImage: (article: NewsArticle) => boolean,
  now = Date.now(),
): NewsArticle | null {
  const candidates = articles.filter(hasImage);
  const domestic = candidates.filter((article) => {
    const published = Date.parse(article.publishedAt);
    return (article.category === "U.S. News" || article.category === "Politics") &&
      Number.isFinite(published) && now - published <= 24 * 60 * 60 * 1000 &&
      published <= now + 5 * 60 * 1000;
  });
  if (!domestic.length) return candidates[0] ?? null;

  const nationalImpact = /\b(?:white house|congress|supreme court|federal government|federal court|national security|public safety|president|senate|house of representatives|government shutdown|national weather service|emergency declaration|hurricane|wildfire|earthquake|federal reserve|inflation|unemployment|election)\b/i;
  const score = (article: NewsArticle) => {
    const ageHours = Math.max(0, (now - Date.parse(article.publishedAt)) / 3600000);
    const impactBonus = nationalImpact.test(article.title + " " + article.summary) ? 12 : 0;
    return (article.category === "U.S. News" ? 4 : 0) + impactBonus - ageHours * 2;
  };
  return [...domestic].sort((a, b) => score(b) - score(a) ||
    Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0] ?? null;
}

'''

try:
    edit('src/components/Header.tsx', [
        ('  { label: "Sports", value: "Sports" },\n];', '  { label: "Sports", value: "Sports" },\n  { label: "Technology", value: "Technology" },\n  { label: "Science", value: "Science" },\n  { label: "Health", value: "Health" },\n];'),
        ('{/* Zone 2: 5 concise single-line U.S. news desk links */}', '{/* Zone 2: Primary sections; secondary strip remains available on mobile */}'),
        ('className="hidden items-center gap-4 xl:flex"', 'className="hidden h-full min-w-0 items-center gap-3 overflow-x-auto xl:flex"'),
        ('relative cursor-pointer py-1.5 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors', 'relative flex h-full cursor-pointer items-center px-0.5 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors'),
        ('absolute inset-x-0 -bottom-[17px] h-0.5 bg-[#C8102E]', 'absolute inset-x-0 bottom-0 h-0.5 bg-[#C8102E]'),
    ])
    edit('src/App.tsx', [
        ('export default function App() {', ranking + 'export default function App() {'),
        ('  const leadArticle = showEditorialHero\n    ? displayedArticles.find(hasArticleImage) ?? null\n    : null;', '  const leadArticle = useMemo(\n    () => showEditorialHero ? selectEditorialLead(displayedArticles, hasArticleImage) : null,\n    [showEditorialHero, displayedArticles, hasArticleImage],\n  );'),
        ('      .filter((a) => a.id !== leadArticle.id)\n      .slice(0, 3);', '      .filter((a) => a.id !== leadArticle.id)\n      .slice(0, 4);'),
        ('{/* Tier 1: Front-Page Editorial Hero (Lead Story + 3 Secondary Features) */}', '{/* Tier 1: Front-Page Editorial Hero (Lead Story + 4 Secondary Features) */}'),
        ('className="flex flex-col justify-between divide-y divide-slate-200 lg:col-span-4"', 'className="flex flex-col justify-start self-start divide-y divide-slate-200 lg:col-span-4"'),
        ('className="py-5 first:pt-0 last:pb-0"', 'className="py-3.5 first:pt-0 last:pb-0"'),
        ('className="mt-2 font-display text-xl font-bold leading-snug text-[#1B2038]"', 'className="mt-1.5 font-display text-xl font-bold leading-snug text-[#1B2038]"'),
        ('className="mt-2 text-sm leading-relaxed text-slate-600 line-clamp-2"', 'className="mt-1.5 text-sm leading-snug text-slate-600 line-clamp-2"'),
    ])
except (OSError, ValueError) as e:
    sys.exit(f'ERRO: {e}')

if '--check' in sys.argv:
    print('OK: dois arquivos compativeis. Nenhum arquivo alterado.')
else:
    for p, s in changes.items():
        p.write_text(s, encoding='utf-8')
        print('Atualizado:', p.relative_to(root))
    print('OK: Praise FM News 3.1. Execute npm run lint e npm run build.')
