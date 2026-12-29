import { proxyItemsExport } from "@/lib/item-proxy";

/** Downloads the Items list as CSV, with the same search and filters as the page. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  return proxyItemsExport(
    (await params).tenantId,
    new URL(req.url).searchParams,
  );
}
