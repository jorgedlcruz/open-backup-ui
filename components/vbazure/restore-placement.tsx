'use client'
// Open Backup UI v1.6.0
import { useId, useMemo, useState } from 'react'
import { Check, ChevronsUpDown, Loader2 } from 'lucide-react'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { AzureRestoreDraft, AzureRestoreOptions, RestoreChoice } from '@/lib/vbazure/restore-spec'
import { cn } from '@/lib/utils'
import builder from '@/components/job-builder/builder.module.css'
import styles from './restore-placement.module.css'

type PlacementProps = {
  draft: AzureRestoreDraft
  options: AzureRestoreOptions
  change: (changes: Partial<AzureRestoreDraft>) => void
  loading: boolean
}

type PickerProps = {
  label: string
  choices?: RestoreChoice[]
  selected?: string
  source?: RestoreChoice
  loading: boolean
  optional?: boolean
  onChange: (id: string) => void
}

function Picker({ label, choices, selected, source, loading, optional, onChange }: PickerProps) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(60)
  const value = selected || source?.id
  const current = choices?.find(row => row.id === value) ?? (!choices && source?.id === value ? source : undefined)
  const unavailable = !loading && !!choices?.length && !!value && !current
  const candidates = useMemo(() => {
    if (!open) return []
    const terms = query.trim().toLowerCase().split(/\s+/)
    const found = (choices ?? []).filter(row => {
      const search = [row.name, row.id, row.resourceGroupName, ...(row.addressSpaces ?? [])].join(' ').toLowerCase()
      return terms.every(word => search.includes(word))
    })
    if (current && found.includes(current)) return [current, ...found.filter(item => item.id !== current.id)]
    return found
  }, [choices, current, open, query])
  const placeholder = optional ? 'None' : choices?.length === 0 ? 'No choices available' : 'Select ' + label.toLowerCase()
  const choose = (key: string) => { setOpen(false); if (key!==value) onChange(key) }
  return <div className={builder.field}>
    <label htmlFor={id}>{label}</label>
    <Popover open={open && !loading} onOpenChange={next => { setOpen(next); setQuery(''); setLimit(60) }}>
      <PopoverTrigger asChild>
        <button type="button" id={id} disabled={loading || !choices?.length} className={cn(builder.select, styles.picker)}
          title={current?.name} data-invalid={unavailable} aria-describedby={unavailable ? id + '-error' : undefined}>
          <span>{current?.name ?? (loading ? 'Loading…' : placeholder)}</span>
          {current && current.id === source?.id && <small>Source</small>}
          <ChevronsUpDown size={14} aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={styles.popover} aria-label={label}>
        <Command label={label} shouldFilter={false}>
          <CommandInput aria-label={'Search ' + label.toLowerCase()} placeholder={'Search ' + (choices?.length || 0).toLocaleString() + ' options'}
            value={query} onValueChange={text => { setQuery(text); setLimit(60) }} />
          <CommandList className={styles.list} onScroll={event => {
            const list = event.currentTarget
            if (list.scrollHeight - list.scrollTop - list.clientHeight < 48 && limit < candidates.length) setLimit(limit + 60)
          }}>
            <CommandEmpty>No matches found.</CommandEmpty>
            {optional && !query && <CommandItem value="__none" onSelect={() => choose('')}>None</CommandItem>}
            {candidates.slice(0, limit).map(row => <CommandItem className={styles.option} key={row.id} value={row.id} onSelect={() => choose(row.id)}>
              <span>{row.name}{row.resourceGroupName && <small>{row.resourceGroupName}</small>}
                {!!row.addressSpaces?.length && <small>{row.addressSpaces.join(', ')}</small>}</span>
              {row.id === current?.id && <Check size={15} aria-label="Selected" />}
            </CommandItem>)}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
    {unavailable && <small role="alert" id={id + '-error'}>Select an available {label.toLowerCase()}.</small>}
    {!loading && !!current?.addressSpaces?.length && <small>{current.addressSpaces.join(', ')}</small>}
  </div>
}

function networkPlacement(draft:AzureRestoreDraft,options:AzureRestoreOptions) {
  const vm=options.snapshot
  const sameSubscription=(draft.subscriptionId || vm?.subscription?.id)===vm?.subscription?.id
  const sameSite=sameSubscription && (draft.regionId || vm?.region?.id)===vm?.region?.id
  const networkId=draft.networkId || (sameSite ? vm?.virtualNetwork?.id : undefined)
  const hasNetwork=!!networkId && (!options.networks || options.networks.some(row=>row.id===networkId))
  const sourceSubnet=hasNetwork && sameSite && networkId===vm?.virtualNetwork?.id ? vm?.subnet?.name : undefined
  return {sameSubscription,sameSite,hasNetwork,sourceSubnet}
}

export function validVmSubnet(draft:AzureRestoreDraft,options:AzureRestoreOptions) {
  if (draft.operation!=='vm' || draft.mode!=='new') return true
  const {hasNetwork,sourceSubnet}=networkPlacement(draft,options)
  const subnet=(draft.subnet ?? sourceSubnet)?.trim()
  return hasNetwork && !!subnet && (!options.subnets || options.subnets.some(row=>row.id===subnet))
}

function placementNote(operation:AzureRestoreDraft['operation'],hasNetwork:boolean,subnets?:RestoreChoice[]) {
  if (operation==='vnet') return 'The suffix applies when a resource name is already in use.'
  if (operation==='disks') return 'Managed disks use the prefix followed by -disk-1, -disk-2 and so on.'
  if (!hasNetwork) return 'Choose a virtual network to see its subnets.'
  if (!subnets) return 'Enter the name of an existing subnet on the selected network.'
  if (!subnets.length) return 'No eligible subnets on this virtual network. Choose another network.'
  return 'The restored VM uses managed disks.'
}

export function RestorePlacement({ draft, options, change, loading }: PlacementProps) {
  const vm = options.snapshot
  const full = draft.operation === 'vm'
  const vnet = draft.operation === 'vnet'
  const sizes = useMemo(() => options.sizes?.map(name => ({ id: name, name })), [options.sizes])
  if (draft.mode !== 'new' || (!full && !vnet && draft.operation !== 'disks')) return null
  const {sameSubscription,sameSite,hasNetwork,sourceSubnet}=networkPlacement(draft,options)
  const sourceSize = vm?.size ? { id: vm.size, name: vm.size } : undefined
  const security = sameSite ? vm?.networkSecurityGroup : undefined
  const resetNetwork = { networkId: undefined, subnet: undefined, securityGroupId: undefined }
  const resetRegion = { ...resetNetwork, vmSizeName: undefined }
  return <div className={styles.placement} aria-busy={loading}>
    <div className={cn(builder.fields, styles.fields)}>
      <label className={builder.field}>
        <span>{full ? 'New VM name' : vnet ? 'Resource name suffix' : 'Disk name prefix'}</span>
        <input autoComplete="off" value={draft.name ?? ''} maxLength={full ? 64 : vnet ? 255 : 70}
          placeholder={vnet ? '-recovered' : (vm?.name || 'vm') + '-recovered'}
          onChange={event => change({ name: event.target.value })} />
      </label>
      {full && <Picker label="VM size" choices={sizes} source={sourceSize} selected={draft.vmSizeName}
        loading={loading} onChange={vmSizeName => change({ vmSizeName })} />}
      <Picker label="Subscription" choices={options.subscriptions} selected={draft.subscriptionId} source={vm?.subscription}
        loading={loading} onChange={subscriptionId => change({ ...resetRegion, subscriptionId, regionId: undefined, resourceGroupId: undefined })} />
      <Picker label="Region" choices={options.regions} selected={draft.regionId} source={vm?.region}
        loading={loading} onChange={regionId => change({ ...resetRegion, regionId })} />
      {!vnet && <Picker label="Resource group" choices={options.resourceGroups} selected={draft.resourceGroupId}
        source={sameSubscription ? vm?.resourceGroup : undefined} loading={loading} onChange={resourceGroupId => change({ resourceGroupId })} />}
      {full && <>
        <Picker label="Virtual network" choices={options.networks} selected={draft.networkId}
          source={sameSite ? vm?.virtualNetwork : undefined} loading={loading}
          onChange={networkId => change({ ...resetNetwork, networkId })} />
        {hasNetwork && !loading && options.subnets===undefined ? <label className={builder.field}>
          <span>Subnet name</span>
          <input autoComplete="off" value={draft.subnet ?? sourceSubnet ?? ''}
            placeholder="Enter an existing subnet" maxLength={255} required
            onChange={event => change({ subnet: event.target.value })} />
        </label> : <Picker label="Subnet" choices={hasNetwork && !loading ? options.subnets : []}
          source={sourceSubnet ? {id:sourceSubnet,name:sourceSubnet} : undefined}
          selected={draft.subnet} loading={loading} onChange={subnet=>change({subnet})}/>}
        <Picker label="Network security group" choices={options.securityGroups} selected={draft.securityGroupId}
          optional={!security} source={security} loading={loading} onChange={securityGroupId => change({ securityGroupId })} />
      </>}
    </div>
    <div className={styles.help} role="status">
      {loading ? <><Loader2 className="animate-spin" size={14} />Reading available destinations…</> :
        placementNote(draft.operation,hasNetwork,options.subnets)}
    </div>
  </div>
}
