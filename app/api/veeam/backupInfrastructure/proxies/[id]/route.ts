// Open Backup UI v1.4.0
import { fetchVbrCompatible } from '../../../../../../lib/vbr/compatible-fetch'
import { NextRequest, NextResponse } from 'next/server';

import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

async function proxy(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
        const fullUrl = `${baseUrl}/api/v1/backupInfrastructure/proxies/${id}`;

        const options: RequestInit = {
            method: request.method,
            headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'x-api-version': '1.3-rev1',
            },
        };

        if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'DELETE') {
            const text = await request.text();
            if (text) {
                options.body = text;
            }
        }

        const response = await fetchVbrCompatible(fullUrl, options);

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
        console.error('[PROXY ID PROXY] Internal Error:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Internal Server Error' },
            { status: 500 }
        );
    }
}

export { proxy as GET, proxy as PUT, proxy as DELETE };
