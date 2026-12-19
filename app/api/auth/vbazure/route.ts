// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureSelection } from '@/lib/data-sources/model'
import { configStore, vbrOrigin } from '@/lib/server/config-store'
import { connectAzure, mutateSource } from '@/lib/server/data-sources'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  return connectAzure(request)
}

function selected(request: NextRequest) {
  const id = azureSelection(request.cookies, configStore.getAll())
  const source = id && configStore.getById(id, false)
  return source && source.platform === 'vbazure' ? source : null
}

export async function GET(request: NextRequest) {
  const source = selected(request)
  return NextResponse.json(source?.hasCredentials ? { authenticated: true, url: vbrOrigin(source) } : { authenticated: false })
}

export async function DELETE(request: NextRequest) {
  const source = selected(request)
  return source ? mutateSource(request, 'disconnect', source.id) : NextResponse.json({ success: true })
}
