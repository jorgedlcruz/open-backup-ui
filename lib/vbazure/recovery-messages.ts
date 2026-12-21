// Open Backup UI v1.6.0
import type { Translator } from '../i18n/presentation'

/** Only parse the shapes emitted by our own adapters. Keep HTTP status and trace IDs verbatim. */
export function azureMessage(t: Translator, message: string) {
  const http = /^(.+?) \(HTTP (\d{3})\)\.(?: (.*))?$/.exec(message)
  if (http) {
    const [, prefix, status, extra] = http
    switch (prefix) {
      case 'Azure rejected this recovery request': {
        const [hint, trace] = (extra || '').split(/(?= Veeam reference [\da-f-]{32,64}\.$)/i)
        return [t('Azure rejected this recovery request (HTTP {status}).', {status}), hint && t(hint)]
          .filter(Boolean).join(' ') + (trace || '')
      }
      case 'The appliance could not open this folder':
        return t('The appliance could not open this folder (HTTP {status}).', {status})
      case 'The Azure file recovery worker rejected the request':
        return t('The Azure file recovery worker rejected the request (HTTP {status}).', {status})
      case 'Veeam rejected the file restore':
        return t('Veeam rejected the file restore (HTTP {status}). Check the session and restore account.', {status})
      case 'Azure appliance request failed':
        return t('Azure appliance request failed (HTTP {status}).', {status})
      case 'Application request failed':
        return t('Application request failed (HTTP {status}).', {status})
      case 'The application returned an unexpected response':
        return t('The application returned an unexpected response (HTTP {status}). Please retry.', {status})
    }
  }
  const quota = /^Regional vCPU quota is (\d+)\. Azure is using (\d+), the VM needs (\d+) and workers may need up to (\d+) more\. Check worker limits before restoring\.$/.exec(message)
  if (quota) return t('Regional vCPU quota: {limit}. In use: {used}. VM: {vm}. Workers: up to {workers} more.', {
    limit: quota[1], used: quota[2], vm: quota[3], workers: quota[4],
  })
  return t(message)
}

export function mountTimeout(message: string) {
  return /^Mounting restore point failed\. Error: Timeout has expired: (\d+) milliseconds\.$/.exec(message)?.[1]
}

/** Recognize known worker events only. Never use arbitrary log text as a catalog key. */
export function fileEvent(t: Translator, message: string) {
  const timeout = mountTimeout(message)
  if (timeout) return t('The worker timed out while mounting the restore point ({ms} ms).', {ms:timeout})
  if (message === 'Mounting restore point') return t('Mounting restore point')
  const start = /^Starting File-level Recovery for (.+)$/.exec(message)
  if (start) return t('File-level recovery started for {vm}', {vm:start[1]})
  const worker = /^Using worker (.+) for restore$/.exec(message)
  if (worker) return t('Using worker {worker} for restore', {worker:worker[1]})
  if (message.startsWith('Download completed: ')) return t('Download completed') + message.slice('Download completed'.length)
  return message
}
