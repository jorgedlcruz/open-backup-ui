// Open Backup UI v1.4.0
import { fetchVbrCompatible } from '../../../../../lib/vbr/compatible-fetch'
// API Route for Individual Veeam Backup Job Operations
// This route proxies requests to the Veeam API for specific job operations

import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { vbrProxyConnection } from '@/lib/server/vbr-proxy-connection';
import { withVbrRead } from '@/lib/server/vbr-read';
import { validId } from '@/lib/investigation/model';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const cookieStore = await cookies();
    const sourceId = cookieStore.get('veeam_source_id')?.value;

    const { id } = await params;
    if (id !== 'states' && !validId(id)) {
      return NextResponse.json({error: 'Invalid job identifier.'}, {status:400});
    }
    const path = `/api/v1/jobs/${id}${id === 'states' ? request.nextUrl.search : ''}`;
    // Configured sources and the environment endpoint share the same revision as job creation.
    // Older browser-only connections can still use their original bearer session below.
    if (sourceId || (!cookieStore.get('veeam_vbr_token_url') && (process.env.VEEAM_API_URL || process.env.VBR_API_URL))) {
      return withVbrRead(request,async(read,_name,_browse,context)=>{
        const revision=await context.getRevision().catch(()=>undefined);
        return read(path,revision);
      });
    }

    const { baseUrl, token } = await vbrProxyConnection(request, { useSavedToken: true });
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

    const url = `${baseUrl}${path}`;
    const response = await fetchVbrCompatible(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'x-api-version': '1.3-rev1',
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      return NextResponse.json(
        { error: `Failed to fetch job: ${response.status} - ${errorText}` },
        { status: response.status }
      );
    }

    const data = await response.json();
    return NextResponse.json(data);

  } catch (error) {
    console.error('Error fetching job:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to fetch job' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;
    const body = await request.json();
    const { action, requestPayload } = body; // accept optional requestPayload

    if (!action || !['start', 'stop', 'retry', 'disable', 'enable'].includes(action)) {
      return NextResponse.json(
        { error: 'Invalid action. Must be start, stop, retry, disable, or enable' },
        { status: 400 }
      );
    }

    const url = `${baseUrl}/api/v1/jobs/${id}/${action}`;
    let response = await fetchVbrCompatible(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'x-api-version': '1.3-rev1',
      },
      // Pass the payload if it exists
      body: requestPayload ? JSON.stringify(requestPayload) : undefined
    });

    // Auto-refresh mechanism
    if (response.status === 401 && refresh) {
      console.log(`[JOB ${id} ACTION] 401 received, refreshing token...`);
      const newToken = await refresh();
      if (newToken) {
        response = await fetchVbrCompatible(url, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${newToken}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'x-api-version': '1.3-rev1',
          },
          body: requestPayload ? JSON.stringify(requestPayload) : undefined
        });
      }
    }

    if (!response.ok) {
      const errorText = await response.text();
      return NextResponse.json(
        { error: `Failed to ${action} job: ${response.status} - ${errorText}` },
        { status: response.status }
      );
    }

    return NextResponse.json({ success: true });

  } catch (error) {
    console.error('Error performing job action:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to perform job action' },
      { status: 500 }
    );
  }
}
