import assert from 'node:assert/strict'
import { test } from 'node:test'

import { escapeSearchPattern, findSearchMatches, parseSearchKeywords, removeSearchKeyword } from '../src/components/scripts/search-query'

const documents = [
  { title: 'C++ [TODO] a.b #topic <x>', content: 'Astro 部署 文档', tags: ['C++'] },
  { title: 'Astro 部署', content: 'axb C语言 指南', tags: [] },
  { title: '中文字符序列', content: 'a  b 😀 /src/app.ts', tags: [] }
]
test('keywords preserve punctuation and match substrings across fields', () => {
  assert.deepEqual(findSearchMatches(documents, 'C++ 部署 [TODO] #topic', 'keywords'), [0])
  assert.deepEqual(findSearchMatches(documents, 'a.b', 'keywords'), [0])
  assert.deepEqual(findSearchMatches(documents, '字符序', 'keywords'), [2])
  assert.deepEqual(findSearchMatches(documents, '不存在', 'keywords'), [])
})
test('literal text retains spaces, emoji and path characters', () => {
  assert.deepEqual(findSearchMatches(documents, 'a  b', 'literal'), [2])
  assert.deepEqual(findSearchMatches(documents, '😀 /src/', 'literal'), [2])
  assert.deepEqual(findSearchMatches(documents, 'a b', 'literal'), [])
})
test('regex is explicit; malformed patterns report an error; title matches rank first', () => {
  assert.deepEqual(findSearchMatches(documents, 'a.b', 'regex'), [0, 1])
  assert.deepEqual(findSearchMatches(documents, 'astro', 'keywords'), [1, 0])
  assert.throws(() => findSearchMatches(documents, '[', 'regex'), SyntaxError)
  for (const value of ['C++', '[TODO]', 'a.b', '\\', '$', '<x>', '(a+)+$']) {
    assert(new RegExp(escapeSearchPattern(value)).test(value))
  }
})

test('quoted keywords retain separators, quotes, backslashes and unfinished typing', () => {
  const query = 'Astro "部署 教程" ' + String.raw`"say \"hello\"" "C:\\Program Files" /src/app.ts`
  const keywords = parseSearchKeywords(query)
  assert.deepEqual(
    keywords.map((word) => word.value),
    ['Astro', '部署 教程', 'say "hello"', 'C:\\Program Files', '/src/app.ts']
  )
  const removed = removeSearchKeyword(query, keywords[1])
  assert.deepEqual(
    parseSearchKeywords(removed).map((word) => word.value),
    ['Astro', 'say "hello"', 'C:\\Program Files', '/src/app.ts']
  )
  assert.deepEqual(
    parseSearchKeywords('Astro "部署 教').map((word) => word.value),
    ['Astro', '部署 教']
  )
  assert.deepEqual(findSearchMatches(documents, '"a  b" 😀', 'keywords'), [2])
  assert.deepEqual(findSearchMatches(documents, '"a b"', 'keywords'), [])
})
