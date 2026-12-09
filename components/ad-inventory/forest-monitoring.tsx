'use client'
// Open Backup UI v1.5.0
import { CalendarDays, ShieldCheck } from 'lucide-react'
import { InventoryStepPanel } from '@/components/inventory-catalog/inventory-wizard'
import { Field, Toggle } from '@/components/job-builder/policy-editors'
import { useI18n } from '@/components/providers/i18n-provider'
import type { ForestJob, Settings } from '@/lib/ad-inventory/model'
import styles from '@/components/job-builder/builder.module.css'

type Choice = {id:string; name:string}
export type ForestSetup = {
  sourceKey: string; sourceName: string; apiRevision: string
  credentials: Choice[]; jobs: (Choice & {platform:'Agent'|'VSphere'|'HyperV'})[]
  complete: boolean; jobsComplete: boolean
}
export const retentionLabels = {daily:'Daily',weekly:'Weekly',monthly:'Monthly',yearly:'Yearly'} as const
export const tiers = Object.keys(retentionLabels) as (keyof Settings['retention'])[]
type Props = {settings:Settings; setup:ForestSetup; protecting:ForestJob[]|null; update:<K extends keyof Settings>(key:K,value:Settings[K])=>void}

export function ForestMonitoring({settings:s, setup, protecting, update}:Props) {
  const {t} = useI18n()
  return <>
    <InventoryStepPanel title={t('SLA monitoring')} icon={<ShieldCheck size={20}/>}>
      <div className={styles.fields}>
        <Field label={t('Monitoring mode')} hint={t(s.mode==='Passive'?'Report domain controllers that miss the SLA.':'VBR can add unprotected controllers to the selected backup jobs.')}>
          <select value={s.mode} onChange={e=>update('mode',e.target.value as Settings['mode'])}>
            <option value="Passive">{t('Passive')}</option><option value="Active">{t('Active')}</option>
          </select>
        </Field>
        <div className={styles.field}><span>{t('Protecting jobs')}</span><p className={styles.muted}>{protecting===null?t('Unavailable'):protecting.map(j=>j.jobName).join(', ')||t('None')}</p></div>
      </div>
      <div className={styles.fields}>
        <Field label={t('Backup frequency')}><input type="number" min={1} max={9999} required value={s.frequency} onChange={e=>update('frequency',Number(e.target.value))}/></Field>
        <Field label={t('Unit')}><select value={s.unit} onChange={e=>update('unit',e.target.value as Settings['unit'])}>
          {['Minutes','Hours','Days','Weeks'].map(unit=><option key={unit} value={unit}>{t(unit)}</option>)}
        </select></Field>
      </div>
      <fieldset><legend className="mb-3 text-sm font-medium">{t('Required backups per retention tier')}</legend><div className={styles.fields}>
        {tiers.map(key=><Field key={key} label={t(retentionLabels[key])}><input type="number" min={0} max={9999} value={s.retention[key]} onChange={e=>update('retention',{...s.retention,[key]:Number(e.target.value)})}/></Field>)}
      </div></fieldset>
      <Toggle label={t('Require every domain controller to meet the SLA')} checked={s.requireAll} onChange={v=>update('requireAll',v)}/>
    </InventoryStepPanel>
    {s.mode==='Active' && <InventoryStepPanel title={t('Catch-all backup jobs')}>
      <fieldset className="mb-4"><legend className="sr-only">{t('Catch-all backup jobs')}</legend>
        {setup.jobs.map(job=><Toggle key={job.id} label={job.name} checked={s.catchAll.some(j=>j.jobId===job.id)}
          onChange={checked=>update('catchAll',checked?[...s.catchAll,{jobId:job.id,platform:job.platform}]:s.catchAll.filter(j=>j.jobId!==job.id))}/>)}
        {!setup.jobs.length && <p className={styles.notice}>{t('No eligible backup jobs are available.')}</p>}
        {!setup.jobsComplete && <p className={styles.notice}>{t('Backup job inventory is incomplete.')}</p>}
      </fieldset>
      <Toggle label={t('Install Veeam Agent on unprotected controllers')} checked={s.installAgents} onChange={v=>update('installAgents',v)}/>
      {s.installAgents && <Field label={t('Agent installation account')}><select required value={s.installCredentials || ''} onChange={e=>update('installCredentials',e.target.value||undefined)}>
        <option value="">{t('Select an account')}</option>{setup.credentials.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      </select></Field>}
    </InventoryStepPanel>}
    <InventoryStepPanel title={t('Rescan schedule')} icon={<CalendarDays size={20}/>}>
      <Toggle label={t('Rescan daily')} checked={s.daily} onChange={v=>update('daily',v)}/>
      {s.daily && <Field label={t('Backup server local time')}><input required type="time" value={s.localTime} onChange={e=>update('localTime',e.target.value)}/></Field>}
      <Toggle label={t('Rescan after registration')} checked={s.rescan} onChange={v=>update('rescan',v)}/>
    </InventoryStepPanel>
  </>
}
