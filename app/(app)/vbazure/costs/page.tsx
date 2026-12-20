// Open Backup UI v1.6.0
import { redirect } from 'next/navigation'
import { costAtlasHref } from '@/lib/vbazure/cost-atlas'

export default async function LegacyCosts({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  redirect(costAtlasHref(await searchParams))
}
