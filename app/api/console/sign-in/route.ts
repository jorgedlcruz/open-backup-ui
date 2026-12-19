// Open Backup UI v1.6.0
export const dynamic = 'force-dynamic'

export function GET() {
  return new Response(null, { status: 307, headers: { Location: '/connect', 'Cache-Control': 'private, no-store' } })
}
