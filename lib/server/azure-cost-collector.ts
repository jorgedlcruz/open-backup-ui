// Open Backup UI v1.6.0
import { configStore } from './config-store'
import { azureClient, type AzureClient } from './vbazure'
import { AzureCostHistoryStore } from './azure-cost-history'
import { collectAzureCostInputs } from '../vbazure/collect'
import { collectAzureCosts } from '../vbazure/cost-collect'
import { azureRead } from '../vbazure/service'

const runtime = globalThis as typeof globalThis & {
  azureCostHistoryStore?: AzureCostHistoryStore
  azureCostHistoryTimer?: ReturnType<typeof setInterval>
}
export const historyStore = runtime.azureCostHistoryStore ??= new AzureCostHistoryStore()
export const historyEnabled = () => process.env.VBAZURE_COST_HISTORY_ENABLED !== 'false'

export function captureAzureCosts(client: AzureClient, refresh = false) {
  return historyStore.capture(client.historyScope, async () => {
    // Bound the full capture below the file lease, including the policy fan-out.
    const signal = AbortSignal.timeout(8 * 60_000)
    const bounded: AzureClient = {
      ...client,
      request(path, options = {}) {
        signal.throwIfAborted()
        return client.request(path, { ...options, signal })
      },
    }
    const inventory = await collectAzureCostInputs(azureRead(bounded))
    const data = await collectAzureCosts(bounded, inventory)
    signal.throwIfAborted()
    if ((await azureClient(client.id)).scope !== client.scope) throw Error('Azure source changed')
    return data
  }, refresh)
}

export async function collectConfiguredAzureCosts() {
  const sources = new Set(configStore.getAll(true).filter(s => s.platform === 'vbazure' && s.hasCredentials).map(s => s.id))
  if (configStore.getById('env-vbazure', false)?.hasCredentials) sources.add('env-vbazure')
  for (const id of sources) {
    try {
      const state = await captureAzureCosts(await azureClient(id))
      if (state === 'failed') console.warn('[Cost Explorer] A prediction was unavailable. Collection will retry.')
    } catch {
      console.warn('[Cost Explorer] Could not save a daily prediction. Check the Azure source and data directory.')
    }
  }
}

export function startAzureCostCollector() {
  if (runtime.azureCostHistoryTimer || !historyEnabled() || process.env.NEXT_PHASE === 'phase-production-build') return
  let busy = false
  async function tick() {
    if (busy || !historyEnabled()) return
    busy = true
    try { await collectConfiguredAzureCosts() }
    catch { console.warn('[Cost Explorer] Could not read the saved appliance catalog.') }
    finally { busy = false }
  }
  runtime.azureCostHistoryTimer = setInterval(() => void tick(), 5 * 60_000)
  runtime.azureCostHistoryTimer.unref()
  void tick()
}
