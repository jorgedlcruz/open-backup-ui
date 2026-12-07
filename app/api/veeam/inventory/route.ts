// Open Backup UI v1.4.0
import { fetchVbrCompatible } from '../../../../lib/vbr/compatible-fetch'
import { NextRequest, NextResponse } from 'next/server';
import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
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
                { error: 'Authorization required' },
                { status: 401 }
            );
        }

        const { searchParams } = new URL(request.url);
        const queryString = searchParams.toString();
        const endpoint = queryString ? `/api/v1/inventory?${queryString}` : '/api/v1/inventory';
        const fullUrl = `${baseUrl}${endpoint}`;

        const bodyText = await request.text();

        let response = await fetchVbrCompatible(fullUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'x-api-version': '1.3-rev1',
            },
            body: bodyText || '{}'
        });

        if (response.status === 401 && refresh) {
            console.log('401 received, refreshing token...');
            const newToken = await refresh();
            if (newToken) {
                response = await fetchVbrCompatible(fullUrl, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${newToken}`,
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'x-api-version': '1.3-rev1',
                    },
                    body: bodyText || '{}'
                });
            }
        }

        if (!response.ok) {
            const errorText = await response.text();
            return NextResponse.json(
                { error: `Failed to fetch inventory: ${response.status} - ${errorText}` },
                { status: response.status }
            );
        }

        const data = await response.json();
        return NextResponse.json(data);

    } catch (error) {
        console.error('Error fetching inventory:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to fetch inventory' },
            { status: 500 }
        );
    }
}
