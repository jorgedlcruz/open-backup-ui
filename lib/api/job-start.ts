// Open Backup UI v1.5.0
import { validId } from '../investigation/model'

export type JobStartTarget = { id: string; name: string }
export type JobStartReceipt = { sessionId?: string }
export const unconfirmedJobStart = 'VBR could not confirm the start request. Check Sessions before trying again.'
const cannotStart = 'Could not start job'
const startRejections = new Set([
  'A start request is already in progress. Check Sessions before trying again.',
  'VBR could not verify its API version. The start request was not sent.',
  'This account cannot start this job.',
  'VBR rejected the start request.',
])

export class JobStartError extends Error {
  constructor(message: string, readonly uncertain: boolean) { super(message) }
}

export function startFailure(cause: unknown, posted: boolean): JobStartError {
  if (cause instanceof JobStartError) return cause
  const problem = cause && typeof cause === 'object' ? cause as { status?: number; uncertain?: boolean } : {}
  const uncertain = posted && (problem.uncertain ?? (!problem.status || problem.status >= 500))
  if (uncertain) return new JobStartError(unconfirmedJobStart, true)
  const reason = cause instanceof Error && startRejections.has(cause.message) ? cause.message : cannotStart
  return new JobStartError(reason, false)
}

export function readJobStartReceipt(value: unknown): JobStartReceipt {
  if (!value || typeof value !== 'object' || !('success' in value) || value.success !== true) {
    throw new JobStartError(unconfirmedJobStart, true)
  }
  const sessionId = 'sessionId' in value && typeof value.sessionId === 'string' ? value.sessionId : undefined
  return validId(sessionId) ? { sessionId: sessionId.toLowerCase() } : {}
}
