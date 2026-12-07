"use client"
// Open Backup UI v1.4.0

import { useEffect, useRef, useState } from 'react'
import { Activity, Bell, Download, KeyRound, Layers3, Plug } from 'lucide-react'
import { Panel } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ops from '@/components/operations/operations.module.css'
import base from './settings.module.css'
import styles from './mcp-settings.module.css'
import { McpClientTokens, type IssuedToken, type McpSettingsState, type SettingsAction } from './mcp-client-tokens'
import { McpClientSetup } from './mcp-client-setup'

type SettingsResponse = McpSettingsState & Partial<IssuedToken>
type ManagementCommand = SettingsAction | {action: 'lock' | 'challenge'} | {action: 'authorize'; proof: string}

async function settingsRequest<T = SettingsResponse>(body?: ManagementCommand, admin?: string, signal?: AbortSignal) {
    const headers = new Headers({Accept: 'application/json', 'x-mcp-console': '1'})
    if (admin) headers.set('x-mcp-admin-token', admin)
    if (body) headers.set('Content-Type', 'application/json')
    const response = await fetch('/api/settings/mcp', {
        method: body ? 'POST' : 'GET', headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        body: body ? JSON.stringify(body) : undefined, signal,
    })
    if (!response.ok) throw new Error(String(response.status))
    return await response.json() as T
}

async function authorizeLocalConsole() {
    const {localConsole} = await settingsRequest<{localConsole: {url: string; challenge: string}}>({action: 'challenge'})
    const url = new URL(localConsole.url)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password) throw new Error('local')
    const response = await fetch(url, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({challenge: localConsole.challenge}),
        credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error('local')
    const {proof} = await response.json() as {proof: string}
    return settingsRequest({action: 'authorize', proof})
}

export function McpSettings() {
    const {t} = useI18n()
    const [settings, setSettings] = useState<McpSettingsState | null>(null)
    const [clockOffset, setClockOffset] = useState(0)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [pastedCode, setPastedCode] = useState('')
    const [hostFallback, setHostFallback] = useState(false)
    const [confirmDisable, setConfirmDisable] = useState(false)
    const [revision, setRevision] = useState(0)
    const pending = useRef(false)
    const generation = useRef(0)
    const enabledSession = settings?.enabled && settings.authorized

    function showState(result: McpSettingsState) {
        setSettings(result)
        setClockOffset(Date.parse(result.serverTime) - Date.now())
    }

    useEffect(() => {
        const abort = new AbortController()
        async function refresh() {
            if (pending.current) return
            const version = ++generation.current
            try {
                const result = await settingsRequest(undefined, undefined, abort.signal)
                if (!abort.signal.aborted && version === generation.current) {
                    showState(result)
                    setError('')
                }
            } catch {
                if (!abort.signal.aborted && version === generation.current)
                    setError('Open MCP settings on the app host or its configured HTTPS address.')
            }
        }
        void refresh()
        const timer = enabledSession ? setInterval(refresh, 5 * 60_000) : undefined
        const resume = () => { if (document.visibilityState === 'visible') void refresh() }
        if (enabledSession) document.addEventListener('visibilitychange', resume)
        return () => { abort.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', resume) }
    }, [revision, enabledSession])

    async function request(command?: SettingsAction | {action: 'manage'} | {action: 'unlock'} | {action: 'lock'}) {
        if (pending.current) return
        pending.current = true
        ++generation.current
        setBusy(true)
        setError('')
        try {
            let result: SettingsResponse
            if (command?.action === 'unlock') {
                result = await settingsRequest(undefined, pastedCode.trim())
                setPastedCode('')
            } else if (command?.action === 'manage') {
                result = await authorizeLocalConsole()
            } else if (command?.action === 'enable' && settings?.localConsole && !settings.authorized) {
                showState(await authorizeLocalConsole())
                result = await settingsRequest(command)
            } else {
                result = await settingsRequest(command)
            }
            const {token, tokenId, expiresAt, ...state} = result
            showState(state)
            setHostFallback(false)
            setConfirmDisable(false)
            if (token && tokenId && expiresAt) return {token, tokenId, expiresAt}
        } catch (failure) {
            if (failure instanceof Error && (failure.message === '403' || failure.message === '401')) {
                setPastedCode('')
                try { showState(await settingsRequest()) }
                catch { setSettings(null) }
            }
            if (command?.action === 'unlock') setError('Unlock MCP settings with a current administration code.')
            else if (!settings?.authorized && settings?.localConsole) {
                setHostFallback(true)
                setError('Local authorization failed. Retry on the application host or use a host-issued administration code.')
            }
            else if (!settings?.authorized && !settings?.localConsole) setError('Unlock MCP settings with a current administration code.')
            else setError('MCP settings could not be updated. Reload the page to check the current state.')
        } finally {
            pending.current = false
            setBusy(false)
        }
    }

    return <div className={ops.console}>
        <header className={ops.header}>
            <div>
                <h1>{t('MCP server')}</h1>
                <p>{t('Connect an AI client to the protection data you choose to share.')}</p>
            </div>
            <Button size="sm" variant="outline" asChild>
                <a href="/mcp/open-backup-ui.mcpb" download="open-backup-ui.mcpb"><Download />{t('Install for Claude Desktop')}</a>
            </Button>
        </header>
        <div className={base.workspace}>
            {error && <div role="alert" className={`${base.error} ${styles.fullWidth}`}>{t(error)}
                {!settings && <Button size="sm" variant="outline" onClick={() => setRevision(n => n + 1)}>{t('Retry')}</Button>}
            </div>}
            <Panel title={t('Client connection')} action={settings && <span className={styles.status} data-enabled={settings.enabled}>{settings.enabled ? t('Enabled') : t('Disabled')}</span>}>
                <div className={base.panelBody}>
                    <div className={base.field}><span>{t('Streamable HTTP endpoint')}</span>
                        <code className={styles.endpoint}>{settings?.endpoint ?? '…'}</code>
                    </div>
                    <p className={base.hint}>{t('Clients use a bearer token to read the sources you select.')}</p>
                    {settings && !settings.authorized && (!settings.localConsole || hostFallback) && <form className={styles.stack} onSubmit={event => {event.preventDefault(); void request({action: 'unlock'})}}>
                        <p>{t('On the application host, run this command in the app directory to get a 10-minute administration code.')}</p>
                        <pre className={base.command}><code>node scripts/mcp-authorize.cjs</code></pre>
                        <label className={base.field}>{t('Administration code')}
                            <Input className="ph-no-capture" autoComplete="off" maxLength={512} type="password" value={pastedCode} onChange={event => setPastedCode(event.target.value)} required />
                        </label>
                        <Button type="submit" disabled={busy || !pastedCode.trim()}><KeyRound />{t('Unlock settings')}</Button>
                    </form>}
                    {settings && (settings.localConsole || settings.authorized) && <div className={styles.actions}>
                        {confirmDisable && settings.authorized && settings.enabled ? <>
                            <p>{t('Disabling MCP revokes all client tokens.')}</p>
                            <Button variant="destructive" disabled={busy} onClick={() => void request({action: 'disable'})}>{t('Disable and revoke tokens')}</Button>
                            <Button variant="ghost" disabled={busy} onClick={() => setConfirmDisable(false)}>{t('Cancel')}</Button>
                        </> : <>
                            {!settings.enabled ? <Button disabled={busy} onClick={() => void request({action: 'enable'})}><Plug />{t('Enable MCP')}</Button>
                                : settings.authorized ? <Button variant="outline" disabled={busy} onClick={() => setConfirmDisable(true)}><Plug />{t('Disable MCP')}</Button>
                                : <Button disabled={busy} onClick={() => void request({action: 'manage'})}><KeyRound />{t('Manage client tokens')}</Button>}
                            {settings.authorized && <Button variant="ghost" disabled={busy} onClick={() => void request({action: 'lock'})}>{t('Lock settings')}</Button>}
                        </>}
                    </div>}
                </div>
            </Panel>
            <Panel title={t('Questions you can ask')}>
                <ul className={styles.examples}>
                    <li><Layers3 /><span>{t('Which VMs and Microsoft 365 workloads are overdue for a recovery point?')}</span></li>
                    <li><Activity /><span>{t('Which backup jobs failed this week, and what happened in their latest session?')}</span></li>
                    <li><Bell /><span>{t('Which Veeam ONE alarms are active, and which objects do they affect?')}</span></li>
                </ul>
            </Panel>
            {settings?.authorized && settings.enabled
                ? <McpClientTokens settings={settings} clockOffset={clockOffset} busy={busy} request={request} refresh={() => void request()} />
                : <Panel className={styles.fullWidth} title={t('Client tokens')}><div className={base.panelBody}>
                    <p className={base.hint}>{settings?.enabled ? t('Manage client tokens to create or revoke access.') : t('Enable MCP to create client tokens.')}</p>
                </div></Panel>}
            {settings && <McpClientSetup endpoint={settings.endpoint} />}
        </div>
    </div>
}
