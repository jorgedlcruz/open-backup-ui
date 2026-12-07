'use client'
// Open Backup UI v1.4.0
import { useCallback, useEffect, useState } from 'react'
import { cacheSettingsSchema } from './settings'

export function useCacheInterval(initialMs:number) {
  const [intervalMs,setIntervalMs] = useState(initialMs)
  const readInterval = useCallback(async (signal:AbortSignal) => {
    try {
      const response = await fetch('/api/settings/cache',{cache:'no-store',credentials:'same-origin',signal})
      if (!response.ok) return
      const parsed = cacheSettingsSchema.safeParse(await response.json())
      if (parsed.success && !signal.aborted) {
        const ms = parsed.data.refreshMinutes * 60_000
        setIntervalMs(ms)
        return ms
      }
    } catch { /* Use the last known setting if the server is unavailable. */ }
  },[])
  useEffect(()=>{ setIntervalMs(initialMs) },[initialMs])
  useEffect(()=>{
    const controller = new AbortController()
    const visible = () => { if (!document.hidden) void readInterval(controller.signal) }
    const stored = (event:StorageEvent) => { if (event.key === 'cache-settings-changed') visible() }
    const changed = (event:Event) => {
      const parsed = cacheSettingsSchema.safeParse((event as CustomEvent).detail)
      if (parsed.success) setIntervalMs(parsed.data.refreshMinutes * 60_000)
    }
    document.addEventListener('visibilitychange',visible)
    window.addEventListener('storage',stored)
    window.addEventListener('cache-settings-changed',changed)
    return ()=>{
      controller.abort()
      document.removeEventListener('visibilitychange',visible)
      window.removeEventListener('storage',stored)
      window.removeEventListener('cache-settings-changed',changed)
    }
  },[readInterval])
  return {intervalMs,readInterval}
}
