// Open Backup UI v1.4.0
import { fetchVbrCompatible } from '../../../../../lib/vbr/compatible-fetch'
import { NextRequest, NextResponse } from 'next/server';

import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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

        const { id } = await params;
        const endpoint = `/api/v1/credentials/${id}`;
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
            return NextResponse.json(
                { error: `Failed to fetch credential: ${response.status} - ${errorText}` },
                { status: response.status }
            );
        }

        const data = await response.json();
        return NextResponse.json(data);

    } catch (error) {
        console.error('Error fetching credential:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to fetch credential' },
            { status: 500 }
        );
    }
}
