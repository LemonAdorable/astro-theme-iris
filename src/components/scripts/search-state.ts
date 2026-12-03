import type { SearchMode } from './search-query'

export interface FilterState {
  date: 'all' | 'year' | '6months' | '3months' | 'month'
  tags: string[]
  types: string[]
  category: string
  mode: SearchMode
}
export interface SearchState extends FilterState {
  query: string
  open: boolean
  filtersExpanded: boolean | null
}
export const SEARCH_STATE_KEY = 'irisSearch'
export function readSearchState(value: unknown): SearchState {
  const state = value && typeof value === 'object' ? (value as Partial<SearchState>) : {}
  return {
    query: typeof state.query === 'string' ? state.query : '',
    open: state.open === true,
    filtersExpanded: typeof state.filtersExpanded === 'boolean' ? state.filtersExpanded : null,
    mode: ['keywords', 'literal', 'regex'].includes(state.mode ?? '')
      ? state.mode!
      : 'keywords',
    date: ['all', 'year', '6months', '3months', 'month'].includes(state.date ?? '')
      ? state.date!
      : 'all',
    tags: Array.isArray(state.tags)
      ? state.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    types: Array.isArray(state.types)
      ? state.types.filter((type) => ['blog', 'docs'].includes(type))
      : [],
    category: typeof state.category === 'string' ? state.category : ''
  }
}
export function matchesSearchFilters(
  item: {
    tags: string[]
    categories?: string[]
    collection: string
    publishDate?: string
  },
  filters: FilterState,
  now = new Date()
): boolean {
  if (
    filters.tags.length &&
    !filters.tags.some((selected) =>
      item.tags.some((tag) => tag.toLowerCase() === selected.toLowerCase())
    )
  )
    return false
  if (filters.types.length && !filters.types.includes(item.collection)) return false
  if (
    filters.category &&
    !item.categories?.some(
      (path) => path === filters.category || path.startsWith(filters.category + '/')
    )
  )
    return false
  if (filters.date !== 'all') {
    if (!item.publishDate) return false
    const published = new Date(item.publishDate)
    const months = filters.date === '6months' ? 6 : filters.date === '3months' ? 3 : 1
    const cutoff =
      filters.date === 'year'
        ? new Date(now.getFullYear(), 0, 1)
        : new Date(now.getTime() - months * 30 * 86400000)
    if (!Number.isFinite(published.getTime()) || published < cutoff) return false
  }
  return true
}
