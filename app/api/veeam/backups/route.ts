// Open Backup UI v1.5.0
import { fetchVbrCompatible } from '../../../../lib/vbr/compatible-fetch'

import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

export async function GET(request: NextRequest) {
    try {
        const { baseUrl, authorization: authHeader } = await vbrProxyConnection(request);
        if (!baseUrl) {
            return NextResponse.json(
                { error: 'Server configuration error: Missing VEEAM_API_URL' },
                { status: 500 }
            );
        }

        if (!authHeader) {
            return NextResponse.json(
                { error: 'Authorization header required' },
                { status: 401 }
            );
        }

        const { searchParams } = new URL(request.url);
        const queryString = searchParams.toString();
        const endpoint = queryString ? `/api/v1/backups?${queryString}` : '/api/v1/backups';
        const fullUrl = `${baseUrl}${endpoint}`;

        const response = await fetchVbrCompatible(fullUrl, {
            method: 'GET',
            headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'x-api-version': '1.3-rev1',
            },
        });

        if (!response.ok) {
            const errorText = await response.text();
            console.error('[BACKUPS] Veeam error:', errorText);
            return NextResponse.json(
                { error: `Failed to fetch backups: ${response.status} - ${errorText}` },
                { status: response.status }
            );
        }

        const data = await response.json();
        return NextResponse.json(data);

    } catch (error) {
        console.error('Error fetching backups:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to fetch backups' },
            { status: 500 }
        );
    }
}
