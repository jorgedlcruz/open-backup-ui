// Open Backup UI v1.5.0
import { processingBytesPerSecond } from '../activity/throughput'
import { timestamp } from '../overview/workloads'
import type { DeploymentLogRecord, DeploymentProxy, DeploymentTaskLog } from './evidence-types'
import type { BottleneckStage, TransportMode } from './model'
import type { DeploymentPath } from './workload-path'
import { parseStageLoad, type StageLoad } from './stage-load'

export function reportedStage(value?:string|null):BottleneckStage|null {
  const match=value?.trim().match(/^(?:(?:primary|main) bottleneck\s*:\s*)?(source|proxy|network|target)\.?$/i)
  return match ? match[1][0].toUpperCase()+match[1].slice(1).toLowerCase() as BottleneckStage : null
}
export function reportedRate(value?:string|null) {
  const rate=processingBytesPerSecond(value)
  return typeof rate==='number' && rate>0 ? rate : null
}
const norm=(value:string)=>value.trim().replace(/^["']|["']$/g,'').toLowerCase()
function diskName(line:string) {
  return line.match(/\b(hard disk\s+\d+)\b/i)?.[1].toLowerCase().replace(/\s+/g,' ') ?? null
}
function transferMode(line:string):TransportMode|null {
  // Only actual use/disk-mode messages count. A proxy's configured mode, a
  // transport fallback attempt and a per-job preference do not show transfer.
  const disk=line.match(/^\s*using (?:source |backup )?proxy\b.+?\bfor disk\b[^\r\n]*?\[\s*(san|hot\s?add|nbd(?:ssl)?)\s*\]/i)
  const explicit=line.match(/^\s*(?:actual transport mode|transport mode used)\s*:\s*(san|direct san|hot\s?add|nbd(?:ssl)?)\b/i)
  const mode=(disk?.[1] || explicit?.[1])?.replace(/\s/g,'').toLowerCase()
  if (!mode) return null
  return mode.includes('san') ? 'SAN' : mode==='hotadd' ? 'HotAdd' : 'NBD'
}
const proxyWaitMessage=/\b(?:resource not ready:\s*|waiting for (?:an? |available |free |the )*)(?:(?:vmware|hyper-v|file|nas|general[- ]purpose) )?(?:backup |source |target )?proxy\b|\ball (?:eligible |backup |vmware |file |general[- ]purpose )*prox(?:ies|y slots) (?:are |were )?busy\b/i

export function observeTask(task:DeploymentTaskLog,proxies:ReadonlyMap<string,string|null>,path:DeploymentPath='vmware') {
  let proxyWait=false,infrastructureWait=false
  const modes=new Set<TransportMode>(), disks=new Set<string>(), stages=new Set<BottleneckStage>()
  const diskProxies=new Map<string,Set<string>>(), intervals:{disk:string;start:number;end:number}[]=[]
  const diskModes=new Map<string,Set<TransportMode>>(), diskRates=new Map<string,number>()
  const proxyReads=new Map<string,{proxy:string; modes:Set<TransportMode>}>()
  let busy:StageLoad|null=null
  const stage=reportedStage(task.bottleneck)
  if (stage) stages.add(stage)
  for (const record of task.records) {
    // Descriptions occasionally repeat the title. Distinct observations here
    // are per task/disk, independent of message count.
    // Some revisions split "Hard disk 1 (60 GB)" and "… read at 42 MB/s"
    // between the title and description of the very same timestamped event.
    const combined=record.title && record.description ? record.title+' '+record.description : ''
    for (const line of [record.title,record.description,combined]) {
      if (!line) continue
      if (proxyWaitMessage.test(line)) proxyWait=true
      if (/\bwaiting for (?:available |required |the )*backup infrastructure resources?\b|\bbackup infrastructure resources? (?:are |were )?busy\b/i.test(line)) infrastructureWait=true
      const stage=reportedStage(line)
      if (stage) stages.add(stage)
      const load=parseStageLoad(line)
      if (load) busy=load
      if (path!=='vmware') continue
      const mode=transferMode(line)
      if (mode) modes.add(mode)
      const disk=diskName(line)
      if (!disk) continue
      const source=line.match(/^\s*using (?:source |backup )?proxy\s+(.+?)\s+for disk\b/i)
      const processed=/^\s*hard disk\s+\d+\b.*?\b(?:read|processed)\b/i.test(line)
      const listed=/^\s*hard disk\s+\d+\s*\([\d.,]+\s*(?:[KMGT]i?)?B\)/i.test(line)
      if (!source && !processed && !listed) continue
      disks.add(disk)
      if (source) {
        const proxy=source[1].trim().replace(/^["']|["']$/g,'')
        const key=JSON.stringify([disk,norm(proxy)])
        const used=proxyReads.get(key) ?? {proxy,modes:new Set<TransportMode>()}
        if (mode) used.modes.add(mode)
        proxyReads.set(key,used)
      }
      if (mode) {
        const diskTransports=diskModes.get(disk) ?? new Set<TransportMode>()
        diskTransports.add(mode)
        diskModes.set(disk,diskTransports)
      }
      const id=source && proxies.get(norm(source[1]))
      if (id) {
        const owners=diskProxies.get(disk) ?? new Set<string>()
        owners.add(id)
        diskProxies.set(disk,owners)
      }
      if (processed) {
        addInterval(record,disk)
        const text=line.match(/\b(?:read|processed)\s+at\s+([\d.,]+\s*(?:[KMGT]i?)?B\/(?:s|sec))\b/i)?.[1]
        const speed=reportedRate(text)
        if (speed!==null) diskRates.set(disk,speed)
      } else if (listed && /^(succeeded|success|passed)$/i.test(record.status || '')) addInterval(record,disk)
    }
  }
  function addInterval(record:DeploymentLogRecord,disk:string) {
    const start=timestamp(record.startTime),end=timestamp(record.updateTime)
    const taskStart=timestamp(task.startedAt),taskEnd=timestamp(task.endedAt)
    if (start!==null && end!==null && end>start && (taskStart===null || start>=taskStart) && (taskEnd===null || end<=taskEnd)) {
      intervals.push({disk,start,end})
    }
  }
  const modeRates=new Map<TransportMode,number[]>()
  for (const [disk,rate] of diskRates) {
    const observed=diskModes.get(disk)
    if (observed?.size!==1) continue
    const mode=[...observed][0], samples=modeRates.get(mode) ?? []
    samples.push(rate)
    modeRates.set(mode,samples)
  }
  return {task,modes,proxyReads,proxyWait,infrastructureWait:infrastructureWait && !proxyWait,disks,stages,busy,diskProxies,intervals,modeRates,rate:reportedRate(task.rate)}
}
export function proxyNames(proxies:DeploymentProxy[]) {
  const names=new Map<string,string|null>()
  for (const proxy of proxies) {
    for (const alias of [proxy.name,proxy.hostName]) {
      if (!alias) continue
      const key=norm(alias)
      names.set(key,names.has(key) && names.get(key)!==proxy.id ? null : proxy.id)
    }
  }
  return names
}
