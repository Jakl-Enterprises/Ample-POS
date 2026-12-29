import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { TOKEN_COOKIE } from "@/lib/api";

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fromApi(tenantId: string, path: string) {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token || !UUID.test(tenantId)) return null;
  return fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}`, "X-Tenant-Id": tenantId },
    cache: "no-store",
  });
}

/** An item photo, for a signed-in member with catalog access (the API checks both). */
export async function proxyItemImage(
  tenantId: string,
  imageId: string,
  size: string | null,
) {
  if (!UUID.test(imageId))
    return new NextResponse("Not found", { status: 404 });
  const res = await fromApi(
    tenantId,
    `/catalog/images/${imageId}?size=${size === "thumb" ? "thumb" : "full"}`,
  );
  if (!res?.ok || res.headers.get("content-type") !== "image/webp")
    return new NextResponse("Not found", { status: 404 });
  return new NextResponse(res.body, {
    headers: {
      "Content-Type": "image/webp",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400, immutable",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

/** The Items CSV export with the page's filters. Only the known filters are passed on. */
export async function proxyItemsExport(
  tenantId: string,
  params: URLSearchParams,
) {
  const qs = new URLSearchParams();
  for (const key of ["search", "status", "category"]) {
    const v = params.get(key);
    if (v) qs.set(key, v.slice(0, 100));
  }
  const res = await fromApi(tenantId, `/catalog/items/export.csv?${qs}`);
  if (!res?.ok)
    return new NextResponse(
      "The export could not be made. Reload the page and try again.",
      { status: res?.status === 403 ? 403 : 400 },
    );
  return new NextResponse(res.body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition":
        res.headers.get("content-disposition") ??
        'attachment; filename="ample-pos-items.csv"',
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
