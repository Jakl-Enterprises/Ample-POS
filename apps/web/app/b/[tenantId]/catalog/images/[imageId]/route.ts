import { proxyItemImage } from "@/lib/item-proxy";

/** An item photo (?size=thumb for the list's small copy), for signed-in members only. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ tenantId: string; imageId: string }> },
) {
  const { tenantId, imageId } = await params;
  return proxyItemImage(
    tenantId,
    imageId,
    new URL(req.url).searchParams.get("size"),
  );
}
