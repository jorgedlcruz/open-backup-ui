// Open Backup UI v1.4.0
import type { OutcomeCounts } from './summary'

export const defaultOutcomeTarget = 95

export function parseOutcomeTarget(raw:string|null):number|null {
  if (!raw || !/^\d{1,3}$/.test(raw.trim())) return null
  const value = Number(raw.trim())
  return value <= 100 ? value : null
}

export function outcomeRate({success,warning,failed}:OutcomeCounts):number|null {
  const completed = success + warning + failed
  return completed ? (success + warning) * 100 / completed : null
}

export function formatOutcomeRate(rate:number|null, formatNumber:(value:number,options?:Intl.NumberFormatOptions)=>string) {
  return rate === null ? '—' : formatNumber(rate / 100,{style:'percent',maximumFractionDigits:1})
}

export function meetsOutcomeTarget(rate:number|null, target:number) {
  return rate === null ? null : rate >= target
}
