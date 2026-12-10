// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { vmwareCredentialLabel } from '@/lib/inventory-catalog/registration'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { withVbrRead } from '@/lib/server/vbr-read'
import { selectedVbrWriteSource } from '@/lib/server/vbr-write-source'
import { TopologyRequestError } from '@/lib/topology/load'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }
const accountInput = z.object({
  sourceKey: z.string().min(1).max(256),
  username: z.string().trim().min(1).max(256),
  password: z.string().min(1).max(4096),
  description: z.string().trim().max(1024).optional(),
}).strict()
const input = z.union([accountInput, accountInput.extend({
  platform: z.literal('proxmox'), sshPort: z.number().int().min(1).max(65535), elevate: z.boolean(),
}).strict()])
const createdRecord = z.object({
  id: z.string().uuid(), type: z.enum(['Standard','Linux']), username: z.string(), description: z.string().nullish(),
  uniqueId: z.string().max(512).nullish(),
})

function failure(error: string, status: number, uncertain = false) {
  return NextResponse.json({ error, uncertain }, { headers, status })
}

export async function POST(request: NextRequest) {
  if (!request.headers.get('origin') || request.headers.get('sec-fetch-site') === 'cross-site' || !isSameApplicationOrigin(request)) {
    return failure('Registration must originate from this application.', 403)
  }
  let body: unknown
  try {
    body = await readBody(request, 32768)
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 400
    return failure('Enter a username and password.', [413, 415].includes(status) ? status : 400)
  }
  const parsed = input.safeParse(body)
  if (!parsed.success) return failure('Enter a username and password.', 400)
  const { sourceKey, username, password, description } = parsed.data
  const ssh = 'platform' in parsed.data ? parsed.data : undefined
  const authorized = await withVbrRead(request, async (_read, _name, _browse, context) => {
    if (context.sourceKey !== sourceKey) throw new TopologyRequestError('The selected VBR source changed. Reopen the form.', 409)
    const revision = await context.getRevision()
    if (ssh && revision !== '1.3-rev3') throw new TopologyRequestError('Proxmox VE cluster registration requires Veeam Backup & Replication 13.2 or later.', 409)
    return { revision }
  })
  if (!authorized.ok) return authorized
  const { revision } = await authorized.json()

  let connection
  try {
    connection = await selectedVbrWriteSource(request, sourceKey)
  } catch (error) {
    return error instanceof TopologyRequestError
      ? failure(error.message, error.status)
      : failure('Reconnect the VBR data source.', 502)
  }
  // A disconnect after sending the POST can hide a successful creation. Never replay the write.
  const unknownOutcome = () => failure('Refresh saved credentials before trying again. VBR may have saved the account.', 502, true)
  try {
    const response = await fetch(new URL('/api/v1/credentials', connection.target), {
      method: 'POST', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
      headers: {
        Accept: 'application/json', 'Content-Type': 'application/json',
        'x-api-version': revision, Authorization: 'Bearer ' + connection.token,
      },
      body: JSON.stringify({ username, password, description: description ?? '', ...(ssh ? {
        type: 'Linux', authenticationType: 'Password', SSHPort: ssh.sshPort, elevateToRoot: username !== 'root' && ssh.elevate,
        addToSudoers: false, useSu: false,
      } : { type: 'Standard' }) }),
    })
    if (response.status === 401) return failure('Reconnect the VBR data source.', 401)
    if (response.status === 403) return failure('Your VBR account cannot add credentials.', 403)
    if (response.status >= 400 && response.status < 500) {
      return failure('VBR rejected the credentials. Review the account details.', response.status)
    }
    if (response.status !== 201) return unknownOutcome()
    const record = createdRecord.safeParse(await response.json())
    if (!record.success || record.data.type !== (ssh ? 'Linux' : 'Standard')) return unknownOutcome()
    const account = record.data
    return NextResponse.json({ credential: {
      id: ssh ? account.uniqueId || account.id : account.id,
      name: vmwareCredentialLabel(account.username, account.description ?? description), type: account.type,
    } }, { headers, status: 201 })
  } catch {
    return unknownOutcome()
  }
}
