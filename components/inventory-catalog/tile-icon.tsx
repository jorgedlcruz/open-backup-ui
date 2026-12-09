'use client'
// Open Backup UI v1.5.0
import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import Image from 'next/image'

export function InventoryTileIcon({ platform, native, fallback: Fallback }: { platform: string; native: boolean; fallback: LucideIcon }) {
  const [failed, setFailed] = useState(false)
  if (!native || failed) return <Fallback size={24} aria-hidden/>
  return <Image unoptimized src={'/api/vbr/inventory-catalog/icons/' + encodeURIComponent(platform)} width={28} height={28}
    alt="" aria-hidden onError={() => setFailed(true)} />
}
