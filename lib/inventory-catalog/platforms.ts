// Open Backup UI v1.5.0
// VBR web extensions declare their own inventory entries. The public REST API reports backup object and job platforms independently.
export const pluginPlatforms=[
  {key:'aws',extension:'AWS',name:'Amazon Web Services',servers:['VbForAws'],platform:'AWS',job:'CloudBackupAWS'},
  {key:'azure',extension:'Azure',name:'Microsoft Azure',servers:['VbForAzure'],platform:'AzureCompute',job:'CloudBackupAzure'},
  {key:'gcp',extension:'GCP',name:'Google Cloud',servers:['VbForGcp'],platform:'GCE',job:'CloudBackupGoogle'},
  {key:'nutanix',extension:'AHV',name:'Nutanix AHV',servers:['NutanixCluster','PrismCentral'],platform:'Nutanix',job:'NutanixAHVBackupJob'},
  {key:'proxmox',extension:'Proxmox',name:'Proxmox VE',servers:['ProxmoxNode','ProxmoxCluster'],platform:'Proxmox',job:'ProxmoxBackupJob'},
  {key:'hpe',extension:'HpeVme',name:'HPE Morpheus VM Essentials',servers:['HpeVmeCluster','HpeVmeManager'],platform:'HpeVme',job:'HpeVmeBackupJob'},
  {key:'scale',extension:'SCP',name:'Scale Computing HyperCore',servers:['ScaleComputingCluster'],platform:'ScaleComputing',job:'ScaleComputingBackupJob'},
  {key:'ovirt',extension:'RHV',name:'oVirt KVM',servers:['OVirtKvmManager'],platform:'OVirtKvm',job:'OVirtKvmBackupJob'},
  {key:'kubevirt',extension:'KBV',name:'Red Hat OpenShift Virtualization',servers:['KubeVirtCluster'],platform:'KubeVirt',job:'KubeVirtBackupJob'},
  {key:'openstack',extension:'RHO',name:'Red Hat OpenStack',servers:['RedHatOpenStackServer'],platform:'RedHatOpenStack',job:'RedHatOpenStackBackupJob'},
  {key:'virtuozzo',extension:'VTZ',name:'Virtuozzo Infrastructure',servers:['VirtuozzoServer'],platform:'Virtuozzo',job:'VirtuozzoBackupJob'},
  {key:'xcpng',extension:'Xen',name:'XCP-ng',servers:['XcpNgPool'],platform:'Xen',job:'XenBackupJob'},
  {key:'xenserver',extension:'Xen',name:'Citrix XenServer',servers:['XenServerPool'],platform:'Xen',job:'XenBackupJob'},
  {key:'platform9',extension:'PL9',name:'Platform9 PCD',servers:['Platform9Manager'],platform:'Platform9',job:'Platform9BackupJob'},
  {key:'verge',extension:'VRG',name:'VergeOS',servers:['VergeIoManager'],platform:'VergeIo',job:'VergeIoBackupJob'},
  {key:'sangfor',extension:'SFR',name:'Sangfor HCI',servers:['SangforHciManager','SangforHciCluster'],platform:'SangforHci',job:'SangforHciBackupJob'},
  {key:'opennebula',extension:'ONL',name:'OpenNebula',servers:['OpenNebulaManager'],platform:'OpenNebula',job:'OpenNebulaBackupJob'},
]
export const managedServerTypes:Record<string,readonly string[]> = {
  vmware:['ViHost','CloudDirectorHost','VcfAutomation'], hyperv:['HvServer','HvCluster','SCVMM'],
  ...Object.fromEntries(pluginPlatforms.map(p=>[p.key,p.servers])),
}
export function managedPlatform(key:string|undefined) {return key && Object.hasOwn(managedServerTypes,key) ? key : undefined}


export function pluginSetupHref(platform:string, canRegister:boolean) {
  if (canRegister && ['openstack','virtuozzo','proxmox'].includes(platform)) return '/vbr/inventory/register/'+platform
  if (canRegister && ['aws','azure','gcp'].includes(platform)) return '/vbr/inventory/providers/'+platform+'/setup'
  return '/vbr/inventory/platforms/'+platform
}
