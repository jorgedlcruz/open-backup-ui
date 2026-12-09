'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { Blocks, KeyRound, Users } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { cn } from '@/lib/utils'
import ops from '@/components/operations/operations.module.css'

export function IdentityTabs({selected}:{selected:'users'|'roles'|'applications'}) {
  const {t}=useI18n()
  return <nav className={ops.tabs} aria-label={t('Identity views')}>
    {([{id:'users',label:'Users & groups',icon:Users},{id:'roles',label:'Roles & permissions',icon:KeyRound},
      {id:'applications',label:'Applications',icon:Blocks}] as const).map(({id,label,icon:Icon})=>
      <Link key={id} href={'/settings/identity/'+id} aria-current={selected===id ? 'page' : undefined}
        className={cn(ops.tab,selected===id && ops.selectedTab)}><Icon size={14}/>{t(label)}</Link>)}
  </nav>
}
