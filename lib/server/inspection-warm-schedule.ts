// Open Backup UI v1.5.0
import { azureMembershipMaxPasses, inspectionWindows, type InspectionDays } from '../protection-inspection/model'
import { cacheRefreshMs } from './cache-settings'
import { activeInspectionWarmSource, warmInspectionWindow } from './inspection-warm-source'

type WindowState = { started: number; retryAt?: number }

export function inspectionWarmSchedule({ source = activeInspectionWarmSource, warm = warmInspectionWindow,
  interval = cacheRefreshMs, now = Date.now } = {}) {
  const windows = new Map<InspectionDays, WindowState>()
  let busy = false, scope: string | undefined, day: string | undefined
  const utcDay = () => new Date(now()).toISOString().slice(0, 10)

  return async function tick() {
    if (busy) return
    busy = true
    try {
      const binding = source()
      if (scope !== binding?.scope || day !== utcDay()) {
        windows.clear()
        scope = binding?.scope
        day = utcDay()
      }
      if (!binding) return
      // Fill the default seven-day view first. The two windows share VBR task evidence.
      for (const days of inspectionWindows) {
        const previous = windows.get(days), started = now(), cadence = interval()
        if (previous && started < (previous.retryAt ?? previous.started + cadence)) continue
        let ready = false
        try {
          for (let pass = 0; pass < azureMembershipMaxPasses; pass++) {
            if (day !== utcDay() || source()?.scope !== scope) return
            const result = await warm(binding, days, false)
            if (result.pending) continue
            ready = result.usable
            break
          }
        } catch { /* Keep other windows eligible when this source read fails. */ }
        if (day !== utcDay() || source()?.scope !== scope) return
        if (ready) {
          windows.set(days, { started })
          console.info(`[Protection Inspection] Warmed ${days}-day workload sessions in ${Math.round((now() - started) / 1000)}s.`)
        } else {
          windows.set(days, { started, retryAt: now() + Math.min(cadence, 60_000) })
          console.warn(`[Protection Inspection] Could not finish warming ${days}-day workload sessions. Will retry.`)
        }
      }
    } finally { busy = false }
  }
}

const runtime = globalThis as typeof globalThis & { inspectionWarmTimer?: ReturnType<typeof setInterval> }
export function startInspectionWarmup() {
  if (runtime.inspectionWarmTimer || process.env.NEXT_PHASE === 'phase-production-build') return
  const run = inspectionWarmSchedule()
  const tick = () => { void run().catch(() => { /* Check again if the source configuration is temporarily unavailable. */ }) }
  runtime.inspectionWarmTimer = setInterval(tick, 15_000)
  runtime.inspectionWarmTimer.unref()
  tick()
}
