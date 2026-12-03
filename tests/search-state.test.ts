import assert from 'node:assert/strict'
import { test } from 'node:test'

import { matchesSearchFilters, readSearchState } from '../src/components/scripts/search-state'

test('clearing a tag preserves query, content type and nested category', () => {
  const state = readSearchState({
    query: 'Astro',
    tags: ['教程'],
    types: ['docs'],
    category: '技术/前端',
    open: true
  })
  const restored = readSearchState(JSON.parse(JSON.stringify({ ...state, tags: [] })))
  assert.equal(restored.query, 'Astro')
  assert.deepEqual(restored.types, ['docs'])
  assert.equal(restored.category, '技术/前端')
  assert.equal(restored.open, true)
})
test('facets combine across dimensions; a parent includes descendants but not lookalikes', () => {
  const item = { tags: ['Astro'], categories: ['技术/前端/Astro'], collection: 'docs' }
  const filters = readSearchState({ tags: ['Astro'], types: ['docs'], category: '技术/前端' })
  assert.equal(matchesSearchFilters(item, filters), true)
  assert.equal(matchesSearchFilters({ ...item, collection: 'blog' }, filters), false)
  assert.equal(matchesSearchFilters({ ...item, categories: ['技术/前端工具'] }, filters), false)
  assert.equal(matchesSearchFilters({ ...item, tags: ['CSS'] }, filters), false)
})
test('invalid history state falls back safely and date filters exclude undated documents', () => {
  assert.equal(readSearchState(null).date, 'all')
  assert.deepEqual(readSearchState({ types: ['docs', 'unknown'], tags: [1, 'valid'] }).types, [
    'docs'
  ])
  assert.equal(
    matchesSearchFilters({ tags: [], collection: 'docs' }, readSearchState({ date: 'year' })),
    false
  )
})

test('history restores matching mode and an explicit collapsed filter panel', () => {
  const state = readSearchState({ query: 'C\\+\\+', mode: 'regex', filtersExpanded: false, open: true })
  assert.equal(readSearchState(JSON.parse(JSON.stringify(state))).filtersExpanded, false)
  assert.equal(readSearchState(state).mode, 'regex')
  assert.equal(readSearchState({ mode: 'unknown' }).mode, 'keywords')
  assert.equal(readSearchState({}).filtersExpanded, null)
})
