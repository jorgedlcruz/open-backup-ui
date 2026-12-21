'use client'
// Open Backup UI v1.6.0
import { useI18n } from '@/components/providers/i18n-provider'
import { months, type Schedule } from '@/lib/vbazure/policy-templates'

export function useScheduleLabel() {
  const {t,locale,formatDate}=useI18n()
  function duration(n:number,unit:string) {
    return ['Minute','Hour','Day','Week','Month','Year'].includes(unit)
      ? n.toLocaleString(locale,{style:'unit',unit:unit.toLowerCase(),unitDisplay:'long'}):'—'
  }
  function timing(item:Schedule) {
    const parts:string[]=[]
    if(item.every)parts.push(t('Every {interval}',{interval:duration(item.every,item.unit)}))
    if(item.date)parts.push(t('Day {n}',{n:item.date}))
    else if(item.rule==='FirstDay')parts.push(t('First day'))
    else if(item.rule==='LastDay')parts.push(t('Last day'))
    else if(item.rule==='WeekDays')parts.push(t('Weekdays'))
    else if(item.rule && item.rule!=='SelectedDays')parts.push(t(item.rule))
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
  return {timing,retention}
}
