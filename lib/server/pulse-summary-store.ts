// Open Backup UI v1.4.0
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { withFileLease } from './file-lease'
import { replaceFile } from './atomic-file'
import type { HistoryDays, HistorySource } from '../overview/history'
import type { HistoryKey, PulseHistorySummary, PulseMissedSummary, PulseSourceSnapshot } from '../overview/summary'
import type { InventoryResult } from '../overview/inventory'
import type { PulseJobAttention } from '../overview/job-attention'
import { pulseCategoryOptions } from '../overview/pulse-filters'

const count = z.number().int().nonnegative().safe()
const text = z.string().max(2048)
const date = z.string().datetime()
const warnings = z.array(text).max(64)
const slice = z.object({ id: text, label: text, count, href: text })
const inventory = z.object({
  groups: z.array(slice.extend({platform: z.enum(['vbr','vbm']), children: z.array(slice).max(2048)})).max(64),
  complete: z.boolean(), message: text.optional(), previousInventoryAt: date.optional(), iaasConfigured: z.boolean().nullable().optional(),
})
const knownCategories = new Set(pulseCategoryOptions.map(option=>option.id))
const category = z.string().refine(id=>knownCategories.has(id))
const missedCounts = z.object({overdue:count, awaitingFirst:count, unknown:count})
const missed = missedCounts.extend({complete:z.boolean(), warnings, byCategory:z.record(category,missedCounts).optional()})
const dailyCounts = z.array(z.object({day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/), counts:z.object({success:count, warning:count, failed:count, other:count})})).max(30)
const jobCounts = z.object({failed:count, warning:count})
const attention = jobCounts.extend({
  rows:z.array(z.object({source:z.enum(['vbr','vbm']), jobId:z.string().uuid(), sessionId:z.string().uuid(),
    name:z.string().max(180), status:z.enum(['failed','warning']), latestAt:date, lastSuccessAt:date.nullable(),
    consecutiveFailures:count, category:category.optional(), href:z.string().max(128),
  }).refine(row => row.href === (row.source === 'vbr' ? '/vbr/sessions/'+row.sessionId : '/vbm/jobs/'+row.jobId+'/sessions?session='+row.sessionId))).max(220),
  omitted:count, unlinked:count, byCategory:z.record(category, jobCounts),
})
const history = z.object({
  workloadLinked:z.literal(true).optional(),
  days:dailyCounts, byCategory:z.record(category,dailyCounts).optional(), unclassified:count.optional(),
  available: z.boolean(), complete: z.boolean(), warnings, sealedAttention:z.string().optional(),
})
const timed = <T extends z.ZodTypeAny>(value: T) => z.object({updatedAt: date, value, cloudTypes:z.literal(1).optional(), ownerTypes:z.literal(1).optional()})
const snapshotSchema = z.object({
  inventory: timed(inventory).optional(), missed: timed(missed).optional(),
  history: z.record(z.string().regex(/^(jobs|objects):(1|7|14|30)$/), timed(history)),
})
const maxScopes = 16
const maxCoreBytes = 512 * 1024
const maxQueueBytes = 24 * 1024
// At most four jobs windows, each with a 12-byte IV and a 16-byte auth tag.
const maxScopeBytes = maxCoreBytes + 4 * (4 * Math.ceil((maxQueueBytes + 28) / 3) + 32)
const maxAge = 30 * 86400_000
const fileSchema = z.object({version:z.literal(1), entries:z.array(z.object({
  key: z.string().regex(/^[a-f0-9]{64}$/), touched: count, deniedAt: date.optional(), snapshot: snapshotSchema,
})).max(maxScopes)})
type Entry = z.infer<typeof fileSchema>['entries'][number]
type Input = {section:'inventory'; value:InventoryResult} | {section:'missed'; value:PulseMissedSummary} |
  {section:'history'; key:HistoryKey; value:PulseHistorySummary; ranges?:Partial<Record<HistoryDays,PulseHistorySummary>>} | {section:'denied'}

function serializeAttention(value: PulseJobAttention) {
  const queue = attention.parse(value)
  const serialized = JSON.stringify(queue)
  if (Buffer.byteLength(serialized) <= maxQueueBytes) return serialized

  const total = queue.failed + queue.warning
  const buckets = new Map<string, typeof queue.rows>()
  for (const row of queue.rows) {
    const key = (row.category ?? '') + ':' + row.status
    const bucket = buckets.get(key) ?? []
    bucket.push(row)
    buckets.set(key,bucket)
  }
  // Give each workload and result filter its first ranked row before taking
  // second rows. Account for UTF-8 bytes, JSON escaping, and array separators.
  const retained = new Set<(typeof queue.rows)[number]>()
  let bytes = Buffer.byteLength(JSON.stringify({...queue, rows:[], omitted:total}))
  const largest = Math.max(0, ...Array.from(buckets.values(), bucket => bucket.length))
  for (let rank = 0; rank < largest; rank++) {
    for (const bucket of buckets.values()) {
      const row = bucket[rank]
      if (!row) continue
      const size = Buffer.byteLength(JSON.stringify(row)) + 1
      if (bytes + size > maxQueueBytes) continue
      retained.add(row)
      bytes += size
    }
  }
  return JSON.stringify({...queue, rows:queue.rows.filter(row => retained.has(row)), omitted:total-retained.size})
}

export function createPulseSummaryStore(directory: string, secret: string, clock = Date.now) {
  // Unlike the dashboard counts, attention rows contain private job names and
  // session links. Bind authenticated encryption to this principal and history slot.
  const cipherKey = createHmac('sha256',secret).update('pulse/job-attention/v1').digest()
  function seal(value: PulseJobAttention, context: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm',cipherKey,iv)
    cipher.setAAD(Buffer.from(context))
    const body = Buffer.concat([cipher.update(serializeAttention(value),'utf8'), cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64')
  }
  function unseal(value: string, context: string) {
    try {
      const input = Buffer.from(value,'base64')
      const cipher = createDecipheriv('aes-256-gcm',cipherKey,input.subarray(0,12))
      cipher.setAuthTag(input.subarray(12,28))
      cipher.setAAD(Buffer.from(context))
      return attention.parse(JSON.parse(Buffer.concat([cipher.update(input.subarray(28)),cipher.final()]).toString('utf8')))
    } catch { return undefined }
  }
  function identity(scope: string) {
    if (!/^[a-f0-9]{64}$/.test(scope)) throw new Error('Invalid Pulse scope.')
    return createHmac('sha256', secret).update(scope).digest('hex')
  }
  function fileFor(platform: HistorySource) {
    if (platform !== 'vbr' && platform !== 'vbm') throw new Error('Invalid Pulse platform.')
    return path.join(directory, platform + '.json')
  }
  async function entries(file: string): Promise<Entry[]> {
    try {
      if ((await fs.stat(file)).size > (maxScopes+1)*maxScopeBytes) return []
      const parsed = fileSchema.safeParse(JSON.parse(await fs.readFile(file,'utf8')))
      return parsed.success ? parsed.data.entries.filter(entry => entry.touched >= clock()-maxAge) : []
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return []
      throw error
    }
  }
  async function read(platform: HistorySource, scope: string): Promise<PulseSourceSnapshot> {
    const key = identity(scope)
    const stored = (await entries(fileFor(platform))).find(entry => entry.key === key)?.snapshot
    if (!stored) return {history:{}}
    // Different time ranges and sections age independently.
    const floor = clock()-maxAge
    // Keep saved totals visible while the first cloud-aware scan rebuilds their breakdown.
    const observation = <T>(entry:{updatedAt:string;cloudTypes?:1;value:T}, needsRebuild = false) => ({
      updatedAt:entry.updatedAt, value:entry.value,
      ...(platform === 'vbr' && (!entry.cloudTypes || needsRebuild) ? {needsRefresh:true as const} : {}),
    })
    return {
      inventory: stored.inventory && Date.parse(stored.inventory.updatedAt)>=floor ? observation(stored.inventory, stored.inventory.value.iaasConfigured === undefined) : undefined,
      missed: stored.missed && Date.parse(stored.missed.updatedAt)>=floor ? observation(stored.missed) : undefined,
      history: Object.fromEntries(Object.entries(stored.history).filter(([,entry])=>Date.parse(entry.updatedAt)>=floor).map(([period,entry])=>{
        const {sealedAttention,...summary} = entry.value
        const queue = sealedAttention && unseal(sealedAttention,[platform,key,period,entry.updatedAt].join('/'))
        return [period,observation({...entry,value:queue ? {...summary,attention:queue} : summary},!entry.ownerTypes)]
      })),
    }
  }
  async function write(platform: HistorySource, scope: string, at: string, input: Input) {
    const key = identity(scope), file = fileFor(platform)
    const stamp = date.parse(at)
    const observed = {updatedAt:stamp,...(platform === 'vbr' ? {cloudTypes:1 as const} : {})}
    for (let attempt=0; attempt<20; attempt++) {
      const done = await withFileLease(file+'.lock', 15000, async () => {
        const all = await entries(file)
        const record: Entry = all.find(row=>row.key===key) ?? {key,touched:0,snapshot:{history:{}}}
        if (record.deniedAt && record.deniedAt >= stamp) return true
        const target = input.section === 'history' ? record.snapshot.history[input.key] : input.section === 'denied' ? undefined : record.snapshot[input.section]
        // A slower, older read must not replace a more recent observation.
        if (input.section !== 'history' && target && target.updatedAt >= stamp) return true
        if (input.section === 'denied') {
          record.deniedAt = stamp
          if (record.snapshot.inventory && record.snapshot.inventory.updatedAt <= stamp) delete record.snapshot.inventory
          if (record.snapshot.missed && record.snapshot.missed.updatedAt <= stamp) delete record.snapshot.missed
          record.snapshot.history = Object.fromEntries(Object.entries(record.snapshot.history).filter(([,entry])=>entry.updatedAt>stamp))
        }
        if (input.section === 'inventory') record.snapshot.inventory = {...observed,value:inventory.parse(input.value)}
        if (input.section === 'missed') record.snapshot.missed = {...observed,value:missed.parse(input.value)}
        if (input.section === 'history') {
          const [mode,period] = input.key.split(':')
          for (const [days,value] of Object.entries({...input.ranges,[period]:input.value})) {
            const periodKey = mode + ':' + days, previous = record.snapshot.history[periodKey]
            const sameScope=previous?.value.workloadLinked===value.workloadLinked
            if (previous && (previous.updatedAt>stamp || (sameScope && previous.value.complete && (!value.complete || previous.updatedAt===stamp)))) continue
            const saved = history.parse(value)
            if (mode === 'jobs' && value.attention) saved.sealedAttention = seal(value.attention,[platform,key,periodKey,stamp].join('/'))
            record.snapshot.history[periodKey] = {...observed,value:saved,...(platform==='vbr' ? {ownerTypes:1 as const} : {})}
          }
        }
        const core = JSON.stringify(record.snapshot, (name,value) => name === 'sealedAttention' ? undefined : value)
        if (Buffer.byteLength(core) > maxCoreBytes) return true
        record.touched = clock()
        const next = [record,...all.filter(row=>row.key!==key).sort((a,b)=>b.touched-a.touched)].slice(0,maxScopes)
        const temp = file+'.'+randomUUID()+'.tmp'
        try {
          await fs.writeFile(temp,JSON.stringify({version:1,entries:next}),{flag:'wx',mode:0o600})
          await replaceFile(temp,file)
        } finally { await fs.unlink(temp).catch(()=>{}) }
        return true
      })
      if (done) return
      await new Promise(resolve=>setTimeout(resolve,30))
    }
    throw new Error('Pulse cache is busy.')
  }
  return {read,write}
}
