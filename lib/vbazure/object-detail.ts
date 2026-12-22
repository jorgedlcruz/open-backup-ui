// Open Backup UI v1.6.0
import { AzureSourceError, type AzureClient } from '../server/vbazure'
import { azureRead, cached, getAzureInventory, type Pending } from './service'
import { collectObjectDetail, type AzureObjectDetail } from './object-points'
import { validAzureObjectId } from './links'

export { readAzureRestorePoint } from './object-points'
export type { AzureRestorePoint, AzureObjectDetail } from './object-points'

const entries = new Map<string,Pending<AzureObjectDetail>>()
export function getAzureObjectDetail(client:AzureClient, objectId:string, refresh = false):Promise<AzureObjectDetail> {
  if (!validAzureObjectId(objectId)) throw new AzureSourceError('Invalid protected object ID.',400)
  const key = JSON.stringify([client.scope, objectId])
  return cached(entries,key,async()=>{
    const inventory = await getAzureInventory(client,{refresh})
    const object = inventory.objects.find(item=>item.id === objectId)
    if (!object) throw new AzureSourceError('This object is outside the current Azure inventory.',404)
    return collectObjectDetail(azureRead(client),inventory,object)
  },refresh)
}
