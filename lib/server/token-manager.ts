// Open Backup UI v1.6.0
import { configStore, type VBRSource } from './config-store';
import { readCacheScope } from './read-cache-scope';
import { vbrLoginRevision } from '../vbr/version-response';
import { applicationGrant } from './application-grant';

interface TokenCache {
    principal: string;
    accessToken: string;
    refreshToken?: string;
    expiresAt: number; // Unix timestamp
    authenticatedAt?: number;
    expiryReported?: boolean;
}

// Next can load the connect route and the server-rendered page as independent
// production bundles. They share one server-process session registry.
type Registry = { tokens:Map<string,TokenCache>; pending:Map<string,Promise<string|null>>; logins:Map<string,symbol> };
const runtime = globalThis as typeof globalThis & {openBackupUiTokenRegistry?:Registry};
const {tokens:tokenCache,pending:authPromises,logins} = runtime.openBackupUiTokenRegistry ??= {
    tokens:new Map(), pending:new Map(), logins:new Map(),
};

function principal(source:VBRSource) {
    return readCacheScope(JSON.stringify([source.platform,source.protocol,source.host,source.port]),'',source);
}

// Platform-specific auth configurations
const authConfigs = {
    vbr: {
        authPath: '/api/oauth2/token',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/json',
            'x-api-version': vbrLoginRevision
        }
    },
    vbazure: {
        authPath: '/api/oauth2/token',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/json'
        }
    },
    vb365: {
        authPath: '/v7/Token',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/json'
        }
    }
};

export const tokenManager = {
    // Server-only access; callers must never serialize the token.
    peek(sourceId: string) {
        const cached = tokenCache.get(sourceId);
        const source = cached && configStore.getById(sourceId);
        if (cached && (!source || principal(source) !== cached.principal)) {
            tokenCache.delete(sourceId);
            return null;
        }
        return cached || null;
    },
    forget(sourceId: string) {
        tokenCache.delete(sourceId);
        authPromises.delete(sourceId);
        logins.delete(sourceId);
    },
    remember(sourceId: string, accessToken: string, expiresIn: number | null, expectedSource?:VBRSource) {
        const source = configStore.getById(sourceId);
        if (!source || (expectedSource && principal(source) !== principal(expectedSource))) return false;
        authPromises.delete(sourceId);
        logins.delete(sourceId);
        tokenCache.set(sourceId, {principal:principal(source), accessToken, expiresAt:Date.now()/1000 + (expiresIn !== null && Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 300), authenticatedAt:Date.now()/1000, expiryReported:expiresIn !== null});
        return true;
    },
    /**
     * Retrieves a valid access token for the given source ID.
     * If cached token is missing or expired, it attempts to log in again.
     */
    async getToken(sourceId: string): Promise<string | null> {
        // 1. Check cache
        const cached = this.peek(sourceId);
        const now = Date.now() / 1000;

        if (cached && cached.expiresAt > now + 60) {
            // Token is valid (buffer of 60s)
            return cached.accessToken;
        }

        // 2. Check overlap (In-flight request)
        if (authPromises.has(sourceId)) {
            console.log(`[TokenManager] Reusing in-flight auth request for ${sourceId}`);
            return authPromises.get(sourceId)!;
        }

        // 3. Refresh / Re-login
        console.log(`[TokenManager] Token for ${sourceId} missing or expired. Authenticating...`);

        // Create a new promise and store it
        const promise = this.authenticate(sourceId).finally(() => {
            // Remove from promises map when done (success or fail)
            if (authPromises.get(sourceId) === promise) authPromises.delete(sourceId);
        });

        authPromises.set(sourceId, promise);
        return promise;
    },

    /**
     * Forces a new authentication (useful if 401 is received despite cached token)
     */
    async refreshToken(sourceId: string): Promise<string | null> {
        console.log(`[TokenManager] Forcing refresh for ${sourceId}`);
        tokenCache.delete(sourceId); // Clear cache

        if (authPromises.has(sourceId)) {
            return authPromises.get(sourceId)!;
        }

        const promise = this.authenticate(sourceId).finally(() => {
            if (authPromises.get(sourceId) === promise) authPromises.delete(sourceId);
        });

        authPromises.set(sourceId, promise);
        return promise;
    },

    /**
     * Internal method to perform login against a managed API.
     */
    async authenticate(sourceId: string): Promise<string | null> {
        const source = configStore.getById(sourceId);
        if (!source || !source.password) {
            console.error(`[TokenManager] Source ${sourceId} not found or missing credentials.`);
            return null;
        }

        const platform = source.platform || 'vbr';
        const config = authConfigs[platform as keyof typeof authConfigs];

        if (!config) {
            console.error(`[TokenManager] Unsupported platform: ${platform}`);
            return null;
        }

        const baseUrl = `${source.protocol}://${source.host}:${source.port}`;
        const loginUrl = `${baseUrl}${config.authPath}`;
        const login = Symbol();
        logins.set(sourceId,login);
        try {
            if (platform === 'vbazure' && source.protocol !== 'https') return null;

            // Standard OAuth2 Password Grant
            const body = new URLSearchParams();
            body.append('grant_type', 'password');
            body.append('username', source.username);
            body.append('password', source.password);

            const application = platform === 'vbr' && source.authMethod === 'application';
            if (application && source.protocol !== 'https') return null;
            const response = await fetch(loginUrl, {
                method: 'POST',
                ...(application ? applicationGrant(source.username, source.password) : { headers: config.headers, body }),
                signal: AbortSignal.timeout(15000),
                redirect: 'error',
                cache: 'no-store'
            });

            if (!response.ok) {
                console.error(`[TokenManager] Login failed: HTTP ${response.status}`);
                return null;
            }

            const data = await response.json();
            const accessToken = data.access_token;
            const expiresIn = data.expires_in; // seconds

            if (!accessToken) {
                console.error('[TokenManager] No access token in response');
                return null;
            }

            const current = configStore.getById(sourceId);
            if (logins.get(sourceId) !== login || !current || principal(current) !== principal(source)) return null;
            tokenCache.set(sourceId, {
                principal:principal(source),
                accessToken,
                refreshToken: data.refresh_token,
                expiresAt: (Date.now() / 1000) + (expiresIn || 3600),
                authenticatedAt: Date.now() / 1000,
                expiryReported: typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0
            });

            console.log(`[TokenManager] Successfully authenticated ${sourceId}`);
            return accessToken;

        } catch (error) {
            console.error('[TokenManager] Auth error:', error);
            return null;
        } finally {
            if (logins.get(sourceId) === login) logins.delete(sourceId);
        }
    }
};
