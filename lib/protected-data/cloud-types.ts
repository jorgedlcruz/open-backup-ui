// Open Backup UI v1.4.0
import { cloudWorkloadNames, workloadName } from '../cloud-policies/model'
import { normalizeVbrPlatform } from '../vbr/platform'

type CloudObject = {platformName?:string|null; type?:string|null; cloud?:{workload?:string|null}|null}

export function cloudProvider(platform?:string|null) {
  switch(normalizeVbrPlatform(platform)) {
    case 'AWSEC2': return 'Aws'
    case 'AzureCompute': return 'Azure'
    case 'GCE': return 'Google'
  }
}

export function providerLabel(platform?:string|null) {
  switch(cloudProvider(platform)) {
    case 'Aws': return 'Amazon Web Services'
    case 'Azure': return 'Microsoft Azure'
    case 'Google': return 'Google Cloud'
    default: return platform || 'Not reported'
  }
}

// The external object slots belong to each plug-in. These four are corroborated
// by the AWS plug-in's publicCloud.workloadType for the same object and backup.
const awsObjectTypes = new Map([
  ['ExternalPlatformValue5','Aws_VPC'], ['ExternalPlatformValue6','Aws_EFS'],
  ['ExternalPlatformValue7','Aws_RDS'], ['ExternalPlatformValue11','Aws_DynamoDb'],
])
function canonicalCloudType(type:string) {
  if (type === 'Aws_Ec2SlaBased') return 'Aws_EC2'
  if (type === 'Azure_VmSla') return 'Azure_VM'
  return type
}

export const cloudResourceTypes = [...new Set(Object.keys(cloudWorkloadNames).map(canonicalCloudType))]

export function protectedType(object:CloudObject):string {
  const provider = cloudProvider(object.platformName)
  const native = object.cloud?.workload
  if (provider && native?.startsWith(provider+'_')) return canonicalCloudType(native)
  const type = object.type || 'Not reported'
  const vm = /^(VM|VirtualMachine|Virtual Machine|Instance)$/i.test(type)
  if (provider === 'Aws') return vm || type === 'EC2Instance' ? 'Aws_EC2' : awsObjectTypes.get(type) || type
  if (vm && provider === 'Azure') return 'Azure_VM'
  if (vm && provider === 'Google') return 'Google_Instance'
  return type
}
export const resourceLabel = (type:string) => /^(Aws|Azure|Google)_/.test(type) ? workloadName(type) : type
