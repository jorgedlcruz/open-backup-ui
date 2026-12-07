// Open Backup UI v1.4.0
import { z } from 'zod'
import { validId } from '../investigation/model'
import { collection, type Reader } from '../vbm-dashboard/load'
import { organizationSchema } from '../vbm-dashboard/model'
import { objectSchema, objectKey, organizationFilterKey, restoreHref, name, types, type ObjectType, type ProtectedObject, summary } from '../vbm-protected/model'
import { pointsFor } from '../vbm-protected/load'
import { assess, scheduleDays, type Assignment, type PulseSchedule, type PulseWorkload, type PulseWorkloads } from './workloads'

const str=z.string().nullish(),flag=z.boolean().nullish(),id=z.string().min(1)
const jobSchema=z.object({id:z.string().uuid(),name:str,isEnabled:flag,organizationId:str,backupType:str,lastRun:str,nextRun:str,lastStatus:str,
  schedulePolicy:z.object({scheduleEnabled:flag,type:str,dailyType:str,dailyTime:str,periodicallyEvery:str,backupWindowEnabled:flag,periodicallyWindowEnabled:flag}).nullish()})
const memberSchema=z.object({id,displayName:str,name:str,title:str,msid:str})
const itemSchema=z.object({id:str,type:z.string(),user:memberSchema.nullish(),group:memberSchema.nullish(),team:memberSchema.nullish(),site:memberSchema.nullish(),
  mailbox:flag,oneDrive:flag,archiveMailbox:flag,personalSite:flag,groupMailbox:flag,groupSite:flag,members:flag,sites:flag,teams:flag})
type Item=z.infer<typeof itemSchema>
type Job=z.infer<typeof jobSchema>
type Ref={ org:string; type:ObjectType; id:string; aliases:string[]; name:string }
const norm=(s?:string|null)=>(s||'').toLowerCase()
const labels:Record<ObjectType,string>={User:'Users',Group:'Groups',Site:'Sites',Team:'Teams'}
const identity = (value:string) => validId(value) ? value.toLowerCase() : value
const key = (org:string,type:ObjectType,identifier:string) => JSON.stringify([norm(org),type,identity(identifier)])
function aliases(identifier:string,msid?:string|null) {
  // Vendor IDs are opaque. Only the explicit Microsoft ID is a second identity.
  return [...new Set([identifier,msid].filter((value): value is string => !!value).map(identity))]
}
function member(item:Item,org:string):Ref|null {
  const type=types.find(t=>norm(t)===norm(item.type))
  if(!type)return null
  const obj={User:item.user,Group:item.group,Team:item.team,Site:item.site}[type]
  if(!obj)return null
  return {org,type,id:obj.id,aliases:aliases(obj.id,obj.msid),name:obj.displayName||obj.name||obj.title||obj.id}
}
function userPartsExcluded(item:Item) {
  return item.type==='User' && [item.mailbox,item.oneDrive,item.archiveMailbox,item.personalSite].some(v=>v===false)
}
export function vbmSchedule(job: Job):PulseSchedule|null {
  const s=job.schedulePolicy
  if (job.isEnabled !== true || !job.nextRun || !s?.scheduleEnabled || s.backupWindowEnabled || s.periodicallyWindowEnabled) return null
  if (['Running','Starting','Stopping','Queued'].includes(job.lastStatus || '')) return null
  if(norm(s.type)==='daily' && s.dailyTime) {
    const days=scheduleDays(s.dailyType)
    return days.length?{mode:'daily',days,wallTime:s.dailyTime,anchor:job.nextRun,lastRun:job.lastRun}:null
  }
  const interval=/^(Minutes|Hours)(\d+)$/.exec(s.periodicallyEvery||'')
  if(norm(s.type)==='periodically' && interval && +interval[2]>0)return {mode:'periodic',minutes:+interval[2]*(interval[1]==='Hours'?60:1),anchor:job.nextRun,lastRun:job.lastRun}
  return null
}

export async function loadVbmWorkloads(raw:Reader,now=new Date()):Promise<PulseWorkloads>{
  let active=0
  const waiting:(()=>void)[]=[]
  const read:Reader=async path=>{
    if(active>=4)await new Promise<void>(resolve=>waiting.push(resolve));else active++
    try{return await raw(path)}finally{const next=waiting.shift();if(next)next();else active--}
  }
  const [jobs,orgs,collections,sessions]=await Promise.all([
    collection(read,'/v8/Jobs',jobSchema,j=>j.id,100),
    collection(read,'/v8/Organizations',organizationSchema,o=>o.id),
    Promise.all(types.map(type=>collection(read,'/v8/Protected'+type+'s',objectSchema,x=>objectKey({...x,type})))),
    collection(read,'/v8/JobSessions?endTimeLowerBound='+encodeURIComponent(new Date(now.getTime()-14*86400000).toISOString()),
      z.object({id,jobId:str,creationTime:str,endTime:str,jobType:str}), s=>s.id,2000),
  ])
  const warnings=new Set<string>(),rows:PulseWorkload[]=[], evidence=new Set<string>(),knownEmpty=new Set<string>()
  const byAlias=new Map<string,PulseWorkload[]>(), assigned=new Map<string,Assignment[]>()
  const lookup=(item:Ref)=>[...new Set(item.aliases.flatMap(a=>byAlias.get(key(item.org,item.type,a))||[]))]
  const orgNames=new Map(orgs.data.flatMap(org=>[org.id,org.backedUpOrganizationId].filter((v):v is string=>!!v).map(i=>[norm(i),org.name||i] as const)))
  function addRow(row:PulseWorkload, ref:Ref) {
    rows.push(row)
    for (const alias of ref.aliases) {
      const k = key(ref.org,ref.type,alias)
      const matches = byAlias.get(k) || []
      matches.push(row)
      byAlias.set(k,matches)
    }
  }
  function add(row:PulseWorkload, assignment:Assignment) {
    const matches = assigned.get(row.key) || []
    matches.push(assignment)
    assigned.set(row.key,matches)
  }
  const objects = collections.flatMap((collection,i) => collection.data.map(object => ({...object,type:types[i]})))
  const unknownTenant = new Set<ObjectType>()
  const unqualifiedIds = new Set<string>()
  for (const object of objects) {
    const tenant = norm(object.organizationId || object.backedUpOrganizationId?.split(':')[0])
    if (!tenant) unknownTenant.add(object.type)
    if (!validId(object.id) && !object.msid) unqualifiedIds.add(key(tenant,object.type,''))
  }
  const jobsById=new Map(jobs.data.map(j=>[norm(j.id),j]))
  function newRow(ref:Ref):PulseWorkload {
    return {
      platform:'vbm',key:'vbm:'+key(ref.org,ref.type,ref.id),id:ref.id,aliases:ref.aliases,
      name:ref.name,type:labels[ref.type],category:'vbm-'+ref.type,subtype:ref.org,subtypeLabel:orgNames.get(norm(ref.org)),
      protected:null,lastProtection:null,objectHref:null,jobs:[],status:'unknown',dueAt:null,
    }
  }
  await Promise.all(objects.map(async (o:ProtectedObject,i)=>{
    const org=norm(o.organizationId||o.backedUpOrganizationId?.split(':')[0]),ref={org,type:o.type,id:o.id,aliases:aliases(o.id,o.msid),name:name(o)}
    const r = newRow(ref)
    r.key = 'vbm:' + objectKey(o)
    r.subtype = organizationFilterKey(o)
    r.protected = true
    r.objectHref = restoreHref(o)
    addRow(r,ref)
    if(i>=150){warnings.add('Microsoft 365 recovery-point lookups cover the first 150 protected objects.');return}
    // Keep this dashboard bounded. The object's own inventory page can read a longer history.
    const records=await pointsFor(read,o.type,o.id,o.organizationId,500)
    const p=summary(records,now.getTime())
    if (!p.complete || !p.available || p.invalidDates || p.unknownDeletion) {
      warnings.add('Some Microsoft 365 objects have incomplete or ambiguous restore-point evidence.')
      return
    }
    evidence.add(r.key)
    // Existing backed-up objects can outlive retained points. Only an assigned
    // object absent from the complete protected collection is awaiting its first.
    r.lastProtection = p.latest
    const producerIds = new Set(records.data
      .filter(point => p.latest && point.backupTime === p.latest && point.isDeleted === false)
      .map(point => norm(point.jobId)))
    const producer = producerIds.size === 1 ? jobsById.get([...producerIds][0]) : undefined
    if (producer) r.lastBackupJob = {id:producer.id,name:producer.name || producer.id,href:'/vbm/jobs/'+encodeURIComponent(producer.id)+'/sessions'}
  }))
  if(collections.some(e=>!e.complete))warnings.add('Some Microsoft 365 protected object collections could not be read in full.')
  if(!jobs.complete)warnings.add('Some Microsoft 365 jobs could not be read.')
  const orgMembers=new Map<string,Promise<Ref[]>>()
  const getOrg=async(org:string,type:ObjectType)=>{
    const e=await collection(read,'/v8/Organizations/'+encodeURIComponent(org)+'/'+type+'s',memberSchema,v=>v.id,1000)
    if(!e.complete)warnings.add('Some organization members could not be enumerated. Coverage includes only returned workloads.')
    return e.data.map(v=>({org,type,id:v.id,name:v.displayName||v.name||v.title||v.id,aliases:aliases(v.id,v.msid)}))
  }
  function getMembers(org:string,type:ObjectType) {
    const k=key(org,type,'')
    if(!orgMembers.has(k))orgMembers.set(k,getOrg(org,type))
    return orgMembers.get(k)!
  }
  await Promise.all(jobs.data.filter(j=>j.isEnabled===true).slice(0,50).map(async job=>{
    const org=norm(job.organizationId)
    if(!validId(org)){warnings.add('Some job assignments have an unknown organization.');return}
    const base='/v8/Jobs/'+encodeURIComponent(job.id)
    const itemKey=(x:Item)=>x.id||JSON.stringify([x.type,member(x,org)?.id||''])
    const [excluded,selected]=await Promise.all([
      collection(read,base+'/ExcludedItems',itemSchema,itemKey,1000),
      job.backupType==='SelectedItems'?collection(read,base+'/SelectedItems',itemSchema,itemKey,1000):Promise.resolve(null),
    ])
    if(!excluded.complete || (selected && !selected.complete))warnings.add('Some job selections or exclusions could not be confirmed.')
    if(!excluded.complete)return
    const exclusions=new Set<string>(),unsafeTypes=new Set<ObjectType>()
    for(const item of excluded.data) {
      const ref=member(item,org)
      if(!ref || (ref.type==='Group' && item.members!==false)){types.forEach(t=>unsafeTypes.add(t));continue}
      // A partial service exclusion cannot prove that the whole object is in or out.
      if(userPartsExcluded(item))warnings.add('Partial user exclusions are omitted from whole-workload assessments.')
      ref.aliases.forEach(a=>exclusions.add(key(org,ref.type,a)))
    }
    if(unsafeTypes.size)warnings.add('Some job exclusions include groups or containers whose members cannot be resolved.')
    let candidates:Ref[]=[]
    if(job.backupType==='EntireOrganization') {
      const outer=await Promise.all(types.map(type=>getMembers(org,type)))
      candidates=outer.flat()
    }else if(selected) {
      for(const item of selected.data){
        if(item.type==='PartialOrganization') {
          const included:ObjectType[]=[]
          if(item.sites)included.push('Site')
          if(item.teams)included.push('Team')
          if(item.mailbox || item.archiveMailbox || item.oneDrive || item.personalSite)included.push('User')
          for(const type of included)candidates.push(...await getMembers(org,type))
          continue
        }
        const ref=member(item,org)
        if(!ref){warnings.add('Some job selections refer to containers or unsupported item types.');continue}
        if(ref.type==='Group' && item.members!==false)warnings.add('Group membership is not expanded into individual users.')
        if(ref.type==='Group' && item.groupMailbox===false && item.groupSite===false)continue
        if(ref.type==='User' && [item.mailbox,item.oneDrive,item.archiveMailbox,item.personalSite].every(v=>v===false))continue
        candidates.push(ref)
      }
    }else {warnings.add('Some backup scopes could not be resolved.');return}
    const policy=vbmSchedule(job)
    if (policy) policy.completedStarts = sessions.data.flatMap(session => {
      if (norm(session.jobId) !== norm(job.id) || session.jobType && session.jobType !== 'Backup') return []
      if (!session.creationTime || !session.endTime) return []
      const end = Date.parse(session.endTime)
      return end <= now.getTime() && Date.parse(session.creationTime) <= end ? [session.creationTime] : []
    })
    const assignment={job:{id:job.id,name:job.name||job.id,href:'/vbm/jobs/'+encodeURIComponent(job.id)+'/sessions'},schedule:policy}
    for(const ref of candidates) {
      if(unsafeTypes.has(ref.type) || ref.aliases.some(a=>exclusions.has(key(org,ref.type,a))))continue
      const matches=lookup(ref)
      if(matches.length>1){warnings.add('Ambiguous tenant-scoped object identities are omitted from policy assessment.');continue}
      let row=matches[0]
      if(!row){
        if (!collections[types.indexOf(ref.type)].complete) continue
        // A plain Microsoft GUID cannot disprove a match to an opaque backup ID
        // when the protected row lacks its Microsoft ID.
        if (unknownTenant.has(ref.type) || validId(ref.id) && unqualifiedIds.has(key(org,ref.type,''))) {
          warnings.add('Ambiguous tenant-scoped object identities are omitted from policy assessment.')
          continue
        }
        row = newRow(ref)
        row.protected = false
        addRow(row,ref)
        knownEmpty.add(row.key)
        evidence.add(row.key)
      }
      add(row,assignment)
    }
  }))
  if(jobs.data.filter(j=>j.isEnabled===true).length>50)warnings.add('Job assignment checks are limited to 50 enabled jobs per Microsoft 365 source.')
  for(const r of rows)assess(r,assigned.get(r.key)||[],knownEmpty.has(r.key),evidence.has(r.key),now.getTime())
  if(rows.some(r=>r.status==='unknown'))warnings.add('Some workloads have no verifiable active assignment, recurrence, or retained point history.')
  return {rows,asOf:now.toISOString(),complete:!warnings.size,warnings:[...warnings]}
}
