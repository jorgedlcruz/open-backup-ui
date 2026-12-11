'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Activity, CircleCheck, CircleAlert } from 'lucide-react'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { validId } from '@/lib/investigation/model'
import { proxmoxError } from '@/lib/i18n/vbr-errors'
import { useI18n } from '@/components/providers/i18n-provider'
import { InventoryStepPanel } from '@/components/inventory-catalog/inventory-wizard'
import s from '@/components/job-builder/builder.module.css'

export const workerEndpoint = '/api/vbr/proxmox/workers'
export const proxiesHref = '/vbr/infrastructure/proxies'
export const workerHref = (sourceKey: string, workerId: string) => proxiesHref + '/new/proxmox?' + new URLSearchParams({source:sourceKey, worker:workerId})
export function uncertainWrite(cause: unknown) {
  return !(cause instanceof ApplicationRequestError) || cause.kind === 'network' || (cause.uncertain ?? (cause.status >= 500 || cause.status < 300))
}
export function writeWorker<T>(body: object) {
  return applicationRequest<T>(workerEndpoint, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})
}
export function readTab(key: string) {
  try { return sessionStorage.getItem(key) } catch { return null }
}
export function storeTab(key: string, value: string | null) {
  try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value) } catch { /* Optional reload protection. */ }
}
export const testKey = (sourceKey: string, workerId: string) => 'proxmox-worker-test:' + sourceKey + ':' + workerId
type TestStatus = {id: string; state: string; result?: string; message?: string; terminal: boolean}

export function WorkerTestPanel({sourceKey, workerId, name, created, initialSessionId, lastTestSessionId}: {
  sourceKey: string; workerId: string; name: string; created: boolean; initialSessionId?: string; lastTestSessionId?: string
}) {
  const { t } = useI18n()
  const tabKey = testKey(sourceKey,workerId)
  const [track, setTrack] = useState(() => {
    if (validId(initialSessionId)) return initialSessionId
    const local = readTab(tabKey)
    if (local === 'pending' || validId(local)) return local
    return validId(lastTestSessionId) ? lastTestSessionId : ''
  })
  const [snapshot, setSnapshot] = useState<TestStatus>()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [paused, setPaused] = useState(false)
  const id = validId(track) ? track : ''
  const unconfirmed = track === 'pending'
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let polls = 0
    async function read() {
      try {
        const status = await applicationRequest<TestStatus>(workerEndpoint + '?' + new URLSearchParams({sourceKey, sessionId:id}), {signal:controller.signal})
        if (controller.signal.aborted) return
        if (status?.id?.toLowerCase() !== id.toLowerCase() || typeof status.terminal !== 'boolean') throw new Error('The request could not be completed.')
        setSnapshot(status)
        setError('')
        if (status.terminal) return
        if (++polls >= 120) {setPaused(true); return}
        timer = setTimeout(read, 5000)
      } catch (cause) {
        if (controller.signal.aborted) return
        // A newly accepted test can precede the session being published by VBR.
        if (cause instanceof ApplicationRequestError && cause.status === 404 && ++polls < 7) {
          timer = setTimeout(read, 5000)
          return
        }
        setError(cause instanceof Error ? cause.message : 'The request could not be completed.')
        setPaused(true)
      }
    }
    void read()
    return () => {controller.abort(); clearTimeout(timer)}
  }, [sourceKey, id, refresh])

  async function testWorker() {
    if (lock.current || unconfirmed || (id && !snapshot?.terminal)) return
    lock.current = true
    setBusy(true)
    setError('')
    storeTab(tabKey, 'pending')
    try {
      const response = await writeWorker<{sessionId?: string}>({action:'test', sourceKey, workerId})
      if (!validId(response?.sessionId)) throw new Error()
      storeTab(tabKey, response.sessionId)
      if (mounted.current) {setSnapshot(undefined); setTrack(response.sessionId); setPaused(false)}
    } catch (cause) {
      const unknown = uncertainWrite(cause)
      if (!unknown) storeTab(tabKey, track || null)
      if (mounted.current) {
        if (unknown) setTrack('pending')
        else setError(cause instanceof Error ? cause.message : 'The request could not be completed.')
      }
    } finally { lock.current = false; if (mounted.current) setBusy(false) }
  }
  const result = snapshot?.result?.toLowerCase()
  const failed = [result, snapshot?.state.toLowerCase()].some(value => value === 'error' || value === 'failed')
  const title = snapshot?.terminal
    ? failed ? 'Worker test failed' : result === 'success' ? 'Worker test passed' : 'Worker test finished'
    : id ? 'Testing worker' : created ? 'Worker created' : 'Test worker'
  return <InventoryStepPanel title={t(title)} icon={snapshot?.terminal ? title === 'Worker test passed' ? <CircleCheck size={18}/> : <CircleAlert size={18}/> : <Activity size={18}/>}>
    <p><strong>{name}</strong></p>
    {id && <div className={s.reviewItem} role="status">
      <h3>{t('Test session')}</h3><p>{id}</p>
      {snapshot && <p>{t(snapshot.state)}{snapshot.result && snapshot.result.toLowerCase()!=='none' && ' · ' + t(snapshot.result)}</p>}
      {snapshot?.message && <p>{snapshot.message}</p>}
    </div>}
    {created && !id && !unconfirmed && <p className={s.muted}>{t('VBR created the worker and returned no test session.')}</p>}
    {unconfirmed && <p role="alert" className={s.error}>{t('The test request is unconfirmed. Check VBR Sessions before testing again.')}</p>}
    {error && <p role="alert" className={s.error}>{proxmoxError(t,error)}</p>}
    <div className={s.saveBar}>
      <Link className={s.button} href={proxiesHref}>{t('Proxies & workers')}</Link>
      {unconfirmed ? <button type="button" className={s.button} onClick={() => {storeTab(tabKey,null);setTrack('');setSnapshot(undefined);setError('')}}>{t('I checked Sessions')}</button>
        : paused && !snapshot?.terminal && id ? <button type="button" className={s.primary} onClick={() => {setPaused(false);setRefresh(v=>v+1)}}>{t('Check test status')}</button>
        : (!id || snapshot?.terminal) && <button type="button" className={s.primary} disabled={busy} onClick={testWorker}>{t(busy?'Sending…':'Test worker')}</button>}
    </div>
  </InventoryStepPanel>
}
