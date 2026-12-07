'use client'
// Open Backup UI v1.4.0
import { ChevronDown, Clock3 } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useI18n } from '@/components/providers/i18n-provider'
import type { HistoryDays, HistoryMode, HistorySource } from '@/lib/overview/history'
import { changePulsePlatform, historyPeriods, pulseCategoryOptions, pulsePlatformOptions, pulseSectionLabel, readPulseFilters, selectedPulsePlatforms, togglePulseOption, type PulseFilters } from '@/lib/overview/pulse-filters'
import styles from './pulse-filters.module.css'

type Change = (changes:Record<string,string|null>)=>void
type Props = {filters:PulseFilters; configured:readonly HistorySource[]; onChange:Change; hasIaas?:boolean}
type Option = {id:string; label:string}

function CheckMenu({label, options, selected, all, change}: {
  label:string; options:Option[]; selected:readonly string[]; all:boolean; change:(id:string|null)=>void
}) {
  const {t} = useI18n()
  const value = all ? t('All') : selected.length === 1 ? (options.find(option=>option.id === selected[0])?.label || selected[0]) : t('{count} selected',{count:selected.length})
  return <Popover>
    <PopoverTrigger asChild><button type="button" className={styles.trigger}>
      <span>{label}</span><strong>{value}</strong><ChevronDown size={14} aria-hidden="true"/>
    </button></PopoverTrigger>
    <PopoverContent align="start" className="w-auto min-w-52 p-1.5">
      <fieldset className={styles.choices}><legend className="sr-only">{label}</legend>
        <label className={styles.all}><input type="checkbox" checked={all} onChange={()=>change(null)}/>{t('All')}</label>
        {options.map(option=><label key={option.id}><input type="checkbox" checked={!all && selected.includes(option.id)} onChange={()=>change(option.id)}/>{option.label}</label>)}
      </fieldset>
    </PopoverContent>
  </Popover>
}

export function PulseFacetSelects({filters,configured,onChange,hasIaas=false}:Props) {
  const {t} = useI18n()
  const selected=selectedPulsePlatforms(filters,hasIaas)
  const allowed=readPulseFilters(new URLSearchParams(filters.allPlatforms ? {} : {source:selected.join(',') || 'unavailable'}),configured,hasIaas).categories
  const categories = pulseCategoryOptions.filter(option=>allowed.includes(option.id)).map(({id,label})=>({id,label:t(label)}))
  if (!filters.allCategories) for (const id of filters.categories) if (!categories.some(option=>option.id === id)) categories.push({id,label:id})
  return <>
    <CheckMenu label={t('Platform')} options={pulsePlatformOptions(configured,hasIaas).map(id=>({id,label:t(pulseSectionLabel(id))}))}
      selected={selected} all={filters.allPlatforms} change={id=>onChange(changePulsePlatform(filters,configured,id,hasIaas))}/>
    <CheckMenu label={t('Workload type')} options={categories} selected={filters.categories} all={filters.allCategories}
      change={id=>onChange({category:togglePulseOption(categories.map(o=>o.id),filters.categories,filters.allCategories,id),subtype:null,type:null})}/>
  </>
}

export function PulseFilterBar({filters,configured,hasIaas,days,mode,onChange}:Props & {days:HistoryDays;mode:HistoryMode}) {
  const {t} = useI18n()
  return <div className={styles.bar} role="group" aria-label={t('Filters')}>
    <label className={styles.time}><Clock3 size={14} aria-hidden="true"/><span>{t('Time window')}</span>
      <select value={days} onChange={event=>onChange({days:event.target.value,day:null,vbrAsOf:null,vbmAsOf:null})}>
        {historyPeriods.map(value=><option key={value} value={value}>{value === 1 ? t('Last 24 hours') : t('{count} days',{count:value})}</option>)}
      </select><ChevronDown size={14} aria-hidden="true"/>
    </label>
    <PulseFacetSelects filters={filters} configured={configured} hasIaas={hasIaas} onChange={onChange}/>
    <div className={styles.modeSwitch} role="group" aria-label={t('Activity measured by')}>
      {(['jobs', 'objects'] as const).map(item => <button key={item} type="button" aria-pressed={mode === item}
        onClick={() => onChange({mode:item})}>{t(item === 'jobs' ? 'Job sessions' : 'Object tasks')}</button>)}
    </div>
  </div>
}
