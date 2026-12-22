'use client'
// Open Backup UI v1.6.0
import { useI18n } from '@/components/providers/i18n-provider'
import { months, type Schedule } from '@/lib/vbazure/policy-templates'

export function useScheduleLabel() {
  const {t,formatDate,formatNumber}=useI18n()
  function duration(n:number,unit:string) {
    const normalized=unit.toLowerCase().replace(/s$/,'')
    return ['minute','hour','day','week','month','year'].includes(normalized)
      ? formatNumber(n,{style:'unit',unit:normalized,unitDisplay:'long'}):'—'
  }
  function repeat(n:number,unit:string) {
    if(n===1 && /^hours?$/i.test(unit))return t('Every hour')
    if(n===1 && /^days?$/i.test(unit))return t('Every day')
    return t('Every {interval}',{interval:duration(n,unit)})
  }
  function ruleLabel(rule:string) {
    switch(rule) {
      case 'EveryDay':
      case 'Everyday': return t('Every day')
      case 'WeekDays': return t('Weekdays')
      case 'SelectedDays': return t('Selected days')
      case 'FirstDay': return t('First day')
      case 'LastDay': return t('Last day')
      default: return t(rule)
    }
  }
  const percent=(value:number)=>formatNumber(value/100,{style:'percent',maximumFractionDigits:2})
  function timing(item:Schedule) {
    const parts:string[]=[]
    if(item.every)parts.push(repeat(item.every,item.unit))
    if(item.date)parts.push(t('Day {n}',{n:formatNumber(item.date)}))
    else if(item.rule && !(item.rule==='SelectedDays' && item.days.length))parts.push(ruleLabel(item.rule))
    if(item.days.length)parts.push(item.days.map(d=>t(d)).join(', '))
    if(item.months.length)parts.push(item.months.length===12?t('Every month'):item.months.map(m=>{
      const index=months.indexOf(m)
      return index<0?m:formatDate(new Date(Date.UTC(2024,index,1)),{month:'long',timeZone:'UTC'})
    }).join(', '))
    if(item.window)parts.push(item.window)
    return parts.join(' · ')||t(item.cadence)
  }
  function retention(item:Schedule) {
    return item.keep?duration(item.keep,item.keepUnit):'—'
  }
  return {timing,retention,duration,repeat,ruleLabel,percent}
}
