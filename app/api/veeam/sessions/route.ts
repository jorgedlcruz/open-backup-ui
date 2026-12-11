// Open Backup UI v1.5.0
import { fetchVbrCompatible, resolveForEndpoint } from '../../../../lib/vbr/compatible-fetch'
// API Route for Veeam Sessions
// This route proxies requests to the Veeam API for session data

import { NextRequest, NextResponse } from 'next/server';
import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';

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
      return NextResponse.json(
        { error: 'Authorization required' },
        { status: 401 }
      );
    }

    // Extract query parameters
    const { searchParams } = new URL(request.url);
    const queryString = searchParams.toString();
    const endpoint = queryString ? `/api/v1/sessions?${queryString}` : '/api/v1/sessions';
    const fullUrl = `${baseUrl}${endpoint}`;

    async function readSessions(accessToken: string) {
      const authorization = `Bearer ${accessToken}`;
      // Older session schemas omit plug-in runs. Sources with restricted serverInfo
      // access can still read their history with the existing compatibility path.
      const revision = await resolveForEndpoint(new URL(fullUrl), authorization, request.signal).catch(() => '1.3-rev1');
      return fetchVbrCompatible(fullUrl, {
        headers: { Authorization: authorization, Accept: 'application/json', 'x-api-version': revision },
        cache: 'no-store', signal: request.signal,
      });
    }
    let response = await readSessions(token);
    if (response.status === 401 && refresh) {
      const newToken = await refresh();
      if (newToken) {
        await response.body?.cancel();
        response = await readSessions(newToken);
      }
    }

    if (!response.ok) {
      const errorText = await response.text();
      return NextResponse.json(
        { error: `Failed to fetch sessions: ${response.status} - ${errorText}` },
        { status: response.status }
      );
    }

    const data = await response.json();
    return NextResponse.json(data);

  } catch (error) {
    console.error('Error fetching sessions:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to fetch sessions' },
      { status: 500 }
    );
  }
}
