import { createSearchClient } from './search-client'
import { setupSearchFacets } from './search-facets'
import {
  escapeSearchPattern,
  parseSearchKeywords,
  removeSearchKeyword,
  type SearchMode
} from './search-query'
import {
  matchesSearchFilters,
  readSearchState,
  SEARCH_STATE_KEY,
  type FilterState
} from './search-state'

interface ContentDetails {
  slug: string
  aliases?: string[]
  title: string
  content: string
  tags: string[]
  categories?: string[]
  links: string[]
  collection: 'blog' | 'docs'
  publishDate?: string
}

interface ContentIndex {
  [slug: string]: ContentDetails
}

interface Item {
  id: number
  slug: string
  title: string
  content: string
  tags: string[]
  [key: string]: any
}

let currentSearchTerm: string = ''

let currentSearchMode: SearchMode = 'keywords'

const p = new DOMParser()
const fetchContentCache: Map<string, Element[]> = new Map()
const numSearchResults = 8

function removeAllChildren(node: HTMLElement) {
  while (node.firstChild) {
    node.removeChild(node.firstChild)
  }
}

function registerEscapeHandler(outsideContainer: HTMLElement | null, cb: () => void) {
  if (!outsideContainer) return
  function click(this: HTMLElement, e: MouseEvent) {
    if (e.target !== this) return
    e.preventDefault()
    e.stopPropagation()
    cb()
  }

  function esc(e: KeyboardEvent) {
    const isInput =
      document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA'
    if (e.key === 'Escape' || (e.key === 'q' && !isInput)) {
      e.preventDefault()
      // Blur active element to remove navigation focus artifacts
      ;(document.activeElement as HTMLElement)?.blur()
      cb()
    }
  }

  outsideContainer?.addEventListener('click', click)
  document.addEventListener('keydown', esc)

  // Cleanup function
  return () => {
    outsideContainer?.removeEventListener('click', click)
    document.removeEventListener('keydown', esc)
  }
}

const tokenizeTerm = (term: string) => {
  if (currentSearchMode === 'regex') return []
  if (currentSearchMode === 'literal') return term ? [term] : []
  const tokens = parseSearchKeywords(term).map((keyword) => keyword.value)

  return tokens.sort((a, b) => b.length - a.length) // always highlight longest terms first
}

function escapeHTML(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function highlight(searchTerm: string, text: string, trim?: boolean) {
  const terms = tokenizeTerm(searchTerm)
  let snippet = text
  let prefix = ''
  let suffix = ''
  if (trim && text.length > 400) {
    const firstMatch = terms
      .map((term) => text.toLowerCase().indexOf(term.toLowerCase()))
      .filter((index) => index >= 0)
    const start = Math.max(0, (firstMatch.length ? Math.min(...firstMatch) : 0) - 100)
    snippet = text.slice(start, start + 400)
    prefix = start ? '…' : ''
    suffix = start + 400 < text.length ? '…' : ''
  }
  if (!terms.length) return prefix + escapeHTML(snippet) + suffix
  const regex = new RegExp(terms.map(escapeSearchPattern).join('|'), 'gi')
  let html = prefix
  let offset = 0
  for (const match of snippet.matchAll(regex)) {
    html +=
      escapeHTML(snippet.slice(offset, match.index)) +
      `<span class="highlight">${escapeHTML(match[0])}</span>`
    offset = match.index + match[0].length
  }
  return html + escapeHTML(snippet.slice(offset)) + suffix
}

function highlightHTML(searchTerm: string, el: HTMLElement) {
  const tokenizedTerms = tokenizeTerm(searchTerm)
  const html = p.parseFromString(el.innerHTML, 'text/html')

  const createHighlightSpan = (text: string) => {
    const span = document.createElement('span')
    span.className = 'highlight'
    span.textContent = text
    return span
  }

  const highlightTextNodes = (node: Node, term: string) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const nodeText = node.nodeValue ?? ''
      const regex = new RegExp(escapeSearchPattern(term), 'gi')
      const matches = nodeText.match(regex)
      if (!matches || matches.length === 0) return
      const spanContainer = document.createElement('span')
      let lastIndex = 0
      for (const match of matches) {
        const matchIndex = nodeText.indexOf(match, lastIndex)
        spanContainer.appendChild(document.createTextNode(nodeText.slice(lastIndex, matchIndex)))
        spanContainer.appendChild(createHighlightSpan(match))
        lastIndex = matchIndex + match.length
      }
      spanContainer.appendChild(document.createTextNode(nodeText.slice(lastIndex)))
      node.parentNode?.replaceChild(spanContainer, node)
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      if ((node as HTMLElement).classList.contains('highlight')) return
      Array.from(node.childNodes).forEach((child) => highlightTextNodes(child, term))
    }
  }

  for (const term of tokenizedTerms) {
    highlightTextNodes(html.body, term)
  }

  return html.body
}

// Get current slug from URL
function getCurrentSlug(): string {
  const path = window.location.pathname
  if (path === '/' || path === '') return 'index'
  return path.replace(/^\//, '').replace(/\/$/, '') || 'index'
}

// Resolve relative URL
function resolveUrl(slug: string): string {
  const baseUrl = window.location.origin
  if (slug.startsWith('/')) {
    return `${baseUrl}${slug}`
  }
  return `${baseUrl}/${slug}`
}

// Normalize relative URLs in HTML
function normalizeRelativeURLs(el: Element | Document, destination: string | URL) {
  const base = typeof destination === 'string' ? new URL(destination) : destination
  el.querySelectorAll('[href=""], [href^="./"], [href^="../"]').forEach((item) => {
    const href = item.getAttribute('href')
    if (href) {
      const rebased = new URL(href, base)
      item.setAttribute('href', rebased.pathname + rebased.hash)
    }
  })
  el.querySelectorAll('[src=""], [src^="./"], [src^="../"]').forEach((item) => {
    const src = item.getAttribute('src')
    if (src) {
      const rebased = new URL(src, base)
      item.setAttribute('src', rebased.pathname + rebased.hash)
    }
  })
}

async function setupSearch(searchElement: Element, _currentSlug: string, data: ContentIndex) {
  const searchRoot = searchElement as HTMLElement
  if (searchRoot.dataset.searchReady === 'true') return

  const container = searchElement.querySelector('.search-container') as HTMLElement
  if (!container) return

  // Ensure container is completely hidden on initial load
  container.style.visibility = 'hidden'
  container.style.opacity = '0'

  const searchButton = searchElement.querySelector('.search-button') as HTMLButtonElement
  if (!searchButton) return

  const searchBar = searchElement.querySelector('.search-bar') as HTMLInputElement
  if (!searchBar) return

  const searchLayout = searchElement.querySelector('.search-layout') as HTMLElement
  if (!searchLayout) return

  // Initialize filters
  const filtersContainer = searchElement.querySelector('.search-filters') as HTMLElement
  const dateSelect = filtersContainer?.querySelector('[data-filter="date"]') as HTMLSelectElement
  const typeMultiselect = filtersContainer?.querySelector('[data-filter="type"]') as HTMLElement

  let currentFilters: FilterState = readSearchState(history.state?.[SEARCH_STATE_KEY])
  const facets = setupSearchFacets(
    container,
    Object.values(data),
    () => currentFilters,
    triggerSearch
  )
  const filterToggle = container.querySelector<HTMLButtonElement>('.search-filter-toggle')!
  let filtersExpanded = readSearchState(history.state?.[SEARCH_STATE_KEY]).filtersExpanded
  const modeSelect = container.querySelector<HTMLSelectElement>('#search-mode')!
  const queryClient = createSearchClient(Object.values(data))
  function setFiltersExpanded(expanded: boolean) {
    filterToggle.setAttribute('aria-expanded', String(expanded))
    filterToggle.setAttribute('aria-label', expanded ? '收起筛选' : '展开筛选')
    filtersContainer.hidden = !expanded
    if (!expanded) facets.close()
  }
  filterToggle.addEventListener('click', () => {
    filtersExpanded = !!filtersContainer.hidden
    setFiltersExpanded(filtersExpanded)
    saveSearch()
  })
  modeSelect.addEventListener('change', () => {
    currentFilters.mode = modeSelect.value as SearchMode
    triggerSearch()
  })
  const chips = container.querySelector<HTMLElement>('[data-search-chips]')!
  const summary = container.querySelector<HTMLElement>('[data-search-summary]')!
  function saveSearch(open = container.classList.contains('active')) {
    history.replaceState(
      {
        ...history.state,
        [SEARCH_STATE_KEY]: {
          ...currentFilters,
          query: searchBar.value,
          filtersExpanded,
          open
        }
      },
      ''
    )
  }
  function syncFilters() {
    const filterCount =
      currentFilters.tags.length +
      currentFilters.types.length +
      Number(!!currentFilters.category) +
      Number(currentFilters.date !== 'all')
    filterToggle.textContent = filterCount ? `筛选 · ${filterCount}` : '筛选'
    modeSelect.value = currentFilters.mode
    currentSearchMode = currentFilters.mode
    searchBar.placeholder =
      currentFilters.mode === 'regex'
        ? '输入正则表达式，如 Astro|部署'
        : currentFilters.mode === 'literal'
          ? '输入完整文本，保留空格和符号…'
          : '搜索文章、文档…'
    dateSelect.value = currentFilters.date
    facets.sync()
    for (const [root, selected] of [[typeMultiselect, currentFilters.types]] as const) {
      root.querySelectorAll<HTMLInputElement>('input').forEach((input) => {
        input.checked =
          input.value === 'all' ? selected.length === 0 : selected.includes(input.value)
      })
      const text = root.querySelector<HTMLElement>('.filter-multiselect-text')!
      text.textContent =
        selected.length === 0
          ? '全部'
          : selected.length > 1
            ? `已选择 ${selected.length} 项`
            : root.querySelector<HTMLInputElement>('input:checked')?.nextElementSibling
                ?.textContent || selected[0]
    }
    chips.replaceChildren()
    const addChip = (label: string, clear: () => void) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label + ' ×'
      button.setAttribute('aria-label', '清除' + label)
      button.addEventListener('click', () => {
        clear()
        triggerSearch()
      })
      chips.append(button)
    }
    if (currentFilters.mode === 'keywords') {
      parseSearchKeywords(searchBar.value).forEach((keyword) => {
        addChip('关键词：' + keyword.value, () => {
          searchBar.value = removeSearchKeyword(searchBar.value, keyword)
        })
      })
    } else if (searchBar.value) {
      const label = currentFilters.mode === 'regex' ? '正则' : '文本'
      addChip(label + '：' + searchBar.value, () => {
        searchBar.value = ''
      })
    }
    currentFilters.tags.forEach((tag) =>
      addChip('标签：' + tag, () => {
        currentFilters.tags = currentFilters.tags.filter((value) => value !== tag)
      })
    )
    currentFilters.types.forEach((type) =>
      addChip('类型：' + (type === 'docs' ? '文档' : '文章'), () => {
        currentFilters.types = currentFilters.types.filter((value) => value !== type)
      })
    )
    if (currentFilters.category)
      addChip('分类：' + currentFilters.category.split('/').join(' › '), () => {
        currentFilters.category = ''
      })
    if (currentFilters.date !== 'all')
      addChip('时间：' + dateSelect.selectedOptions[0].textContent, () => {
        currentFilters.date = 'all'
      })
  }

  // Initialize date select
  if (dateSelect) {
    dateSelect.addEventListener('change', () => {
      currentFilters.date = dateSelect.value as FilterState['date']
      triggerSearch()
    })
  }

  // Initialize type multiselect
  if (typeMultiselect) {
    const typeButton = typeMultiselect.querySelector('.filter-multiselect-button') as HTMLElement
    const typeDropdown = typeMultiselect.querySelector(
      '.filter-multiselect-dropdown'
    ) as HTMLElement
    const typeText = typeMultiselect.querySelector('.filter-multiselect-text') as HTMLElement
    const typeAllCheckbox = typeDropdown.querySelector('#type-all') as HTMLInputElement

    // Handle "全部" checkbox
    typeAllCheckbox.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked
      if (checked) {
        // Uncheck all other types
        typeDropdown
          .querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not(#type-all)')
          .forEach((cb) => {
            cb.checked = false
          })
        currentFilters.types = []
        typeText.textContent = '全部'
      }
      triggerSearch()
    })

    // Handle individual type checkboxes
    typeDropdown
      .querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not(#type-all)')
      .forEach((checkbox) => {
        checkbox.addEventListener('change', () => {
          // Uncheck "全部" if any type is selected
          if (checkbox.checked) {
            typeAllCheckbox.checked = false
          }

          // Update selected types
          const selectedTypes = Array.from(
            typeDropdown.querySelectorAll<HTMLInputElement>(
              'input[type="checkbox"]:not(#type-all):checked'
            )
          ).map((cb) => cb.value)
          currentFilters.types = selectedTypes

          // Update button text
          if (selectedTypes.length === 0) {
            typeAllCheckbox.checked = true
            typeText.textContent = '全部'
          } else if (selectedTypes.length === 1) {
            typeText.textContent = checkbox.nextElementSibling?.textContent || '全部'
          } else {
            typeText.textContent = `已选择 ${selectedTypes.length} 项`
          }

          triggerSearch()
        })
      })

    // Toggle dropdown
    typeButton.addEventListener('click', (e) => {
      e.stopPropagation()
      typeMultiselect.classList.toggle('open')
      facets.close()
    })

    // Close dropdown when clicking outside
    document.addEventListener('click', (e) => {
      if (!typeMultiselect.contains(e.target as Node)) {
        typeMultiselect.classList.remove('open')
      }
    })
  }

  const idDataMap = Object.keys(data)
  const appendLayout = (el: HTMLElement) => {
    searchLayout.appendChild(el)
  }

  const enablePreview = searchLayout.dataset.preview === 'true'
  let preview: HTMLDivElement | undefined = undefined
  let previewInner: HTMLDivElement | undefined = undefined
  let markersContainer: HTMLDivElement | undefined = undefined
  const results = document.createElement('div')
  results.className = 'results-container'
  appendLayout(results)

  // Store scroll positions for each article
  const scrollPositions = new Map<string, number>()
  let currentPreviewSlug: string | null = null

  if (enablePreview) {
    preview = document.createElement('div')
    preview.className = 'preview-container'
    appendLayout(preview)

    // Create markers container as separate column
    markersContainer = document.createElement('div')
    markersContainer.className = 'markers-container'
    appendLayout(markersContainer)

    // Save scroll position when user scrolls
    preview.addEventListener('scroll', () => {
      if (currentPreviewSlug && preview) {
        scrollPositions.set(currentPreviewSlug, preview.scrollTop)
      }
    })
  }

  function hideSearch(persist = true) {
    searchRevision++
    previewRevision++
    queryClient.stop()
    if (timeout !== null) clearTimeout(timeout)
    if (persist) saveSearch(false)
    container.classList.remove('active')
    // Close all multiselect dropdowns
    facets.close()
    if (typeMultiselect) {
      typeMultiselect.classList.remove('open')
    }
    requestAnimationFrame(() => {
      container.style.visibility = 'hidden'
      container.style.opacity = '0'
      container.style.pointerEvents = 'none'
    })
    removeAllChildren(results)
    if (preview) {
      removeAllChildren(preview)
    }
    if (markersContainer) {
      removeAllChildren(markersContainer)
    }
    // Clean up markers
    if (scrollbarMarkersContainer) {
      scrollbarMarkersContainer.remove()
      scrollbarMarkersContainer = null
    }
    viewportIndicatorEl = null
    if (scrollHandler && preview) {
      preview.removeEventListener('scroll', scrollHandler)
      scrollHandler = null
    }
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
    }
    scrollbarMarkers = []
    highlightElements = []
    searchLayout.classList.remove('display-results')
    // Reset to centered state - find searchSpace from container (which may be in body)
    const searchSpace = container.querySelector('.search-space') as HTMLElement
    if (searchSpace) {
      searchSpace.classList.add('centered')
    }
    if (persist) searchButton.focus()
  }

  function showSearch() {
    // Keep the modal outside the persisted header. Astro view transitions replace
    // the body, so reattach it if a previous navigation detached the node.
    if (container.parentElement !== document.body) {
      document.body.appendChild(container)
    }

    // Use requestAnimationFrame to ensure visibility applies smoothly
    requestAnimationFrame(() => {
      container.classList.add('active')
      container.style.visibility = 'visible'
      container.style.opacity = '1'
      container.style.pointerEvents = 'auto'
    })
    // Start in centered state - find searchSpace from container (which may be in body)
    const searchSpace = container.querySelector('.search-space') as HTMLElement
    if (searchSpace) {
      searchSpace.classList.add('centered')
    }
    container.classList.add('active')
    triggerSearch()
    requestAnimationFrame(() => searchBar.focus())
  }

  let currentHover: HTMLElement | null = null
  async function shortcutHandler(e: KeyboardEvent) {
    if (e.key === 'k' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      e.preventDefault()
      const searchBarOpen = container.classList.contains('active')
      searchBarOpen ? hideSearch() : showSearch()
      return
    } else if (e.shiftKey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      filtersExpanded = true
      showSearch()
      const tagButton = container.querySelector<HTMLButtonElement>('[data-facet="tags"] > button')
      if (tagButton?.getAttribute('aria-expanded') !== 'true') tagButton?.click()
      return
    }

    if (currentHover) {
      currentHover.classList.remove('focus')
    }

    if (!container.classList.contains('active')) return
    if (document.activeElement !== searchBar && !results.contains(document.activeElement)) return
    if (e.isComposing) return
    if (e.key === 'Enter') {
      const active = results.contains(document.activeElement)
        ? (document.activeElement as HTMLElement)
        : results.querySelector<HTMLElement>('.result-card')
      if (!active || active.classList.contains('no-match')) return
      e.preventDefault()
      active.click()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const active = results.contains(document.activeElement) ? document.activeElement : null
      const target = (
        e.key === 'ArrowDown'
          ? (active?.nextElementSibling ?? (!active ? results.firstElementChild : null))
          : active?.previousElementSibling
      ) as HTMLElement | null
      if (target && !target.classList.contains('no-match')) {
        target.focus()
        await displayPreview(target)
      } else if (e.key === 'ArrowUp' && active === results.firstElementChild) {
        searchBar.focus()
      }
    }
  }

  const formatForDisplay = (term: string, id: number) => {
    const slug = idDataMap[id]
    return {
      id,
      slug,
      title: highlight(term, data[slug].title ?? ''),
      content: highlight(term, data[slug].content ?? '', true),
      tags: []
    }
  }

  const resultToHTML = ({ slug, title, tags }: Item) => {
    const htmlTags = tags.length > 0 ? `<ul class="tags">${tags.join('')}</ul>` : ``
    const itemTile = document.createElement('a')
    itemTile.classList.add('result-card')
    itemTile.id = slug
    itemTile.href = resolveUrl(slug)
    itemTile.innerHTML = `
      <h3 class="card-title">${title}</h3>
      ${htmlTags}
    `
    itemTile.addEventListener('click', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      saveSearch(true)
      hideSearch(false)
    })

    async function onMouseEnter(ev: MouseEvent) {
      if (!ev.target) return
      const target = (ev.target as HTMLElement).closest('.result-card') as HTMLElement
      if (!target) return
      updateActiveHighlight(target)
      await displayPreview(target)
    }

    itemTile.addEventListener('mouseenter', onMouseEnter)
    return itemTile
  }

  async function displayResults(finalResults: Item[]) {
    removeAllChildren(results)
    if (finalResults.length === 0) {
      results.innerHTML = `<a class="result-card no-match">
          <h3>没有找到结果</h3>
          <p>试试其他搜索词？</p>
      </a>`
    } else {
      results.append(...finalResults.map(resultToHTML))
    }

    if (finalResults.length === 0 && preview) {
      removeAllChildren(preview)
    } else {
      const firstChild = results.firstElementChild as HTMLElement
      if (firstChild) {
        currentHover = firstChild
        await displayPreview(firstChild)
      }
    }
  }

  // Update highlight for the active preview
  function updateActiveHighlight(activeElement: HTMLElement | null) {
    // Remove focus from all result cards
    const allCards = results.querySelectorAll('.result-card')
    allCards.forEach((card) => card.classList.remove('focus'))

    // Add focus to the active element
    if (activeElement && activeElement.classList.contains('result-card')) {
      activeElement.classList.add('focus')
      currentHover = activeElement
    }
  }

  function applyFilters(resultIds: number[]): number[] {
    return resultIds.filter(
      (id) => data[idDataMap[id]] && matchesSearchFilters(data[idDataMap[id]], currentFilters)
    )
  }

  function triggerSearch() {
    if (timeout !== null) clearTimeout(timeout)
    syncFilters()
    saveSearch()
    void onType()
  }

  async function fetchContent(slug: string): Promise<Element[]> {
    if (fetchContentCache.has(slug)) {
      return fetchContentCache.get(slug) as Element[]
    }

    const targetUrl = resolveUrl(slug)
    const contents = await fetch(targetUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`Could not fetch ${targetUrl}: ${res.status}`)
        return res.text()
      })
      .then((contents) => {
        if (contents === undefined) {
          throw new Error(`Could not fetch ${targetUrl}`)
        }
        const html = p.parseFromString(contents ?? '', 'text/html')
        normalizeRelativeURLs(html, targetUrl)
        // Get main content area - adjust selector based on your HTML structure
        const mainContent =
          html.querySelector('#content, article .prose, article, main article, main') || html.body

        // Remove TOC and sidebar elements
        const elementsToRemove = mainContent.querySelectorAll(
          'aside, #sidebar, toc-heading, .toc, [class*="toc"], [id*="toc"], [class*="sidebar"], [id*="sidebar"], nav[class*="toc"]'
        )
        elementsToRemove.forEach((el) => el.remove())

        // Filter out TOC-related elements from children
        const contentElements: Element[] = []
        for (const child of Array.from(mainContent.children)) {
          // Skip TOC, sidebar, and other navigation elements
          if (
            child.id === 'content-header' ||
            child.classList.contains('toc') ||
            child.classList.contains('sidebar') ||
            child.tagName === 'ASIDE' ||
            (child.tagName === 'NAV' &&
              (child.classList.contains('toc') || child.id?.includes('toc')))
          ) {
            continue
          }
          contentElements.push(child)
        }

        return contentElements
      })

    fetchContentCache.set(slug, contents)
    return contents
  }

  // Generate breadcrumb for docs
  function generateBreadcrumb(slug: string, title: string): HTMLElement | null {
    if (!slug.startsWith('docs/')) return null

    const pathParts = slug.replace('docs/', '').split('/')
    const breadcrumb = document.createElement('nav')
    breadcrumb.className = 'preview-breadcrumb'
    breadcrumb.setAttribute('aria-label', '路径导航')

    // Category mapping
    const categoryMap: Record<string, string> = {
      setup: 'Setup',
      integrations: 'Integrations',
      advanced: 'Advanced'
    }

    // Add "Docs" as first breadcrumb
    const docsLink = document.createElement('a')
    docsLink.href = resolveUrl('docs')
    docsLink.className = 'breadcrumb-link'
    docsLink.textContent = 'Docs'
    breadcrumb.appendChild(docsLink)

    // Add category if exists
    if (pathParts.length > 0 && pathParts[0]) {
      const separator1 = document.createElement('span')
      separator1.className = 'breadcrumb-separator'
      separator1.textContent = ' / '
      breadcrumb.appendChild(separator1)

      const category = pathParts[0]
      const categoryTitle =
        categoryMap[category] || category.charAt(0).toUpperCase() + category.slice(1)
      const categoryLink = document.createElement('a')
      categoryLink.href = resolveUrl(`docs/${category}`)
      categoryLink.className = 'breadcrumb-link'
      categoryLink.textContent = categoryTitle
      breadcrumb.appendChild(categoryLink)
    }

    // Add current page (only if it's not the same as category)
    if (
      pathParts.length > 1 ||
      (pathParts.length === 1 && pathParts[0] !== title.toLowerCase().replace(/\s+/g, '-'))
    ) {
      const separator2 = document.createElement('span')
      separator2.className = 'breadcrumb-separator'
      separator2.textContent = ' / '
      breadcrumb.appendChild(separator2)

      const currentPage = document.createElement('span')
      currentPage.className = 'breadcrumb-current'
      currentPage.textContent = title
      breadcrumb.appendChild(currentPage)
    }

    return breadcrumb
  }

  // Scrollbar markers
  let scrollbarMarkersContainer: HTMLElement | null = null
  let scrollbarMarkers: HTMLElement[] = []
  let highlightElements: HTMLElement[] = []
  let scrollHandler: (() => void) | null = null
  let resizeObserver: ResizeObserver | null = null

  function createScrollbarMarkers() {
    if (!preview || !previewInner || !markersContainer) return

    // Remove existing markers and event listener
    if (scrollbarMarkersContainer) {
      scrollbarMarkersContainer.remove()
    }
    if (scrollHandler && preview) {
      preview.removeEventListener('scroll', scrollHandler)
      scrollHandler = null
    }
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
    }

    // Find all highlight elements
    highlightElements = Array.from(preview.querySelectorAll('.highlight')) as HTMLElement[]

    if (highlightElements.length === 0) {
      // Clear markers container if no highlights
      removeAllChildren(markersContainer)
      return
    }

    // Create markers container inside the separate markers column
    scrollbarMarkersContainer = document.createElement('div')
    scrollbarMarkersContainer.className = 'scrollbar-markers'
    removeAllChildren(markersContainer)
    markersContainer.appendChild(scrollbarMarkersContainer)

    // Create markers for each highlight
    scrollbarMarkers = highlightElements.map((highlight, index) => {
      const marker = document.createElement('div')
      marker.className = 'scrollbar-marker'
      marker.dataset.index = String(index)
      marker.title = `匹配项 ${index + 1}`

      // Calculate position
      const position = calculateMarkerPosition(highlight)
      marker.style.top = `${position}%`

      // Click handler to scroll to highlight and flash it
      marker.addEventListener('click', () => {
        highlight.scrollIntoView({ block: 'center', behavior: 'smooth' })
        // Flash the highlight after scroll completes
        setTimeout(() => {
          highlight.classList.remove('flash-highlight')
          // Force reflow so re-adding the class restarts the animation
          void highlight.offsetWidth
          highlight.classList.add('flash-highlight')
          highlight.addEventListener(
            'animationend',
            () => {
              highlight.classList.remove('flash-highlight')
            },
            { once: true }
          )
        }, 300)
      })

      scrollbarMarkersContainer!.appendChild(marker)
      return marker
    })

    // Create viewport indicator (custom scrollbar thumb replacement)
    createViewportIndicator()

    // Update markers on scroll
    scrollHandler = () => {
      updateScrollbarMarkers()
      updateViewportIndicator()
    }
    preview.addEventListener('scroll', scrollHandler, { passive: true })

    // Update marker positions on resize
    resizeObserver = new ResizeObserver(() => {
      // Recalculate all marker positions when content or viewport changes
      highlightElements.forEach((highlight, index) => {
        const marker = scrollbarMarkers[index]
        if (marker) {
          const position = calculateMarkerPosition(highlight)
          marker.style.top = `${position}%`
        }
      })
      updateScrollbarMarkers()
      updateViewportIndicator()
    })

    // Observe both preview container (for viewport size) and previewInner (for content size)
    if (preview) {
      resizeObserver.observe(preview)
    }
    if (previewInner) {
      resizeObserver.observe(previewInner)
    }

    // Initial update
    updateScrollbarMarkers()
    updateViewportIndicator()
  }

  function calculateMarkerPosition(element: HTMLElement): number {
    if (!preview || !previewInner || !markersContainer) return 0

    // Get element's position relative to previewInner in document coordinates
    let offsetTop = 0
    let currentElement: HTMLElement | null = element

    // Calculate offset from previewInner
    while (currentElement && currentElement !== previewInner && currentElement !== preview) {
      offsetTop += currentElement.offsetTop
      currentElement = currentElement.offsetParent as HTMLElement | null
    }

    // Calculate position as percentage of total scrollable height
    const scrollHeight = preview.scrollHeight

    // Map document position to markers container position
    // Markers container height equals viewport height (clientHeight)
    // So we map: document position -> markers container position
    const position = scrollHeight > 0 ? (offsetTop / scrollHeight) * 100 : 0

    return Math.max(0, Math.min(100, position))
  }

  function updateScrollbarMarkers() {
    if (!preview || !previewInner || highlightElements.length === 0) return

    const viewportTop = preview.scrollTop
    const viewportBottom = preview.scrollTop + preview.clientHeight
    const previewInnerRect = previewInner.getBoundingClientRect()

    highlightElements.forEach((highlight, index) => {
      const marker = scrollbarMarkers[index]
      if (!marker) return

      // Calculate highlight position relative to previewInner
      const highlightRect = highlight.getBoundingClientRect()
      const highlightTop = highlightRect.top - previewInnerRect.top + preview.scrollTop
      const highlightBottom = highlightTop + highlight.offsetHeight

      // Check if highlight is visible in viewport
      const isVisible = highlightBottom >= viewportTop && highlightTop <= viewportBottom

      if (isVisible) {
        marker.classList.add('active')
      } else {
        marker.classList.remove('active')
      }
    })
  }

  let viewportIndicatorEl: HTMLElement | null = null

  function createViewportIndicator() {
    if (!preview || !scrollbarMarkersContainer) return

    // Remove existing indicator
    if (viewportIndicatorEl) {
      viewportIndicatorEl.remove()
      viewportIndicatorEl = null
    }

    // Create viewport indicator element
    viewportIndicatorEl = document.createElement('div')
    viewportIndicatorEl.className = 'viewport-indicator'

    // Create red center line
    const line = document.createElement('div')
    line.className = 'viewport-indicator-line'
    viewportIndicatorEl.appendChild(line)

    scrollbarMarkersContainer.appendChild(viewportIndicatorEl)

    // Make it draggable
    let isDragging = false
    let dragStartY = 0
    let dragStartScrollTop = 0

    viewportIndicatorEl.addEventListener('mousedown', (e: MouseEvent) => {
      e.preventDefault()
      isDragging = true
      dragStartY = e.clientY
      dragStartScrollTop = preview!.scrollTop
      viewportIndicatorEl!.classList.add('dragging')

      const onMouseMove = (e: MouseEvent) => {
        if (!isDragging || !preview || !scrollbarMarkersContainer) return
        const containerHeight = scrollbarMarkersContainer.clientHeight
        const scrollHeight = preview.scrollHeight
        const clientHeight = preview.clientHeight
        const maxScrollTop = scrollHeight - clientHeight

        // How many pixels of scroll per pixel of drag
        const scrollRatio =
          maxScrollTop / (containerHeight - containerHeight * (clientHeight / scrollHeight))
        const deltaY = e.clientY - dragStartY
        const newScrollTop = Math.max(
          0,
          Math.min(maxScrollTop, dragStartScrollTop + deltaY * scrollRatio)
        )

        preview.scrollTop = newScrollTop
      }

      const onMouseUp = () => {
        isDragging = false
        viewportIndicatorEl?.classList.remove('dragging')
        document.removeEventListener('mousemove', onMouseMove)
        document.removeEventListener('mouseup', onMouseUp)
      }

      document.addEventListener('mousemove', onMouseMove)
      document.addEventListener('mouseup', onMouseUp)
    })

    // Also support clicking on the markers container track to jump
    scrollbarMarkersContainer.addEventListener('mousedown', (e: MouseEvent) => {
      if (e.target !== scrollbarMarkersContainer) return
      if (!preview) return
      const rect = scrollbarMarkersContainer!.getBoundingClientRect()
      const clickY = e.clientY - rect.top
      const clickRatio = clickY / rect.height
      const scrollHeight = preview.scrollHeight
      const clientHeight = preview.clientHeight
      const maxScrollTop = scrollHeight - clientHeight
      preview.scrollTo({
        top: maxScrollTop * clickRatio,
        behavior: 'smooth'
      })
    })

    // Enable pointer events on the container for track clicking
    scrollbarMarkersContainer.style.pointerEvents = 'auto'
  }

  function updateViewportIndicator() {
    if (!preview || !viewportIndicatorEl || !scrollbarMarkersContainer) return

    const scrollHeight = preview.scrollHeight
    const clientHeight = preview.clientHeight
    const scrollTop = preview.scrollTop
    const containerHeight = scrollbarMarkersContainer.clientHeight

    if (scrollHeight <= clientHeight) {
      // Content fits, indicator covers everything
      viewportIndicatorEl.style.top = '0px'
      viewportIndicatorEl.style.height = '100%'
      return
    }

    // Calculate indicator size and position
    const viewportRatio = clientHeight / scrollHeight
    const indicatorHeight = Math.max(20, containerHeight * viewportRatio)
    const maxIndicatorTop = containerHeight - indicatorHeight
    const scrollRatio = scrollTop / (scrollHeight - clientHeight)
    const indicatorTop = maxIndicatorTop * scrollRatio

    viewportIndicatorEl.style.top = `${indicatorTop}px`
    viewportIndicatorEl.style.height = `${indicatorHeight}px`
  }

  let previewRevision = 0
  async function displayPreview(el: HTMLElement | null) {
    const revision = ++previewRevision
    if (!searchLayout || !enablePreview || !el || !preview) return
    const slug = el.id
    if (!slug) return

    // Save current scroll position before switching
    if (currentPreviewSlug && currentPreviewSlug !== slug) {
      scrollPositions.set(currentPreviewSlug, preview.scrollTop)
    }

    // Update highlight before fetching content
    updateActiveHighlight(el)

    // Check if we have a saved scroll position for this article
    const savedScrollPosition = scrollPositions.get(slug)
    const isReturningToArticle = savedScrollPosition !== undefined

    try {
      const innerDiv = await fetchContent(slug).then((contents) =>
        contents.flatMap((el) => [...highlightHTML(currentSearchTerm, el as HTMLElement).children])
      )
      if (revision !== previewRevision || !el.isConnected) return
      previewInner = document.createElement('div')
      previewInner.classList.add('preview-inner')

      // Add breadcrumb for docs
      const breadcrumb = generateBreadcrumb(slug, data[slug]?.title || '')
      if (breadcrumb) {
        previewInner.appendChild(breadcrumb)
      }

      previewInner.append(...innerDiv)
      preview.replaceChildren(previewInner)

      // Update current preview slug
      currentPreviewSlug = slug

      // Create scrollbar markers after content is loaded and layout is complete
      requestAnimationFrame(() => {
        // Wait for layout to settle
        setTimeout(() => {
          createScrollbarMarkers()

          // Restore scroll position if returning to this article, otherwise scroll to highlight
          if (isReturningToArticle && savedScrollPosition !== undefined) {
            if (preview) {
              preview.scrollTop = savedScrollPosition
              updateScrollbarMarkers()
            }
          } else {
            // scroll to longest highlight for new articles
            const highlights = [...preview.getElementsByClassName('highlight')].sort(
              (a, b) => b.innerHTML.length - a.innerHTML.length
            )
            if (highlights[0]) {
              highlights[0].scrollIntoView({ block: 'start' })
              // Update markers after scroll
              setTimeout(() => {
                updateScrollbarMarkers()
              }, 100)
            }
          }
        }, 50)
      })
    } catch (error) {
      if (revision !== previewRevision || !el.isConnected) return
      console.error('Error fetching preview:', error)
      previewInner = document.createElement('div')
      previewInner.classList.add('preview-inner')
      previewInner.textContent = '无法加载预览'
      preview.replaceChildren(previewInner)
      currentPreviewSlug = null
    }
  }

  let searchRevision = 0
  async function onType() {
    const revision = ++searchRevision
    if (!searchLayout) return
    currentSearchTerm = searchBar.value
    const hasSearchTerm =
      currentFilters.mode === 'literal' || currentFilters.mode === 'regex'
        ? currentSearchTerm !== ''
        : currentSearchTerm.trim() !== ''
    const hasActiveFilters =
      currentFilters.date !== 'all' ||
      currentFilters.tags.length > 0 ||
      currentFilters.types.length > 0 ||
      currentFilters.category !== ''

    // Animate search space when user starts typing - find searchSpace from container (which may be in body)
    const searchSpace = container.querySelector('.search-space') as HTMLElement
    let searching = searchSpace && (hasSearchTerm || hasActiveFilters)
    if (searching) {
      searchSpace.classList.remove('centered')
    } else if (searchSpace && !hasSearchTerm && !hasActiveFilters) {
      searchSpace.classList.add('centered')
    }

    searchLayout.classList.toggle('display-results', hasSearchTerm || hasActiveFilters)
    setFiltersExpanded(filtersExpanded ?? !!searching)

    let allIds: number[] = []

    if (hasSearchTerm) {
      try {
        allIds = await queryClient.search(currentSearchTerm, currentFilters.mode)
      } catch (error) {
        if (revision !== searchRevision) return
        summary.textContent = error instanceof Error ? error.message : '搜索失败，请重试'
        summary.parentElement!.hidden = false
        results.replaceChildren()
        preview?.replaceChildren()
        return
      }
    } else {
      // If no search term, show all items (will be filtered by filters)
      allIds = Array.from({ length: idDataMap.length }, (_, i) => i)
    }

    if (revision !== searchRevision) return
    // Filter the complete candidate set before limiting visible results.
    const filteredIds = applyFilters(searching ? allIds : [])
    summary.textContent = searching
      ? `找到 ${filteredIds.length} 条结果${filteredIds.length > numSearchResults ? `，显示前 ${numSearchResults} 条，请继续缩小范围` : ''}`
      : ''
    summary.parentElement!.hidden = !searching
    const finalResults = filteredIds
      .slice(0, numSearchResults)
      .map((id) => formatForDisplay(currentSearchTerm || '', id))
    await displayResults(finalResults)
  }

  document.addEventListener('keydown', shortcutHandler)
  searchButton.addEventListener('click', () => showSearch())
  let timeout: ReturnType<typeof setTimeout> | null = null
  function onTypeLazy(e: Event) {
    if (timeout !== null) clearTimeout(timeout)
    searchRevision++
    syncFilters()
    saveSearch()
    const value = (e.target as HTMLInputElement).value
    // If first char or empty, search immediately
    if (value.length <= 1) {
      onType()
    } else {
      timeout = setTimeout(() => onType(), 150)
    }
  }
  searchBar.addEventListener('input', onTypeLazy)
  registerEscapeHandler(container, () => hideSearch())

  searchRoot.dataset.searchReady = 'true'
  function restoreSearch() {
    const state = readSearchState(history.state?.[SEARCH_STATE_KEY])
    currentFilters = state
    filtersExpanded = state.filtersExpanded
    searchBar.value = state.query
    syncFilters()
    if (state.open) showSearch()
    else hideSearch(false)
  }
  document.addEventListener('astro:page-load', restoreSearch)
  window.addEventListener('pageshow', restoreSearch)
  restoreSearch()
}

let contentIndexPromise: Promise<ContentIndex> | undefined

// Initialize search when DOM is ready
export async function initSearch() {
  const currentSlug = getCurrentSlug()

  contentIndexPromise ??= fetch('/contentIndex.json').then((response) => {
    if (!response.ok) throw new Error('Failed to fetch contentIndex.json')
    return response.json() as Promise<ContentIndex>
  })

  const data = await contentIndexPromise
  const searchElements = document.getElementsByClassName('search')

  for (const element of searchElements) {
    await setupSearch(element, currentSlug, data)
  }
}
