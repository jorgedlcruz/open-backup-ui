// Open Backup UI v1.6.0
import { fetchVbrCompatible } from '../vbr/compatible-fetch'
import { UnsupportedVbrRevision } from '../vbr/revision'
import { isVbrVersionRejection } from '../vbr/version-response'
import { configStore, type VBRSource } from './config-store'
import { tokenManager } from './token-manager'
import { sourceBinding, ShareError, type BoundSource, type KioskPlatform, type ShareRecord } from './kiosk-shares'
import { loadOperations } from '../operations/load'
import { loadProtectedData } from '../protected-data/load'
import { loadRansomware } from '../ransomware/load'
import { endpoint, toDataset, type RawDataset } from '../labs/data'
import { isAzureSource, isCachedSource, isM365Source, type Dataset } from '../labs/model'
import { azureDataset } from '../labs/azure-data'
import type { AzureInventory } from '../vbazure/model'
import { loadM365Dataset } from '../labs/m365-data'
import { forecastDataset } from '../labs/forecast-data'
import { readCachedForecastSnapshot } from './forecast-cache'
import { configuredScope } from './capacity-collector'
import { loadProxyInventory } from '../proxies/load'
import { loadServerInventory } from '../managed-servers/load'
import { loadVbr as loadLicensing } from '../licensing/load'
import { prepareWidget, publicWidget } from '../labs/presentation'
import type { PublicKiosk } from '../labs/sharing'
import type { VbrReader } from './vbr-read'

function boundSource(binding: BoundSource | undefined, platform: KioskPlatform) {
  const source = binding && configStore.getById(binding.id)
  if (!binding || !source || source.platform !== platform || !source.password || sourceBinding(source) !== binding.binding) throw new ShareError('The published data source is unavailable.', 503)
  return source
}
export function shareSource(record: ShareRecord) {
  const platform = record.sourcePlatform ?? 'vbr'
  const primary = boundSource({ id: record.sourceId, binding: record.sourceBinding }, platform)
  if (platform !== 'vbr' && record.board.widgets.some(widget => !isM365Source(widget.source) && !isAzureSource(widget.source))) throw new ShareError('The published data source is unavailable.', 503)
  if (platform !== 'vb365' && record.board.widgets.some(widget => isM365Source(widget.source))) boundSource(record.m365, 'vb365')
  if (platform !== 'vbazure' && record.board.widgets.some(widget => isAzureSource(widget.source))) boundSource(record.azure, 'vbazure')
  return primary
}
const cache = new Map<string, { revision: string; until: number; pending: Promise<PublicKiosk> }>()
export function readPublicKiosk(record: ShareRecord): Promise<PublicKiosk> {
  // Check the configured binding even on cache hits. Never read the visitor's source cookies.
  const source = shareSource(record)
  const prior = cache.get(record.id)
  if (prior?.revision === record.revision && prior.until > Date.now()) return prior.pending
  for (const [id, entry] of cache) if (entry.until < Date.now()) cache.delete(id)
  if (cache.size >= 100) throw new ShareError('Shared kiosks are busy. Please retry shortly.', 503)
  const entry = { revision: record.revision, until: Date.now() + 90000, pending: load(record, source) }
  cache.set(record.id, entry)
  entry.pending.then(() => { entry.until = Date.now() + 30000 }, () => { if (cache.get(record.id) === entry) cache.delete(record.id) })
  return entry.pending
}
function boundReader(binding: BoundSource, platform: 'vbr' | 'vb365', signal: AbortSignal): VbrReader {
  const source = boundSource(binding, platform), destination = new URL(`${source.protocol}://${source.host}:${source.port}`)
  if (!['http:', 'https:'].includes(destination.protocol)) throw new ShareError('The published data source is unavailable.', 503)
  let authentication: ReturnType<typeof tokenManager.getToken> | undefined
  let refresh: ReturnType<typeof tokenManager.refreshToken> | undefined
  return async (path, revision = '1.3-rev1') => {
    const url = new URL(path, destination)
    const allowed = platform === 'vbr' ? url.pathname.startsWith('/api/v1/') : /^\/v8\/(License|Jobs|Protected(Users|Groups|Sites|Teams))$/.test(url.pathname)
    if (!allowed || url.origin !== destination.origin) throw new Error('Unsupported data path')
    boundSource(binding, platform)
    authentication ??= tokenManager.getToken(source.id)
    const send = (token: string | null) => {
      if (!token) throw new ShareError('The published data source is unavailable.', 503)
      boundSource(binding, platform)
      const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      const options: RequestInit = { method: 'GET', headers, redirect: 'error', cache: 'no-store', signal }
      return platform === 'vbr' ? fetchVbrCompatible(url, { ...options, headers: { ...headers, 'x-api-version': revision } }) : fetch(url, options)
    }
    let response = await send(await (refresh ?? authentication))
    if (response.status === 401) {
      boundSource(binding, platform)
      refresh ??= tokenManager.refreshToken(source.id)
      response = await send(await refresh)
    }
    if (!response.ok) {
      if (platform === 'vbr' && url.pathname === '/api/v1/sessions' && [400,406,501].includes(response.status) &&
          isVbrVersionRejection(response.status, await response.json().catch(() => null))) throw new UnsupportedVbrRevision()
      throw new Error('Published source could not be read.')
    }
    return response.json()
  }
}
async function loadBoundAzure(binding: BoundSource) {
  const [{ azureClient }, { getAzureInventory }] = await Promise.all([import('./vbazure'), import('../vbazure/service')])
  const source = boundSource(binding, 'vbazure')
  const client = await azureClient(source.id)
  boundSource(binding, 'vbazure')
  const inventory = await getAzureInventory(client)
  boundSource(binding, 'vbazure')
  return inventory
}

async function load(record: ShareRecord, source: VBRSource): Promise<PublicKiosk> {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 60000)
  try {
    const primary = { id: record.sourceId, binding: record.sourceBinding }
    const read = source.platform === 'vbr' && boundReader(primary, 'vbr', controller.signal)
    const azure = source.platform === 'vbazure' ? primary : record.azure
    let azureInventory: Promise<AzureInventory> | undefined
    const m365 = source.platform === 'vb365' ? primary : record.m365
    const readM365 = m365 && boundReader(m365, 'vb365', controller.signal)
    const requests = new Map<string, Promise<RawDataset>>()
    const datasets = new Map<string, Promise<Dataset>>()
    const widgets = await Promise.all(record.board.widgets.map(async widget => {
      const key = endpoint(widget.source, widget.range, widget)
      let pending = requests.get(key)
      if (!pending) {
        pending = Promise.resolve().then<RawDataset>(async () => {
          if (isAzureSource(widget.source)) {
            if (!azure) throw new ShareError('The published data source is unavailable.', 503)
            azureInventory ??= loadBoundAzure(azure)
            return azureDataset(await azureInventory, widget.source)
          }
          if (isM365Source(widget.source)) {
            if (!readM365) throw new ShareError('The published data source is unavailable.', 503)
            return loadM365Dataset(readM365, widget.source)
          }
          if (!read) throw new ShareError('The published data source is unavailable.', 503)
          if (isCachedSource(widget.source)) return forecastDataset(readCachedForecastSnapshot({ cacheKey: configuredScope(source).scope, serverCredentials: true, sourceId: source.id }), widget.source, widget)
          if (widget.source === 'proxies') return loadProxyInventory(read, '')
          if (widget.source === 'servers') return loadServerInventory(read, '')
          if (widget.source === 'licenses') return loadLicensing(read, '')
          return widget.source === 'protected' || widget.source === 'objects' ? loadProtectedData(read, '') : widget.source === 'malware' ? loadRansomware(read, '') : loadOperations(read, '', widget.range)
        })
        requests.set(key, pending)
      }
      const datasetKey = `${widget.source}:${key}`
      if (!datasets.has(datasetKey)) datasets.set(datasetKey, pending.then(raw => toDataset(widget.source, raw)))
      try { return { widget: publicWidget(widget), presentation: prepareWidget(await datasets.get(datasetKey)!, widget, true) } }
      catch { return { widget: publicWidget(widget), error: 'This widget could not refresh. Try again shortly.' } }
    }))
    return { name: record.board.name, updatedAt: record.updatedAt, refresh: record.board.refresh, gap: record.board.layout.gap, theme: record.theme, mode: record.mode, widgets }
  } finally { clearTimeout(timer); controller.abort() }
}
