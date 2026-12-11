'use client'
// Open Backup UI v1.5.0
import { useEffect, useState } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { applicationRequest } from '@/lib/api/application-request'
import { universalRetentionSchema, type Profile, type UniversalRetention } from '@/lib/job-builder/model'
import { Field } from './policy-editors'
import { message } from './resources'
import s from './builder.module.css'

type Props = {value: UniversalRetention; onChange: (settings: UniversalRetention) => void}
const tiers = [
  {key:'gfsWeeks',label:'Weekly fulls',unit:'Weeks',max:9999},
  {key:'gfsMonths',label:'Monthly fulls',unit:'Months',max:999},
  {key:'gfsYears',label:'Yearly fulls',unit:'Years',max:999},
] as const

export function UniversalRetentionEditor({value,onChange}:Props) {
  const {t}=useI18n()
  return <>
    <Field label={t('Retention (days)')}><input type="number" min={1} max={9999} value={value.retentionDays}
      onChange={e=>onChange({...value,retentionDays:Number(e.target.value)})}/></Field>
    <details className={s.section}><summary className={s.link}>{t('Long-term retention (GFS)')}</summary>
      <p className={s.muted}>{t('Keep selected full backups longer. Use 0 to turn a tier off.')}</p>
      <div className={s.fields}>{tiers.map(tier=><Field key={tier.key} label={t(tier.label)} hint={t(tier.unit)}>
        <input type="number" min={0} max={tier.max} value={value[tier.key]}
          onChange={e=>onChange({...value,[tier.key]:Number(e.target.value)})}/>
      </Field>)}</div>
    </details>
  </>
}

type RetentionProfile = Extract<Profile,{kind:'universalRetention'}>
type Library = {sourceKey:string;profiles:Profile[]}
const endpoint='/api/vbr/job-builder/profiles'

export function UniversalPolicyPicker({sourceKey,value,onChange}:{sourceKey:string; value?:UniversalRetention; onChange:Props['onChange']}) {
  const {t}=useI18n()
  const [library,setLibrary]=useState<Library|null>(null)
  const [error,setError]=useState(''),[saving,setSaving]=useState(false),[name,setName]=useState(''),[editing,setEditing]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    setLibrary(null);setError('');setEditing(false);setName('')
    applicationRequest<Library>(endpoint,{signal:controller.signal}).then(result=>{
      if(controller.signal.aborted)return
      if(result.sourceKey===sourceKey)setLibrary(result)
      else setError(t('The selected source changed. Refresh to load its profiles.'))
    }).catch(e=>{if(!controller.signal.aborted)setError(message(e))})
    return ()=>controller.abort()
  },[sourceKey,t])
  const profiles=library?.sourceKey===sourceKey
    ? library.profiles.filter((p):p is RetentionProfile=>p.kind==='universalRetention') : []
  async function save() {
    if(!library || library.sourceKey!==sourceKey || !value || saving || !name.trim() || !universalRetentionSchema.safeParse(value).success)return
    setSaving(true);setError('')
    try {
      const {profile}=await applicationRequest<{profile:RetentionProfile}>(endpoint,{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceKey,profile:{
          name:name.trim(),description:'',kind:'universalRetention',settings:value,
        }})})
      setLibrary(old=>old?.sourceKey===sourceKey ? {...old,profiles:[...old.profiles,profile]} : old)
      setEditing(false);setName('')
    } catch(e) {setError(message(e))} finally {setSaving(false)}
  }
  return <div className={s.section}>
    <Field label={t('Universal Hypervisor API retention')}><select value="" disabled={!profiles.length}
      onChange={e=>{const profile=profiles.find(p=>p.id===e.target.value);if(profile)onChange({...profile.settings})}}>
      <option value="">{t(profiles.length?'Apply a saved profile…':'No saved profiles yet')}</option>
      {profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select></Field>
    {value && (editing ? <div className={s.policyTools}>
      <Field label={t('Profile name')}><input value={name} maxLength={100} disabled={saving} onChange={e=>setName(e.target.value)}/></Field>
      <button type="button" className={s.button} disabled={!name.trim()||saving||!universalRetentionSchema.safeParse(value).success} onClick={()=>void save()}>{t('Save profile')}</button>
      <button type="button" className={s.button} disabled={saving} onClick={()=>setEditing(false)}>{t('Cancel')}</button>
    </div> : <button type="button" className={s.button} disabled={library?.sourceKey!==sourceKey} onClick={()=>setEditing(true)}>{t('Save as profile')}</button>)}
    {error&&<p role="alert" className={s.error}>{error}</p>}
  </div>
}
