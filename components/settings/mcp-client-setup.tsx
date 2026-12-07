"use client"
// Open Backup UI v1.4.0

import { useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { Panel } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import base from './settings.module.css'
import styles from './mcp-settings.module.css'

function Configuration({text, label}: {text: string; label: string}) {
    const {t} = useI18n()
    const code = useRef<HTMLElement>(null)
    const [feedback, setFeedback] = useState({template: '', message: ''})

    async function copy() {
        try {
            await navigator.clipboard.writeText(text)
            setFeedback({template: text, message: t('Copied')})
        } catch {
            if (code.current) {
                code.current.focus()
                const range = document.createRange()
                range.selectNodeContents(code.current)
                const selection = window.getSelection()
                selection?.removeAllRanges()
                selection?.addRange(range)
            }
            setFeedback({template: text, message: t('Clipboard unavailable. The text is selected for copying.')})
        }
    }

    return <>
        <pre className={`${styles.endpoint} ${styles.clientCode}`}><code tabIndex={-1} ref={code}>{text}</code></pre>
        <div className={styles.actions}>
            <Button size="sm" variant="outline" onClick={() => void copy()}><Copy />{label}</Button>
            <span role="status" className={base.hint}>{feedback.template === text ? feedback.message : ''}</span>
        </div>
    </>
}

export function McpClientSetup({endpoint}: {endpoint: string}) {
    const {t} = useI18n()
    const url = URL.canParse(endpoint) ? new URL(endpoint) : undefined
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url?.hostname ?? '')
    const nativeConnector = url?.protocol === 'https:' && !url.port && !loopback
    const toml = '[mcp_servers.open_backup_ui]\nurl = ' + JSON.stringify(endpoint) + '\nbearer_token_env_var = "OPEN_BACKUP_MCP_TOKEN"'
    const powershell = [
        "$env:OPEN_BACKUP_MCP_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host 'MCP token' -AsSecureString)).Password",
        'codex mcp add open_backup_ui --url "' + endpoint.replace(/[`$"]/g, '`$&') + '" --bearer-token-env-var OPEN_BACKUP_MCP_TOKEN',
    ].join('\n')

    return <Panel title={t('Connect a client')} className={styles.fullWidth}>
        <div className={`${base.panelBody} ph-no-capture`}>
            <Tabs defaultValue="claude">
                <TabsList aria-label={t('MCP client')}>
                    <TabsTrigger value="claude">Claude Desktop</TabsTrigger>
                    <TabsTrigger value="codex">Codex</TabsTrigger>
                </TabsList>
                <TabsContent value="claude" className={styles.clientInstructions}>
                    <p>{t('In Claude Desktop, choose Install Extension in advanced extension settings and open the downloaded file. Enter this URL and your MCP client token, then save.')}</p>
                    <Configuration text={endpoint} label={t('Copy URL')} />
                    {nativeConnector && <p className={base.hint}>{t('For a publicly reachable endpoint, add a custom connector in Claude. Select API key, paste your client token and choose Authorization: Bearer under Send as.')}</p>}
                </TabsContent>
                <TabsContent value="codex" className={styles.clientInstructions}>
                    <p>{t('Add this entry to your Codex config.toml.')}</p>
                    <Configuration text={toml} label={t('Copy configuration')} />
                    <p className={base.hint}>{t('For the Codex desktop app, set OPEN_BACKUP_MCP_TOKEN as a user environment variable, then fully quit and reopen the app.')}</p>
                    <details className={styles.clientCli}>
                        <summary>{t('Set up with PowerShell')}</summary>
                        <div className={styles.stack}>
                            <Configuration text={powershell} label={t('Copy command')} />
                            <p className={base.hint}>{t('Start Codex from this PowerShell session.')}</p>
                        </div>
                    </details>
                </TabsContent>
            </Tabs>
            {loopback && <p className={base.hint}>{t('This address uses localhost. Clients on another computer need the app’s configured HTTPS address.')}</p>}
        </div>
    </Panel>
}
