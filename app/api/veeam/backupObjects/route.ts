// Open Backup UI v1.5.0
import { fetchVbrCompatible } from '../../../../lib/vbr/compatible-fetch'
import { NextRequest, NextResponse } from 'next/server';
import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

export const dynamic = 'force-dynamic';

async function proxy(request: NextRequest) {
    try {
        const { baseUrl, token, refresh } = await vbrProxyConnection(request, { useSavedToken: true });
        if (!baseUrl) {
            return NextResponse.json(
                { error: 'Server configuration error: No configured Data Source' },
                { status: 500 }
            );
        }

        if (!token) {
            return NextResponse.json(
                { error: 'Authentication required. Please add a Data Source.' },
                { status: 401 }
            );
        }

        const { searchParams } = new URL(request.url);
        const queryString = searchParams.toString();
        const endpoint = queryString ? `/api/v1/backupObjects?${queryString}` : `/api/v1/backupObjects`;
        const fullUrl = `${baseUrl}${endpoint}`;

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

        if (response.status === 401 && refresh) {
            console.log('[BackupObjects] 401 received, refreshing token...');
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
            return NextResponse.json(data, { status: response.status });
        }

        return NextResponse.json(data);

    } catch (error) {
        console.error('[BACKUP OBJECTS PROXY] Internal Error:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Internal Server Error' },
            { status: 500 }
        );
    }
}

export { proxy as GET, proxy as POST };
