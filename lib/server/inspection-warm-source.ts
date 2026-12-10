// Open Backup UI v1.5.0
import { inspectionSnapshotUsable, invalidateInspectionWorkloadScope, readInspection } from '../protection-inspection/cache'
import type { InspectionDays } from '../protection-inspection/model'
import { TopologyRequestError } from '../topology/load'
import { fetchVbrCompatible } from '../vbr/compatible-fetch'
import { sourceRevision, UnsupportedVbrRevision, type VbrRevision } from '../vbr/revision'
import { isVbrVersionRejection } from '../vbr/version-response'
import { configuredScope } from './capacity-collector'
import { configStore } from './config-store'
import { readCacheScope } from './read-cache-scope'
import { tokenManager } from './token-manager'
import { explorerConnection, explorerPrincipal } from './vbr-explorer'

type Binding = { id: string; scope: string }

function activeSource() {
  const selected = configStore.getVbr()
  const source = selected && configStore.getById(selected.id)
  if (source?.platform === 'vbr' && source.password) return source
}

export function activeInspectionWarmSource(): Binding | undefined {
  const source = activeSource()
  if (source) return { id: source.id, scope: configuredScope(source).scope }
}

export async function warmInspectionWindow(binding: Binding, days: InspectionDays, refresh: boolean) {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)])
  function checkBinding() {
    signal.throwIfAborted()
    const source = activeSource()
    if (source?.id === binding.id && configuredScope(source).scope === binding.scope) return source
    const error = new TopologyRequestError('The VBR data source changed during inspection.', 409)
    controller.abort(error)
    throw error
  }
  try {
    const source = checkBinding()
    const { destination } = configuredScope(source)
    let token = await tokenManager.getToken(source.id)
    const unauthorized = () => new TopologyRequestError('Reconnect the VBR data source.', 401)
    if (!token) throw unauthorized()
    let renewal: Promise<string | null> | undefined
    async function read(path: string, revision: VbrRevision = '1.3-rev1', requestSignal?: AbortSignal, exactRevision = false): Promise<unknown> {
      const target = new URL(path, destination)
      if (target.origin !== destination.origin || target.username || target.password || !target.pathname.startsWith('/api/v1/')) {
        throw new TopologyRequestError('Invalid inspection resource.', 400)
      }
      const send = (accessToken: string | null) => {
        checkBinding()
        if (!accessToken) throw unauthorized()
        return (exactRevision ? fetch : fetchVbrCompatible)(target, {
          method: 'GET', redirect: 'error', cache: 'no-store',
          signal: requestSignal ? AbortSignal.any([signal, requestSignal]) : signal,
          headers: { Accept: 'application/json', Authorization: 'Bearer ' + accessToken, 'x-api-version': revision },
        })
      }
      const sent = token
      let response = await send(sent)
      if (response.status === 401) {
        await response.body?.cancel()
        checkBinding()
        if (sent === token) token = await (renewal ??= tokenManager.refreshToken(source.id))
        response = await send(token)
      }
      if (!response.ok) {
        if (['/api/v1/serverInfo', '/api/v1/sessions'].includes(target.pathname) && [400, 406, 501].includes(response.status) &&
            isVbrVersionRejection(response.status, await response.json().catch(() => null))) throw new UnsupportedVbrRevision()
        if (!response.bodyUsed) await response.body?.cancel()
        const status = [401, 403, 404].includes(response.status) ? response.status : 502
        const error = new TopologyRequestError('The VBR account could not read this inspection resource.', status)
        if (status === 401 || (status === 403 && target.pathname === '/api/v1/taskSessions')) controller.abort(error)
        throw error
      }
      return response.json()
    }
    const revision = await sourceRevision(readCacheScope(destination.origin + '/', 'Bearer ' + token),
      (path, version) => read(path, version, signal, true)).catch((error: unknown) => {
      if (error instanceof TopologyRequestError && error.status === 403) return '1.3-rev0' as const
      throw error
    })
    await read('/api/v1/taskSessions?limit=1', revision)
    const snapshot = await readInspection(read, 'tasks', days, {
      scope: binding.scope, source: source.host, revision, signal, refresh, background: true,
      inventoryContext: {
        serverCredentials: source.authMethod !== 'application',
        explorerPrincipalKey: explorerPrincipal(source),
        getExplorer: nativeSignal => explorerConnection(checkBinding(), AbortSignal.any([signal, nativeSignal])),
      },
    })
    checkBinding()
    return { pending: !!snapshot.azureMembershipPending, usable: inspectionSnapshotUsable(snapshot) }
  } catch (error) {
    const cause = controller.signal.aborted ? controller.signal.reason : error
    if (cause instanceof TopologyRequestError && [401, 403, 409].includes(cause.status)) invalidateInspectionWorkloadScope(binding.scope)
    throw cause
  } finally {
    controller.abort()
  }
}
