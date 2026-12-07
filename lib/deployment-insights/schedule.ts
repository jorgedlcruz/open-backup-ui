// Open Backup UI v1.4.0
import type { DeploymentJob } from './evidence-types'
import { scheduleDays, timestamp } from '../overview/workloads'

export const MINUTE=60_000, DAY=24*60*MINUTE
const months=['january','february','march','april','may','june','july','august','september','october','november','december']
const weekdays=['sunday','monday','tuesday','wednesday','thursday','friday','saturday']
type DateParts={day:number;month:number;year:number;hour:number;minute:number}

function wallMinute(value?:string|null) {
  const match=value?.match(/^(\d{1,2}):(\d{2})(?::00(?:\.0+)?)?$/)
  return match && +match[1]<24 && +match[2]<60 ? +match[1]*60 + +match[2] : null
}
function zoneParts(format:Intl.DateTimeFormat, time:number):DateParts {
  const parts=Object.fromEntries(format.formatToParts(time).map(p=>[p.type,Number(p.value)]))
  return {day:parts.day,month:parts.month,year:parts.year,hour:parts.hour,minute:parts.minute}
}
function wallClock(anchor:number|null,minute:number, timeZone?:string|null) {
  if (timeZone) {
    try {
      const format=new Intl.DateTimeFormat('en-GB',{timeZone,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric'})
      return (local:number)=>{
        const date=new Date(local), offsets=new Set<number>()
        // Both sides of an offset transition. Ambiguous or nonexistent wall times
        // are left unprojected unless the source reports the exact next run.
        for (const probe of [local-DAY,local+DAY]) {
          const p=zoneParts(format,probe)
          offsets.add(Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute)-probe)
        }
        const possibilities=[...offsets].map(offset=>local-offset).filter(t=>{
          const p=zoneParts(format,t)
          return p.year===date.getUTCFullYear() && p.month===date.getUTCMonth()+1 && p.day===date.getUTCDate()
            && p.hour*60+p.minute===minute
        })
        return possibilities.length===1 ? possibilities[0] : null
      }
    } catch { /* VBR can supply a Windows time-zone name instead of an IANA name. */ }
  }
  if (anchor===null || anchor%MINUTE) return null
  let offset=minute*MINUTE-anchor%DAY
  if (offset>14*60*MINUTE) offset-=DAY
  if (offset < -12*60*MINUTE) offset+=DAY
  return (local:number)=>local-offset
}

/** Project the current configuration for comparison with actual starts. */
export function scheduledStarts(job:DeploymentJob,from:number,to:number,zone?:string|null):number[]|null {
  const rule=job.schedule
  if (job.isDisabled!==false || rule?.runAutomatically!==true || rule.backupWindow?.isEnabled || rule.afterThisJob?.isEnabled) return null
  const active=[rule.daily,rule.monthly,rule.periodically].filter(mode=>mode?.isEnabled)
  if (active.length!==1 || !Number.isFinite(from) || !Number.isFinite(to) || to<=from || to-from>8*DAY) return null
  const anchor=timestamp(job.nextRun)
  if (rule.periodically?.isEnabled) {
    const period=rule.periodically, freq=period.frequency
    const unit=({minutes:MINUTE,hours:60*MINUTE,days:DAY,seconds:1000} as Record<string,number>)[period.periodicallyKind?.toLowerCase() || '']
    const interval=unit*(freq || 0), windows=period.backupWindow?.days
    if (anchor===null || !Number.isInteger(freq) || !(interval>=5*MINUTE) || windows?.length &&
      !(windows.length===7 && windows.every(day=>day.hours && /^1(?:,1){23}$/.test(day.hours)))) return null
    const result:number[]=[]
    for (let t=anchor+Math.ceil((from-anchor)/interval)*interval;t<to;t+=interval) result.push(t)
    return result
  }
  const monthly=rule.monthly?.isEnabled ? rule.monthly : null
  const daily=rule.daily?.isEnabled ? rule.daily : null
  const minute=wallMinute(monthly?.localTime ?? daily?.localTime)
  if (minute===null) return null
  const toUtc=wallClock(anchor,minute,zone)
  if (!toUtc) return null
  const allowedDays=daily ? scheduleDays(daily.dailyKind,daily.days) : []
  if (daily && !allowedDays.length) return null
  const monthIndices=monthly?.months?.map(m=>months.indexOf(m.toLowerCase()))
  const ordinal=['first','second','third','fourth','last','onday'].indexOf(monthly?.dayNumberInMonth?.toLowerCase() || '')
  if (monthly && (!monthIndices?.length || monthIndices.includes(-1) || ordinal<0 || (ordinal===5 ?
    !(monthly.dayOfMonth && monthly.dayOfMonth>=1 && monthly.dayOfMonth<=31) : !weekdays.includes(monthly.dayOfWeek?.toLowerCase() || '')))) return null
  const result:number[]=[]
  for (let day=Math.floor(from/DAY)*DAY-DAY; day<=to+DAY; day+=DAY) {
    const date=new Date(day)
    if (daily && !allowedDays.includes(date.getUTCDay())) continue
    if (monthly && (!monthIndices!.includes(date.getUTCMonth()) ||
      (ordinal===5 ? date.getUTCDate()!==monthly.dayOfMonth : date.getUTCDay()!==weekdays.indexOf(monthly.dayOfWeek!.toLowerCase()) ||
        (ordinal===4 ? new Date(day+7*DAY).getUTCMonth()===date.getUTCMonth() : Math.floor((date.getUTCDate()-1)/7)!==ordinal)))) continue
    const time=toUtc(day+minute*MINUTE)
    if (time!==null && time>=from && time<to) result.push(time)
  }
  return result
}
