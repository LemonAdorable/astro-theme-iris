// Run against the dev server with Playwright installed (or supplied through NODE_PATH).
// SEARCH_TEST_URL defaults to http://127.0.0.1:4322; CHROMIUM_PATH selects a system browser.
const { chromium } = require('playwright')
const baseURL = process.env.SEARCH_TEST_URL || 'http://127.0.0.1:4322'
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox']
  })
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      const data = {}
      for (let i = 0; i < 12; i++)
        data['blog/fixture-' + i] = {
          title: 'Astro article ' + i,
          content: 'Astro',
          tags: ['教程', ...Array.from({ length: 100 }, (_, n) => '标签' + n)],
          categories: ['技术'],
          collection: 'blog',
          links: []
        }
      for (const [slug, tag, category] of [
        ['setup/content', '教程', '技术/前端/Astro'],
        ['setup/getting-started', '其他', '技术/前端/CSS'],
        ['integrations/links', '其他', '技术/后端']
      ])
        data['docs/' + slug] = {
          title: 'Astro ' + slug + ' C++ [TODO] a.b #topic <x>',
          content: '部署 文档 ' + 'a'.repeat(50000) + '!',
          tags: [tag],
          categories: [category],
          collection: 'docs',
          links: []
        }
      await page.route('**/contentIndex.json', (r) => r.fulfill({ json: data }))
      await page.route('**/blog/fixture-*', (r) =>
        r.fulfill({
          contentType: 'text/html',
          body: '<main><article><p>Astro article</p></article></main>'
        })
      )
      await page.goto(baseURL)
      await page.locator('.search-button').click()
      assert.equal(
        await page.locator('.search-container.active .search-filters').isVisible(),
        false
      )
      assert.equal(
        await page.locator('.search-container.active .search-selection').isVisible(),
        false
      )
      await page.locator('.search-container.active .search-bar').fill('Astro "部署 文档"')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 3 条')
      )
      await page.getByRole('button', { name: '清除关键词：部署 文档', exact: true }).click()
      assert.equal(await page.locator('.search-container.active .search-bar').inputValue(), 'Astro')
      await page.locator('.search-container.active .search-bar').fill('Astro 部署')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 3 条')
      )
      assert.equal(await page.locator('.search-container.active .search-filters').isVisible(), true)
      await page.getByRole('button', { name: '收起筛选', exact: true }).click()
      await page.locator('.search-container.active .search-bar').fill('Astro 不存在关键词')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 0 条')
      )
      assert.equal(
        await page.locator('.search-container.active .search-filters').isVisible(),
        false
      )
      await page.locator('.search-container.active .search-bar').fill('Astro')
      await page.locator('.search-container.active .search-bar').press('Tab')
      assert.equal(
        await page.locator('.search-filter-toggle').evaluate((el) => el === document.activeElement),
        true
      )
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: '选择标签', exact: true }).click()
      const tagList = page.locator('[data-facet="tags"] .facet-options')
      assert(await tagList.evaluate((el) => el.scrollHeight > el.clientHeight))
      await page.getByRole('searchbox', { name: '搜索标签', exact: true }).fill('标签99')
      assert.equal(await tagList.getByRole('button').count(), 1)
      await page.getByRole('button', { name: '添加标签：标签99', exact: true }).click()
      await page.getByRole('searchbox', { name: '搜索标签', exact: true }).fill('教程')
      assert(
        await page.getByRole('button', { name: '移除已选标签：标签99', exact: true }).isVisible()
      )
      await page.getByRole('button', { name: '移除已选标签：标签99', exact: true }).click()
      await page.getByRole('button', { name: '添加标签：教程', exact: true }).click()
      await page.locator('.search-container.active [data-filter="type"] button').click()
      await page.locator('.search-container.active #type-docs').check()
      await page.locator('.search-container.active [data-filter="type"] button').click()
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 1 条')
      )
      await page.getByRole('button', { name: '清除标签：教程', exact: true }).click()
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 3 条')
      )
      assert.equal(await page.locator('.search-container.active .search-bar').inputValue(), 'Astro')
      assert(await page.locator('.search-container.active #type-docs').isChecked())
      await page.getByRole('button', { name: '选择分类', exact: true }).click()
      await page.getByRole('searchbox', { name: '搜索分类', exact: true }).fill('Astro')
      assert(
        await page
          .getByRole('button', { name: '选择分类：技术/前端/Astro', exact: true })
          .isVisible()
      )
      await page.getByRole('searchbox', { name: '搜索分类', exact: true }).fill('')
      await page.getByRole('button', { name: '展开子分类：技术', exact: true }).click()
      await page.getByRole('button', { name: '选择分类：技术/前端', exact: true }).click()
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 2 条')
      )
      await page.locator('.search-container.active .result-card').first().click()
      await page.waitForURL('**/docs/setup/content')
      await page.goBack()
      await page.locator('.search-container.active .search-bar').waitFor({ timeout: 15000 })
      assert.equal(await page.locator('.search-container.active .search-bar').inputValue(), 'Astro')
      assert.equal(await page.evaluate(() => history.state.irisSearch.category), '技术/前端')
      assert(await page.locator('.search-container.active #type-docs').isChecked())
      await page.reload()
      await page.locator('.search-container.active .search-bar').waitFor()
      assert.equal(await page.locator('.search-container.active .search-bar').inputValue(), 'Astro')
      await page.locator('.search-container.active .search-bar').fill('')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 2 条')
      )
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      const input = page.locator('.search-container.active .search-bar')
      await input.fill('C++ [TODO] a.b #topic <x>')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 2 条')
      )
      assert.equal(await page.locator('.result-card x').count(), 0)
      const mode = page.locator('#search-mode')
      await mode.selectOption('literal')
      await input.fill('[TODO] a.b')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 2 条')
      )
      await mode.selectOption('regex')
      await input.fill('setup/(content|getting-started)')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 2 条')
      )
      await input.fill('[')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('正则表达式无效')
      )
      await input.fill('(a+)+$')
      await page.waitForFunction(
        () => document.querySelector('[data-search-summary]').textContent.includes('搜索超时'),
        { timeout: 10000 }
      )
      await mode.selectOption('keywords')
      await input.fill('C++')
      await page.waitForFunction(() =>
        document.querySelector('[data-search-summary]').textContent.includes('找到 2 条')
      )
      await page.screenshot({ path: `/tmp/iris-search-${width}.png` })
      console.log('PASS viewport', width)
      await page.close()
    }
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
