'use client'
// Open Backup UI v1.5.0
import { useEffect, useId, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { defaultOutcomeTarget, formatOutcomeRate, parseOutcomeTarget } from '@/lib/overview/outcome-rate'
import styles from './outcome-rate.module.css'

const storageKey = 'open-backup-ui.pulse.daily-outcome-target'

export function useOutcomeTarget() {
  const [target,setTarget] = useState(defaultOutcomeTarget)
  useEffect(() => {
    try { setTarget(parseOutcomeTarget(localStorage.getItem(storageKey)) ?? defaultOutcomeTarget) } catch { /* Browser storage is optional. */ }
    function sync(event:StorageEvent) {
      if (event.key === storageKey || event.key === null) setTarget(parseOutcomeTarget(event.newValue) ?? defaultOutcomeTarget)
    }
    window.addEventListener('storage',sync)
    return () => window.removeEventListener('storage',sync)
  },[])
  function save(value:number) {
    setTarget(value)
    try { localStorage.setItem(storageKey,String(value)) } catch { /* Keep the current page preference. */ }
  }
  return {target,save}
}

export function OutcomeTargetControl({target,save}:{target:number;save:(value:number)=>void}) {
  const {t,formatNumber} = useI18n()
  const [open,setOpen] = useState(false)
  const [draft,setDraft] = useState(String(target))
  const fieldId = useId()
  const parsed = parseOutcomeTarget(draft)
  return <Popover open={open} onOpenChange={next=>{if(next) setDraft(String(target)); setOpen(next)}}>
    <PopoverTrigger asChild><button type="button" className={styles.targetButton} aria-label={t('Daily success target') + ' · ' + formatOutcomeRate(target,formatNumber)}>
      <SlidersHorizontal size={13} aria-hidden="true"/>{t('Target {rate}',{rate:formatOutcomeRate(target,formatNumber)})}
    </button></PopoverTrigger>
    <PopoverContent align="end" className={styles.settings}>
      <form onSubmit={e=>{e.preventDefault(); if(parsed !== null){save(parsed);setOpen(false)}}}>
        <label htmlFor={fieldId}>{t('Daily success target')}</label>
        <p id={fieldId+'-help'}>{t('The rate is succeeded plus warning, divided by succeeded, warning and failed. Other outcomes are excluded.')}</p>
        <div className={styles.inputRow}>
          <input id={fieldId} type="number" min={0} max={100} step={1} required value={draft}
            onChange={e=>setDraft(e.target.value)} aria-describedby={fieldId+'-help'}/>
          <span aria-hidden="true">%</span>
          <Button type="submit" size="sm" disabled={parsed === null}>{t('Save')}</Button>
        </div>
      </form>
    </PopoverContent>
  </Popover>
}
