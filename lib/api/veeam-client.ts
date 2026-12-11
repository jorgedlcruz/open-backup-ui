// Open Backup UI v1.5.0
// Veeam Backup & Replication API Client
// This client now uses Next.js API routes to avoid CORS issues
import { applicationRequest, ApplicationRequestError } from './application-request';
import { readJobStartReceipt, startFailure, type JobStartReceipt } from './job-start';
import { notifyJobSourceChanged } from '../job-builder/source-change';

import {
  VeeamBackupJob,
  VeeamSession,
  JobsResult,
  SessionsResult,
  VeeamApiError,
  ManagedServer,
  ManagedServersResult,
  RepositoryModel,
  RepositoriesResult,
  LicenseModel,
  MalwareEventModel,
  MalwareEventsResult,
  SecurityBestPracticeItem,
  SecurityBestPracticesResult,
  VeeamTaskSession,
  TaskSessionsResult,
  VRORecoveryPlan,
  PlansResult,
  VeeamBackup,
  VeeamBackupFile,
  BackupsResult,
  VeeamProtectedWorkload,
  VeeamProtectionGroup,
  ProtectionGroupsResult,
  VeeamDiscoveredEntity,
  DiscoveredEntitiesResult,
  VeeamUnstructuredServer,
  UnstructuredServersResult,
  VeeamCredential,
  VeeamRepositoryDetailed,
  VeeamRepository, // New
  VeeamRepositoryState, // New
  VeeamRepositoryEnriched, // New
  VeeamProxy,
  VeeamProxyState,
  ProxiesResult,
  ProxyStatesResult,
  VeeamInventoryItem,
  InventoryResult,
  VeeamBackupObject,
  BackupObjectsResult,
  VeeamUser,
  VeeamRole,
  UsersResult,
  RolesResult,
  RolePermissionsResult,
  SecuritySettings,
  VeeamServerInfo,
  AuthorizationEvent,
  AuthorizationEventsResult
} from '@/lib/types/veeam';
import { VBMJob, VBMJobsResponse, VBMJobSession, VBMJobSessionsResponse, VBMLicense, VBMHealth, VBMServiceInstance, VBMOrganization, VBMOrganizationsResponse, VBMUsedRepositoriesResponse, VBMUsedRepository, VBMProtectedUser, VBMProtectedUsersResponse, VBMProtectedGroup, VBMProtectedGroupsResponse, VBMProtectedSite, VBMProtectedSitesResponse, VBMProtectedTeam, VBMProtectedTeamsResponse, VBMRestorePoint, VBMRestorePointsResponse, VBMBackupRepository, VBMBackupRepositoriesResponse, VB365LicensedUser, VB365LicensedUsersResponse, VB365Proxy, VB365ProxiesResponse, VB365Repository, VB365RepositoriesResponse } from '@/lib/types/vbm';
import { AuthDebouncer, RateLimiter } from '@/lib/utils/rate-limiter';
import { applicationApiUrl } from './application-url';
import type { HistoryDays, HistoryMode, HistorySource } from '../overview/history';
import type { PulseHistoryPaging, PulseParts, PulseSourceSnapshot, Timed } from '../overview/summary';
import type { Platform, Snapshot } from '../licensing/model';
import type {BatchInput,BatchReceipt} from '../restore-points/batch';
import type { GuestDirectory, GuestRestoreChallenge, GuestRestoreCheck, GuestRestorePlan, GuestRestoreRequest, GuestSearch, GuestTask, InventoryKind, RestoreDraft, RestoreInventoryPage, RestoreOperation, RestoreOptions, RestorePlatform, RestoreStartStatus } from '../restore-points/workflow';

interface TokenResponse {
  access_token: string;
  token_type: string;
  refresh_token: string;
  expires_in: number;
  '.issued': string;
  '.expires': string;
  username: string;
}

export class VeeamApiClient {
  private token: string | null = null;
  private refreshToken: string | null = null;
  private tokenExpiry: Date | null = null;

  // VRO tokens (separate from VBR)
  private vroToken: string | null = null;
  private vroRefreshToken: string | null = null;
  private vroTokenExpiry: Date | null = null;

  // VBM tokens (separate from VBR and VRO)
  private vbmToken: string | null = null;
  private vbmRefreshToken: string | null = null;
  private vbmTokenExpiry: Date | null = null;

  // Rate limiting and debouncing for VBM (1 request per second limit)
  private vbmRateLimiter = new RateLimiter(1);
  private vbmAuthDebouncer = new AuthDebouncer<string>(3000); // Cache auth for 3 seconds

  private serverHeaders: Record<string, string> = {};

  public async requestActivity<T>(path: string, init: RequestInit = {}): Promise<T> {
    const recoveryFeed = /^\/api\/vbr\/recovery-center(?:$|\?)/.test(path) && (init.method || 'GET') === 'GET';
    if (!recoveryFeed && !/^\/api\/vbr\/activity(?:$|[/?])/.test(path)) throw new Error('Invalid Activity path.');
    return this.requestWithVbrSession<T>(path, init);
  }

  public getProtectionInspection(params: URLSearchParams, signal: AbortSignal) {
    return this.requestWithVbrSession<import('@/lib/protection-inspection/model').InspectionPage>(
      '/api/vbr/protection-inspection?' + params, { signal, cache: 'no-store' },
    );
  }

  public getDeploymentInsights(signal: AbortSignal, mode: 'read' | 'refresh' | 'enrich' = 'read') {
    const query = mode === 'read' ? '' : '?' + mode + '=true';
    return this.requestWithVbrSession<import('@/lib/deployment-insights/evidence-types').DeploymentEvidence>(
      '/api/vbr/deployment-insights' + query, { signal, cache: 'no-store' },
    );
  }

  public getDeploymentView(signal: AbortSignal, mode: 'read' | 'refresh' | 'enrich', version?: string, scopeQuery='') {
    const query = new URLSearchParams(scopeQuery);
    query.set('view','insights');
    if (mode !== 'read') query.set(mode, 'true');
    return this.requestWithVbrSession<import('@/lib/deployment-insights/presentation').DeploymentViewReply>(
      '/api/vbr/deployment-insights?' + query, {
        signal, headers: version ? { 'x-deployment-version': version } : undefined,
      },
    );
  }

  // Saved sources and sign-in cookies authenticate on the server. Environment
  // sessions may instead use the browser's existing VBR bearer after a restore.
  private async requestWithVbrSession<T>(path: string, init: RequestInit): Promise<T> {
    const send = (token?: string) => {
      const headers = new Headers(init.headers);
      if (token) headers.set('Authorization', 'Bearer ' + token);
      return applicationRequest<T>(path, { ...init, headers });
    };
    if (this.token) return send(await this.authenticate());
    try { return await send(); }
    catch (error) {
      if ((init.method || 'GET') !== 'GET' || !(error instanceof ApplicationRequestError) ||
        error.kind !== 'response' || error.status !== 401 || init.signal?.aborted) throw error;
      // Keep the original 401 when the fallback cannot establish a session.
      const token = await this.authenticate().catch(() => { throw error; });
      return send(token);
    }
  }

  public setServerHeaders(headers: Record<string, string>) {
    this.serverHeaders = headers;
  }

  public setToken(token: string) {
    if (this.token !== token && typeof window !== 'undefined') notifyJobSourceChanged();
    this.token = token;
    this.tokenExpiry = new Date(Date.now() + 86400000); // 24 hours expiry for injected token
  }

  private async authenticate(): Promise<string> {
    // Check if token exists and is still valid (with 5 minute buffer)
    if (this.token && this.tokenExpiry) {
      const now = new Date();
      const bufferMs = 5 * 60 * 1000; // 5 minutes
      if (now.getTime() < this.tokenExpiry.getTime() - bufferMs) {
        return this.token;
      }

      // Token expired, try to refresh if we have a refresh token
      if (this.refreshToken) {
        try {
          return await this.refreshAccessToken();
        } catch (error) {
          console.warn('Token refresh failed, re-authenticating:', error);
          // Fall through to full authentication
        }
      }
    }

    try {
      const authUrl = applicationApiUrl('/api/veeam/auth');

      const response = await fetch(authUrl, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          ...this.serverHeaders,
        },
        body: JSON.stringify({ grant_type: 'password' }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new ApplicationRequestError(errorData.error || `Authentication failed: ${response.status}`, 'response', response.status);
      }

      const data: TokenResponse = await response.json();
      this.token = data.access_token;
      this.refreshToken = data.refresh_token;

      // Calculate token expiry (expires_in is in seconds)
      this.tokenExpiry = new Date(Date.now() + data.expires_in * 1000);

      return this.token;
    } catch (error) {
      console.error('Authentication error:', error);
      throw error;
    }
  }

  private async refreshAccessToken(): Promise<string> {
    if (!this.refreshToken) {
      throw new Error('No refresh token available');
    }

    try {
      const authUrl = applicationApiUrl('/api/veeam/auth');

      const response = await fetch(authUrl, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          ...this.serverHeaders,
        },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: this.refreshToken,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Token refresh failed: ${response.status}`);
      }

      const data: TokenResponse = await response.json();
      this.token = data.access_token;
      this.refreshToken = data.refresh_token;
      this.tokenExpiry = new Date(Date.now() + data.expires_in * 1000);

      return this.token;
    } catch (error) {
      // Clear tokens on refresh failure
      this.token = null;
      this.refreshToken = null;
      this.tokenExpiry = null;
      throw error;
    }
  }

  private async request<T>(endpoint: string, options?: RequestInit & { apiPrefix?: string }, onDispatch?: () => void): Promise<T> {
    const token = await this.authenticate();

    const prefix = options?.apiPrefix ?? '/api/veeam';
    const url = applicationApiUrl(`${prefix}${endpoint}`);

    onDispatch?.();
    const response = await fetch(url, {
      ...options,
      redirect: 'error',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...this.serverHeaders,
        ...options?.headers,
      },
    });

    // Handle empty responses (204 No Content)
    if (response.status === 204) {
      return {} as T;
    }

    const contentType = response.headers.get('content-type');

    // Handle JSON responses
    if (contentType && contentType.includes('application/json')) {
      const text = await response.text();
      let data;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: text };
      }

      if (!response.ok) {
        const errorMessage = data.error || data.message || `API request failed: ${response.status} ${response.statusText}`;
        throw Object.assign(new Error(errorMessage), { status:response.status, uncertain: typeof data.uncertain === 'boolean' ? data.uncertain : response.status >= 500 });
      }
      return data as T;
    }

    // Handle Text/HTML responses
    const text = await response.text();
    if (!response.ok) {
      throw Object.assign(new Error(text || `API request failed: ${response.status} ${response.statusText}`), { status:response.status, uncertain: response.status >= 500 });
    }
    return text as unknown as T;
  }

  async logout(): Promise<void> {
    // Clear local tokens (server-side logout is handled by token expiration)
    this.token = null;
    this.refreshToken = null;
    this.tokenExpiry = null;
    if (typeof window !== 'undefined') notifyJobSourceChanged();
  }

  async getProtectionTopology(signal?: AbortSignal): Promise<import('@/lib/topology/model').TopologySnapshot> {
    return this.request('/topology', { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getWorkloadResilience(id: string, signal?: AbortSignal): Promise<import('@/lib/resilience/model').WorkloadEvidence> {
    return this.request(`/workloads/${encodeURIComponent(id)}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getOperationsSnapshot(range: import('@/lib/operations/model').Range, signal?: AbortSignal): Promise<import('@/lib/operations/model').OperationsSnapshot> {
    return this.request(`/operations?range=${range}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getJobInvestigation(id: string, range: import('@/lib/investigation/model').HistoryRange, signal?: AbortSignal): Promise<import('@/lib/investigation/model').JobInvestigation> {
    return this.request(`/investigation/jobs/${encodeURIComponent(id)}?range=${range}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getRepositoryInvestigation(id: string, signal?: AbortSignal): Promise<import('@/lib/repositories/model').RepositorySnapshot> {
    return this.request(`/repositories/${encodeURIComponent(id)}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getRepositoryInventory(signal?: AbortSignal): Promise<import('@/lib/repositories/inventory').RepositoryInventory> {
    return this.request('/repositories', { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getProxyInventory(signal?: AbortSignal): Promise<import('@/lib/proxies/model').ProxyInventory & { sourceKey: string }> {
    return this.request('/proxies', { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getManagedServerInventory(signal?: AbortSignal): Promise<import('@/lib/managed-servers/model').ServerInventory> {
    return this.request('/managed-servers', { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getVirtualInventory(signal?: AbortSignal): Promise<import('@/lib/virtual-infrastructure/model').VirtualSnapshot> {
    return this.request('/virtual-infrastructure', { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async searchVirtualInventory(platform:import('@/lib/virtual-infrastructure/model').GlobalInventoryPlatform, name:string, skip:number, signal:AbortSignal):Promise<import('@/lib/virtual-infrastructure/model').InventoryLookupPage> {
    const query = new URLSearchParams({platform,name,skip:String(skip)});
    return this.request('/virtual-infrastructure?' + query, {apiPrefix:'/api/vbr',signal,cache:'no-store'});
  }

  async getUnstructuredInventory(signal?: AbortSignal): Promise<import('@/lib/unstructured-data/model').Snapshot> {
    return this.request('/unstructured-data', { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getProtectionInventory(id?: string, signal?: AbortSignal): Promise<import('@/lib/protection-groups/model').ProtectionInventory> {
    return this.request(`/protection-groups${id ? `/${encodeURIComponent(id)}` : ''}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getSessionInvestigation(id: string, signal?: AbortSignal, sourceKey?: string): Promise<import('@/lib/investigation/model').SessionInvestigation> {
    const query = sourceKey ? '?' + new URLSearchParams({sourceKey}) : '';
    return this.request(`/investigation/sessions/${encodeURIComponent(id)}${query}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getTaskInvestigation(sessionId: string, taskId: string, signal?: AbortSignal, sourceKey?: string): Promise<import('@/lib/investigation/model').TaskInvestigation> {
    const query = sourceKey ? '?' + new URLSearchParams({sourceKey}) : '';
    return this.request(`/investigation/sessions/${encodeURIComponent(sessionId)}/tasks/${encodeURIComponent(taskId)}${query}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getBackupJobs(options?: {
    skip?: number;
    limit?: number;
    orderColumn?: string;
    orderAsc?: boolean;
    nameFilter?: string;
    typeFilter?: string;
  }): Promise<VeeamBackupJob[]> {
    try {
      const params = new URLSearchParams();
      if (options?.skip !== undefined) params.append('skip', options.skip.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.orderAsc !== undefined) params.append('orderAsc', options.orderAsc.toString());
      if (options?.nameFilter) params.append('nameFilter', options.nameFilter);
      if (options?.typeFilter) params.append('typeFilter', options.typeFilter);

      const queryString = params.toString();
      // Use the new /jobs/states endpoint for better performance and more data
      const endpoint = queryString ? `/jobs/states?${queryString}` : '/jobs/states';

      const response = await this.request<JobsResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching backup jobs:', error);
      throw error;
    }
  }

  async getBackupJobById(id: string): Promise<VeeamBackupJob> {
    try {
      // Fetch both basic job info and enriched state data
      const [basicJob, statesResponse] = await Promise.all([
        this.request<VeeamBackupJob>(`/jobs/${id}`),
        this.request<JobsResult>(`/jobs/states?idFilter=${id}`)
      ]);

      // Merge state data if available
      const stateJob = statesResponse.data?.find(j => j.id === id);
      if (stateJob) {
        return {
          ...basicJob,
          ...stateJob,
          // Ensure basic fields aren't overwritten with undefined
          name: basicJob.name || stateJob.name,
          type: basicJob.type || stateJob.type,
        };
      }

      return basicJob;
    } catch (error) {
      console.error(`Error fetching backup job ${id}:`, error);
      throw error;
    }
  }

  async startJob(id: string, payload?: Record<string, unknown>): Promise<JobStartReceipt> {
    let posted = false;
    try {
      const receipt = await this.request(`/jobs/${encodeURIComponent(id)}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'start', requestPayload: payload }),
      }, () => { posted = true });
      return readJobStartReceipt(receipt);
    } catch (error) {
      throw startFailure(error, posted);
    }
  }

  async stopJob(id: string): Promise<void> {
    try {
      await this.request(`/jobs/${id}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'stop' }),
      });
    } catch (error) {
      console.error(`Error stopping job ${id}:`, error);
      throw error;
    }
  }

  async retryJob(id: string): Promise<void> {
    try {
      await this.request(`/jobs/${id}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'retry' }),
      });
    } catch (error) {
      console.error(`Error retrying job ${id}:`, error);
      throw error;
    }
  }

  async disableJob(id: string): Promise<void> {
    try {
      await this.request(`/jobs/${id}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'disable' }),
      });
    } catch (error) {
      console.error(`Error disabling job ${id}:`, error);
      throw error;
    }
  }

  async enableJob(id: string): Promise<void> {
    try {
      await this.request(`/jobs/${id}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'enable' }),
      });
    } catch (error) {
      console.error(`Error enabling job ${id}:`, error);
      throw error;
    }
  }

  async getSessions(options?: {
    skip?: number;
    limit?: number;
    orderColumn?: string;
    orderAsc?: boolean;
    nameFilter?: string;
    jobIdFilter?: string;
    stateFilter?: string;
    resultFilter?: string[];
    createdAfterFilter?: string;
    createdBeforeFilter?: string;
    endedAfterFilter?: string;
    endedBeforeFilter?: string;
  }): Promise<VeeamSession[]> {
    try {
      const params = new URLSearchParams();
      if (options?.skip !== undefined) params.append('skip', options.skip.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.orderColumn) params.append('orderColumn', options.orderColumn);
      if (options?.orderAsc !== undefined) params.append('orderAsc', options.orderAsc.toString());
      if (options?.nameFilter) params.append('nameFilter', options.nameFilter);
      if (options?.jobIdFilter) params.append('jobIdFilter', options.jobIdFilter);
      if (options?.stateFilter) params.append('stateFilter', options.stateFilter);
      if (options?.resultFilter) {
        options.resultFilter.forEach(r => params.append('resultFilter', r));
      }
      if (options?.createdAfterFilter) params.append('createdAfterFilter', options.createdAfterFilter);
      if (options?.createdBeforeFilter) params.append('createdBeforeFilter', options.createdBeforeFilter);
      if (options?.endedAfterFilter) params.append('endedAfterFilter', options.endedAfterFilter);
      if (options?.endedBeforeFilter) params.append('endedBeforeFilter', options.endedBeforeFilter);

      const queryString = params.toString();
      const endpoint = queryString ? `/sessions?${queryString}` : '/sessions';

      const response = await this.request<SessionsResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching sessions:', error);
      throw error;
    }
  }

  async getSessionById(id: string): Promise<VeeamSession> {
    try {
      return await this.request<VeeamSession>(`/sessions/${id}`);
    } catch (error) {
      console.error(`Error fetching session ${id}:`, error);
      throw error;
    }
  }

  async createBackupJob(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    try {
      return await this.request('/jobs', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    } catch (error) {
      console.error('Error creating backup job:', error);
      throw error;
    }
  }

  async validateJobName(name: string): Promise<boolean> {
    try {
      const jobs = await this.getBackupJobs();
      // Returns true if the name does NOT exist already (case-insensitive)
      return !jobs.some(job => job.name.toLowerCase() === name.toLowerCase());
    } catch (error) {
      console.error('Error validating job name locally:', error);
      // In case of error, default to false or handle it upstream
      return false;
    }
  }

  async getBackupCopySourceJobs(): Promise<VeeamBackupJob[]> {
    try {
      const allJobs = await this.getBackupJobs();

      const eligibleTypes = ['VSphereBackup', 'HyperVBackup', 'BackupCopy'];

      return allJobs.filter(job => {
        // Must be of the correct type
        if (!eligibleTypes.includes(job.type)) {
          return false;
        }

        // Cannot be a cloud target or storage snapshot (if those properties exist or we infer them)
        // For the public API, these properties aren't always explicitly on the root object
        // but we filter them as best effort based on type
        return true;
      });
    } catch (error) {
      console.error('Error fetching source jobs for backup copy locally:', error);
      throw error;
    }
  }

  async quickBackupVSphere(item: VeeamInventoryItem): Promise<void> {
    try {
      await this.request('/jobs/quickBackup/vSphere', {
        method: 'POST',
        body: JSON.stringify(item),
      });
    } catch (error) {
      console.error('Error initiating quick backup:', error);
      throw error;
    }
  }

  async getJobSessions(jobId: string, limit: number = 10): Promise<VeeamSession[]> {
    return this.getSessions({
      jobIdFilter: jobId,
      limit,
      orderColumn: 'CreationTime',
      orderAsc: false,
    });
  }

  async getManagedServers(options?: {
    skip?: number;
    limit?: number;
    orderColumn?: string;
    orderAsc?: boolean;
    nameFilter?: string;
    typeFilter?: string;
  }): Promise<ManagedServer[]> {
    try {
      const params = new URLSearchParams();
      if (options?.skip !== undefined) params.append('skip', options.skip.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.orderColumn) params.append('orderColumn', options.orderColumn);
      if (options?.orderAsc !== undefined) params.append('orderAsc', options.orderAsc.toString());
      if (options?.nameFilter) params.append('nameFilter', options.nameFilter);
      if (options?.typeFilter) params.append('typeFilter', options.typeFilter);

      const queryString = params.toString();
      const endpoint = queryString ? `/backupInfrastructure/managedServers?${queryString}` : '/backupInfrastructure/managedServers';

      const response = await this.request<ManagedServersResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching managed servers:', error);
      throw error;
    }
  }

  async getRepositories(): Promise<RepositoryModel[]> {
    try {
      const response = await this.request<RepositoriesResult>('/backupInfrastructure/repositories');
      return response.data || [];
    } catch (error) {
      console.error('Error fetching repositories:', error);
      // Return empty array instead of throwing to prevent dashboard crash
      return [];
    }
  }

  // ============================================
  // Backup Proxies
  // ============================================

  async getBackupProxies(options?: { limit?: number; skip?: number }): Promise<VeeamProxy[]> {
    try {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.skip !== undefined) params.append('skip', options.skip.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/backupInfrastructure/proxies?${queryString}` : '/backupInfrastructure/proxies';

      const response = await this.request<ProxiesResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching backup proxies:', error);
      throw error;
    }
  }

  async getBackupProxyStates(options?: { limit?: number; skip?: number }): Promise<VeeamProxyState[]> {
    try {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.skip !== undefined) params.append('skip', options.skip.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/backupInfrastructure/proxies/states?${queryString}` : '/backupInfrastructure/proxies/states';

      const response = await this.request<ProxyStatesResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching backup proxy states:', error);
      throw error;
    }
  }

  async enableBackupProxy(id: string): Promise<void> {
    try {
      await this.request(`/backupInfrastructure/proxies/${id}/enable`, {
        method: 'POST'
      });
    } catch (error) {
      console.error(`Error enabling proxy ${id}:`, error);
      throw error;
    }
  }

  async disableBackupProxy(id: string): Promise<void> {
    try {
      await this.request(`/backupInfrastructure/proxies/${id}/disable`, {
        method: 'POST'
      });
    } catch (error) {
      console.error(`Error disabling proxy ${id}:`, error);
      throw error;
    }
  }

  async deleteBackupProxy(id: string): Promise<void> {
    try {
      await this.request(`/backupInfrastructure/proxies/${id}`, {
        method: 'DELETE'
      });
    } catch (error) {
      console.error(`Error deleting proxy ${id}:`, error);
      throw error;
    }
  }

  async getEnrichedBackupProxies(): Promise<VeeamProxy[]> {
    try {
      const [proxiesRes, statesRes, serversRes] = await Promise.allSettled([
        this.getBackupProxies({ limit: 500 }), // Fetch enough to cover basic needs
        this.getBackupProxyStates({ limit: 500 }),
        this.getManagedServers({ limit: 500 })
      ]);

      const proxies = proxiesRes.status === 'fulfilled' ? proxiesRes.value : [];
      const states = statesRes.status === 'fulfilled' ? statesRes.value : [];
      const servers = serversRes.status === 'fulfilled' ? serversRes.value : [];

      const stateMap = new Map(states.map(s => [s.id, s]));
      const serverMap = new Map(servers.map(s => [s.id, s]));

      return proxies.map(proxy => {
        const state = stateMap.get(proxy.id);
        const server = serverMap.get(proxy.server.hostId);

        // Calculate final name: Use managed server name if available, especially if hostName is "This server"
        // User requested extracting "final name" from managed server call.
        const derivedName = server ? server.name : proxy.name;

        return {
          ...proxy,
          name: derivedName, // Use the managed server name as the primary name
          description: server?.description || proxy.description, // Prefer server description
          osType: server?.type,
          isOnline: state?.isOnline,
          isDisabled: state?.isDisabled,
          isOutOfDate: state?.isOutOfDate,
          isVBRLinuxAppliance: server?.isVBRLinuxAppliance
        };
      });
    } catch (error) {
      console.error('Error fetching enriched proxies:', error);
      return [];
    }
  }

  async getLicenseInfo(): Promise<LicenseModel | null> {
    try {
      // The API endpoint might return direct model or wrapped
      // Based on Swagger proxy: /api/v1/license
      return await this.request<LicenseModel>('/license');
    } catch (error: unknown) {
      const err = error as { status?: number; message?: string };
      // Check if it's a permission error
      if (err?.status === 403 || err?.message?.includes('403') || err?.message?.includes('Permission denied')) {
        console.warn('⚠️ License info unavailable: User lacks GetInstalledLicense permission (Veeam Backup Administrator role required)');
      } else {
        console.error('Error fetching license info:', error);
      }
      return null;
    }
  }

  // Licensing resolves the selected product connection on the server. Forward an
  // existing browser session for that product when available, without signing in again.
  private licensingHeaders(platform: Platform): Headers {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    const token = platform === 'vbr' ? this.token : this.vbmToken;
    const expiry = platform === 'vbr' ? this.tokenExpiry : this.vbmTokenExpiry;
    if (token && expiry && expiry.getTime() > Date.now()) headers.set('Authorization', 'Bearer ' + token);
    return headers;
  }

  async getLicensing(platform: Platform, signal?: AbortSignal): Promise<Snapshot> {
    return applicationRequest<Snapshot>(`/api/${platform}/licensing`, { headers: this.licensingHeaders(platform), signal });
  }

  async revokeLicenseSocket(hostId: string): Promise<void> {
    await applicationRequest(`/api/veeam/license/sockets/${encodeURIComponent(hostId)}/revoke`, { method: 'POST', headers: this.licensingHeaders('vbr') });
  }

  async revokeLicenseInstance(instanceId: string): Promise<void> {
    await applicationRequest(`/api/veeam/license/instances/${encodeURIComponent(instanceId)}/revoke`, { method: 'POST', headers: this.licensingHeaders('vbr') });
  }

  async revokeLicenseCapacity(instanceId: string): Promise<void> {
    await applicationRequest(`/api/veeam/license/capacity/${encodeURIComponent(instanceId)}/revoke`, { method: 'POST', headers: this.licensingHeaders('vbr') });
  }

  private async licenseReport(platform: Platform, body: Record<string, string>): Promise<Response> {
    const vbr = platform === 'vbr';
    const response = await fetch(vbr ? '/api/veeam/license/createReport' : '/api/vbm/Reports/LicenseOverview', {
      method: 'POST', headers: this.licensingHeaders(platform), body: JSON.stringify(body),
      credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      throw new Error(typeof failure?.error === 'string' ? failure.error : `License report failed (HTTP ${response.status}).`);
    }
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (mime !== (vbr ? 'text/html' : 'application/pdf') || !/^attachment\b/i.test(response.headers.get('content-disposition') || '')) {
      throw new Error('The application did not return a license report.');
    }
    return response;
  }

  async createLicenseReport(): Promise<string> {
    return (await this.licenseReport('vbr', { reportFormat: 'html' })).text();
  }

  async getMalwareEvents(options?: {
    limit?: number;
  }): Promise<MalwareEventModel[]> {
    try {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/malware-detection?${queryString}` : '/malware-detection';

      const response = await this.request<MalwareEventsResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching malware events:', error);
      return [];
    }
  }

  async getSecurityBestPractices(): Promise<SecurityBestPracticeItem[]> {
    try {
      const response = await this.request<SecurityBestPracticesResult>('/security/best-practices');
      return response.items || [];
    } catch (error: unknown) {
      const err = error as { status?: number; message?: string };
      // Check if it's a permission error
      if (err?.status === 403 || err?.message?.includes('403') || err?.message?.includes('Permission denied')) {
        console.warn('⚠️ Security best practices unavailable: User lacks GetBestPracticesComplianceResult permission (Veeam Backup/Security Administrator role required)');
      } else {
        console.error('Error fetching security best practices:', error);
      }
      return [];
    }
  }

  async getAuthorizationEvents(options?: {
    limit?: number;
    skip?: number;
  }): Promise<AuthorizationEvent[]> {
    try {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.skip !== undefined) params.append('skip', options.skip.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/authorization/events?${queryString}` : '/authorization/events';

      const response = await this.request<AuthorizationEventsResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching authorization events:', error);
      return [];
    }
  }

  async getSessionTasks(sessionId: string): Promise<VeeamTaskSession[]> {
    try {
      // Fetch details including task sessions
      const response = await this.request<TaskSessionsResult>(`/sessions/${sessionId}/tasks`);
      return response.data || [];
    } catch (error) {
      console.error(`Error fetching tasks for session ${sessionId}:`, error);
      throw error;
    }
  }

  async getProtectedData(): Promise<VeeamProtectedWorkload[]> {
    try {
      const response = await this.request<{ data: VeeamProtectedWorkload[] }>('/protected-data', {
        apiPrefix: '/api/vbr'
      });
      return response.data || [];
    } catch (error) {
      console.error('Error fetching protected data:', error);
      throw error;
    }
  }

  private readPulseSummary<T>(platform: HistorySource, resource: string, signal: AbortSignal): Promise<T> {
    const path = `/api/${platform}/${resource}`;
    return platform === 'vbr'
      ? this.requestWithVbrSession<T>(path, {signal})
      : applicationRequest<T>(path, {signal});
  }

  getRecoveryHorizon(platform: HistorySource, date: string, signal: AbortSignal): Promise<import('../overview/recovery-horizon').RecoveryHorizon> {
    return this.readPulseSummary(platform, 'recovery-horizon?' + new URLSearchParams({ date }), signal);
  }

  getRecoveryEvidence(platform: HistorySource, days: HistoryDays, signal: AbortSignal, refresh = false): Promise<import('../overview/recovery-evidence').RecoveryEvidence> {
    return this.readPulseSummary(platform, 'recovery-evidence?days=' + days + (refresh ? '&refresh=true' : ''), signal);
  }

  getPulseSnapshot(platform: HistorySource, signal: AbortSignal): Promise<PulseSourceSnapshot> {
    return this.readPulseSummary(platform, 'pulse-summary', signal);
  }

  getPulseSummaryPart<K extends keyof PulseParts>(
    platform: HistorySource, key: K, mode: HistoryMode, days: HistoryDays, signal: AbortSignal, refresh = false,
  ): Promise<Timed<PulseParts[K]> & {ranges?: Partial<Record<HistoryDays, Timed<PulseParts[K]>>>; paging?: PulseHistoryPaging}> {
    const params = new URLSearchParams({summary: 'true'});
    if (refresh) params.set('refresh', 'true');
    const endpoints = {
      inventory: platform === 'vbr' ? 'protected-data' : 'protected-operations',
      missed: 'pulse-workloads',
      history: platform === 'vbr' ? 'activity/protection-history' : 'protection-history',
    };
    if (key === 'inventory') params.set('view', 'overview');
    if (key === 'history') {
      params.set('mode', mode);
      params.set('days', String(days));
    }
    return this.readPulseSummary(platform, endpoints[key] + '?' + params, signal);
  }

  async getPulseWorkloads(platform: 'vbr' | 'vbm', signal: AbortSignal, refresh: boolean, protectedCategory?: string): Promise<import('@/lib/overview/workloads').PulseWorkloads> {
    const query = new URLSearchParams()
    if (refresh) query.set('refresh', 'true')
    if (platform === 'vbr' && protectedCategory !== undefined) {
      query.set('coverage', 'protected')
      if (protectedCategory) query.set('category', protectedCategory)
    }
    const path = '/pulse-workloads' + (query.size ? '?' + query : '')
    return platform === 'vbm'
      ? this.requestVBM(path, { signal, cache: 'no-store' })
      : this.requestWithVbrSession('/api/vbr' + path, {signal})
  }

  async getProtectedDataOperations(recoveryTimes: boolean, signal?: AbortSignal, refresh = false): Promise<import('@/lib/protected-data/model').Snapshot> {
    return this.request(`/protected-data?operations=true&recoveryTimes=${recoveryTimes}${refresh ? '&refresh=true' : ''}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getRansomwareOperations(signal?: AbortSignal): Promise<import('@/lib/ransomware/model').Snapshot> {
    return this.request('/ransomware', { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  async getBackupFiles(backupId: string): Promise<VeeamBackupFile[]> {
    try {
      const response = await this.request<{ data: VeeamBackupFile[] }>(`/backups/${backupId}/files`, {
        apiPrefix: '/api/vbr'
      });
      return response.data || [];
    } catch (error) {
      console.error(`Error fetching backup files for ${backupId}:`, error);
      throw error;
    }
  }



  async getRestorePointEvidence(params: { objectId?: string; backupId?: string; pointId?: string; refresh?: boolean }, signal?: AbortSignal): Promise<import('@/lib/restore-points/model').RestorePointSnapshot> {
    const query = new URLSearchParams();
    if (params.objectId) query.set('objectId', params.objectId);
    if (params.backupId) query.set('backupId', params.backupId);
    if (params.pointId) query.set('pointId', params.pointId);
    if (params.refresh) query.set('refresh', 'true');
    return this.requestWithVbrSession(`/api/vbr/restore-points?${query}`, { signal, cache: 'no-store' });
  }

  getRecoveryPickerPage<T>(query:URLSearchParams,signal?:AbortSignal):Promise<import('../restore-points/recovery-picker').PickerPage<T>> {
    return this.request('/restore/catalog?'+query,{apiPrefix:'/api/vbr',signal,cache:'no-store'})
  }

  getRestoreOptions(restorePointId: string, backupId: string, operation: RestoreOperation, signal?: AbortSignal): Promise<RestoreOptions> {
    const query = new URLSearchParams({ restorePointId, backupId, operation });
    return this.request(`/restore/options?${query}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  getRestoreInventory(platform: RestorePlatform, kind: InventoryKind, server: string | undefined, skip: number, signal?: AbortSignal): Promise<RestoreInventoryPage> {
    const query = new URLSearchParams({ platform, kind, skip: String(skip) });
    if (server) query.set('server', server);
    return this.request(`/restore/inventory?${query}`, { apiPrefix: '/api/vbr', signal, cache: 'no-store' });
  }

  startRestore(draft: RestoreDraft,requestId:string): Promise<RestoreStartStatus> {
    return this.request('/restore/start', { apiPrefix: '/api/vbr', method: 'POST', body: JSON.stringify({...draft,requestId}) });
  }
  getRestoreStart(sourceKey:string,requestId:string):Promise<RestoreStartStatus> {
    return this.request('/restore/start?'+new URLSearchParams({sourceKey,requestId}), {apiPrefix:'/api/vbr'});
  }
  startRestoreBatch(input:BatchInput):Promise<BatchReceipt> {
    return this.request('/restore/batches',{apiPrefix:'/api/vbr',method:'POST',body:JSON.stringify(input)});
  }
  getRestoreBatch(sourceKey:string,id:string):Promise<BatchReceipt> {
    return this.request('/restore/batches/'+encodeURIComponent(id)+'?'+new URLSearchParams({sourceKey}),{apiPrefix:'/api/vbr'});
  }
  resumeRestoreBatch(sourceKey:string,id:string):Promise<BatchReceipt> {
    return this.request('/restore/batches/'+encodeURIComponent(id)+'/resume',{apiPrefix:'/api/vbr',method:'POST',body:JSON.stringify({sourceKey})});
  }

  applicationExplorerRequest<T>(provider:'ad'|'sql-explorer', body: {action: string; sourceKey: string; [key: string]: unknown}, signal?: AbortSignal): Promise<T> {
    return this.request('/restore/'+provider, { apiPrefix: '/api/vbr', method: 'POST', body: JSON.stringify(body), signal })
  }

  browseGuestFiles(sessionId: string, sourceKey: string, path: string | undefined, skip: number, signal?: AbortSignal, foldersOnly?: boolean): Promise<GuestDirectory> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', signal, body: JSON.stringify({ action: 'browse', sessionId, sourceKey, path, skip, foldersOnly }) });
  }

  modifyGuestFiles(request: GuestRestoreRequest): Promise<GuestTask> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', body: JSON.stringify(request) });
  }

  guestRestoreCheck(plan: GuestRestorePlan, signal?: AbortSignal): Promise<GuestRestoreCheck> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', signal, body: JSON.stringify({ ...plan, action: 'validateRestore' }) });
  }

  restoreGuestFiles(plan: GuestRestorePlan): Promise<GuestTask | GuestRestoreChallenge> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', body: JSON.stringify({ ...plan, action: 'restore' }) });
  }

  startGuestSearch(sessionId: string, sourceKey: string, path: string, query: string, recursive: boolean): Promise<GuestSearch> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', body: JSON.stringify({ action: 'search', sessionId, sourceKey, path, query, recursive }) });
  }

  prepareGuestDownload(sessionId: string, sourceKey: string, sourcePaths: string[]): Promise<import('../restore-points/workflow').GuestDownload> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', body: JSON.stringify({ action: 'prepareDownload', sessionId, sourceKey, sourcePaths }) });
  }

  guestDownloadTask(sessionId: string, sourceKey: string, taskId: string, downloadKey: string, stop: boolean, signal?: AbortSignal): Promise<GuestTask> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', signal,
      body: JSON.stringify({ action: stop ? 'stopDownload' : 'downloadStatus', sessionId, sourceKey, taskId, downloadKey }) });
  }

  async streamGuestArchive(sessionId: string, sourceKey: string, taskId: string, downloadKey: string, signal: AbortSignal) {
    const token = await this.authenticate()
    const response = await fetch(applicationApiUrl('/api/vbr/restore/files'), {
      method: 'POST', signal, redirect: 'error', cache: 'no-store',
      headers: { ...this.serverHeaders, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'streamDownload', sessionId, sourceKey, taskId, downloadKey }),
    })
    if (!response.ok || !response.body || response.headers.get('content-type') !== 'application/zip') {
      const failure = await response.json().catch(() => null)
      throw new Error(typeof failure?.error === 'string' ? failure.error : 'The ZIP archive could not be downloaded.')
    }
    return response.body
  }

  guestSearchStatus(sessionId: string, sourceKey: string, search: GuestSearch, signal?: AbortSignal): Promise<GuestTask> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', signal,
      body: JSON.stringify({ action: 'searchStatus', sessionId, sourceKey, taskId: search.id, searchKey: search.searchKey }) });
  }

  stopGuestSearch(sessionId: string, sourceKey: string, search: GuestSearch): Promise<GuestTask> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST',
      body: JSON.stringify({ action: 'stopSearch', sessionId, sourceKey, taskId: search.id, searchKey: search.searchKey }) });
  }

  guestSearchResults(sessionId: string, sourceKey: string, search: GuestSearch, skip: number, signal?: AbortSignal): Promise<GuestDirectory> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', signal,
      body: JSON.stringify({ action: 'searchResults', sessionId, sourceKey, taskId: search.id, searchKey: search.searchKey, skip }) });
  }

  guestCredentials(sessionId: string, sourceKey: string, signal?: AbortSignal): Promise<{ credentials: {id: string; name: string}[] }> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', signal, body: JSON.stringify({ action: 'credentials', sessionId, sourceKey }) });
  }

  guestTask(sessionId: string, sourceKey: string, taskId: string, signal?: AbortSignal, restoreKey?: string): Promise<GuestTask> {
    return this.request('/restore/files', { apiPrefix: '/api/vbr', method: 'POST', signal, body: JSON.stringify({ action: 'task', sessionId, sourceKey, taskId, restoreKey }) });
  }

  async getVBRRestorePoints(params: { objectId?: string; backupId?: string }): Promise<import('@/lib/restore-points/model').RestorePoint[]> {
    return (await this.getRestorePointEvidence(params)).data;
  }
  /**
   * Fetch workload details from inventory by name.
   * Returns VM metadata like Guest OS, IP, DNS Name, vCenter, ESXi host, etc.
   * Also resolves Datacenter and Cluster names from URN objectIds.
   */
  async getInventoryWorkloadDetails(params: { name?: string; objectId?: string }): Promise<{
    workload: VeeamInventoryItem | null;
    vCenter: string | null;
    datacenterName?: string | null;
    clusterName?: string | null;
    esxHostName?: string | null;
  }> {
    try {
      const response = await fetch('/api/veeam/inventory/lookup-by-objectid', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(params),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        console.warn('Workload not found in inventory:', errData);
        return { workload: null, vCenter: null };
      }

      return await response.json();
    } catch (error) {
      console.error('Error fetching workload details:', error);
      return { workload: null, vCenter: null };
    }
  }

  async getServerInfo(): Promise<VeeamServerInfo | null> {
    try {
      return await this.request<VeeamServerInfo>('/ServerInfo', {
        apiPrefix: '/api/vbr'
      });
    } catch (error) {
      console.error('Error fetching server info:', error);
      return null;
    }
  }

  async getStorageCapacity(): Promise<{ totalBackupSize: number, fileCount: number } | null> {
    try {
      return await this.request<{ totalBackupSize: number, fileCount: number }>('/StorageCapacity', {
        apiPrefix: '/api/vbr'
      });
    } catch (error) {
      console.error('Error fetching storage capacity:', error);
      return null;
    }
  }

  // ============================================
  // Inventory & Protection Groups
  // ============================================

  async getProtectionGroups(options?: {
    skip?: number;
    limit?: number;
    orderColumn?: string;
    orderAsc?: boolean;
    nameFilter?: string;
    typeFilter?: string;
  }): Promise<VeeamProtectionGroup[]> {
    try {
      const params = new URLSearchParams();
      if (options?.skip !== undefined) params.append('skip', options.skip.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.orderColumn) params.append('orderColumn', options.orderColumn);
      if (options?.orderAsc !== undefined) params.append('orderAsc', options.orderAsc.toString());
      if (options?.nameFilter) params.append('nameFilter', options.nameFilter);
      if (options?.typeFilter) params.append('typeFilter', options.typeFilter);

      const queryString = params.toString();
      const endpoint = queryString ? `/agents/protectionGroups?${queryString}` : '/agents/protectionGroups';

      const response = await this.request<ProtectionGroupsResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching protection groups:', error);
      throw error;
    }
  }

  async getProtectionGroupById(id: string): Promise<VeeamProtectionGroup> {
    try {
      return await this.request<VeeamProtectionGroup>(`/agents/protectionGroups/${id}`);
    } catch (error) {
      console.error(`Error fetching protection group ${id}:`, error);
      throw error;
    }
  }

  async rescanProtectionGroup(id: string): Promise<void> {
    try {
      await this.request(`/agents/protectionGroups/${id}/rescan`, {
        method: 'POST'
      });
    } catch (error) {
      console.error(`Error rescanning protection group ${id}:`, error);
      throw error;
    }
  }

  async enableProtectionGroup(id: string): Promise<void> {
    try {
      await this.request(`/agents/protectionGroups/${id}/enable`, {
        method: 'POST'
      });
    } catch (error) {
      console.error(`Error enabling protection group ${id}:`, error);
      throw error;
    }
  }

  async disableProtectionGroup(id: string): Promise<void> {
    try {
      await this.request(`/agents/protectionGroups/${id}/disable`, {
        method: 'POST'
      });
    } catch (error) {
      console.error(`Error disabling protection group ${id}:`, error);
      throw error;
    }
  }

  async getDiscoveredEntities(groupId: string, options?: {
    skip?: number;
    limit?: number;
    orderColumn?: string;
    orderAsc?: boolean;
    nameFilter?: string;
    typeFilter?: string;
  }): Promise<VeeamDiscoveredEntity[]> {
    try {
      const params = new URLSearchParams();
      if (options?.skip !== undefined) params.append('skip', options.skip.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.orderColumn) params.append('orderColumn', options.orderColumn);
      if (options?.orderAsc !== undefined) params.append('orderAsc', options.orderAsc.toString());
      if (options?.nameFilter) params.append('nameFilter', options.nameFilter);
      if (options?.typeFilter) params.append('typeFilter', options.typeFilter);

      const queryString = params.toString();
      const endpoint = queryString
        ? `/agents/protectionGroups/${groupId}/discoveredEntities?${queryString}`
        : `/agents/protectionGroups/${groupId}/discoveredEntities`;

      const response = await this.request<DiscoveredEntitiesResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error(`Error fetching discovered entities for group ${groupId}:`, error);
      throw error;
    }
  }

  // Discovered Entity Actions
  private async performDiscoveredEntityAction(groupId: string, action: string, entityIds: string[]): Promise<void> {
    try {
      await this.request(`/agents/protectionGroups/${groupId}/discoveredEntities/${action}`, {
        method: 'POST',
        body: JSON.stringify({ entityIds })
      });
    } catch (error) {
      console.error(`Error performing ${action} on entities in group ${groupId}:`, error);
      throw error;
    }
  }

  async rescanDiscoveredEntities(groupId: string, entityIds: string[]): Promise<void> {
    await this.performDiscoveredEntityAction(groupId, 'rescan', entityIds);
  }

  async installAgent(groupId: string, entityIds: string[]): Promise<void> {
    await this.performDiscoveredEntityAction(groupId, 'installAgent', entityIds);
  }

  async uninstallAgent(groupId: string, entityIds: string[]): Promise<void> {
    await this.performDiscoveredEntityAction(groupId, 'uninstallAgent', entityIds);
  }

  async upgradeAgent(groupId: string, entityIds: string[]): Promise<void> {
    await this.performDiscoveredEntityAction(groupId, 'upgradeAgent', entityIds);
  }

  async installCBTDriver(groupId: string, entityIds: string[]): Promise<void> {
    await this.performDiscoveredEntityAction(groupId, 'installCBTDriver', entityIds);
  }

  async uninstallCBTDriver(groupId: string, entityIds: string[]): Promise<void> {
    await this.performDiscoveredEntityAction(groupId, 'uninstallCBTDriver', entityIds);
  }


  async uninstallAllComponents(groupId: string, entityIds: string[]): Promise<void> {
    await this.performDiscoveredEntityAction(groupId, 'uninstallAllComponents', entityIds);
  }

  // ============================================
  // Unstructured Data
  // ============================================

  async getUnstructuredServers(): Promise<VeeamUnstructuredServer[]> {
    try {
      const response = await this.request<UnstructuredServersResult>('/inventory/unstructuredDataServers?limit=200');
      const servers = response.data || [];

      // Enrich with credentials and repository info
      const enrichedServers = await Promise.all(servers.map(async (server) => {
        const enriched = { ...server };

        // Enrich Credentials
        if (server.accessCredentialsId) {
          try {
            const cred = await this.request<VeeamCredential>(`/credentials/${server.accessCredentialsId}`);
            enriched.credentialsName = cred.username;
            enriched.credentialsDescription = cred.description ? ` (${cred.description})` : '';
            enriched.credentialsUserName = cred.username;
            enriched.credentialsCreationTime = cred.creationTime;
          } catch {
            console.warn(`Failed to fetch credentials for server ${server.id}`);
          }
        }

        // Enrich Repository (Cache)
        if (server.processing?.cacheRepositoryId) {
          try {
            const repo = await this.request<VeeamRepositoryDetailed>(`/backupInfrastructure/repositories/${server.processing.cacheRepositoryId}`);
            enriched.repositoryName = repo.name;
            enriched.repositoryDescription = repo.description;
          } catch {
            console.warn(`Failed to fetch repository for server ${server.id}`);
          }
        }

        return enriched;
      }));

      return enrichedServers;
    } catch (error) {
      console.error('Error fetching unstructured servers:', error);
      throw error;
    }
  }

  async deleteUnstructuredServer(id: string): Promise<void> {
    try {
      await this.request(`/inventory/unstructuredDataServers/${id}`, {
        method: 'DELETE'
      });
    } catch (error) {
      console.error(`Error deleting unstructured server ${id}:`, error);
      throw error;
    }
  }

  // ============================================
  // Virtual Infrastructure Inventory
  // ============================================

  async getInventory(options?: { nameFilter?: string }): Promise<VeeamInventoryItem[]> {
    try {
      // 1. Get root objects (vCenters/Servers)
      // We fetch the root nodes first.
      const rootParams = new URLSearchParams()
      rootParams.append('limit', '5000')
      if (options?.nameFilter) rootParams.append('nameFilter', options.nameFilter)

      const rootResponse = await this.request<InventoryResult>(`/inventory?${rootParams.toString()}`, {
        method: 'POST',
        body: JSON.stringify({})
      });

      const rootItems = rootResponse.data || [];
      const allItems: VeeamInventoryItem[] = [...rootItems];

      // 2. Identify drill-down targets (e.g., vCenterServer)
      // We want to drill down into platforms that hold VMs.
      // Based on user feedback: "type": "vCenterServer"
      const platformsToDrill = ['vCenterServer', 'VMC', 'HyperV', 'SCVMMServer'];

      const drillTargets = rootItems.filter(item => platformsToDrill.includes(item.type));

      // 3. Drill down into each target
      const drillPromises = drillTargets.map(async (target) => {
        try {
          // Use the inventory server's name to fetch its children.
          if (!target.name) return [];

          const drillParams = new URLSearchParams()
          drillParams.append('limit', '5000')
          if (options?.nameFilter) drillParams.append('nameFilter', options.nameFilter)

          const drillResponse = await this.request<InventoryResult>(`/inventory/${target.name}?${drillParams.toString()}`, {
            method: 'POST',
            body: JSON.stringify({}) // Fetch everything for this host
          });
          return drillResponse.data || [];
        } catch (e) {
          console.warn(`Failed to drill down into ${target.name}`, e);
          return [];
        }
      });

      const drilledResults = await Promise.all(drillPromises);

      drilledResults.forEach(items => {
        allItems.push(...items);
      });

      return allItems;

    } catch (error) {
      console.error('Error fetching inventory:', error);
      throw error;
    }
  }




  // ============================================
  // Veeam Recovery Orchestrator (VRO) Methods
  // ============================================

  private async authenticateVRO(): Promise<string> {
    // Check if token exists and is still valid (with 5 minute buffer)
    if (this.vroToken && this.vroTokenExpiry) {
      const now = new Date();
      const bufferMs = 5 * 60 * 1000; // 5 minutes
      if (now.getTime() < this.vroTokenExpiry.getTime() - bufferMs) {
        return this.vroToken;
      }

      // Token expired, try to refresh if we have a refresh token
      if (this.vroRefreshToken) {
        try {
          return await this.refreshVROAccessToken();
        } catch (error) {
          console.warn('VRO token refresh failed, re-authenticating:', error);
          // Fall through to full authentication
        }
      }
    }

    try {
      const response = await fetch('/api/vro/auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ grant_type: 'password' }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `VRO authentication failed: ${response.status}`);
      }

      const data: TokenResponse = await response.json();
      this.vroToken = data.access_token;
      this.vroRefreshToken = data.refresh_token;

      // Calculate token expiry (expires_in is in seconds)
      this.vroTokenExpiry = new Date(Date.now() + data.expires_in * 1000);

      return this.vroToken;
    } catch (error) {
      console.error('VRO authentication error:', error);
      throw error;
    }
  }

  private async refreshVROAccessToken(): Promise<string> {
    if (!this.vroRefreshToken) {
      throw new Error('No VRO refresh token available');
    }

    try {
      const response = await fetch('/api/vro/auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: this.vroRefreshToken,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `VRO token refresh failed: ${response.status}`);
      }

      const data: TokenResponse = await response.json();
      this.vroToken = data.access_token;
      this.vroRefreshToken = data.refresh_token;
      this.vroTokenExpiry = new Date(Date.now() + data.expires_in * 1000);

      return this.vroToken;
    } catch (error) {
      // Clear tokens on refresh failure
      this.vroToken = null;
      this.vroRefreshToken = null;
      this.vroTokenExpiry = null;
      throw error;
    }
  }

  private async requestVRO<T>(endpoint: string, options?: RequestInit): Promise<T> {
    const token = await this.authenticateVRO();

    const url = `/api/vro${endpoint}`;

    const response = await fetch(url, {
      ...options,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      const error: VeeamApiError = {
        message: errorData.error || `VRO API request failed: ${response.status} ${response.statusText}`,
        code: response.status.toString(),
      };
      throw error;
    }

    return response.json();
  }

  async getRecoveryPlans(options?: {
    start?: number;
    limit?: number;
    onlyEnabled?: boolean;
  }): Promise<VRORecoveryPlan[]> {
    try {
      const params = new URLSearchParams();
      if (options?.start !== undefined) params.append('start', options.start.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.onlyEnabled !== undefined) params.append('onlyEnabled', options.onlyEnabled.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/plans?${queryString}` : '/plans';

      const response = await this.requestVRO<PlansResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching recovery plans:', error);
      throw error;
    }
  }

  async getRecoveryPlanById(id: string): Promise<VRORecoveryPlan> {
    try {
      return await this.requestVRO<VRORecoveryPlan>(`/plans/${id}`);
    } catch (error) {
      console.error(`Error fetching recovery plan ${id}:`, error);
      throw error;
    }
  }

  async logoutVRO(): Promise<void> {
    // Clear local VRO tokens
    this.vroToken = null;
    this.vroRefreshToken = null;
    this.vroTokenExpiry = null;
  }

  // ============================================
  // Veeam Backup for Microsoft 365 (VBM) Methods
  // ============================================

  private async authenticateVBM(): Promise<string> {
    // Use debouncer to prevent multiple simultaneous auth calls
    return this.vbmAuthDebouncer.execute(async () => {
      // Check if token exists and is still valid (with 5 minute buffer)
      if (this.vbmToken && this.vbmTokenExpiry) {
        const now = new Date();
        const bufferMs = 5 * 60 * 1000; // 5 minutes
        if (now.getTime() < this.vbmTokenExpiry.getTime() - bufferMs) {
          return this.vbmToken;
        }

        // Token expired, try to refresh if we have a refresh token
        if (this.vbmRefreshToken) {
          try {
            return await this.refreshVBMAccessToken();
          } catch (error) {
            console.warn('VBM token refresh failed, re-authenticating:', error);
            // Fall through to full authentication
          }
        }
      }

      try {
        const response = await fetch('/api/vbm/auth', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ grant_type: 'password' }),
        });

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error || `VBM authentication failed: ${response.status}`);
        }

        const data: TokenResponse = await response.json();
        this.vbmToken = data.access_token;
        this.vbmRefreshToken = data.refresh_token;

        // Calculate token expiry (expires_in is in seconds)
        this.vbmTokenExpiry = new Date(Date.now() + data.expires_in * 1000);

        return this.vbmToken;
      } catch (error) {
        console.error('VBM authentication error:', error);
        throw error;
      }
    });
  }

  private async refreshVBMAccessToken(): Promise<string> {
    if (!this.vbmRefreshToken) {
      throw new Error('No VBM refresh token available');
    }

    try {
      const response = await fetch('/api/vbm/auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: this.vbmRefreshToken,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `VBM token refresh failed: ${response.status}`);
      }

      const data: TokenResponse = await response.json();
      this.vbmToken = data.access_token;
      this.vbmRefreshToken = data.refresh_token;
      this.vbmTokenExpiry = new Date(Date.now() + data.expires_in * 1000);

      return this.vbmToken;
    } catch (error) {
      // Clear tokens on refresh failure
      this.vbmToken = null;
      this.vbmRefreshToken = null;
      this.vbmTokenExpiry = null;
      throw error;
    }
  }

  private async requestVBM<T>(endpoint: string, options?: RequestInit): Promise<T> {
    // Use rate limiter to ensure we don't exceed API quota (1 req/sec)
    return this.vbmRateLimiter.execute(async () => {
      const token = await this.authenticateVBM();

      const url = `/api/vbm${endpoint}`;

      const response = await fetch(url, {
        ...options,
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...options?.headers,
        },
      });

      // Handle empty responses (204 No Content)
      if (response.status === 204) {
        return {} as T;
      }

      const text = await response.text();
      let data;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: text };
      }

      if (!response.ok) {
        const errorMessage = data.error || data.message || `VBM API request failed: ${response.status} ${response.statusText}`;
        // Throw a proper Error object so that calling code (like catch blocks) can access .message
        throw new Error(errorMessage);
      }

      return data as T;
    });
  }

  async getVBMDashboard(days: 7|30, signal?: AbortSignal): Promise<import('@/lib/vbm-dashboard/model').Snapshot> {
    return this.requestVBM(`/operations?days=${days}`, { signal, cache: 'no-store' });
  }

  async getVBMProtectedOperations(signal?: AbortSignal, refresh=false): Promise<import('@/lib/vbm-protected/model').Inventory> {
    return applicationRequest('/api/vbm/protected-operations' + (refresh ? '?refresh=true' : ''), { signal });
  }

  async getVBMOrganizationOperations(organizationId?: string, signal?: AbortSignal): Promise<import('@/lib/vbm-organizations/model').Snapshot> {
    return this.requestVBM(`/organization-operations${organizationId ? `?${new URLSearchParams({ organizationId })}` : ''}`, { signal, cache: 'no-store' });
  }

  async getVBMRepositoryOperations(repositoryId?: string, signal?: AbortSignal): Promise<import('@/lib/vbm-repositories/model').Snapshot> {
    return this.requestVBM(`/repository-operations${repositoryId ? `?${new URLSearchParams({ repositoryId })}` : ''}`, { signal, cache: 'no-store' });
  }

  async getVBMProxyOperations(proxyId?: string, signal?: AbortSignal): Promise<import('@/lib/vbm-proxies/model').Snapshot> {
    return this.requestVBM(`/proxy-operations${proxyId ? `?${new URLSearchParams({ proxyId })}` : ''}`, { signal, cache: 'no-store' });
  }

  async getVBMProtectedDetail(type: string, id: string, signal?: AbortSignal, focus?: Record<'point'|'at'|'organizationId'|'repositoryId',string>, refresh=false): Promise<import('@/lib/vbm-protected/model').Detail> {
    const query=new URLSearchParams({type,id,...focus});
    if (refresh) query.set('refresh','true');
    return applicationRequest(`/api/vbm/protected-operations?${query}`, { signal });
  }

  async getVBMJobOperations(window: import('@/lib/vbm-jobs/model').Window, jobId?: string, signal?: AbortSignal): Promise<import('@/lib/vbm-jobs/model').JobsSnapshot> {
    return this.requestVBM(`/investigation/jobs${jobId ? `/${encodeURIComponent(jobId)}` : ''}?days=${window}`, { signal, cache: 'no-store' });
  }

  async getVBMSessionInvestigation(id: string, jobId: string, signal?: AbortSignal): Promise<import('@/lib/vbm-jobs/model').SessionDetail> {
    return this.requestVBM(`/investigation/sessions/${encodeURIComponent(id)}?jobId=${encodeURIComponent(jobId)}`, { signal, cache: 'no-store' });
  }

  async getVBMJobs(options?: {
    offset?: number;
    limit?: number;
  }): Promise<VBMJob[]> {
    try {
      const params = new URLSearchParams();
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/jobs?${queryString}` : '/jobs';

      const response = await this.requestVBM<VBMJobsResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VBM jobs:', error);
      throw error;
    }
  }

  async startVBMJob(jobId: string): Promise<void> {
    try {
      await this.requestVBM(`/jobs/${jobId}/start`, {
        method: 'POST',
      });
    } catch (error) {
      console.error(`Error starting VBM job ${jobId}:`, error);
      throw error;
    }
  }

  async stopVBMJob(jobId: string): Promise<void> {
    try {
      await this.requestVBM(`/jobs/${jobId}/stop`, {
        method: 'POST',
      });
    } catch (error) {
      console.error(`Error stopping VBM job ${jobId}:`, error);
      throw error;
    }
  }

  async enableVBMJob(jobId: string): Promise<void> {
    try {
      await this.requestVBM(`/jobs/${jobId}/enable`, {
        method: 'POST',
      });
    } catch (error) {
      console.error(`Error enabling VBM job ${jobId}:`, error);
      throw error;
    }
  }

  async disableVBMJob(jobId: string): Promise<void> {
    try {
      await this.requestVBM(`/jobs/${jobId}/disable`, {
        method: 'POST',
      });
    } catch (error) {
      console.error(`Error disabling VBM job ${jobId}:`, error);
      throw error;
    }
  }

  async getVBMJobSessions(jobId?: string, options?: {
    offset?: number;
    limit?: number;
    endTimeLowerBound?: string;
  }): Promise<VBMJobSession[]> {
    try {
      const params = new URLSearchParams();
      // Use proper server-side filtering with jobId parameter
      if (jobId) params.append('jobId', jobId);
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.endTimeLowerBound) params.append('endTimeLowerBound', options.endTimeLowerBound);

      const queryString = params.toString();
      const endpoint = queryString ? `/JobSessions?${queryString}` : '/JobSessions';

      const response = await this.requestVBM<VBMJobSessionsResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error(`Error fetching VBM sessions for job ${jobId}:`, error);
      throw error;
    }
  }

  async getVBMLicense(): Promise<VBMLicense> {
    return this.requestVBM<VBMLicense>('/License')
  }

  async getVB365LicensedUsers(options?: { limit?: number; offset?: number }): Promise<VB365LicensedUser[]> {
    try {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/LicensedUsers?${queryString}` : '/LicensedUsers';

      const response = await this.requestVBM<VB365LicensedUsersResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VB365 licensed users:', error);
      return [];
    }
  }

  async revokeVB365License(userId: string): Promise<void> {
    await applicationRequest(`/api/vbm/LicensedUsers/${encodeURIComponent(userId)}`, { method: 'DELETE', headers: this.licensingHeaders('vbm') });
  }

  async generateVB365LicenseReport(startTime: string, endTime: string): Promise<Blob> {
    return (await this.licenseReport('vbm', { startTime, endTime, format: 'PDF', timezone: 'UTC' })).blob();
  }

  async getVB365Proxies(options?: { limit?: number; offset?: number }): Promise<VB365Proxy[]> {
    try {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/Proxies?${queryString}` : '/Proxies';

      const response = await this.requestVBM<VB365ProxiesResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VB365 proxies:', error);
      return [];
    }
  }

  async rescanVB365Proxy(proxyId: string): Promise<void> {
    await this.requestVBM(`/Proxies/${encodeURIComponent(proxyId)}`, { method: 'POST', body: JSON.stringify({ action: 'rescan' }) });
  }

  async setVB365ProxyMaintenanceMode(proxyId: string, enabled: boolean, credentials?: import('@/lib/vbm-proxies/actions').ProxyCredentials): Promise<void> {
    await this.requestVBM(`/Proxies/${encodeURIComponent(proxyId)}`, { method: 'POST', body: JSON.stringify({ action: enabled ? 'enableMaintenance' : 'disableMaintenance', credentials }) });
  }

  async getVB365Repositories(options?: { limit?: number; offset?: number }): Promise<VB365Repository[]> {
    try {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/BackupRepositories?${queryString}` : '/BackupRepositories';

      const response = await this.requestVBM<VB365RepositoriesResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VB365 repositories:', error);
      return [];
    }
  }

  async getVBMHealth(): Promise<VBMHealth> {
    return this.requestVBM<VBMHealth>('/Health')
  }

  async getBackups(params: { limit?: number; offset?: number } = {}): Promise<VeeamBackup[]> {
    try {
      const searchParams = new URLSearchParams();
      if (params.limit !== undefined) searchParams.append('limit', params.limit.toString());
      if (params.offset !== undefined) searchParams.append('offset', params.offset.toString());

      const queryString = searchParams.toString();
      const endpoint = queryString ? `/backups?${queryString}` : '/backups';
      const response = await this.request<BackupsResult>(endpoint);
      return response.data || [];
    } catch (error) {
      console.error('Error fetching backups:', error);
      return [];
    }
  }



  async getVBMServiceInstance(): Promise<VBMServiceInstance> {
    return this.requestVBM<VBMServiceInstance>('/ServiceInstance')
  }

  async getVBMOrganizations(options?: {
    offset?: number;
    limit?: number;
    extendedView?: boolean;
  }): Promise<VBMOrganization[]> {
    try {
      const params = new URLSearchParams();
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      if (options?.extendedView !== undefined) params.append('extendedView', options.extendedView.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/Organizations?${queryString}` : '/Organizations';

      const response = await this.requestVBM<VBMOrganizationsResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VBM organizations:', error);
      throw error;
    }
  }

  async getVBMOrganizationUsedRepositories(orgId: string): Promise<VBMUsedRepository[]> {
    try {
      const response = await this.requestVBM<VBMUsedRepositoriesResponse>(`/Organizations/${orgId}/usedRepositories`);
      return response.results || [];
    } catch (error) {
      console.error(`Error fetching used repositories for org ${orgId}:`, error);
      // Return empty array instead of throwing to prevent dashboard calculation failure from one bad org
      return [];
    }
  }

  async getVBMProtectedUsers(options?: { offset?: number; limit?: number }): Promise<VBMProtectedUser[]> {
    try {
      const params = new URLSearchParams();
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      const queryString = params.toString();
      const endpoint = queryString ? `/ProtectedUsers?${queryString}` : '/ProtectedUsers';
      const response = await this.requestVBM<VBMProtectedUsersResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VBM protected users:', error);
      return [];
    }
  }

  async getVBMProtectedGroups(options?: { offset?: number; limit?: number }): Promise<VBMProtectedGroup[]> {
    try {
      const params = new URLSearchParams();
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      const queryString = params.toString();
      const endpoint = queryString ? `/ProtectedGroups?${queryString}` : '/ProtectedGroups';
      const response = await this.requestVBM<VBMProtectedGroupsResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VBM protected groups:', error);
      return [];
    }
  }

  async getVBMProtectedSites(options?: { offset?: number; limit?: number }): Promise<VBMProtectedSite[]> {
    try {
      const params = new URLSearchParams();
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      const queryString = params.toString();
      const endpoint = queryString ? `/ProtectedSites?${queryString}` : '/ProtectedSites';
      const response = await this.requestVBM<VBMProtectedSitesResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VBM protected sites:', error);
      return [];
    }
  }

  async getVBMProtectedTeams(options?: { offset?: number; limit?: number }): Promise<VBMProtectedTeam[]> {
    try {
      const params = new URLSearchParams();
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      const queryString = params.toString();
      const endpoint = queryString ? `/ProtectedTeams?${queryString}` : '/ProtectedTeams';
      const response = await this.requestVBM<VBMProtectedTeamsResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VBM protected teams:', error);
      return [];
    }
  }

  async getVBMRestorePoints(params: {
    userId?: string;
    groupId?: string;
    siteId?: string;
    teamId?: string;
    limit?: number;
    offset?: number;
  }): Promise<VBMRestorePoint[]> {
    try {
      const searchParams = new URLSearchParams();
      if (params.userId) searchParams.append('userId', params.userId);
      if (params.groupId) searchParams.append('groupId', params.groupId);
      if (params.siteId) searchParams.append('siteId', params.siteId);
      if (params.teamId) searchParams.append('teamId', params.teamId);
      if (params.limit !== undefined) searchParams.append('limit', params.limit.toString());
      if (params.offset !== undefined) searchParams.append('offset', params.offset.toString());

      const queryString = searchParams.toString();
      const endpoint = queryString ? `/RestorePoints?${queryString}` : '/RestorePoints';
      const response = await this.requestVBM<VBMRestorePointsResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VBM restore points:', error);
      return [];
    }
  }

  async getVBMBackupRepositories(options?: { offset?: number; limit?: number }): Promise<VBMBackupRepository[]> {
    try {
      const params = new URLSearchParams();
      if (options?.offset !== undefined) params.append('offset', options.offset.toString());
      if (options?.limit !== undefined) params.append('limit', options.limit.toString());
      const queryString = params.toString();
      const endpoint = queryString ? `/BackupRepositories?${queryString}` : '/BackupRepositories';
      const response = await this.requestVBM<VBMBackupRepositoriesResponse>(endpoint);
      return response.results || [];
    } catch (error) {
      console.error('Error fetching VBM backup repositories:', error);
      return [];
    }
  }


  // ============================================
  // Backup Objects (Protection Status)
  // ============================================

  async getAllBackupObjects(): Promise<VeeamBackupObject[]> {
    try {
      const allObjects: VeeamBackupObject[] = [];
      let skip = 0;
      const limit = 500; // Fetch in chunks
      let hasMore = true;

      while (hasMore) {
        const response = await this.request<BackupObjectsResult>(`/backupObjects?skip=${skip}&limit=${limit}`);
        const items = response.data || [];

        if (items.length > 0) {
          allObjects.push(...items);
          skip += limit;
        }

        // If we got fewer items than limit, we're done
        if (items.length < limit) {
          hasMore = false;
        }

        // Safety break for extremely large envs to prevent infinite loops if API misbehaves
        if (allObjects.length > 20000) {
          console.warn('Backup objects limit reached (20k), stopping fetch.');
          hasMore = false;
        }
      }

      return allObjects;
    } catch (error) {
      console.error('Error fetching all backup objects:', error);
      return [];
    }
  }
  // ============================================
  // Backup Infrastructure: Repositories
  // ============================================

  async getBackupRepositories(): Promise<VeeamRepository[]> {
    try {
      // Use internal API route which proxies to /api/v1/backupInfrastructure/repositories
      const response = await this.request<{ data: VeeamRepository[] }>('/backupInfrastructure/repositories');
      return response.data;
    } catch (error) {
      console.error('Failed to get backup repositories:', error);
      throw error;
    }
  }

  async getBackupRepositoryStates(): Promise<VeeamRepositoryState[]> {
    try {
      const response = await this.request<{ data: VeeamRepositoryState[] }>('/backupInfrastructure/repositories/states');
      return response.data;
    } catch (error) {
      console.error('Failed to get backup repository states:', error);
      throw error;
    }
  }

  async getEnrichedBackupRepositories(): Promise<VeeamRepositoryEnriched[]> {
    try {
      const [repos, states] = await Promise.all([
        this.getBackupRepositories(),
        this.getBackupRepositoryStates()
      ]);

      const repoMap = new Map(repos.map(r => [r.id, r]));

      return states.map(state => {
        const repo = repoMap.get(state.id);

        // Extract config details
        let taskLimitEnabled = false;
        let maxTaskCount = 0;
        let immutabilityEnabled = false;
        let immutabilityDays = 0;
        let perVmBackup = false;

        if (repo) {
          // Task limits are usually in repository object
          if (repo.repository) {
            taskLimitEnabled = repo.repository.taskLimitEnabled ?? false;
            maxTaskCount = repo.repository.maxTaskCount ?? 0;
            if (repo.repository.advancedSettings) {
              perVmBackup = repo.repository.advancedSettings.perVmBackup ?? false;
            }
          }

          // Immutability in bucket for object storage
          if (repo.bucket?.immutability) {
            immutabilityEnabled = repo.bucket.immutability.isEnabled;
            immutabilityDays = repo.bucket.immutability.daysCount;
          } else if (repo.type === 'LinuxHardened' && repo.repository) {
            // Hardened repository immutability often corresponds to 'makeRecentBackupsImmutableDays' 
            // but the user JSON shows it at the top level of repository object for LinuxHardened?
            // Wait, checking user JSON: 
            // "repository": { "makeRecentBackupsImmutableDays": 7, ... }
            // I need to update my VeeamRepository type to include this field if it's there.
            // Let's add dynamic access or update type.
            const anyRepo = repo.repository as unknown as { makeRecentBackupsImmutableDays?: number };
            if (anyRepo.makeRecentBackupsImmutableDays) {
              immutabilityEnabled = true;
              immutabilityDays = anyRepo.makeRecentBackupsImmutableDays;
            }
          }
        }

        return {
          ...state,
          taskLimitEnabled,
          maxTaskCount,
          immutabilityEnabled,
          immutabilityDays,
          perVmBackup
        };
      });

    } catch (error) {
      console.error('Failed to get enriched backup repositories:', error);
      throw error;
    }
  }

  async rescanBackupRepository(ids: string[]): Promise<void> {
    try {
      return await this.request('/backupInfrastructure/repositories/rescan', {
        method: 'POST',
        body: JSON.stringify({ repositoryIds: ids })
      });
    } catch (error) {
      console.error('Failed to rescan backup repository:', error);
      throw error;
    }
  }

  async deleteBackupRepository(id: string): Promise<void> {
    try {
      return await this.request(`/backupInfrastructure/repositories/${id}`, {
        method: 'DELETE'
      });
    } catch (error) {
      console.error('Failed to delete backup repository:', error);
      throw error;
    }
  }


  // ============================================
  // Identity Management
  // ============================================

  async getUsers(options?: { skip?: number; limit?: number }): Promise<VeeamUser[]> {
    try {
      const params = new URLSearchParams();
      if (options?.limit) params.append('limit', options.limit.toString());
      if (options?.skip) params.append('skip', options.skip.toString());

      const queryString = params.toString();
      const endpoint = queryString ? `/security/users?${queryString}` : '/security/users';

      const response = await this.request<UsersResult>(endpoint);
      return response.data;
    } catch (error) {
      console.error('Error fetching users:', error);
      throw error;
    }
  }

  async deleteUser(id: string): Promise<void> {
    try {
      await this.request(`/security/users/${id}`, { method: 'DELETE' });
    } catch (error) {
      console.error(`Error deleting user ${id}:`, error);
      throw error;
    }
  }

  async updateUserRoles(id: string, roles: VeeamRole[]): Promise<void> {
    try {
      await this.request(`/security/users/${id}/roles`, {
        method: 'PUT',
        body: JSON.stringify({ roles })
      });
    } catch (error) {
      console.error(`Error updating roles for user ${id}:`, error);
      throw error;
    }
  }

  async resetMFA(id: string): Promise<void> {
    try {
      await this.request(`/security/users/${id}/resetMFA`, { method: 'POST' });
    } catch (error) {
      console.error(`Error resetting MFA for user ${id}:`, error);
      throw error;
    }
  }

  async changeServiceAccountMode(id: string, isServiceAccountEnable: boolean): Promise<void> {
    try {
      await this.request(`/security/users/${id}/changeServiceAccountMode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isServiceAccountEnable })
      });
    } catch (error) {
      console.error(`Error changing service account mode for user ${id}:`, error);
      throw error;
    }
  }

  async getRoles(): Promise<VeeamRole[]> {
    try {
      const response = await this.request<RolesResult>('/security/roles?limit=500');
      return response.data;
    } catch (error) {
      console.error('Error fetching roles:', error);
      throw error;
    }
  }

  async getRolePermissions(roleId: string): Promise<string[]> {
    try {
      const response = await this.request<RolePermissionsResult>(`/security/roles/${roleId}/permissions`);
      return response.permissions;
    } catch (error) {
      console.error(`Error fetching permissions for role ${roleId}:`, error);
      throw error;
    }
  }

  async getSecuritySettings(): Promise<SecuritySettings> {
    try {
      return await this.request<SecuritySettings>('/security/settings');
    } catch (error) {
      console.error('Error fetching security settings:', error);
      throw error;
    }
  }

  async updateSecuritySettings(settings: SecuritySettings): Promise<void> {
    try {
      await this.request('/security/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings)
      });
    } catch (error) {
      console.error('Error updating security settings:', error);
      throw error;
    }
  }
}

export const veeamApi = new VeeamApiClient();
