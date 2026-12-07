// Open Backup UI v1.4.0
import { fetchVbrCompatible } from '../../../../../../lib/vbr/compatible-fetch'

import { NextRequest, NextResponse } from 'next/server';

import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id: backupId } = await params;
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

        const urlObj = new URL(request.url);
        const queryString = urlObj.searchParams.toString();
        const endpoint = queryString
            ? `/api/v1/backups/${backupId}/backupFiles?${queryString}`
            : `/api/v1/backups/${backupId}/backupFiles`;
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
            console.error(`[BACKUPFILES] Veeam error for ${backupId}:`, errorText);
            return NextResponse.json(
                { error: `Failed to fetch files: ${response.status} - ${errorText}` },
                { status: response.status }
            );
        }

        const data = await response.json();
        return NextResponse.json(data);

    } catch (error) {
        console.error('Error fetching backup files:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to fetch backup files' },
            { status: 500 }
        );
    }
}
