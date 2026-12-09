// Open Backup UI v1.5.0
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { Reader } from '../vbm-dashboard/load'
import { focusDetail, inventorySummaryLimit, loadDetail, loadInventory, type PointFocus } from './load'
import type { Context, Detail, Inventory, ObjectType } from './model'

type Snapshot<T> = { complete:boolean; value:T }
const inventory = new SearchCache<Snapshot<Inventory>>(Date.now, 8, cacheRefreshMs)
const details = new SearchCache<Snapshot<Detail>>(Date.now, 48, cacheRefreshMs)
const completeContext = (data:Context) => data.organizations.complete && data.repositories.complete && data.jobs.complete

export async function readProtectedInventory(read:Reader, source:string, scope:string, signal:AbortSignal, refresh:boolean) {
  const saved = await inventory.read(scope,async()=>{
    const value = await loadInventory(read,source)
    const complete = value.objects.complete && completeContext(value) && value.usage.every(org=>org.evidence.complete)
      && value.objects.data.slice(0,inventorySummaryLimit).every(row=>row.summary.complete)
    return {value,complete}
  },signal,refresh)
  return saved.value
}

export async function readProtectedDetail(read:Reader, source:string, scope:string, type:ObjectType, id:string,
  signal:AbortSignal, refresh:boolean, focus?:PointFocus) {
  const saved = await details.read(JSON.stringify([scope,type,id]),async()=>{
    const value = await loadDetail(read,source,type,id)
    return {value,complete:!!value.object && value.points.complete && completeContext(value)}
  },signal,refresh)
  return focus ? focusDetail(read,saved.value,type,id,focus) : saved.value
}
