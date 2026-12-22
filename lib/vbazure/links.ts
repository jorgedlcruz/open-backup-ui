// Open Backup UI v1.6.0
import type { AzureInventory } from './model'

type List = 'jobs' | 'sessions' | 'objects' | 'atlas'

export const validAzureObjectId = (id: string) => /^[a-zA-Z]+:[\w-]{1,512}$/.test(id)

// App Router may preserve the encoded family separator in a page param.
// Normalize only that separator before the client builds the API URL.
export function objectIdFromRoute(segment:string) {
  return segment.replace(/^([a-z]+)%3a(?=[\w-]+$)/i, '$1:')
}

// A policy on the objects, sessions or Atlas list is a filter. Only a policy
// on Jobs or an object on Protected Objects identifies a detail page.
export function hrefFor(view:List, params:Record<string,string>) {
  let path = '/vbazure/' + view
  const query = new URLSearchParams(params)
  const key = view === 'jobs' ? 'policy' : view === 'objects' ? 'object' : undefined
  if (key && params[key] && !/^\.{1,2}$/.test(params[key])) {
    path += '/' + encodeURIComponent(params[key])
    query.delete(key)
  }
  return query.size ? path + '?' + query : path
}

export function sessionHref(session:string, policy?:string, {object,attempt,days}:{
  object?:string; attempt?:string; days?:string
}={}) {
  const query: Record<string,string> = {session}
  if (days) query.days = days
  if (!policy) return hrefFor('sessions', query)
  if (object) query.object = object
  if (object && attempt) query.attempt = attempt
  return hrefFor('jobs',{policy,...query})
}

// Keep old drawer bookmarks usable. Resolve a bare resource hash only when
// the current inventory identifies a single owner. Never guess from a name.
export function legacyAzureDetail(view:List, query:Pick<URLSearchParams,'get'>, data?:AzureInventory) {
  const policy = query.get('policy')
  const object = query.get('object')
  const session = query.get('session')
  const args:Record<string,string> = {}
  for (const name of ['days','view','tab','attempt']) {
    const value = query.get(name)
    if (value) args[name] = value
  }
  if (view==='jobs' && policy && /^[\w-]+$/.test(policy)) {
    if (session) args.session = session
    if (object) args.object = object
    return hrefFor('jobs',{policy,...args})
  }
  if (view==='objects' && object) {
    const matches = data?.objects.filter(item=>item.resourceId===object)
    const id = object.includes(':') ? object : matches?.length===1 ? matches[0].id : undefined
    const point = query.get('point')
    if (id) return hrefFor('objects',point ? {object:id,point} : {object:id})
  }
  if (view==='sessions' && session && data) {
    const job = data.sessions.find(s=>s.id===session)?.policyId
    if (job && data.policies.some(p=>p.id===job)) return sessionHref(session,job,{object:object??undefined,attempt:args.attempt,days:args.days})
  }
}
