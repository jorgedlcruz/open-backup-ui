// Open Backup UI v1.5.0
import { DAY, MINUTE } from './schedule'

export type Interval={start:number;end:number}

export function mergedIntervals(intervals:Interval[]) {
  const result:Interval[]=[]
  for (const interval of [...intervals].sort((a,b)=>a.start-b.start)) {
    if (interval.end<=interval.start) continue
    const previous=result[result.length-1]
    if (previous && previous.end>=interval.start) previous.end=Math.max(previous.end,interval.end)
    else result.push({...interval})
  }
  return result
}
export function peakConcurrency(intervals:Interval[]) {
  const events=intervals.flatMap(i=>[{at:i.start,delta:1},{at:i.end,delta:-1}])
  events.sort((a,b)=>a.at-b.at || a.delta-b.delta)
  let active=0,peak=0
  for (const event of events) {active+=event.delta;peak=Math.max(peak,active)}
  return peak
}
function occupancy(intervals:Interval[]) {
  const merged=mergedIntervals(intervals), before:number[]=[]
  let sum=0
  for (const interval of merged) {before.push(sum);sum+=interval.end-interval.start}
  return (at:number)=>{
    let low=0, high=merged.length
    while (low<high) {
      const mid=(low+high)>>>1
      if (merged[mid].start<at) low=mid+1
      else high=mid
    }
    const i=low-1
    return i<0 ? 0 : before[i]+Math.min(at,merged[i].end)-merged[i].start
  }
}
export function quieterStart(starts:number[], medianSeconds:number, peers:Interval[], from:number, to:number, localMinute:number) {
  if (!(medianSeconds>0) || !peers.length) return null
  const length=medianSeconds*1000, envelope=3*60*MINUTE
  // Compare like-for-like days. A shifted projection must not gain empty time
  // by moving outside the known calendar range.
  const comparable=starts.filter(s=>s-envelope>=from && s+envelope+length<=to)
  if (comparable.length<2) return null
  const occupied=occupancy(peers)
  const minutes=(shift:number)=>comparable.reduce((sum,s)=>sum+occupied(s+shift+length)-occupied(s+shift),0)/comparable.length/MINUTE
  const baseline=minutes(0)
  let best=baseline,bestOffset=0
  for (let distance=15;distance<=180;distance+=15) {
    for (const offset of [distance,-distance]) {
      if (localMinute+offset<0 || localMinute+offset>=24*60) continue
      const shift=offset*MINUTE
      const score=minutes(shift)
      if (score<best-.01) {best=score;bestOffset=offset}
    }
  }
  if (baseline-best<5 || best>baseline*.8) return null
  const last=comparable[comparable.length-1]
  return {
    currentUtcMinute:Math.floor(last%DAY/MINUTE),suggestedUtcMinute:Math.floor((last+bestOffset*MINUTE)%DAY/MINUTE),
    overlapBeforeMinutes:Math.round(baseline),overlapAfterMinutes:Math.round(best),samples:comparable.length,
  }
}
