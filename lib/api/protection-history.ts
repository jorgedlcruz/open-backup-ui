// Open Backup UI v1.5.0
import { applicationRequest } from './application-request'
import { veeamApi } from './veeam-client'
import { unsupportedVbmObjects, type HistoryDays, type HistoryMode, type HistoryResult, type HistorySource } from '../overview/history'
import { historyDetailBatches, type HistoryDetailPage } from '../overview/history-detail-pages'

export async function* readProtectionHistoryBatches(source:HistorySource,mode:HistoryMode,days:HistoryDays,
  options:{signal:AbortSignal;parent?:string;day?:string;asOf?:string|null;refresh?:boolean}):AsyncGenerator<HistoryResult,HistoryResult> {
  const {signal,parent,day,asOf,refresh}=options
  const params=new URLSearchParams({mode,days:String(days)})
  if(parent) params.set('session',parent)
  if(day) params.set('day',day)
  if(asOf) params.set('asOf',asOf)
  if(refresh) params.set('refresh','true')
  if(source==='vbm') {
    if(mode==='objects') return unsupportedVbmObjects
    return await applicationRequest<HistoryResult>('/api/vbm/protection-history?'+params,{signal})
  }
  return yield* historyDetailBatches((offset,observation,owner)=>{
    params.set('offset',String(offset))
    if(owner!==undefined) params.set('owner',String(owner))
    if(observation) params.set('asOf',observation)
    return veeamApi.requestActivity<HistoryDetailPage>('/api/vbr/activity/protection-history?'+params,{signal})
  },signal,mode==='jobs'?0:undefined)
}
