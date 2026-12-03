import type { SearchDocument, SearchMode } from './search-query'

// Keep user-supplied regex off the UI thread and stop expensive expressions.
export function createSearchClient(documents: SearchDocument[]) {
  let worker: Worker | undefined
  let cancel: (() => void) | undefined
  const stop = () => {
    cancel?.()
    cancel = undefined
    worker?.terminate()
    worker = undefined
  }
  return {
    stop,
    search(query: string, mode: SearchMode): Promise<number[]> {
      if (cancel) stop()
      if (!worker) {
        worker = new Worker(new URL('./search-worker.ts', import.meta.url), { type: 'module' })
        worker.postMessage({ documents })
      }
      const activeWorker = worker
      return new Promise((resolve, reject) => {
        const finish = () => {
          clearTimeout(timer)
          cancel = undefined
          activeWorker.onmessage = null
          activeWorker.onerror = null
        }
        const timer = setTimeout(() => {
          finish()
          activeWorker.terminate()
          worker = undefined
          reject(new Error('搜索超时，请简化表达式后重试'))
        }, 2000)
        cancel = () => {
          finish()
          reject(new Error('搜索已更新'))
        }
        activeWorker.onmessage = (event) => {
          finish()
          if (event.data.error) reject(new Error(event.data.error))
          else resolve(event.data.ids)
        }
        activeWorker.onerror = () => {
          finish()
          activeWorker.terminate()
          worker = undefined
          reject(new Error('搜索加载失败，请重试'))
        }
        activeWorker.postMessage({ query, mode })
      })
    }
  }
}
