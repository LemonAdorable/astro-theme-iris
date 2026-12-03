export type SearchMode = 'keywords' | 'literal' | 'regex'
export interface SearchDocument {
  title: string
  content: string
  tags: string[]
}

export interface SearchKeyword {
  value: string
  start: number
  end: number
}

// Only double quotes delimit phrases. Inside them, escape quotes and backslashes.
// Other punctuation and unquoted backslashes remain literal (including file paths).
export function parseSearchKeywords(query: string): SearchKeyword[] {
  const keywords: SearchKeyword[] = []
  let i = 0
  while (i < query.length) {
    if (/\s/u.test(query[i])) {
      i++
      continue
    }
    const start = i
    let quoted = false
    let value = ''
    while (i < query.length) {
      const char = query[i]
      if (!quoted && /\s/u.test(char)) break
      if (char === '"') {
        quoted = !quoted
        i++
        continue
      }
      if (quoted && char === '\\' && (query[i + 1] === '"' || query[i + 1] === '\\')) {
        value += query[i + 1]
        i += 2
      } else {
        value += char
        i++
      }
    }
    if (value) keywords.push({ value, start, end: i })
  }
  return keywords
}
export function removeSearchKeyword(query: string, keyword: SearchKeyword): string {
  const before = query.slice(0, keyword.start).trimEnd()
  const after = query.slice(keyword.end).trimStart()
  return before && after ? before + ' ' + after : before || after
}

// Literal searches never interpret punctuation as regex or query syntax.
export function findSearchMatches(
  documents: SearchDocument[],
  query: string,
  mode: SearchMode
): number[] {
  const terms =
    mode === 'keywords'
      ? [...new Set(parseSearchKeywords(query).map((keyword) => keyword.value.toLowerCase()))]
      : [query.toLowerCase()]
  const pattern = mode === 'regex' ? new RegExp(query, 'iu') : null
  return documents
    .map((document, id) => {
      const fields = [document.title, document.content]
      const matches = pattern
        ? fields.some((field) => pattern.test(field))
        : terms.every((term) => fields.some((field) => field.toLowerCase().includes(term)))
      const titleMatch = pattern
        ? pattern.test(document.title)
        : terms.every((term) => document.title.toLowerCase().includes(term))
      return { id, matches, score: Number(titleMatch) }
    })
    .filter((item) => item.matches)
    .sort((a, b) => b.score - a.score || a.id - b.id)
    .map((item) => item.id)
}
export function escapeSearchPattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
