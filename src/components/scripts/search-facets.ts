interface FacetState {
  tags: string[]
  category: string
}
interface FacetDocument {
  tags: string[]
  categories?: string[]
}

export function setupSearchFacets(
  container: HTMLElement,
  documents: FacetDocument[],
  getState: () => FacetState,
  change: () => void
) {
  const tagCounts = new Map<string, number>()
  const categories = new Set<string>()
  for (const document of documents) {
    for (const tag of new Set(document.tags)) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
    for (const path of document.categories ?? []) {
      path.split('/').forEach((_, i, parts) => categories.add(parts.slice(0, i + 1).join('/')))
    }
  }
  const tags = [...tagCounts.keys()].sort(
    (a, b) => tagCounts.get(b)! - tagCounts.get(a)! || a.localeCompare(b)
  )
  const paths = [...categories].sort((a, b) => a.localeCompare(b))
  let categoryParent = ''
  const panels: { root: HTMLElement; close: () => void; render: () => void }[] = []
  const button = (label: string, click: () => void) => {
    const element = document.createElement('button')
    element.type = 'button'
    element.textContent = label
    element.addEventListener('click', click)
    return element
  }
  for (const kind of ['tags', 'category'] as const) {
    const root = container.querySelector<HTMLElement>(`[data-facet="${kind}"]`)!
    const trigger = root.querySelector<HTMLButtonElement>('.filter-multiselect-button')!
    const panel = root.querySelector<HTMLElement>('.facet-panel')!
    const input = panel.querySelector<HTMLInputElement>('.facet-search')!
    const selected = panel.querySelector<HTMLElement>('.facet-selected')!
    const navigation = panel.querySelector<HTMLElement>('.facet-navigation')!
    const list = panel.querySelector<HTMLElement>('.facet-options')!
    const close = () => {
      root.classList.remove('open')
      trigger.setAttribute('aria-expanded', 'false')
    }
    const render = () => {
      const state = getState()
      const query = input.value.trim().toLocaleLowerCase()
      selected.replaceChildren()
      navigation.replaceChildren()
      list.replaceChildren()
      const chosen = kind === 'tags' ? state.tags : state.category ? [state.category] : []
      root.querySelector('.filter-multiselect-text')!.textContent =
        chosen.length > 1
          ? `已选择 ${chosen.length} 项`
          : chosen[0]?.split('/').join(' › ') || '全部'
      chosen.forEach((value) => {
        const chip = button(value.split('/').join(' › ') + ' ×', () => {
          if (kind === 'tags') state.tags = state.tags.filter((tag) => tag !== value)
          else state.category = ''
          change()
        })
        chip.setAttribute('aria-label', `移除已选${kind === 'tags' ? '标签' : '分类'}：${value}`)
        selected.append(chip)
      })
      selected.hidden = chosen.length === 0
      if (kind === 'tags') {
        navigation.append(
          button('清空标签', () => {
            state.tags = []
            change()
          })
        )
        const matches = tags.filter(
          (tag) => !state.tags.includes(tag) && tag.toLocaleLowerCase().includes(query)
        )
        for (const tag of matches) {
          const row = button(tag, () => {
            state.tags = [...state.tags, tag]
            change()
            input.focus()
          })
          row.setAttribute('aria-label', `添加标签：${tag}`)
          list.append(row)
        }
      } else {
        const choose = (path: string) => {
          state.category = path
          change()
          close()
          trigger.focus()
        }
        navigation.append(
          button('全部分类', () => {
            categoryParent = ''
            input.value = ''
            render()
            input.focus()
          })
        )
        navigation.append(button('清空分类', () => choose('')))
        if (categoryParent && !query) {
          navigation.append(
            button('↑ 上一级', () => {
              categoryParent = categoryParent.split('/').slice(0, -1).join('/')
              render()
              input.focus()
            })
          )
          const location = document.createElement('p')
          location.textContent = categoryParent.split('/').join(' › ')
          navigation.append(
            location,
            button('选择当前分类及子分类', () => choose(categoryParent))
          )
        }
        const matches = paths.filter((path) =>
          query
            ? path.toLocaleLowerCase().includes(query)
            : path.split('/').slice(0, -1).join('/') === categoryParent
        )
        for (const path of matches) {
          const row = document.createElement('div')
          row.className = 'facet-category-row'
          const pick = button(query ? path.split('/').join(' › ') : path.split('/').at(-1)!, () =>
            choose(path)
          )
          pick.setAttribute('aria-label', `选择分类：${path}`)
          row.append(pick)
          if (paths.some((child) => child.startsWith(path + '/'))) {
            const drill = button('›', () => {
              categoryParent = path
              input.value = ''
              render()
              input.focus()
            })
            drill.setAttribute('aria-label', `展开子分类：${path}`)
            row.append(drill)
          }
          list.append(row)
        }
      }
      if (!list.childElementCount) {
        const empty = document.createElement('p')
        empty.textContent = query ? '没有匹配的选项' : '没有更多选项'
        empty.setAttribute('role', 'status')
        list.append(empty)
      }
    }
    trigger.addEventListener('click', () => {
      const opening = !root.classList.contains('open')
      panels.forEach((item) => item.close())
      container.querySelector('[data-filter="type"]')?.classList.remove('open')
      if (opening) {
        input.value = ''
        categoryParent = ''
        render()
        root.classList.add('open')
        trigger.setAttribute('aria-expanded', 'true')
        panel.style.top = '100%'
        panel.style.bottom = 'auto'
        const below = window.innerHeight - panel.getBoundingClientRect().top - 16
        const above = root.getBoundingClientRect().top - 16
        const upwards = below < 200 && above > below
        if (upwards) {
          panel.style.top = 'auto'
          panel.style.bottom = 'calc(100% + 0.25rem)'
        }
        panel.style.maxHeight = Math.max(120, Math.min(416, upwards ? above : below)) + 'px'
        input.focus()
      }
    })
    panel.querySelector('[data-facet-close]')!.addEventListener('click', () => {
      close()
      trigger.focus()
    })
    input.addEventListener('input', () => {
      list.scrollTop = 0
      render()
    })
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && root.classList.contains('open')) {
        event.preventDefault()
        event.stopPropagation()
        close()
        trigger.focus()
      }
    })
    root.addEventListener('focusout', (event) => {
      if (event.relatedTarget && !root.contains(event.relatedTarget as Node)) close()
    })
    document.addEventListener('click', (event) => {
      if (!event.composedPath().includes(root)) close()
    })
    panels.push({ root, close, render })
  }
  return {
    sync: () => panels.forEach((panel) => panel.render()),
    close: () => panels.forEach((panel) => panel.close())
  }
}
