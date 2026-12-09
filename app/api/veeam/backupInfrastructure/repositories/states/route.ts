// Open Backup UI v1.5.0
import { fetchVbrCompatible } from '../../../../../../lib/vbr/compatible-fetch'
import { NextRequest, NextResponse } from 'next/server';
import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
    try {
        const { baseUrl, token, refresh } = await vbrProxyConnection(request, { useSavedToken: true });
        if (!baseUrl) {
            return NextResponse.json({ error: 'Server configuration error: No configured Data Source' }, { status: 500 });
        }

        if (!token) {
            return NextResponse.json({ error: 'Authorization required' }, { status: 401 });
        }

        const limit = 500;
        const url = `${baseUrl}/api/v1/backupInfrastructure/repositories/states?limit=${limit}`;

        let response = await fetchVbrCompatible(url, {
            headers: {
                'Authorization': `Bearer ${token}`,
                'x-api-version': '1.3-rev1',
                'Accept': 'application/json',
            },
        });

        // Auto-refresh mechanism
        if (response.status === 401 && refresh) {
            console.log('[RepoStates] 401 received, refreshing token...');
            const newToken = await refresh();
            if (newToken) {
                response = await fetchVbrCompatible(url, {
                    headers: {
                        'Authorization': `Bearer ${newToken}`,
                        'x-api-version': '1.3-rev1',
                        'Accept': 'application/json',
                    },
                });
            }
        }

        if (!response.ok) {
            if (response.status === 404) {
                return NextResponse.json({ data: [] });
            }
            return new NextResponse(response.statusText, { status: response.status });
        }

        const data = await response.json();
        return NextResponse.json(data);
    } catch (error) {
        console.error('Failed to fetch repository states:', error);
        return new NextResponse('Internal Server Error', { status: 500 });
    }
}
