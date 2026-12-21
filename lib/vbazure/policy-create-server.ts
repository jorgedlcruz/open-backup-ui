// Open Backup UI v1.6.0
import { createHash, randomUUID } from 'node:crypto'
import { AzureSourceError, submitAzureVmPolicy, type AzureClient } from '../server/vbazure'
import { number, record, rows, text } from './collect'
import { isAzureId } from './job-session'
import type { PolicyCreated, PolicyDraft, PolicyReview } from './policy-create'
import { invalidatePicker, PolicyError, policyPaths } from './policy-create-options'
import { resolvePolicy, type PolicyRequest } from './policy-create-spec'
import { azureRead, invalidateAzurePolicies } from './service'

type Spec = Awaited<ReturnType<typeof resolvePolicy>>
type Ticket = { fingerprint:string; expires:number }
const reviews = new Map<string,Ticket>()
const submitting = new Set<string>()
const changed = () => new PolicyError('The review expired or the policy settings changed. Review the policy again.',409)
const uncertain = () => new PolicyError('Creation was not confirmed. Check Jobs & Policies before trying again.',502,true)

function fingerprint(client: AzureClient, draft: PolicyDraft, spec: Spec) {
  return createHash('sha256').update(JSON.stringify([client.scope,client.id,draft,spec])).digest('hex')
}

// Veeam may include identifiers or portions of the submitted configuration in validation errors.
// Return only known, translatable feedback to the application.
async function rejected(response: Response) {
  const data = record(await response.json().catch(() => null))
  const fields = Object.keys(record(data.errors)).join(' ')
  const status = response.status
  if (status === 401 || status === 403) return new PolicyError('Check your Azure appliance policy permissions.',status)
  if (/snapshot|schedule|retention|hours/i.test(fields)) return new PolicyError('Check the snapshot schedule and retention settings.',400)
  if (/template|repository|storage/i.test(fields)) return new PolicyError('Check the selected SLA, storage profile or repository.',400)
  if (/name/i.test(fields)) return new PolicyError('Check the policy name and try again.',400)
  return new PolicyError('Veeam rejected the VM policy. Check your selection and protection settings.',400)
}

async function estimate(client: AzureClient, draft: PolicyDraft, spec: Spec): Promise<Omit<PolicyReview,'token'|'expiresAt'>> {
  // The estimator uses the proposed position. Creation assigns priority on the appliance.
  const response = await client.request(policyPaths[draft.kind] + '/estimateCost?Limit=-1',{
    method:'POST', body:{...spec.body,priority:spec.priority},
  })
  if (!response.ok) throw await rejected(response)
  const data = record(await response.json())
  const items = rows(data.results)
  const metadata = record(data.metadata)
  const priced = new Set(items.map(item => text(item.protectedItemHashId)))
  // Lower-priority policies silently lose VMs to an existing policy in the same family.
  if (items.length !== draft.vmIds.length || draft.vmIds.some(id => !priced.has(id)) ||
      (data.totalCount !== undefined && data.totalCount !== items.length)) {
    throw new PolicyError('Veeam could not include every selected VM. Check policy priority and region coverage.',409)
  }
  const total = record(record(record(metadata.totals).totalCosts).pricePerMonth)
  const value = number(total.value)
  const monthlyUsd = metadata.currencyIsoCode === 'USD' && total.type === 'Valid' &&
    value !== undefined && value >= 0 ? value : undefined
  const warnings = new Set<string>()
  if (monthlyUsd === undefined) warnings.add('The appliance did not provide a monthly estimate in USD.')
  for (const issue of rows(metadata.warningGroups)) {
    if (/different region/i.test(text(issue.text))) warnings.add('The backup repository is in a different region.')
    else if (/storage account alternatives/i.test(text(issue.text))) warnings.add('A lower-cost storage option may be available.')
    else if (/snapshot retention/i.test(text(issue.text))) warnings.add('Snapshot retention may increase costs.')
    else warnings.add('The appliance reported a cost estimation warning.')
  }
  return {monthlyUsd,warnings:[...warnings],warning:[...warnings][0]}
}

async function create(client: AzureClient, draft: PolicyDraft, spec: Spec): Promise<PolicyCreated> {
  const key = client.scope + '/' + draft.name.toLowerCase()
  if (submitting.has(key)) throw new PolicyError('Policy creation is already in progress.',409)
  submitting.add(key)
  try {
    const response = await submitAzureVmPolicy(client,draft.kind,spec.body)
    if ([400,401,403,404,409,415,422,429].includes(response.status)) throw await rejected(response)
    if (response.status !== 201) {
      await response.body?.cancel()
      throw uncertain()
    }
    const result = record(await response.json())
    const id = text(result.id)
    // The v10 create response requires an ID, but name is optional.
    if (!isAzureId(id) || (result.name != null && text(result.name) !== draft.name) ||
      (result.serviceAccountId != null && text(result.serviceAccountId) !== draft.accountId)) throw uncertain()
    return {id,name:draft.name}
  } catch (error) {
    if (error instanceof PolicyError || error instanceof AzureSourceError) throw error
    throw uncertain()
  } finally {
    submitting.delete(key)
    invalidatePicker(client.scope)
    invalidateAzurePolicies(client.scope)
  }
}

/** Each server-held review is single-use and expires on restart. Never retry a native create. */
export async function runPolicyRequest(client: AzureClient, input: PolicyRequest) {
  if (client.id !== input.source) throw new PolicyError('The selected Azure source changed. Refresh this view.',409)
  for (const [id,ticket] of reviews) if (ticket.expires <= Date.now()) reviews.delete(id)
  if (input.action === 'create' && !reviews.has(input.token)) throw changed()
  const spec = await resolvePolicy(azureRead(client),input.draft)
  const digest = fingerprint(client,input.draft,spec)
  if (input.action === 'review') {
    const quote = await estimate(client,input.draft,spec)
    if (reviews.size >= 500) throw new PolicyError('Too many active policy reviews. Try again later.',429)
    const token = randomUUID(), expires = Date.now()+600_000
    reviews.set(token,{fingerprint:digest,expires})
    return {token,expiresAt:new Date(expires).toISOString(),...quote} satisfies PolicyReview
  }
  // No await between checking and consuming a ticket, including concurrent submissions.
  const ticket = reviews.get(input.token)
  if (!ticket || ticket.expires <= Date.now() || ticket.fingerprint !== digest) throw changed()
  reviews.delete(input.token)
  return create(client,input.draft,spec)
}
