// Open Backup UI v1.4.0
import type { Ref } from 'react'
import {
  AppWindow, Box, Boxes, Cloud, CloudCog, Cloudy, Database, FileSpreadsheet, FolderClosed, FolderTree,
  HardDrive, Layers3, Laptop, Monitor, Network, PanelsTopLeft, Server, ServerCog, ShieldCheck,
  Table2, UsersRound, Warehouse, Workflow, type LucideIcon,
} from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import {
  adTypes, regions, registrationFields, registrationLabels,
  type Kind, type RegistrationOptions, type VmwareRegistrationCertificate,
} from '@/lib/inventory-catalog/registration'
import builder from '@/components/job-builder/builder.module.css'
import styles from './registration.module.css'

export type RegistrationField = ReturnType<typeof registrationFields>[number]
type FieldGroup = 'Source' | 'Protected objects' | 'Credentials' | 'Storage'
const groupOrder: FieldGroup[] = ['Source', 'Protected objects', 'Credentials', 'Storage']
const objectFields = new Set(['computers', 'machines', 'domainName', 'serverName', 'domainId', 'objectName', 'objectId', 'dn', 'objectType'])
const icons: Record<Kind, LucideIcon> = {
  ViHost: Boxes, CloudDirectorHost: CloudCog, VcfAutomation: Workflow,
  HvServer: Server, HvCluster: Network, SCVMM: PanelsTopLeft,
  IndividualComputers: Laptop, ADObjects: UsersRound, CSVFile: FileSpreadsheet, PreInstalledAgents: ShieldCheck,
  AWSMachines: Cloud, AzureMachines: Cloudy, Iris: Database,
  SMBShare: FolderClosed, NFSShare: FolderTree, FileServer: ServerCog, NASFiler: HardDrive,
  S3Compatible: Box, AmazonS3: Warehouse, AzureBlob: Layers3, AzureDataLake: Table2,
  RedHatOpenStackServer: AppWindow, VirtuozzoServer: Monitor,
}

const vmwareDescriptions: Partial<Record<Kind,string>> = {
  ViHost:'Connect a vCenter Server to inventory its hosts and VMs, or connect one standalone ESXi host.',
  CloudDirectorHost:'Connect the Cloud Director endpoint to inventory organizations and their vApps.',
  VcfAutomation:'Connect a VMware Cloud Foundation Automation instance to inventory the workloads it manages.',
}

export function SourceTypeChoices({ kinds, kind, onChange }: { kinds: Kind[]; kind: Kind; onChange: (kind: Kind)=>void }) {
  const { t } = useI18n()
  return <fieldset className={styles.choices}>
    <legend className="sr-only">{t('Source type')}</legend>
    {kinds.map(type => {
      const Icon = icons[type]
      const description=vmwareDescriptions[type]
      return <label className={styles.choice} key={type}>
        <Icon size={21} aria-hidden />
        <span className={styles.choiceText}><strong>{t(registrationLabels[type])}</strong>
          {description && <small>{t(description)}</small>}
        </span>
        <input type="radio" name="source-type" value={type} checked={type===kind} onChange={()=>onChange(type)}/>
      </label>
    })}
  </fieldset>
}

function credentialOrCertificate(field: RegistrationField) {
  return field.kind==='cloud' || field.kind==='credentials' || /thumbprint/i.test(field.key)
}
export function groupedFields(kind: Kind) {
  const fields = registrationFields(kind).filter(field=>kind!=='ViHost' || field.key!=='certificateThumbprint')
  function group(field: RegistrationField): FieldGroup {
    if (credentialOrCertificate(field)) return 'Credentials'
    if (field.kind==='repositories') return 'Storage'
    if (objectFields.has(field.key)) return 'Protected objects'
    return 'Source'
  }
  return groupOrder.map(label => ({ label, fields: fields.filter(f => group(f)===label) })).filter(item => item.fields.length)
}

function choices(field: RegistrationField, kind:Kind, data:RegistrationOptions) {
  if (field.kind==='region' || field.kind==='adType') {
    return (field.kind==='region' ? regions : adTypes).map(id => ({ id, name:id }))
  }
  if (field.kind==='cloud') {
    const types=kind==='AzureBlob'||kind==='AzureDataLake' ? ['AzureStorage','AzureStorageEntraId'] : ['Amazon']
    return data.cloud.filter(c=>types.includes(c.type || ''))
  }
  if (field.kind==='hosts' || field.kind==='repositories' || field.kind==='credentials') return data[field.kind]
  return null
}

export function RegistrationInput({ field, kind, data, value, onChange, formId, selectRef }: {
  field:RegistrationField; kind:Kind; data:RegistrationOptions; value:string; onChange:(value:string)=>void; formId:string; selectRef?:Ref<HTMLSelectElement>
}) {
  const { t } = useI18n()
  const options = choices(field,kind,data)
  const multiline = field.kind==='items'
  const props = {name:field.key, required:!field.optional, value, form:formId}
  return <label className={builder.field+' '+(multiline || field.key==='description' ? builder.wide : '')}>
    <span>{t(field.label)} {field.optional && <small>({t('Optional')})</small>}</span>
    {options ? <select {...props} ref={selectRef} onChange={e=>onChange(e.target.value)}>
      <option value="">{field.optional ? t('None') : t('Select…')}</option>
      {options.map(option=><option value={option.id} key={option.id}>{option.name}</option>)}
    </select> : multiline ? <textarea {...props} rows={field.kind==='items'?4:2} maxLength={field.kind==='items'?32768:2048} onChange={e=>onChange(e.target.value)} />
    : <input {...props} type={field.kind==='port'?'number':'text'} min={field.kind==='port'?1:undefined} max={field.kind==='port'?65535:undefined}
        maxLength={2048} onChange={e=>onChange(e.target.value)} autoComplete="off"/>}
    {options?.length===0 && !field.optional && <small>{credentialOrCertificate(field)?t('No saved credentials'):t('No results')}</small>}
  </label>
}

export function ReviewFields({ fields, values, kind, data }: {
  fields:RegistrationField[]; values:Record<string,string>; kind:Kind; data:RegistrationOptions
}) {
  const { t, formatNumber } = useI18n()
  function reviewValue(field: RegistrationField, value:string) {
    if (kind==='ViHost' && field.kind==='credentials') return data.credentials.find(option=>option.id===value)?.name || t('Configured')
    if (credentialOrCertificate(field)) return t('Configured')
    if (field.kind==='items') {
      const count = new Set(value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean)).size
      return formatNumber(count)
    }
    if (field.key==='url' || field.key==='servicePoint') {
      try { return new URL(value).host || t('Configured') } catch { return t('Configured') }
    }
    const options=choices(field,kind,data)
    return options?.find(option=>option.id===value)?.name || value
  }
  return <dl className={styles.review}>
    {fields.filter(f=>!!values[f.key]?.trim()).map(field=><div key={field.key}>
      <dt>{field.kind==='items'&&!credentialOrCertificate(field)?t('Selected items'):t(field.label)}</dt>
      <dd>{reviewValue(field,values[field.key].trim())}</dd>
    </div>)}
  </dl>
}

export function VmwareCertificateReview({ certificate, host, accepted, onAccept, disabled }: {
  certificate:VmwareRegistrationCertificate; host:string; accepted:boolean; onAccept:(accepted:boolean)=>void; disabled:boolean
}) {
  const { t,formatDate }=useI18n()
  const rows=[
    [t('Subject'),certificate.subject],
    [t('Issuer'),certificate.issuedBy],
  ]
  if (certificate.validBy && Number.isFinite(Date.parse(certificate.validBy))) {
    rows.push([t('Expires'),formatDate(certificate.validBy,{dateStyle:'medium',timeStyle:'short'})])
  }
  return <div className={styles.reviewGroup}>
    <h3>{t('Certificate details')}</h3>
    <dl className={styles.review}>
      {rows.filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      <div><dt>{t('Thumbprint')}</dt><dd><code dir="ltr" className={styles.thumbprint}>{certificate.thumbprint}</code></dd></div>
    </dl>
    {certificate.isTrusted ? <p className={styles.certNote}>{t('VBR trusts this certificate.')}</p> : <>
      <p className={styles.certNote}>{t('Compare the thumbprint with the certificate on {host} before trusting it.',{host})}</p>
      <label className={styles.certTrust}><input type="checkbox" checked={accepted} onChange={event=>onAccept(event.target.checked)}
        disabled={disabled} required/>{t('Trust certificate')}</label>
    </>}
  </div>
}
