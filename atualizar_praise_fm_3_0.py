#!/usr/bin/env python3
"""Atualização editorial local para Praise FM News 2.9. Executar na raiz do projeto."""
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
            raise ValueError(f'{filename}: trecho esperado encontrado {n} vez(es). Nenhum arquivo será alterado.')
        s = s.replace(old, new, 1)
    changes[p] = s

try:
    edit('backend/news.ts', [
        ('  { url: "https://moxie.foxnews.com/google-publisher/science.xml", defaultCategory: "Technology", sourceFallback: "Fox News" },',
         '  { url: "https://moxie.foxnews.com/google-publisher/science.xml", defaultCategory: "Science", sourceFallback: "Fox News" },\n  { url: "https://moxie.foxnews.com/google-publisher/world.xml", defaultCategory: "World", sourceFallback: "Fox News" },\n  { url: "https://moxie.foxnews.com/google-publisher/health.xml", defaultCategory: "Health", sourceFallback: "Fox News" },'),
        ('  if (/^\\/(?:tech|science)(?:\\/|$)/i.test(path)) return "Technology";',
         '  if (/^\\/science(?:\\/|$)/i.test(path)) return "Science";\n  if (/^\\/tech(?:\\/|$)/i.test(path)) return "Technology";\n  if (/^\\/world(?:\\/|$)/i.test(path)) return "World";\n  if (/^\\/health(?:\\/|$)/i.test(path)) return "Health";'),
        ('us|politics|sports|tech|science|business|entertainment|faith|religion', 'us|politics|sports|tech|science|world|health|business|entertainment|faith|religion'),
        ('    Technology: 0,\n    Sports: 0,', '    Technology: 0,\n    Science: 0,\n    World: 0,\n    Health: 0,\n    Sports: 0,'),
    ])
    edit('src/types.ts', [('  | "Technology"\n  | "Sports"', '  | "Technology"\n  | "Science"\n  | "World"\n  | "Health"\n  | "Sports"')])
    categories = ('  "Politics",\n  "Business",\n  "Technology",\n  "Sports",', '  "Politics",\n  "World",\n  "Business",\n  "Sports",\n  "Technology",\n  "Science",\n  "Health",')
    edit('src/App.tsx', [categories,
        ('{ALL_CATEGORIES.map((cat) => {', '{ALL_CATEGORIES.filter((cat) => cat === "All" || cat === filters.category || (categoryCounts[cat] ?? 0) > 0).map((cat) => {'),
        ('{ALL_CATEGORIES.map((cat) => (', '{ALL_CATEGORIES.filter((cat) => cat === "All" || cat === filters.category || (categoryCounts[cat] ?? 0) > 0).map((cat) => (')])
    edit('src/components/AdvancedSearchPanel.tsx', [categories,
        ('{CATEGORIES.map((cat) => (', '{CATEGORIES.filter((cat) => cat === "All" || cat === filters.category || (categoryCounts[cat] ?? 0) > 0).map((cat) => (')])
    edit('src/components/Header.tsx', [('  { label: "Business", value: "Business" },\n  { label: "Technology", value: "Technology" },', '  { label: "World", value: "World" },\n  { label: "Sports", value: "Sports" },')])
except (OSError, ValueError) as e:
    sys.exit(f'ERRO: {e}')

if '--check' in sys.argv:
    print('OK: cinco arquivos compatíveis. Nenhum arquivo alterado.')
else:
    for p, s in changes.items():
        p.write_text(s, encoding='utf-8')
        print('Atualizado:', p.relative_to(root))
    print('OK: atualização editorial aplicada. Execute npm run lint e npm run build.')
