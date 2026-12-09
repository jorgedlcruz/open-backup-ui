"use client"
// Open Backup UI v1.5.0

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { Copy, KeyRound, RefreshCw } from 'lucide-react'
import { Panel } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import base from './settings.module.css'
import styles from './mcp-settings.module.css'

const platforms = {vbr: 'VBR', vbm: 'Microsoft 365', one: 'Veeam ONE', vro: 'Recovery Orchestrator'}
type Source = {id: string; name: string; platform: keyof typeof platforms}
type ClientToken = {id: string; name: string; createdAt: string; expiresAt: string | null; sourceIds: string[]}
export type McpSettingsState = {
    endpoint: string; enabled: boolean; authorized: boolean; sources: Source[]; keys: ClientToken[]; serverTime: string
    localConsole: boolean; sessionExpiresAt: string | null
}
type TokenAction = {action: 'issue'; name: string; sourceIds: string[]; lifetimeSeconds: number} | {action: 'revoke'; id: string}
export type SettingsAction = {action: 'enable' | 'disable'} | TokenAction
export type IssuedToken = {token: string; tokenId: string; expiresAt: string}
const unitSeconds = {minutes: 60, hours: 3600, days: 86400}
const maxSeconds = 365 * unitSeconds.days
const presets = [
    {value: 3600, label: '1 hour'}, {value: 86400, label: '24 hours'},
    {value: 604800, label: '7 days'}, {value: 2592000, label: '30 days'}, {value: 7776000, label: '90 days'},
]

export function McpClientTokens({settings, clockOffset, busy, request, refresh}: {
    settings: McpSettingsState; clockOffset: number; busy: boolean
    request: (action: TokenAction) => Promise<IssuedToken | undefined>
    refresh: () => void
}) {
    const {t, formatDate} = useI18n()
    const [name, setName] = useState('')
    const [sourceIds, setSourceIds] = useState<string[]>([])
    const [lifetime, setLifetime] = useState('2592000')
    const [quantity, setQuantity] = useState('1')
    const [unit, setUnit] = useState<keyof typeof unitSeconds>('hours')
    const [issued, setIssued] = useState<IssuedToken>()
    const [copied, setCopied] = useState(false)
    const [confirmId, setConfirmId] = useState('')
    const tokenInput = useRef<HTMLInputElement>(null)
    const [now, setNow] = useState(() => Date.now() + clockOffset)
    const lifetimeSeconds = lifetime === 'custom' ? Number(quantity) * unitSeconds[unit] : Number(lifetime)
    const validLifetime = (lifetime !== 'custom' || Number.isSafeInteger(Number(quantity))) &&
        lifetimeSeconds >= 60 && lifetimeSeconds <= maxSeconds
    const canIssue = !!name.trim() && sourceIds.length > 0 && validLifetime
    const currentSecret = issued && settings.keys.some(key => key.id === issued.tokenId) && Date.parse(issued.expiresAt) > now ? issued : undefined
    const formatTime = (value: string) => formatDate(value, {dateStyle: 'medium', timeStyle: 'medium'})

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined
        function updateClock() {
            clearTimeout(timer)
            const current = Date.now() + clockOffset
            setNow(current)
            const deadlines = settings.keys.flatMap(key => {
                const expiry = key.expiresAt ? Date.parse(key.expiresAt) : 0
                return expiry > current ? [expiry] : []
            })
            if (deadlines.length) timer = setTimeout(updateClock, Math.min(Math.min(...deadlines) - current, 86400000))
        }
        updateClock()
        document.addEventListener('visibilitychange', updateClock)
        return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', updateClock) }
    }, [settings.keys, clockOffset])

    function selectSource(source: Source, checked: boolean) {
        setSourceIds(current => {
            if (!checked) return current.filter(id => id !== source.id)
            const others = current.filter(id => settings.sources.some(item => item.id === id && item.platform !== source.platform))
            return [...others, source.id]
        })
    }

    async function issue(event: FormEvent) {
        event.preventDefault()
        if (!canIssue || busy) return
        const result = await request({action: 'issue', name: name.trim(), sourceIds, lifetimeSeconds})
        if (!result) return
        setIssued(result)
        setName('')
        setSourceIds([])
        setCopied(false)
    }

    async function copyToken() {
        if (!currentSecret) return
        try { await navigator.clipboard.writeText(currentSecret.token); setCopied(true) }
        catch { tokenInput.current?.focus(); tokenInput.current?.select() }
    }

    return <Panel className={styles.fullWidth} title={t('Client tokens')} action={
        <Button size="sm" variant="ghost" disabled={busy} onClick={refresh}><RefreshCw />{t('Refresh')}</Button>}>
        <div className={base.panelBody}>
        {currentSecret ? <div className={styles.secret}>
            <label className={base.field}>{t('Copy this token now. It is shown once.')}
                <Input ref={tokenInput} className="ph-no-capture" type="password" readOnly value={currentSecret.token} autoComplete="off" onFocus={event => event.currentTarget.select()} />
            </label>
            <p>{t('Expires')} <time dateTime={currentSecret.expiresAt}>{formatTime(currentSecret.expiresAt)}</time></p>
            <p className={base.hint}>{t('Paste this token into your client’s connection settings.')}</p>
            <div className={styles.actions}><Button size="sm" variant="outline" onClick={() => void copyToken()}><Copy />{copied ? t('Copied') : t('Copy token')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setIssued(undefined)}>{t('Done')}</Button></div>
        </div> : settings.sources.length ? <form className={styles.stack} onSubmit={issue}>
            <div className={styles.tokenFields}>
                <label className={base.field}>{t('Client name')}<Input required maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
                <label className={base.field}>{t('Token lifetime')}
                    <select value={lifetime} onChange={event => setLifetime(event.target.value)}>
                        {presets.map(preset => <option key={preset.value} value={preset.value}>{t(preset.label)}</option>)}
                        <option value="custom">{t('Custom duration')}</option>
                    </select>
                </label>
                {lifetime === 'custom' && <>
                    <label className={base.field}>{t('Duration')}<Input type="number" required min={1} max={maxSeconds / unitSeconds[unit]} step={1} value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
                    <label className={base.field}>{t('Unit')}
                        <select value={unit} onChange={event => setUnit(event.target.value as keyof typeof unitSeconds)}>
                            <option value="minutes">{t('Minutes')}</option><option value="hours">{t('Hours')}</option><option value="days">{t('Days')}</option>
                        </select>
                    </label>
                </>}
            </div>
            {lifetime === 'custom' && !validLifetime && <p role="status" className={base.hint}>{t('Enter a whole duration from 1 minute to 365 days.')}</p>}
            <fieldset className={styles.sources}><legend>{t('Data sources')}</legend>
                {settings.sources.map(source => <label key={source.id}><input type="checkbox" checked={sourceIds.includes(source.id)} onChange={event => selectSource(source, event.target.checked)} />{source.name}<small>{platforms[source.platform]}</small></label>)}
            </fieldset>
            <Button disabled={busy || !canIssue} type="submit"><KeyRound />{t('Create client token')}</Button>
        </form> : <p>{t('Connect a data source with saved credentials to create a client token.')} <Link className={styles.link} href="/settings/data-sources">{t('Data sources')}</Link></p>}
        {settings.keys.length === 0 ? <p className={base.hint}>{t('No client tokens yet.')}</p> :
            <div className={styles.tokenList}><table aria-label={t('Client tokens')}>
                <thead><tr><th>{t('Client name')}</th><th>{t('Data sources')}</th><th>{t('Status')}</th><th>{t('Created')}</th><th>{t('Expires')}</th><th aria-label={t('Actions')} /></tr></thead>
                <tbody>{[...settings.keys].reverse().map(key => {
                    const expired = !!key.expiresAt && Date.parse(key.expiresAt) <= now
                    return <tr key={key.id}>
                        <th scope="row">{key.name}</th><td>{key.sourceIds.map(id => settings.sources.find(s => s.id === id)?.name ?? t('Unavailable source')).join(' · ')}</td>
                        <td><span className={styles.status} data-enabled={!expired}>{t(expired ? 'Expired' : 'Active')}</span></td>
                        <td><time dateTime={key.createdAt}>{formatTime(key.createdAt)}</time></td>
                        <td>{key.expiresAt ? <time dateTime={key.expiresAt}>{formatTime(key.expiresAt)}</time> : t('No expiration')}</td>
                        <td>{confirmId === key.id ? <div className={styles.revoke}><span>{t('Revoke this token?')}</span><div className={styles.actions}>
                            <Button size="sm" variant="destructive" disabled={busy} onClick={async () => {await request({action: 'revoke', id: key.id}); setConfirmId('')}}>{t('Confirm revocation')}</Button>
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmId('')}>{t('Cancel')}</Button>
                        </div></div> : <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmId(key.id)}>{t('Revoke token')}</Button>}</td>
                    </tr>
                })}</tbody>
            </table></div>}
        </div>
    </Panel>
}
