// Open Backup UI v1.6.0
import { azureStatus, instant, number, optionalReadFailure, readAzurePages, record, rows, text } from './collect'
import type { AzureRead, AzureStatus } from './model'

export type AzureSessionDetail = {
  tasks: {
    resourceId: string
    name: string
    type: string
    region: string
    status: AzureStatus
    at?: string
    end?: string
    sizeBytes?: number
  }[]
  log: { at?: string; status: AzureStatus; message: string; resourceId?: string; duration?: string }[]
  warnings: string[]
}

export async function collectAzureSession(read: AzureRead, sessionId: string): Promise<AzureSessionDetail> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) throw new Error('Invalid Azure session ID.')
  const path = '/jobSessions/' + sessionId
  const [page, response] = await Promise.all([
    readAzurePages(read, path + '/protectedItems'),
    read('/api/v10' + path + '/log').then(record).catch(optionalReadFailure),
  ])
  const warnings: string[] = []
  if (!page.complete) warnings.push('Some object sessions could not be retrieved.')
  const tasks = page.items.flatMap(row => {
    const resource = record(row.resource)
    return rows(row.runs).map(run => {
      const rates = record(run.rates)
      return {
        resourceId: text(resource.id), name: text(resource.displayName) || text(resource.name),
        type: text(resource.resourceType), region: text(resource.regionName),
        status: azureStatus(run.status), at: instant(run.startTime), end: instant(run.endTime),
        sizeBytes: number(rates.transferredDataBytes) ?? number(rates.processedDataBytes),
      }
    })
  })
  const match = response && (!response.jobSessionId || response.jobSessionId === sessionId) && Array.isArray(response.log)
  if (!match) warnings.push('The appliance did not return a log for this session.')
  const log = rows(match ? response.log : []).map(entry => ({
    at: instant(entry.logTime) ?? instant(entry.executionStartTime), status: azureStatus(entry.status),
    message: text(entry.message), resourceId: text(entry.resourceHashId) || undefined,
    duration: text(entry.executionDuration) || undefined,
  }))
  return { tasks, log, warnings }
}
