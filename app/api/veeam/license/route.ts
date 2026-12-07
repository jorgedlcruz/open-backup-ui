// Open Backup UI v1.4.0
import { fetchVbrCompatible } from '../../../../lib/vbr/compatible-fetch'
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';
import { configStore } from '@/lib/server/config-store';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
    try {
        const cookieStore = await cookies();
        const sourceId = cookieStore.get('veeam_source_id')?.value ??
            configStore.getAll().find(source => source.platform === 'vbr' && source.authMethod !== 'application')?.id;

        const { baseUrl, token, refresh } = await vbrProxyConnection(request, { sourceId, useSavedToken: true });
        if (!baseUrl) {
            return NextResponse.json(
                { error: 'Server configuration error: No configured Data Source' },
                { status: 500 }
            );
        }

        if (!token) {
            return NextResponse.json({ error: 'Authorization required' }, { status: 401 });
        }

        let response = await fetchVbrCompatible(`${baseUrl}/api/v1/license`, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${token}`,
                'x-api-version': '1.3-rev1',
                'Accept': 'application/json'
            },
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            agent: new (require('https').Agent)({ rejectUnauthorized: false })
        } as RequestInit);

        // Auto-refresh mechanism
        if (response.status === 401 && refresh) {
            console.log('[License] 401 received, refreshing token...');
            const newToken = await refresh();
            if (newToken) {
                response = await fetchVbrCompatible(`${baseUrl}/api/v1/license`, {
                    method: 'GET',
                    headers: {
                        'Authorization': `Bearer ${newToken}`,
                        'x-api-version': '1.3-rev1',
                        'Accept': 'application/json'
                    },
                    // eslint-disable-next-line @typescript-eslint/no-require-imports
                    agent: new (require('https').Agent)({ rejectUnauthorized: false })
                } as RequestInit);
            }
        }

        if (!response.ok) {
            if (response.status === 401) {
                return NextResponse.json({ error: 'Token expired' }, { status: 401 });
            }
            const text = await response.text();
            return NextResponse.json({ error: text }, { status: response.status });
        }

        const data = await response.json();
        return NextResponse.json(data);
    } catch (error) {
        console.error('Proxy Error:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
