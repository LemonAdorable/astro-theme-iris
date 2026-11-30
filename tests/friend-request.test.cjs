const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { parseIssueBody, updateLinksFile } = require('../.github/scripts/process-friend-request.cjs').testing

test('form parser preserves multiline descriptions and ignores empty responses', () => {
  const result = parseIssueBody('### 网站名称\n\nTest\n\n### 网站描述\n\nFirst line\nSecond line\n\n### 网站头像 URL\n\n_No response_\n\n### 网站链接\n\nhttps://example.com')
  assert.equal(result.description, 'First line\nSecond line')
  assert.equal(result.name, 'Test')
  assert.equal(result.avatar, '')
  assert.equal(result.url, 'https://example.com')
})

test('approved corrections update the original issue record without duplicating or retaining stale avatar cache', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'iris-friends-'))
  const file = path.join(dir, 'links.json')
  const config = { linksFile: path.relative(process.cwd(), file), targetGroup: 'friends' }
  try {
    await fs.writeFile(file, JSON.stringify({ friends: [{ id_name: 'friends', link_list: [
      { issue_id: 42, name: 'Old', link: 'https://old.example/', avatar: 'old.png', avatar_cache: { path: '/old.png' } },
      { issue_id: 43, name: 'Other', link: 'https://other.example/' }
    ] }] }))
    const request = { name: 'New', url: 'https://new.example/', avatar: 'https://new.example/avatar.png', description: 'Updated' }
    assert.equal((await updateLinksFile(config, request, 42)).duplicate, null)
    const list = JSON.parse(await fs.readFile(file)).friends[0].link_list
    assert.equal(list.length, 2)
    assert.equal(list[0].link, request.url)
    assert.equal(list[0].avatar_cache, undefined)
    assert.equal((await updateLinksFile(config, request, 42)).duplicate.issue_id, 42)
    assert.equal((await updateLinksFile(config, { ...request, url: 'https://other.example/' }, 42)).duplicate.issue_id, 43)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('an unrelated commenter cannot trigger a correction or approve it', async () => {
  const handler = require('../.github/scripts/process-friend-request.cjs')
  const issue = { number: 42, body: '### 网站名称\nTest\n### 网站链接\nhttps://example.com\n### 友链页面 URL\nhttps://example.com/links', user: { login: 'author' }, labels: [] }
  const info = []
  const github = { rest: {
    issues: { get: async () => ({ data: issue }) },
    repos: { getCollaboratorPermissionLevel: async () => ({ data: { permission: 'read' } }) }
  } }
  for (const body of ['/recheck', '/approve', '/force-approve']) {
    await handler({ github, core: { info: (message) => info.push(message) }, context: {
      repo: { owner: 'test', repo: 'test' }, eventName: 'issue_comment',
      payload: { issue: { number: 42 }, comment: { body, user: { login: 'stranger' } } }
    } })
  }
  assert.equal(info.length, 3)
  assert.match(info[0], /Only the issue author/)
  assert.match(info[1], /no write permission/)
  assert.match(info[2], /no write permission/)
})
