// Open Backup UI v1.4.0
import { fetchVbrCompatible } from '../../../../lib/vbr/compatible-fetch'
import { NextRequest, NextResponse } from 'next/server';
import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';
import { vbrLoginRevision } from '@/lib/vbr/version-response';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
    try {
        const { baseUrl, token, refresh } = await vbrProxyConnection(request, { useSavedToken: true });
        if (!baseUrl) {
            return NextResponse.json(
                { error: 'Server configuration error: No configured Data Source' },
                { status: 500 }
            );
        }

        if (!token) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const fullUrl = `${baseUrl}/api/v1/serverInfo`;
        let response = await fetchVbrCompatible(fullUrl, {
            cache: 'no-store',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/json',
                'x-api-version': vbrLoginRevision,
            }
        });

        // Auto-refresh mechanism
        if (response.status === 401 && refresh) {
            console.log('[ServerInfo] 401 received, refreshing token...');
            const newToken = await refresh();
            if (newToken) {
                response = await fetchVbrCompatible(fullUrl, {
                    cache: 'no-store',
                    headers: {
                        'Authorization': `Bearer ${newToken}`,
                        'Accept': 'application/json',
                        'x-api-version': vbrLoginRevision,
                    }
                });
            }
        }

        if (!response.ok) {
            if (response.status === 401) {
                return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
            }
            throw new Error(`Failed to fetch server info: ${response.status}`);
        }

        const data = await response.json();
        return NextResponse.json(data);

    } catch (error) {
        console.error('Error fetching server info:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to fetch server info' },
            { status: 500 }
        );
    }
}
