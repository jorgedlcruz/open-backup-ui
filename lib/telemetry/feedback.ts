// Open Backup UI v1.4.0
import { TELEMETRY_CONFIG } from '../telemetry'
import { telemetrySnapshot } from './runtime'

export const FEEDBACK_LIMIT = 1000

export function feedbackPermitted() {
  const state = telemetrySnapshot()
  return state.configured && !state.runtimeError && state.preference.enabled === true
    && state.initialized && state.optedOut === false
}

export async function sendFeedback(message: string, submissionId: string) {
  const text = message.trim()
  if (!feedbackPermitted()) return 'disabled'
  if (!text || text.length > FEEDBACK_LIMIT) return 'invalid'

  // Send just this submission, without the SDK's automatic page and person properties.
  const { POSTHOG_KEY, POSTHOG_HOST } = TELEMETRY_CONFIG
  try {
    const response = await fetch(new URL('/i/v0/e/', POSTHOG_HOST), {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: POSTHOG_KEY, event: 'feedback_submitted', uuid: submissionId, distinct_id: submissionId,
        properties: { message: text, $process_person_profile: false, $geoip_disable: true },
      }),
    })
    return response.ok ? 'sent' : 'unconfirmed'
  } catch {
    return 'unconfirmed'
  }
}
