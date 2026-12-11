// Open Backup UI v1.5.0
import { z } from 'zod'
import type { RecoverySend } from '../server/vbr-recovery'
import { readOperationsCollection } from '../operations/load'
import { cloudProvider } from './cloud-types'
import { backupKey, type ObjectRecord, type Snapshot } from './model'

const nativeObject = z.object({
  id:z.string(), objectId:z.string().nullish(), backupId:z.string().nullish(), childBackupId:z.string().nullish(),
  platformName:z.string().nullish(), objectType:z.string().nullish(), jobName:z.string().nullish(),
  publicCloud:z.object({workloadType:z.string().nullish(),policyUniqueId:z.string().nullish()}).nullish(),
})
type NativeObject = z.infer<typeof nativeObject>

type CloudReadContext = { serverCredentials:boolean; signal:AbortSignal; getExplorer:(signal:AbortSignal)=>{send:RecoverySend} }

export function withCloudMetadata(snapshot:Snapshot, context:CloudReadContext) {
  if (!context.serverCredentials || snapshot.cloudMetadataComplete !== undefined) return Promise.resolve(snapshot)
  const deadline = AbortSignal.timeout(8000)
  return addCloudMetadata(snapshot,(path,options)=>context.getExplorer(deadline).send(path,options),context.signal)
}

export async function addCloudMetadata(snapshot:Snapshot, search:RecoverySend, signal:AbortSignal):Promise<Snapshot> {
  const clouds = snapshot.data.filter(row=>cloudProvider(row.platformName))
  if (!clouds.length) return snapshot
  try {
    // One paged, read-only native search per cache fill, independent of the
    // number of cloud policies. Its IDs are checked against the public estate.
    const platforms = [...new Set(clouds.map(row=>({Aws:'AWS',Azure:'AzureCompute',Google:'GCE'}[cloudProvider(row.platformName)!])))]
    const collection = await readOperationsCollection(path=>{
      const params = new URL(path,'https://vbr.invalid').searchParams
      return search('/private-api/v1/backups/objects',{method:'POST',body:{skip:Number(params.get('skip')),limit:Number(params.get('limit')),platformFilter:platforms}})
    },'/objects',nativeObject,20000)
    const native = new Map<string,NativeObject[]>()
    for (const row of collection.data) {
      if (!row.objectId || !row.publicCloud) continue
      for (const backupId of new Set([row.backupId,row.childBackupId])) {
        if (!backupId) continue
        const key = row.objectId.toLowerCase()+'|'+backupId.toLowerCase()
        const group = native.get(key) || []
        group.push(row)
        native.set(key,group)
      }
    }
    let complete=collection.complete
    const data=snapshot.data.map(object=>{
      const provider=cloudProvider(object.platformName)
      if (!provider) return object
      const rows=native.get(backupKey(object))?.filter(row=>cloudProvider(row.platformName)===provider && (!row.objectType || row.objectType===object.type))
      if (!rows?.length) {complete=false;return object}
      const workloads = new Set(rows.map(row=>row.publicCloud?.workloadType || null))
      const policies = new Set(rows.map(row=>row.publicCloud?.policyUniqueId || null))
      if (policies.size>1) complete=false
      const workload = workloads.size===1 ? rows[0].publicCloud?.workloadType : undefined
      const policyId = policies.size===1 ? rows[0].publicCloud?.policyUniqueId : undefined
      const cloud:NonNullable<ObjectRecord['cloud']>={workload,policyId,policyName:policyId ? rows[0].jobName : undefined}
      return {...object,cloud}
    })
    return {...snapshot,data,cloudMetadataComplete:complete}
  } catch {
    signal.throwIfAborted()
    return {...snapshot,cloudMetadataComplete:false}
  }
}
