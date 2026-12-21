// Open Backup UI v1.6.0
import type { PolicyDraft, PolicyOptions, PolicyVm } from './policy-create'

export type Plan = { on: boolean; hour: number; interval: number; keep: string }
export type Editor = {
  kind: PolicyDraft['kind']; accountId: string; name: string; description: string
  machines: PolicyVm[]; slaId: string; storageId: string; repositoryId: string
  snapshots: Plan; backups: Plan; weekdaysOnly: boolean
  enabled: boolean; retryCount: string; applicationAware: boolean; copyTags: boolean
}

export function initialEditor(options: PolicyOptions, query: Pick<URLSearchParams, 'get'>): Editor {
  const only = (items: {id:string}[], id?: string | null) =>
    id ? items.find(entry=>entry.id===id)?.id ?? '' : items.length===1 ? items[0].id : ''
  return {
    kind: query.get('kind')==='sla' ? 'sla' : 'classic', accountId: only(options.accounts),
    machines: [], name: '', description: '', enabled: false, retryCount: '3',
    applicationAware: false, copyTags: false, weekdaysOnly: false,
    snapshots: {on:true, hour:0, interval:24, keep:'7'},
    backups: {on:options.repositories.length>0, hour:1, interval:24, keep:'14'},
    slaId:only(options.slas,query.get('slaId')), storageId:only(options.storage,query.get('storageId')),
    repositoryId:only(options.repositories),
  }
}

/** Hours of the appliance day, in time order even for intervals spanning midnight. */
export function runHours(plan: Plan) {
  if (!plan.on) return []
  return Array.from({length:24}, (_,h)=>h).filter(h=>(h-plan.hour)%plan.interval===0)
}

export function selectVms(previous: PolicyVm[], rows: PolicyVm[], include: boolean) {
  const selection = new Map(previous.map(item=>[item.id,item]))
  for (const row of rows) {
    if (!include) selection.delete(row.id)
    else if (!row.disabledReason && selection.size<500) selection.set(row.id,row)
  }
  return Array.from(selection.values())
}

const within = (value:string, min:number, max:number) =>
  /^\d+$/.test(value) && Number(value)>=min && Number(value)<=max

export function validProtection(editor:Editor, options:PolicyOptions) {
  if (!within(editor.retryCount,0,10)) return false
  if (editor.kind==='sla') {
    const sla=options.slas.find(item=>item.id===editor.slaId)
    const storage=options.storage.find(item=>item.id===editor.storageId)
    return !!sla && (!sla.requiresStorage || (!!storage && (!sla.requiresArchive || !!storage.hasArchive)))
  }
  const {snapshots,backups,repositoryId}=editor
  return (snapshots.on || backups.on) && (!snapshots.on || within(snapshots.keep,1,1000)) &&
    (!backups.on || (within(backups.keep,1,9999) && options.repositories.some(row=>row.id===repositoryId)))
}

export function policyDraft(editor: Editor, options:PolicyOptions): PolicyDraft {
  const {kind,accountId,enabled,applicationAware,copyTags}=editor
  const base = {kind,accountId,enabled,applicationAware,copyTags, name:editor.name.trim(),
    description:editor.description.trim(),retryCount:Number(editor.retryCount),vmIds:editor.machines.map(vm=>vm.id)}
  if (kind==='sla') {
    const sla=options.slas.find(item=>item.id===editor.slaId)
    return {...base,slaId:editor.slaId,...(sla?.requiresStorage ? {storageId:editor.storageId} : {})}
  }
  const {snapshots,backups,repositoryId,weekdaysOnly}=editor
  return {...base, weekdaysOnly,
    ...(snapshots.on ? {snapshotHours:runHours(snapshots),snapshotsToKeep:Number(snapshots.keep)} : {}),
    ...(backups.on ? {backupHours:runHours(backups),backupDays:Number(backups.keep),repositoryId} : {})}
}
