// Open Backup UI v1.5.0
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { collection, VbmRequestError, type Reader } from '../vbm-dashboard/load'
import { readBrowseActivity } from '../vbm-recovery/browse-activity'
import { explorerTypes, record, sessionBase, sessionIdSchema, workloads, type Workload } from '../vbm-recovery/model'
import { recoveryEndTime, recoverySessionHref } from '../vbm-recovery/presentation'
import { restoreAudit } from '../vbm-recovery/restore-audit'
import { combineRestoreResults, restoreItemResults, restoreResultCounts } from '../vbm-recovery/restore-results'
import { sessionContext } from '../vbm-recovery/store'
import { historyWindow, type HistoryDays } from './history'
import { readHistoryWarning as readsGap, restoreHistoryWarning as nativeGap, vbmSessionHistoryWarning as sessionGap, type RecoveryEvidence, type RecoveryEvidenceRow } from './recovery-evidence'
const text = z.string().nullish()
const sessionSchema = z.object({id:sessionIdSchema, name:text, scopeName:text, type:text, state:text, result:text, creationTime:text, endTime:text})
const eventSchema = z.object({
  id:text, order:z.union([z.number(), z.string()]).nullish(), type:text, status:text,
  startTime:text, endTime:text, itemName:text, itemType:text, source:text, target:text, userId:text, groupId:text,
})
type Event = z.infer<typeof eventSchema>
type Session = z.infer<typeof sessionSchema>
const perKindLimit = 200
const concurrentSessions = 4

function timestamp(raw?:string | null) {
  if (!raw) return undefined
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? ms : undefined
}

function ended(session:Session) {
  return timestamp(recoveryEndTime({state:session.state ?? 'Stopped',endTime:session.endTime}))
}

function eventKey(event:Event) {
  return event.id || (event.order != null ? 'order:' + event.order : digest(event))
}

const digest = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

const indexEntry = z.unknown().transform(raw => {
  const parsed = sessionSchema.safeParse(raw)
  return parsed.success ? {key:parsed.data.id.toLowerCase(),session:parsed.data} : {key:'invalid:' + digest([raw])}
})

function category(workload:Workload, event?:Event) {
  if (workload === 'Teams') return 'vbm-Team'
  if (workload === 'OneDrive') return 'vbm-User'
  if (workload === 'SharePoint') return 'vbm-Site'
  // An Exchange Explorer can contain a user mailbox or a group mailbox.
  if (event?.groupId && !event.userId) return 'vbm-Group'
  if (event?.userId && !event.groupId) return 'vbm-User'
  return undefined
}

export async function loadVbmRecoveryEvidence(sourceRead:Reader, days:HistoryDays, scope:string, now = new Date(),
  readActivity:typeof readBrowseActivity = readBrowseActivity, readAudit:typeof restoreAudit.read = restoreAudit.read,
  budget = AbortSignal.timeout(50_000)):Promise<RecoveryEvidence> {
  const {start, end} = historyWindow(days, now)
  const notices = new Set<string>()
  const detailsGap = () => { notices.add(nativeGap); notices.add(readsGap) }
  const indexGap = () => { notices.add(sessionGap); detailsGap() }
  // withVbmRead cancels its HTTP transport after 60s. Reserve time to return checked rows,
  // and avoid queueing further source or disk reads if the request has already been aborted.
  let transportStopped = false
  const exhausted = () => transportStopped || budget.aborted
  function beforeDeadline<T>(work:Promise<T>) {
    let abort:() => void
    const timeout = new Promise<never>((_,reject) => {
      abort = () => reject(new Error('Recovery history read deadline reached.'))
      if (budget.aborted) abort()
      else budget.addEventListener('abort',abort,{once:true})
    })
    return Promise.race([work,timeout]).finally(() => budget.removeEventListener('abort',abort))
  }
  const read:Reader = async path => {
    if (exhausted()) throw new Error('Recovery history read deadline reached.')
    try { return await beforeDeadline(sourceRead(path)) }
    catch (error) {
      if (error instanceof Error && ['AbortError','TimeoutError'].includes(error.name) ||
        error instanceof VbmRequestError && error.status === 401) transportStopped = true
      throw error
    }
  }
  // Recovery Center accepts both native arrays and collection envelopes.
  const readPage:Reader = async path => {
    const raw = await read(path)
    return Array.isArray(raw) ? {results:raw} : raw
  }
  let rows:RecoveryEvidenceRow[] = []
  // Compact after each session so a large restore cannot consume unbounded dashboard memory.
  function retain(items:RecoveryEvidenceRow[]) {
    if (!items.length) return
    const counts = new Map<RecoveryEvidenceRow['kind'],number>()
    rows = rows.concat(items).sort((a,b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)).filter(row => {
      const count = (counts.get(row.kind) ?? 0) + 1
      counts.set(row.kind,count)
      if (count <= perKindLimit) return true
      notices.add(row.kind === 'preview' || row.kind === 'download' ? readsGap : nativeGap)
      return false
    })
  }
  // A session opened before the window can contain restores or reads inside it.
  // Scan session metadata in pages, then open only logs whose lifetimes overlap.
  const indexed = new Map<string,Session>()
  async function readIndex(path:string) {
    const page = await collection(readPage,path,indexEntry,row => row.key,1000,200)
    if (page.error === 'Read access denied.' && !indexed.size && !page.available) throw new VbmRequestError(page.error,403)
    for (const row of page.data) {
      if (row.session) indexed.set(row.key,row.session)
      else indexGap()
    }
    return page
  }
  let index = await readIndex('/v8/RestoreSessions?orderBy=CreationTime&orderAsc=false')
  // Some source revisions accept only Recovery Center's offset and limit. A complete
  // result from that listing covers the same index regardless of its default order.
  if (!index.available && !exhausted()) index = await readIndex('/v8/RestoreSessions')
  if (!index.complete) indexGap()
  // A long-running restore can start before the creation-sorted index cap and finish today.
  if (!index.complete && index.available && !exhausted()) {
    const params = new URLSearchParams({endTimeFrom:new Date(start - 1).toISOString(),endTimeTo:new Date(end + 1).toISOString(),
      orderBy:'EndTime',orderAsc:'false'})
    await readIndex('/v8/RestoreSessions?' + params)
  }
  const sessions = [...indexed.values()].filter(s => (timestamp(s.creationTime) ?? 0) <= end &&
    (ended(s) ?? Infinity) >= start).sort((a,b) =>
      (ended(b) ?? timestamp(b.creationTime) ?? 0) - (ended(a) ?? timestamp(a.creationTime) ?? 0))
  if (sessions.length > 100) detailsGap()
  const selected = sessions.slice(0,100)
  const children = new Map<string,{parentSessionId:string;workload:Workload}>()
  const totals = new Map<string,{restored:number;confirmed:boolean}>()
  const sessionCategories = new Map<string,string>()

  async function inspect(session:Session) {
    const workload = workloads.find(w => explorerTypes[w] === session.type)
    if (!workload) { indexGap(); return }
    const id = session.id.toLowerCase()
    const events = await collection(readPage, sessionBase(session.id) + '/Events', eventSchema, eventKey, 1000,200)
    if (!events.complete) notices.add(nativeGap)
    if (events.error === 'Read access denied.') { detailsGap(); return }
    const href = recoverySessionHref(session) + '#log'
    const sessionEnd = ended(session)
    async function readStatistics() {
      if (session.state !== 'Stopped' && sessionEnd === undefined) return
      try {
        const raw = record(await read(sessionBase(session.id) + '/Statistics'))
        if (!Array.isArray(raw.items) && restoreResultCounts(raw).restored === undefined) notices.add(nativeGap)
        return raw
      }
      catch (error) {
        if (error instanceof VbmRequestError && error.status === 401) throw error
        notices.add(nativeGap)
      }
    }
    // Scope each local receipt to its own authorized native session.
    const [statistics,audit] = await Promise.all([readStatistics(),
      events.available && !exhausted() ? beforeDeadline(readAudit(scope,session.id)).catch(() => ({availability:'unavailable' as const,entries:[]})) : undefined])
    if (audit && audit.availability !== 'available') notices.add(nativeGap)
    for (const entry of audit?.entries ?? []) {
      if (entry.status !== 'accepted' || !entry.sessionId || entry.workload !== workload) continue
      const child = sessionIdSchema.safeParse(entry.sessionId)
      const parent = sessionIdSchema.safeParse(entry.browseSessionId)
      if (!child.success || !parent.success) continue
      const childId = child.data.toLowerCase(), parentId = parent.data.toLowerCase()
      if (parentId !== childId && (id === parentId || id === childId)) children.set(childId,{parentSessionId:parent.data,workload})
    }
    const context = events.available && !exhausted() ? sessionContext(scope,session.id) : undefined
    if (context?.parentSessionId) children.set(id,{parentSessionId:context.parentSessionId,workload})
    if (context?.context?.workload === workload) sessionCategories.set(id,'vbm-' + context.context.object.type)
    const native = new Map(events.data.map(event => [eventKey(event),event]))
    const live = restoreItemResults(statistics, events.data.map(event => ({...event, id:eventKey(event)})), true)
    let resultRows = live
    const counts = restoreResultCounts(statistics)
    const childReceipt = audit?.entries.find(e => e.status === 'accepted' && e.sessionId?.toLowerCase() === session.id.toLowerCase() &&
      e.browseSessionId.toLowerCase() !== session.id.toLowerCase() && e.workload === workload)
    // Recovery Center retains observed native outcomes for accepted children. A selection alone is never an outcome.
    if (!live.length && events.complete && (counts.restored ?? 0) > 0 && sessionEnd !== undefined) {
      const entry = childReceipt
      if (entry?.outcome) {
        const saved = entry.outcome
        resultRows = combineRestoreResults(saved.items,saved.counts.total).filter(row => row.origin === 'event' || row.eventId ||
          (saved.counts.restored === 1 && entry.selection.length === 1 && row.id === entry.selection[0].id))
        if ((saved.counts.restored ?? 0) > resultRows.filter(row => row.result === 'Success').length) notices.add(nativeGap)
      }
    }
    const unlinkedNames = new Set(live.filter(r => r.origin === 'event' && r.result === 'Success').map(r => r.name))
    const accessNames = new Set(events.data.filter(e => ['Save','View','Export','Send'].includes(e.type ?? '')).map(e => e.itemName?.trim()))
    const restoreEvents = events.data.filter(e => e.type === 'Restore' && e.status === 'Success')
    if (!sessionCategories.has(id) && workload === 'Exchange' && events.complete) {
      const owners = new Set(events.data.filter(e => e.type === 'Restore').map(e => category(workload,e)))
      const [owner] = owners
      if (owner && owners.size === 1) sessionCategories.set(id,owner)
    }
    const readOnlyLog = accessNames.size > 0 && !restoreEvents.length
    const successful = resultRows.filter(row => row.result === 'Success')
    const conflictingTotal = counts.restored !== undefined && successful.filter(row =>
      row.origin === 'event' || !!row.eventId || !unlinkedNames.has(row.name) && !accessNames.has(row.name)).length > counts.restored
    const restored:RecoveryEvidenceRow[] = []
    const counted = new Set<string>()
    for (const result of successful) {
      const event = result.eventId ? native.get(result.eventId) : undefined
      if (!event && counts.restored === 0) continue
      if (!event && (conflictingTotal || readOnlyLog || accessNames.has(undefined) || accessNames.has('') ||
          unlinkedNames.has(result.name) || accessNames.has(result.name) || (counts.restored === undefined && !childReceipt))) {
        notices.add(nativeGap)
        continue
      }
      if (event && conflictingTotal) notices.add(nativeGap)
      // A statistics item records a result at session completion. An event has its own clock.
      const ms = event ? timestamp(event.endTime) ?? timestamp(event.startTime) : sessionEnd
      const key = result.eventId ?? 'item:' + (result.id ?? digest([result.name,result.path,result.source,result.target]))
      if (counted.has(key)) { notices.add(nativeGap); continue }
      counted.add(key)
      if (ms === undefined) { notices.add(nativeGap); continue }
      if (ms < start || ms > end) continue
      restored.push({id:'restore:' + id + ':' + key, source:'vbm', sessionId:session.id, kind:'item-restored',
        name:result.name, at:new Date(ms).toISOString(), href, category:category(workload,event), workload,
        ...(event ? {} : {timeBasis:'session-end' as const}), location:result.source,
        ...(result.path && !result.source ? {reportedPath:result.path} : {}),
        itemType:event?.itemType ?? result.itemType, destination:result.target})
    }
    if (events.data.some(e => e.type === 'Restore' && e.status === 'Success' && !e.itemName?.trim())
      || (counts.restored ?? 0) > counted.size) notices.add(nativeGap)
    if (counts.restored && sessionEnd !== undefined && events.available && (restoreEvents.length || !accessNames.size)) {
      totals.set(id,{restored:counts.restored,confirmed:!!(counted.size || restoreEvents.length)})
    }
    retain(restored)
    // Local receipts are visible only after the native session's log authorizes this reader.
    if (exhausted()) { detailsGap(); return }
    if (!events.available) { notices.add(readsGap); return }
    if (sessionEnd !== undefined && sessionEnd < end - 86_400_000) return
    const activity = await beforeDeadline(readActivity(scope,session.id)).catch(() => ({availability:'unavailable' as const,events:[]}))
    if (activity.availability !== 'available' || activity.events.length >= 500) notices.add(readsGap)
    const reads:RecoveryEvidenceRow[] = []
    for (const event of activity.events) {
      if (event.workload !== workload || !event.itemId) continue
      const kind = event.action === 'Original download opened' ? 'download' : event.action === 'Item preview opened' ? 'preview' : undefined
      const ms = timestamp(event.timestamp)
      if (!kind || ms === undefined || ms < Math.max(start, end - 86_400_000) || ms > end) continue
      // The recorder keeps the item ID. Its objectName and parentName label containers.
      reads.push({id:'read:' + id + ':' + event.id, source:'vbm', sessionId:session.id, kind,
        name:event.itemId, at:event.timestamp, href, workload, category:category(workload),
        location:[event.objectName,event.parentName].filter(Boolean).join(' / ') || undefined})
    }
    retain(reads)
  }
  async function visit<T>(items:T[], run:(item:T)=>Promise<void>) {
    let next = 0
    await Promise.all(Array.from({length:Math.min(concurrentSessions,items.length)}, async () => {
      while (next < items.length) {
        if (exhausted()) { detailsGap(); break }
        await run(items[next++])
      }
    }))
  }
  await visit(selected,inspect)
  const missingChildren = [...children.keys()].filter(id => !indexed.has(id))
  await visit(missingChildren.slice(0,100),async id => {
    let session:Session
    try {
      session = sessionSchema.parse(await read(sessionBase(id)))
      if (session.id.toLowerCase() !== id) throw Error()
      indexed.set(id,session)
    } catch (error) {
      if (error instanceof VbmRequestError && error.status === 401) throw error
      indexGap()
      return
    }
    if ((timestamp(session.creationTime) ?? 0) <= end && (ended(session) ?? Infinity) >= start) await inspect(session)
  })
  if (missingChildren.some(id => !indexed.has(id))) indexGap()
  // The session inventory has its own native identity and timestamp. Item-detail limits
  // or missing event permission cannot erase metadata the session collection returned.
  for (const [id,session] of indexed) {
    const completed = ended(session), at = completed ?? timestamp(session.creationTime)
    if (at === undefined) { indexGap(); continue }
    if (at < start || at > end) continue
    const workload = workloads.find(w => explorerTypes[w] === session.type)
    if (!workload) { indexGap(); continue }
    const parent = children.get(id)
    const parentSessionId = parent?.workload === workload ? parent.parentSessionId : undefined
    const total = totals.get(id)
    rows.push({id:'recovery:' + id,source:'vbm',kind:'recovery-session',sessionId:session.id,
      name:session.name?.trim() || session.scopeName?.trim() || workload + ' recovery',
      at:new Date(at).toISOString(),timeBasis:completed === undefined ? 'session-start' : 'session-end',
      href:recoverySessionHref({id:session.id,parentSessionId}),workload,category:sessionCategories.get(id) ?? category(workload),
      status:session.state === 'Stopped' ? session.result || 'Stopped' : session.state || (completed !== undefined ? session.result : undefined) || 'Unknown',
      ...(parentSessionId ? {sessionType:'Item restore'} : {}),
      ...(total && (total.confirmed || parentSessionId) ? {reportedRestoredCount:total.restored} : {})})
  }
  for (const row of rows) {
    if (!row.sessionId || row.kind === 'recovery-session') continue
    const parent = children.get(row.sessionId.toLowerCase())
    if (parent && parent.workload === row.workload) row.href = recoverySessionHref({id:row.sessionId,parentSessionId:parent.parentSessionId})
  }
  rows.sort((a,b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  return {rows, complete:notices.size === 0, warnings:[...notices].sort()}
}
