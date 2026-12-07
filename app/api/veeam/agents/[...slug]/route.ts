// Open Backup UI v1.4.0
import { fetchVbrCompatible } from '../../../../../lib/vbr/compatible-fetch'
import { NextRequest, NextResponse } from 'next/server';
import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

async function proxy(request: NextRequest, { params }: { params: Promise<{ slug: string[] }> }) {
    try {
        const { slug } = await params;

        const { baseUrl, token, refresh } = await vbrProxyConnection(request, { useSavedToken: true });
        if (!baseUrl) {
            return NextResponse.json(
                { error: 'Server configuration error: No configured Data Source' },
                { status: 500 }
            );
        }

        if (!token) {
            return NextResponse.json({ error: 'Authorization required' }, { status: 401 });
        }

        const path = slug.join('/');
        const { searchParams } = new URL(request.url);
        const queryString = searchParams.toString();
        // Construct target URL: VEEAM_API_URL + /api/v1/agents/ + path
        const endpoint = queryString ? `/api/v1/agents/${path}?${queryString}` : `/api/v1/agents/${path}`;
        const fullUrl = `${baseUrl}${endpoint}`;

        console.log(`[AGENTS PROXY] ${request.method} ${fullUrl}`);

        const options: RequestInit = {
            method: request.method,
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'x-api-version': '1.3-rev1',
            },
        };

        if (request.method !== 'GET' && request.method !== 'HEAD') {
            const text = await request.text();
            if (text) {
                options.body = text;
            }
        }

        let response = await fetchVbrCompatible(fullUrl, options);

        // Auto-refresh mechanism
        if (response.status === 401 && refresh) {
            console.log(`[AgentsProxy] 401 received for ${path}, refreshing token...`);
            const newToken = await refresh();
            if (newToken) {
                options.headers = {
                    ...options.headers,
                    'Authorization': `Bearer ${newToken}`
                };
                response = await fetchVbrCompatible(fullUrl, options);
            }
        }

        if (response.status === 204) {
            return new NextResponse(null, { status: 204 });
        }

        const responseText = await response.text();
        let data;
        try {
            data = responseText ? JSON.parse(responseText) : {};
        } catch {
            data = { error: responseText };
        }

        if (!response.ok) {
            console.error(`[AGENTS PROXY] Error ${response.status}:`, data);
            return NextResponse.json(data, { status: response.status });
        }

        return NextResponse.json(data);

    } catch (error) {
        console.error('[AGENTS PROXY] Internal Error:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Internal Server Error' },
            { status: 500 }
        );
    }
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as DELETE };
