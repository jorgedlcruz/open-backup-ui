// Open Backup UI v1.4.0
import { historyWindow, type HistoryDays, type HistoryMode, type HistoryOutcome, type HistoryResult, type HistoryRow, type HistorySource } from './history'

export const pulseBubblePageSize=10
export type PulseBubbleSelection = {
  day:string; outcome:HistoryOutcome; mode:HistoryMode; days:HistoryDays
  sources:readonly HistorySource[]; categories:readonly string[]
  sourceCategories?:Partial<Record<HistorySource,readonly string[]>>
  asOf:Partial<Record<HistorySource,string>>; expected:number; summaryComplete?:boolean
}
export type PulseBubblePage = {rows:HistoryRow[];loading:boolean;complete:boolean;partial:boolean;hasNext:boolean;warnings:string[]}
type Read = (source:HistorySource,asOf:string)=>AsyncGenerator<HistoryResult,HistoryResult>

// The reader lives only while this preview is open. Keeping its cursor allows Next
// to resume native owner pagination and Previous to reuse already displayed names.
export function createPulseBubbleReader(selection:PulseBubbleSelection, read:Read, signal:AbortSignal,
  publish:(page:number,value:PulseBubblePage)=>void) {
  const dayStart=Date.parse(selection.day+'T00:00:00Z')
  const warnings=new Set<string>()
  let partial=selection.summaryComplete===false
  const sources=[...new Set(selection.sources)].flatMap(source=>{
    if(selection.expected<=0) return []
    if(source==='vbm' && selection.mode==='objects') return []
    const categories=new Set(selection.sourceCategories?.[source] ?? selection.categories)
    if(categories.size && ![...categories].some(id=>id.startsWith(source+'-'))) return []
    const stamp=selection.asOf[source]
    if(!stamp || !Number.isFinite(Date.parse(stamp)) || !Number.isFinite(dayStart)) {
      partial=true
      return []
    }
    const window=historyWindow(selection.days,new Date(stamp))
    const start=Math.max(dayStart,window.start), end=Math.min(dayStart+86400_000-1,window.end)
    if(start>end) return []
    return [{source,stamp,start,end,categories,reader:read(source,stamp),pending:false,done:false,inspected:0}]
  })
  let rows:HistoryRow[]=[]
  const seen=new Set<string>()
  let page=0
  const pageStart=()=>page*pulseBubblePageSize
  const target=()=>pageStart()+pulseBubblePageSize+1
  function update() {
    if(signal.aborted) return
    const end=pageStart()+pulseBubblePageSize
    const done=sources.every(state=>state.done)
    const shortfall=done && rows.length!==selection.expected
    const incomplete=partial || shortfall
    publish(page,{
      rows:rows.slice(pageStart(),end),loading:!done && rows.length<Math.min(end,selection.expected),
      hasNext:rows.length>end || (!done && rows.length>=end && selection.expected>end),
      partial:incomplete,complete:done && !incomplete,warnings:[...warnings],
    })
  }
  async function load(state:(typeof sources)[number]) {
    if(state.pending || state.done) return
    state.pending=true
    try {
      while(!signal.aborted && rows.length<target()) {
        const batch=await state.reader.next()
        signal.throwIfAborted()
        const result=batch.value
        if(result.asOf!==state.stamp) throw new Error('The history observation changed.')
        if(result.available) {
          for(let index=state.inspected;index<result.rows.length;index++) {
            const row=result.rows[index]
            if(row.source!==state.source || row.outcome!==selection.outcome || (state.categories.size && !state.categories.has(row.category ?? ''))) continue
            const stamp=Date.parse(row.startedAt)
            if(!Number.isFinite(stamp) || stamp<state.start || stamp>state.end) continue
            const key=state.source+'|'+row.id
            if(!seen.has(key)) {seen.add(key);rows.push(row)}
          }
          state.inspected=result.rows.length
        }
        if(batch.done) {
          state.done=true
          partial ||= !result.available || !result.complete
          result.warnings.forEach(warning=>warnings.add(warning))
        }
        update()
        if(state.done) break
      }
    } catch(error) {
      if(signal.aborted) return
      // A lost source authorization must also retire that source's earlier names.
      rows=rows.filter(row=>row.source!==state.source)
      partial=true
      state.done=true
      warnings.add(error instanceof Error ? error.message : 'Session history could not be loaded.')
    } finally {
      state.pending=false
      update()
      if(state.done && !signal.aborted && rows.length<target()) {
        for(const other of sources) if(!other.done && !other.pending) void load(other)
      }
    }
  }
  return (pageIndex:number)=>{
    page=Number.isSafeInteger(pageIndex) && pageIndex>=0 ? pageIndex : 0
    update()
    if(selection.expected>0 && rows.length<target()) for(const state of sources) void load(state)
  }
}
