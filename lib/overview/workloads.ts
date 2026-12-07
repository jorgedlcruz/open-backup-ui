// Open Backup UI v1.4.0
export type PulsePlatform = 'vbr' | 'vbm'
export type PulseJob = { id: string; name: string; href: string }
export type PulseWorkload = {
  id: string; key: string; aliases: string[]; pointIds?: string[]
  platform: PulsePlatform; name: string; type: string; category: string; subtype: string
  subtypeLabel?: string; protected: boolean | null; lastProtection: string | null; objectHref: string | null
  jobs: PulseJob[]; lastBackupJob?: PulseJob; status: 'overdue' | 'awaiting-first' | 'current' | 'unknown'
  dueAt: string | null; dueJobId?: string; minimumLateness?: boolean
}
export type PulseWorkloads = { rows: PulseWorkload[]; complete: boolean; warnings: string[]; asOf: string }

export function enrichProtectedRows(inventory:PulseWorkloads, directory:PulseWorkloads):PulseWorkloads {
  const retained = new Map(inventory.rows.map(row => [row.key,row]))
  const rows = directory.rows.map(row => {
    const snapshot = retained.get(row.key)
    retained.delete(row.key)
    if (!snapshot || row.protected !== true) return row
    const samePoint = !row.lastProtection || Date.parse(row.lastProtection) === Date.parse(snapshot.lastProtection || '')
    return {...row, lastProtection:row.lastProtection ?? snapshot.lastProtection,
      lastBackupJob:row.lastBackupJob ?? (samePoint ? snapshot.lastBackupJob : undefined)}
  })
  if (!directory.complete) rows.push(...retained.values())
  return {...directory,rows}
}
export type PulseSchedule = { anchor?: string | null; lastRun?: string | null; completedStarts?: string[] } & (
  { mode: 'periodic'; minutes: number } | { mode: 'daily'; days: number[]; wallTime: string }
)
export type Assignment = { job: PulseJob; schedule: PulseSchedule | null }
const MINUTE = 60000, DAY = 86400000
const dayNames = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday']
export function scheduleDays(kind?: string | null, selected?: string[] | null): number[] {
  switch (kind?.toLowerCase()) {
    case 'everyday': return [0,1,2,3,4,5,6]
    case 'weekdays': case 'workdays': return [1,2,3,4,5]
    case 'weekends': return [0,6]
    case 'selecteddays': return [...new Set((selected || []).map(d => dayNames.indexOf(d.toLowerCase())))].filter(i=>i>=0)
    default: return dayNames.includes(kind?.toLowerCase() || '') ? [dayNames.indexOf(kind!.toLowerCase())] : []
  }
}
export function timestamp(value?: string | null) {
  if (!value || !/(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return null
  const n = Date.parse(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
function offset(value?: string | null) {
  const match = value?.match(/([+-])(\d\d):(\d\d)$/)
  return match ? (match[1] === '-' ? -1 : 1) * (+match[2]*60 + +match[3])*MINUTE : null
}
type Due = { time: number; lowerBound: boolean }
export function firstDue(schedule: PulseSchedule, lastPoint: string, now: number): Due | null {
  const point = timestamp(lastPoint), anchor = timestamp(schedule.anchor)
  if (point === null || anchor === null || point>now) return null
  if (schedule.mode === 'periodic') {
    if (!Number.isFinite(schedule.minutes) || schedule.minutes<=0) return null
    const interval = schedule.minutes*MINUTE
    return {time: anchor + (Math.floor((point-anchor)/interval)+1)*interval, lowerBound:false}
  }
  // nextRun is an authoritative instant. Use the configured wall time to interpret
  // UTC-normalized responses instead of assuming the browser's time zone.
  const match = /^(\d\d?):(\d\d)(?::00(?:\.0+)?)?$/.exec(schedule.wallTime)
  if (!match || !schedule.days.length || +match[1]>23 || +match[2]>59) return null
  const wall = (+match[1]*60 + +match[2])*MINUTE
  let zone = wall - (anchor % DAY)
  if (zone % MINUTE) return null
  // Prefer the explicit source offset when nextRun was serialized in local time.
  const explicit = offset(schedule.anchor)
  if (explicit !== null && (anchor+explicit)%DAY === wall) zone=explicit
  else { if (zone > 14*3600000) zone -= DAY; if (zone < -12*3600000) zone += DAY }
  const lastRun = timestamp(schedule.lastRun), lastOffset = offset(schedule.lastRun)
  const pointOffset = offset(lastPoint)
  // A single numeric offset is not a time zone. Only replay the daily calendar
  // across a short interval bounded by consistent source offsets. Across a DST
  // change or older unbounded history, the last observed on-schedule run can
  // establish a minimum delay without inventing the first missed instant.
  const nextLocal = new Date(anchor+zone)
  if (!schedule.days.includes(nextLocal.getUTCDay())) return null
  let candidate = Math.floor((point+zone)/DAY)*DAY + wall - zone
  if (candidate <= point) candidate += DAY
  while (!schedule.days.includes(new Date(candidate+zone).getUTCDay())) candidate += DAY
  if (candidate === anchor) return {time:anchor, lowerBound:false}
  const observedRun = lastRun !== null ? lastRun+(lastOffset ?? zone) : null
  const observedSlot = observedRun !== null && schedule.days.includes(new Date(observedRun).getUTCDay()) &&
    observedRun%DAY>=wall && observedRun%DAY-wall < 5*MINUTE ? lastRun!-(observedRun%DAY-wall) : null
  const bounded = anchor>=point && anchor-point<=14*DAY && (
    pointOffset === zone || (lastRun !== null && lastRun<=point && (lastOffset === zone || observedSlot!==null) && anchor-lastRun<=14*DAY)
  )
  if (bounded) return {time:candidate,lowerBound:false}
  // Some APIs normalize all timestamps to UTC and expose no named time zone.
  // Completed runs aligned with the configured wall clock corroborate the slot
  // without treating the job's success as evidence of an object's backup.
  let priorOffsetConfirmed=false
  const observed=(schedule.completedStarts || []).flatMap(value=>{
    const t=timestamp(value)
    if(t===null)return []
    const local=t+(offset(value) ?? zone), jitter=local%DAY-wall
    const slot=t-jitter
    if(jitter<0 || jitter>=5*MINUTE || !schedule.days.includes(new Date(local).getUTCDay()) || slot>now)return []
    if(slot<=point && anchor>=point && anchor-slot<=14*DAY && (offset(value) ?? zone)===zone)priorOffsetConfirmed=true
    return [slot]
  }).sort((a,b)=>a-b)
  if(priorOffsetConfirmed && (pointOffset===null || pointOffset===zone))return {time:candidate,lowerBound:false}
  const firstObserved=observed.find(slot=>slot>point)
  if(firstObserved!==undefined)return {time:firstObserved,lowerBound:firstObserved!==candidate}
  if (observedSlot !== null && observedSlot>point && observedSlot<=now) return {time:observedSlot,lowerBound:true}
  if (anchor>point && anchor<=now) return {time:anchor,lowerBound:true}
  return null
}

export function assess(row: PulseWorkload, assignments: Assignment[], noRetainedPoints: boolean, complete: boolean, now: number) {
  row.jobs = [...new Map(assignments.map(a=>[a.job.id,a.job])).values()].sort((a,b)=>a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  if (!assignments.length || !complete) return
  if (noRetainedPoints && !row.lastProtection) {
    row.status='awaiting-first'
    // Assignment creation times are not exposed by these job APIs.
    return
  }
  if (!row.lastProtection) return
  const due = assignments.map(a=>a.schedule && firstDue(a.schedule,row.lastProtection!,now))
  const earliest = due.filter((d): d is Due=>!!d).sort((a,b)=>a.time-b.time)[0]
  if (!earliest) return
  if (earliest.time <= now) {
    row.status='overdue'; row.dueAt=new Date(earliest.time).toISOString()
    row.dueJobId=assignments[due.indexOf(earliest)].job.id
    row.jobs.sort((a,b)=>Number(b.id===row.dueJobId)-Number(a.id===row.dueJobId))
    row.minimumLateness=earliest.lowerBound || due.some(d=>!d)
  } else if (due.every(d=>d && !d.lowerBound)) {
    row.status='current'; row.dueAt=new Date(earliest.time).toISOString()
  }
}
