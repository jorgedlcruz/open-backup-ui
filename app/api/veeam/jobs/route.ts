// Open Backup UI v1.5.0
import { fetchVbrCompatible } from '../../../../lib/vbr/compatible-fetch'
// API Route for Veeam Backup Jobs
// This route proxies requests to the Veeam API to avoid CORS issues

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
    const endpoint = queryString ? `/api/v1/jobs?${queryString}` : '/api/v1/jobs';
    const fullUrl = `${baseUrl}${endpoint}`;

    // Use native fetch with NODE_TLS_REJECT_UNAUTHORIZED=0 from env
    let response = await fetchVbrCompatible(fullUrl, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'x-api-version': '1.3-rev1',
      },
    });

    // Auto-refresh mechanism
    if (response.status === 401 && refresh) {
      console.log('[JOBS] 401 received, refreshing token...');
      const newToken = await refresh();
      if (newToken) {
        response = await fetchVbrCompatible(fullUrl, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${newToken}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'x-api-version': '1.3-rev1',
          },
        });
      }
    }

    if (!response.ok) {
      const errorText = await response.text();
      return NextResponse.json(
        { error: `Failed to fetch backup jobs: ${response.status} - ${errorText}` },
        { status: response.status }
      );
    }

    const data = await response.json();
    return NextResponse.json(data);

  } catch (error) {
    console.error('Error fetching backup jobs:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to fetch backup jobs' },
      { status: 500 }
    );
  }
}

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

    const body = await request.json();
    const apiVersion = request.headers.get('x-api-version') || '1.3-rev1';
    const fullUrl = `${baseUrl}/api/v1/jobs`;

    let response = await fetchVbrCompatible(fullUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'x-api-version': apiVersion,
      },
      body: JSON.stringify(body)
    });

    if (response.status === 401 && refresh) {
      console.log('[JOBS] 401 received on POST, refreshing token...');
      const newToken = await refresh();
      if (newToken) {
        response = await fetchVbrCompatible(fullUrl, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${newToken}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'x-api-version': apiVersion,
          },
          body: JSON.stringify(body)
        });
      }
    }

    if (!response.ok) {
      const errorText = await response.text();
      let errorData: unknown;
      try {
        errorData = JSON.parse(errorText);
      } catch {
        errorData = { message: errorText };
      }

      return NextResponse.json(
        { error: `Failed to create backup job`, details: errorData },
        { status: response.status }
      );
    }

    const data = await response.json();
    return NextResponse.json(data);

  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to create backup job' },
      { status: 500 }
    );
  }
}
