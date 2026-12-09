// Open Backup UI v1.5.0
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withFileLease } from './file-lease'
import { replaceFile } from './atomic-file'
import { RegistrationError } from '../identity/application-service'

const records=z.array(z.object({id:z.string(),time:z.number()}))
// Keep only receipts. Neither the VBR token nor any single-display secret is persisted.
export async function registrationOperation<T extends object>(sourceKey:string, operationId:string, work:()=>Promise<T>, directory=path.join(process.cwd(),'data','application-operations')) {
  const name=createHash('sha256').update(sourceKey).digest('hex')
  const file=path.join(directory,name+'.json')
  const result=await withFileLease(file+'.lock',120_000,async()=>{
    let previous:z.infer<typeof records>=[]
    try {previous=records.parse(JSON.parse(await fs.readFile(file,'utf8')))}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
    const now=Date.now()
    const recent=previous.filter(entry=>entry.time>now-7*86400000)
    if(recent.some(entry=>entry.id===operationId))throw new RegistrationError('This request was already submitted. Refresh the application before taking another action.',409,{code:'already_submitted'})
    recent.push({id:operationId,time:now})
    const temporary=file+'.'+randomUUID()+'.tmp'
    try {
      await fs.writeFile(temporary,JSON.stringify(recent),{flag:'wx',mode:0o600})
      await replaceFile(temporary,file)
    } finally {await fs.unlink(temporary).catch(()=>{})}
    return work()
  })
  if(result===null)throw new RegistrationError('Another application change is in progress. Refresh before trying again.',409,{code:'busy'})
  return result
}
