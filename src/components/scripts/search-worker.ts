import { findSearchMatches, type SearchDocument, type SearchMode } from './search-query'

let documents: SearchDocument[] = []
self.onmessage = (
  event: MessageEvent<{ documents?: SearchDocument[]; query: string; mode: SearchMode }>
) => {
  if (event.data.documents) {
    documents = event.data.documents
    return
  }
  try {
    self.postMessage({ ids: findSearchMatches(documents, event.data.query, event.data.mode) })
  } catch {
    self.postMessage({ error: '正则表达式无效，请检查括号、转义和语法' })
  }
}
