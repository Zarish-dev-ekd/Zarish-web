import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { isAdminUser } from '@/lib/auth';
import {
  getIndiaPostBarcodePools,
  updateIndiaPostBarcodePool,
} from '@/lib/indiapost-pool-server';
import { isIndiaPostLiveApiConfigured } from '@/lib/indiapost';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    const userClient = await createClient();
    const {
      data: { user },
    } = await userClient.auth.getUser();

    if (!user || !isAdminUser(user)) {
      return NextResponse.json(
        { error: 'Unauthorized. Admin privileges required.' },
        { status: 401 }
      );
    }

    const pools = await getIndiaPostBarcodePools();

    return NextResponse.json({
      success: true,
      pools,
      liveApiConfigured: isIndiaPostLiveApiConfigured(),
    });
  } catch (err: any) {
    console.error('[India Post Barcodes GET] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to load India Post barcode pools' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const userClient = await createClient();
    const {
      data: { user },
    } = await userClient.auth.getUser();

    if (!user || !isAdminUser(user)) {
      return NextResponse.json(
        { error: 'Unauthorized. Admin privileges required.' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const serviceType = body?.serviceType === 'SP' ? 'SP' : body?.serviceType === 'BP' ? 'BP' : null;

    if (!serviceType) {
      return NextResponse.json(
        { error: 'serviceType must be "BP" (Business Parcel) or "SP" (Speed Post).' },
        { status: 400 }
      );
    }

    const updatedPool = await updateIndiaPostBarcodePool(serviceType, {
      prefix: body.prefix,
      contractNo: body.contractNo,
      requestId: body.requestId,
      customerId: body.customerId,
      startSerial: body.startSerial,
      endSerial: body.endSerial,
      nextSerial: body.nextSerial,
      allocationDate: body.allocationDate,
    });

    const pools = await getIndiaPostBarcodePools();

    return NextResponse.json({
      success: true,
      pool: updatedPool,
      pools,
    });
  } catch (err: any) {
    console.error('[India Post Barcodes POST] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to update India Post barcode pool' },
      { status: 400 }
    );
  }
}
