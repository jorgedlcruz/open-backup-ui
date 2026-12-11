// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { setChunkedCookie, deleteChunkedCookie } from "@/lib/utils/cookie-manager"
import { CATALOG_BUSY, configStore, SINGLE_VBR_CONFLICT, vbrOrigin, type VBRSource } from "@/lib/server/config-store"
import { tokenManager } from "@/lib/server/token-manager"
import { isSecureApplicationRequest } from '@/lib/server/request-origin'

import { authenticateSource, SourceError } from '@/lib/server/data-sources'
import { endpoint, vbrApplicationCredentials } from '@/lib/data-sources/model'

// Platform-specific auth configurations
const platformConfigs = {
    vbr: {
        authPath: "/api/oauth2/token",
        grantType: "password",
        tokenCookie: "veeam_vbr_token"
    },
    vb365: {
        authPath: "/v7/Token",
        grantType: "password",
        tokenCookie: "veeam_vb365_token"
    },
    vro: {
        authPath: "/api/oauth2/token",
        grantType: "password",
        tokenCookie: "veeam_vro_token"
    },
    "veeam-one": {
        authPath: "/api/token",
        grantType: "password",
        tokenCookie: "veeam_one_token"
    },
    one: {
        authPath: "/api/token",
        grantType: "password",
        tokenCookie: "veeam_one_token"
    },
    kasten: {
        authPath: "/api/v1/auth",
        grantType: "password",
        tokenCookie: "kasten_token"
    }
}

type Platform = keyof typeof platformConfigs

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ platform: string }> }
) {
    try {
        const { platform } = await params

        if (!platformConfigs[platform as Platform]) {
            return NextResponse.json(
                { error: "Unknown platform" },
                { status: 400 }
            )
        }

        const config = platformConfigs[platform as Platform]
        const body = await request.json()
        const { url, ...grantInput } = body
        const { username, password, sourceId } = grantInput
        let application: { clientId: string; clientSecret: string } | undefined
        if (body.method === 'application' || 'clientId' in body || 'clientSecret' in body) {
            if (platform !== 'vbr' || sourceId || typeof url !== 'string' || !url)
                return NextResponse.json({error:'Application credentials require a VBR endpoint.'},{status:400})
            const parsed = vbrApplicationCredentials.safeParse(grantInput)
            if (!parsed.success)
                return NextResponse.json({error:'Enter the VBR client ID and client secret.'},{status:400})
            application = parsed.data
        }

        if (!application && !sourceId && (!url || !username || !password)) {
            return NextResponse.json(
                { error: "Missing required fields: url, username, password" },
                { status: 400 }
            )
        }

        // Populate credentials from store if sourceId provided (for all platforms)
        let resolvedUrl = url
        let resolvedUsername = username
        let resolvedPassword = password

        if (sourceId && !resolvedPassword) {
            const source = configStore.getById(sourceId)
            if (source) {
                resolvedUsername = source.username
                resolvedPassword = source.password
                resolvedUrl = `${source.protocol}://${source.host}:${source.port}`
            }
        }

        const cookieStore = await cookies()

        // === ZERO: Server-Side Logic for Stored Credentials (VBR/VB365) ===
        if (sourceId && (platform === "vbr" || platform === "vb365")) {
            const selected = configStore.getById(sourceId)
            if (!selected || selected.platform !== platform) {
                return NextResponse.json({ error: 'This data source no longer exists. Refresh the list.' }, { status: 404 })
            }
            const token = await tokenManager.authenticate(sourceId)

            if (token) {
                // Success: Set Source ID Cookie
                const cookieName = platform === "vb365" ? 'veeam_vb365_source_id' : 'veeam_source_id'
                const urlCookieName = platform === "vb365" ? 'veeam_vb365_token_url' : 'veeam_vbr_token_url'
                const source = configStore.getById(sourceId)

                if (source) {
                    cookieStore.set(cookieName, sourceId, {
                        secure: isSecureApplicationRequest(request),
                        httpOnly: true,
                        path: '/',
                        maxAge: 60 * 60 * 24 * 7,
                        sameSite: 'lax'
                    });

                    if (platform === 'vbr') await deleteChunkedCookie(cookieStore, config.tokenCookie)
                    // Set URL cookie for client reference
                    const sourceUrl = `${source.protocol}://${source.host}:${source.port}`
                    cookieStore.set(urlCookieName, sourceUrl, {
                        secure: isSecureApplicationRequest(request),
                        path: '/',
                        maxAge: 60 * 60 * 24 * 7
                    });

                    console.log(`[Auth] Authenticated via stored creds: ${sourceId}`);
                    return NextResponse.json({ success: true, sourceId });
                }
            }

            // Fallthrough if auth fails (client might try manual login)
            return NextResponse.json(
                { error: "Authentication failed with stored credentials." },
                { status: 401 }
            )
        }

        // === ONE: Server-Side Logic for VBR ===
        if (platform === "vbr") {
            // The connection form supplies the REST port; older callers may omit it.
            const address = String(url).trim().replace(/\/$/, '')
            const authority = address.replace(/^https?:\/\//i, '')
            let target: ReturnType<typeof endpoint>
            try {
                const origin = 'https://' + authority
                target = endpoint(/:\d+$/.test(authority) ? origin : origin + ':9419')
            } catch { return NextResponse.json({error:'Enter a valid server URL.'},{status:400}) }
            const configured = configStore.getVbr()
            if (configured && vbrOrigin(configured) !== target.url)
                return NextResponse.json({error:SINGLE_VBR_CONFLICT},{status:409})
            if (configured?.id === 'env-vbr')
                return NextResponse.json({error:'Environment credentials must be updated on the server.'},{status:409})
            const sourceId = configured?.id ?? `vbr-${target.host}-${target.port}`
            const source: VBRSource = {
                ...configured, id:sourceId, host:target.host, port:target.port, protocol:target.protocol,
                platform:'vbr', authMethod:application ? 'application' : 'password',
                username:application?.clientId ?? username, password:application?.clientSecret ?? password,
            }
            // A failed login leaves the original credentials intact. Another
            // request cannot claim the single slot while this one signs in.
            const login = await configStore.save(source, () => {
                const current = configStore.getVbr()
                if (current && vbrOrigin(current) !== target.url) throw new Error(SINGLE_VBR_CONFLICT)
                return authenticateSource(source, request)
            })
            if (!login) throw new Error('The source did not return an authentication token.')
            if (!tokenManager.remember(sourceId, login.token, login.expiresIn, source))
                return NextResponse.json({error:'The VBR credentials changed. Reconnect this source.'},{status:409})

            // Success: Set Source ID Cookie
            cookieStore.set('veeam_source_id', sourceId, {
                secure: isSecureApplicationRequest(request),
                httpOnly: true,
                path: '/',
                maxAge: 60 * 60 * 24 * 7,
                sameSite: 'lax'
            });

            // Set URL cookie for client reference
            cookieStore.set('veeam_vbr_token_url', target.url, {
                secure: isSecureApplicationRequest(request),
                path: '/',
                maxAge: 60 * 60 * 24 * 7
            });

            // Clean up legacy token cookies
            await deleteChunkedCookie(cookieStore, config.tokenCookie);

            console.log(`[Auth] Authenticated VBR source: ${sourceId}`);
            return NextResponse.json({ success: true, sourceId });
        }

        // === VB365: Server-Side Logic (same pattern as VBR) ===
        if (platform === "vb365") {
            // Parse host from URL
            let host = url.replace(/https?:\/\//, '').replace(/\/$/, '');
            let port = 4443;
            if (host.includes(':')) {
                const parts = host.split(':');
                host = parts[0];
                port = parseInt(parts[1], 10);
            }

            const sourceId = `vb365-${host}-${port}`;

            const source: VBRSource = {
                id: sourceId,
                host,
                port,
                username,
                password,
                protocol: 'https',
                platform: 'vb365'
            };

            // Save Credentials
            await configStore.save(source);

            // Attempt Login via Token Manager
            const token = await tokenManager.authenticate(sourceId);

            if (!token) {
                await configStore.delete(sourceId);
                return NextResponse.json(
                    { error: "Authentication failed. Check your VB365 credentials." },
                    { status: 401 }
                )
            }

            // Success: Set Source ID Cookie
            cookieStore.set('veeam_vb365_source_id', sourceId, {
                secure: isSecureApplicationRequest(request),
                httpOnly: true,
                path: '/',
                maxAge: 60 * 60 * 24 * 7,
                sameSite: 'lax'
            });

            // Set URL cookie for client reference
            cookieStore.set('veeam_vb365_token_url', `https://${host}:${port}`, {
                secure: isSecureApplicationRequest(request),
                path: '/',
                maxAge: 60 * 60 * 24 * 7
            });

            // Clean up legacy token cookies
            await deleteChunkedCookie(cookieStore, config.tokenCookie);

            console.log(`[Auth] Authenticated VB365 source: ${sourceId}`);
            return NextResponse.json({ success: true, sourceId });
        }

        // === LEGACY: Client-Side Logic for other platforms (VRO, ONE, etc) ===
        // Normalize URL
        const baseUrl = resolvedUrl ? resolvedUrl.replace(/\/+$/, "") : ""

        // Use legacy direct fetch
        let authResponse;
        if (platform === "vb365" || platform === "veeam-one" || platform === "one" || platform === "vro") {
            const formData = new URLSearchParams()
            formData.append("grant_type", config.grantType)
            formData.append("username", resolvedUsername)
            formData.append("password", resolvedPassword)
            authResponse = await fetch(`${baseUrl}${config.authPath}`, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: formData.toString()
            })
        } else {
            // Default JSON
            authResponse = await fetch(`${baseUrl}${config.authPath}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: resolvedUsername, password: resolvedPassword })
            })
        }

        if (!authResponse.ok) {
            throw new Error(`Authentication failed for ${platform}`)
        }

        const tokenData = await authResponse.json()
        const token = tokenData.access_token || tokenData.token || tokenData.accessToken

        if (!token) throw new Error("No token received")

        // === Save Source to Config Store (for legacy platforms like veeam-one, vro, kasten) ===
        // Parse host and port from URL for storage
        let parsedHost = resolvedUrl.replace(/https?:\/\//, '').replace(/\/$/, '');
        let parsedPort = 443; // Default HTTPS port
        if (parsedHost.includes(':')) {
            const parts = parsedHost.split(':');
            parsedHost = parts[0];
            parsedPort = parseInt(parts[1], 10);
        }

        // Map platform to correct internal name
        const platformMap: Record<string, 'vbr' | 'vb365' | 'vro' | 'one'> = {
            'veeam-one': 'one',
            'vro': 'vro'
        };
        const storedPlatform = platformMap[platform] || platform as 'vbr' | 'vb365' | 'vro' | 'one';

        const legacySourceId = `${storedPlatform}-${parsedHost}-${parsedPort}`;

        const legacySource: VBRSource = {
            id: legacySourceId,
            host: parsedHost,
            port: parsedPort,
            username: resolvedUsername,
            password: resolvedPassword,
            protocol: 'https',
            platform: storedPlatform
        };

        // Save Credentials for future Auto Connect
        await configStore.save(legacySource);

        // Set source ID cookie for session tracking
        const sourceIdCookieName = platform === 'veeam-one' ? 'veeam_one_source_id' : `veeam_${platform}_source_id`;
        cookieStore.set(sourceIdCookieName, legacySourceId, {
            httpOnly: true,
            secure: isSecureApplicationRequest(request),
            sameSite: 'lax',
            maxAge: 60 * 60 * 24 * 7, // 7 days
            path: '/'
        });

        await setChunkedCookie(cookieStore, config.tokenCookie, token, {
            httpOnly: true,
            secure: isSecureApplicationRequest(request),
            sameSite: "lax",
            maxAge: 60 * 60 * 8, // 8 hours
            path: "/"
        })

        cookieStore.set(`${config.tokenCookie}_url`, baseUrl, {
            httpOnly: true,
            secure: isSecureApplicationRequest(request),
            sameSite: "lax",
            maxAge: 60 * 60 * 24 * 30, // 30 days
            path: "/"
        })

        return NextResponse.json({ success: true, sourceId: legacySourceId })

    } catch (error) {
        if (error instanceof SourceError)
            return NextResponse.json({ error: error.message }, { status: error.status })
        if (error instanceof Error && (error.message === SINGLE_VBR_CONFLICT || error.message === CATALOG_BUSY))
            return NextResponse.json({ error: error.message }, { status: 409 })
        console.error("Auth error:", error)
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Authentication failed" },
            { status: 500 }
        )
    }
}

// Check session validity
export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ platform: string }> }
) {
    try {
        const { platform } = await params
        const config = platformConfigs[platform as Platform]
        if (!config) return NextResponse.json({ authenticated: false })

        const cookieStore = await cookies()

        if (platform === 'vbr') {
            const sourceId = cookieStore.get('veeam_source_id')?.value;
            if (sourceId) {
                const source = configStore.getVbr()
                return NextResponse.json(source?.id === sourceId
                    ? { authenticated: true, url: vbrOrigin(source) }
                    : { authenticated: false })
            }
        }

        const token = cookieStore.get(config.tokenCookie)?.value
        const url = cookieStore.get(`${config.tokenCookie}_url`)?.value

        if (platform === 'vbr' && token && url) {
            const active = configStore.getVbr()
            if (active && (active.authMethod === 'application' || new URL(url).origin !== vbrOrigin(active))) return NextResponse.json({authenticated:false})
        }
        if (!token || !url) {
            return NextResponse.json({ authenticated: false })
        }

        return NextResponse.json({ authenticated: true, url })
    } catch (error) {
        console.error("Session check error:", error)
        return NextResponse.json({ authenticated: false })
    }
}

// Logout / clear session
export async function DELETE(
    _request: NextRequest,
    { params }: { params: Promise<{ platform: string }> }
) {
    try {
        const { platform } = await params
        const config = platformConfigs[platform as Platform]
        const cookieStore = await cookies()

        // Determine the source ID cookie name based on platform
        let sourceIdCookieName: string
        let urlCookieName: string

        switch (platform) {
            case 'vbr':
                sourceIdCookieName = 'veeam_source_id'
                urlCookieName = 'veeam_vbr_token_url'
                break
            case 'vb365':
                sourceIdCookieName = 'veeam_vb365_source_id'
                urlCookieName = 'veeam_vb365_token_url'
                break
            case 'veeam-one':
            case 'one':
                sourceIdCookieName = 'veeam_one_source_id'
                urlCookieName = 'veeam_one_token_url'
                break
            case 'vro':
                sourceIdCookieName = 'veeam_vro_source_id'
                urlCookieName = 'veeam_vro_token_url'
                break
            default:
                sourceIdCookieName = `veeam_${platform}_source_id`
                urlCookieName = `veeam_${platform}_token_url`
        }

        // Remove from server config store
        const sourceId = cookieStore.get(sourceIdCookieName)?.value
        if (sourceId && (platform !== 'vbr' || configStore.getById(sourceId)?.platform === 'vbr')) {
            await configStore.delete(sourceId)
        }

        // Also try to find and delete by platform type from configStore
        const allSources = configStore.getAll()
        const platformName = platform === 'veeam-one' ? 'one' : platform
        const matchingSource = allSources.find(s => s.platform === platformName)
        if (matchingSource && !(platform === 'vbr' && sourceId)) {
            await configStore.delete(matchingSource.id)
        }

        // Clear cookies
        cookieStore.delete(sourceIdCookieName)
        cookieStore.delete(urlCookieName)
        await deleteChunkedCookie(cookieStore, config.tokenCookie)
        cookieStore.delete(`${config.tokenCookie}_url`)

        return NextResponse.json({ success: true })
    } catch (error) {
        console.error("Logout error:", error)
        return NextResponse.json(
            { error: "Logout failed" },
            { status: 500 }
        )
    }
}
