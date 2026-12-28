import { proxyLogo } from '@/lib/logo-proxy';

/** The separate receipt logo, for signed-in members only (the API checks membership). */
export async function GET(_: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  return proxyLogo((await params).tenantId, '/tenant/receipt-logo');
}
