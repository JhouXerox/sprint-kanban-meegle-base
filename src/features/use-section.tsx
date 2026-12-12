import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { fetchDetails } from '../api'
import type { ItemRef } from '../api'
import type { DetailResults } from '../item-detail'

export function useSection<K extends keyof DetailResults>(target: ItemRef, section: K, revision: number, key = '', page = 1, active = true) {
  const [response, setResponse] = useState<{ id: string; data?: DetailResults[K]; error?: string }>()
  const [retry, setRetry] = useState(0)
  const { iteration, item } = target
  const id = JSON.stringify([iteration, item, section, revision, key, page, retry])
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    fetchDetails({ iteration, item }, section, controller.signal, key, page).then(data => {
      if (!controller.signal.aborted) setResponse({ id, data })
    }).catch((failure: Error) => {
      if (!controller.signal.aborted) setResponse({ id, error: failure.message })
    })
    return () => controller.abort()
  }, [iteration, item, id, active, section, key, page])
  const result = response?.id === id ? response : undefined
  const pending = active && !result
  const feedback = pending ? <div className="wi-loading" role="status"><RefreshCw size={15} className="animate-spin" />读取中…</div>
    : result?.error ? <div className="wi-alert" role="alert">{result.error}
      <button type="button" onClick={() => setRetry(current => current + 1)}>重新读取</button></div> : null
  return { data: result?.data, feedback }
}
