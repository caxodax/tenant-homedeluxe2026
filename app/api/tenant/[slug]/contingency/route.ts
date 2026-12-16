import { NextRequest, NextResponse } from 'next/server';
import { getCachedTenantHeartbeat, isTenantInContingency } from '@/lib/tenant';
import { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';

const CONTINGENCY_CACHE_HEADERS = {
  'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
  'CDN-Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const rl = await checkRateLimit(
      `pub-contingency:${slug.toLowerCase()}:${getTrustedClientIp(request.headers)}`,
      120,
      60_000
    );
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt);
    }
    const heartbeat = await getCachedTenantHeartbeat(slug);

    if (!heartbeat) {
      return NextResponse.json({ inContingency: false }, { headers: CONTINGENCY_CACHE_HEADERS });
    }

    return NextResponse.json(
      {
        inContingency: isTenantInContingency(heartbeat),
        lastHeartbeatAt: heartbeat.last_pos_heartbeat_at,
        mode: heartbeat.contingency_offline_mode,
      },
      { headers: CONTINGENCY_CACHE_HEADERS }
    );
  } catch (error) {
    console.error('Contingency check error:', error);
    return NextResponse.json({ inContingency: false });
  }
}
