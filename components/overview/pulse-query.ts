'use client'
// Open Backup UI v1.4.0
import { useSearchParams } from 'next/navigation'

export function usePulseQuery() {
  const query = useSearchParams()
  function update(changes: Record<string, string | null>, clear = false) {
    const url = new URL(window.location.href)
    if (clear) url.search = ''
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) url.searchParams.delete(key)
      else url.searchParams.set(key, value)
    }
    // Native history integrates with the App Router and keeps filtering a loaded grid local.
    if (url.href === window.location.href) return
    const location = url.pathname + url.search + url.hash
    if (!clear && Object.keys(changes).every(key=>key === 'q')) window.history.replaceState(null, '', location)
    else window.history.pushState(null, '', location)
  }
  return {query, update}
}
