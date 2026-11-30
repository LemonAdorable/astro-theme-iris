import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkWikilinks from '../src/plugins/remark-wikilinks'
import { visit } from 'unist-util-visit'

test('wikilinks retain fragments, Unicode paths and aliases without nested links', async () => {
  const processor = unified().use(remarkParse).use(remarkWikilinks)
  const tree = await processor.run(processor.parse('[[test.mdx#overview|Alias]] [[#local]] [[中文文章]] [[../post#title]] [existing [[text]]](https://example.com) `[[code]]`'))
  const links: string[] = []
  visit(tree, 'link', (node) => { links.push(node.url) })
  assert.deepEqual(links, ['/blog/test#overview', '#local', '/blog/中文文章', '../post#title', 'https://example.com'])
})
