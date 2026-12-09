// Open Backup UI v1.5.0
import { readInventoryIcon } from '@/lib/inventory-catalog/native-icons'

export const dynamic = 'force-dynamic'
export async function GET(_request: Request, context: { params: Promise<{ key: string }> }) {
  const bytes = await readInventoryIcon((await context.params).key)
  if (!bytes) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  return new Response(bytes, { headers: {
    'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
  } })
}
