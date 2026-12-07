// Open Backup UI v1.4.0
import { NextResponse, type NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { TopologyRequestError } from '@/lib/topology/load'
import { VbrRecoveryError } from '@/lib/recovery/error'
import { loadAppliances } from '@/lib/cloud-appliances/load'
import { cloudProvider } from '@/lib/cloud-appliances/model'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest, {params}: {params: Promise<{platform: string}>}) {
  const provider = cloudProvider.safeParse((await params).platform)
  if (!provider.success) return NextResponse.json({ error: 'Unknown cloud provider.' }, { status: 404 })
  return withVbrRead(request, async (read, source, _inventory, context) => {
    if (await context.getRevision() !== '1.3-rev3') throw new TopologyRequestError('Cloud appliance inventory requires VBR 13.2.', 409)
    if (!context.serverCredentials) throw new TopologyRequestError('Connect to the VBR web console with a saved VBR account to view cloud appliances.', 403)
    try {
      return await loadAppliances(provider.data, source, read, context.getExplorer())
    } catch (error) {
      if (error instanceof VbrRecoveryError) throw new TopologyRequestError(error.message, error.status)
      throw error
    }
  })
}
