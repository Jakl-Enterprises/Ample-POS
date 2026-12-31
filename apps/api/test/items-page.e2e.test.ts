import type { INestApplication } from "@nestjs/common";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, createTestApp } from "./helpers";

let app: INestApplication;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

const binary = (c: Client, path: string) =>
  c
    .get(path)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (d: Buffer) => chunks.push(d));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });

/** A shop with three items: a simple one with stock, one with two variants, and an archived one. */
async function shop(modules = ["catalog", "inventory"]) {
  const owner = await Client.signIn(app);
  await owner.createBusiness("Items Shop");
  for (const m of modules)
    await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
  const tea = (
    await owner
      .post("/catalog/products", {
        name: "Milk tea",
        description: "Brown sugar boba",
        category: "Drinks",
        variants: [
          {
            sku: "TEA-1",
            priceMinor: 500,
            costMinor: 200,
            barcodes: ["0840072826470"],
          },
        ],
      })
      .expect(201)
  ).body;
  const shirt = (
    await owner
      .post("/catalog/products", {
        name: "Shirt",
        category: "Clothing",
        variants: [
          { name: "Small", sku: "SH-S", priceMinor: 1500 },
          { name: "Large", sku: "SH-L", priceMinor: 1800 },
        ],
      })
      .expect(201)
  ).body;
  const old = (
    await owner
      .post("/catalog/products", {
        name: "Old mug",
        variants: [{ sku: "MUG", priceMinor: 900 }],
      })
      .expect(201)
  ).body;
  await owner
    .patch(`/catalog/products/${old.id}`, {
      version: old.version,
      status: "archived",
    })
    .expect(200);
  return { owner, tea, shirt, old };
}

describe("Items page", () => {
  it("lists items with codes, prices and stock, and sums the cards", async () => {
    const { owner, tea, shirt } = await shop();
    const loc = (
      await owner
        .post("/locations", { name: "Store", timezone: "UTC" })
        .expect(201)
    ).body;
    await owner
      .post("/inventory/receipts", {
        locationId: loc.id,
        lines: [
          { variantId: tea.variants[0].id, quantity: 4 },
          { variantId: shirt.variants[0].id, quantity: 2 },
          { variantId: shirt.variants[1].id, quantity: 1 },
        ],
      })
      .expect(201);

    const list = (await owner.get("/catalog/items").expect(200)).body;
    expect(list.total).toBe(2);
    expect(list.stock).toBe(true);
    const [milk, sh] = list.items;
    expect(milk).toMatchObject({
      name: "Milk tea",
      sku: "TEA-1",
      barcode: "0840072826470",
      priceMinor: 500,
      costMinor: 200,
      quantity: 4,
      variantCount: 1,
      imageId: null,
    });
    // Several variants: no single code or cost; the price range and total stock.
    expect(sh).toMatchObject({
      name: "Shirt",
      sku: null,
      barcode: null,
      costMinor: null,
      priceMinor: 1500,
      priceMaxMinor: 1800,
      quantity: 3,
      variantCount: 2,
    });

    // 4 × $5 + 2 × $15 + 1 × $18 = $68 at full price.
    expect(
      (await owner.get("/catalog/items/summary").expect(200)).body,
    ).toEqual({ totalItems: 2, totalQuantity: 7, inventoryValueMinor: 6800 });
  });

  it("filters by search, category and status, and pages", async () => {
    const { owner } = await shop();
    const names = async (qs: string) =>
      (await owner.get(`/catalog/items?${qs}`).expect(200)).body.items.map(
        (i: { name: string }) => i.name,
      );
    expect(await names("search=tea-1")).toEqual(["Milk tea"]); // item #
    expect(await names("search=0840072826470")).toEqual(["Milk tea"]); // UPC
    expect(await names("search=boba")).toEqual(["Milk tea"]); // description
    expect(await names("category=Clothing")).toEqual(["Shirt"]);
    expect(await names("status=archived")).toEqual(["Old mug"]);
    expect(await names("status=all&category=__none__")).toEqual(["Old mug"]);
    expect(await names("search=100%25")).toEqual([]); // % is matched literally
    const page = (await owner.get("/catalog/items?limit=1").expect(200)).body;
    expect(page).toMatchObject({ total: 2, nextOffset: 1 });
    expect(
      (await owner.get("/catalog/items?limit=1&offset=1").expect(200)).body
        .nextOffset,
    ).toBeNull();

    expect(
      (await owner.get("/catalog/items/categories").expect(200)).body,
    ).toEqual({
      categories: [
        { name: "Clothing", items: 1 },
        { name: "Drinks", items: 1 },
      ],
      uncategorized: 0,
    });
  });

  it("hides stock figures without the inventory tool", async () => {
    const { owner } = await shop(["catalog"]);
    const list = (await owner.get("/catalog/items").expect(200)).body;
    expect(list.stock).toBe(false);
    expect(list.items[0].quantity).toBeNull();
    expect(
      (await owner.get("/catalog/items/summary").expect(200)).body,
    ).toEqual({
      totalItems: 2,
      totalQuantity: null,
      inventoryValueMinor: null,
    });
    const csv = (await owner.get("/catalog/items/export.csv").expect(200)).text;
    expect(csv.split("\r\n")[0]).not.toContain("Quantity");
  });

  it("exports one CSV row per variant, guarding formula-like text", async () => {
    const { owner } = await shop();
    await owner
      .post("/catalog/products", {
        name: '=HYPERLINK("x")',
        variants: [{ priceMinor: 100 }],
      })
      .expect(201);
    const res = await owner
      .get("/catalog/items/export.csv?status=all")
      .expect(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain("attachment");
    const lines = res.text
      .replace(/^\uFEFF/, "")
      .trim()
      .split("\r\n");
    expect(lines[0]).toBe(
      "Item #,UPC,Item name,Variant,Description,Category,Quantity,Price,Cost,Status",
    );
    expect(lines).toContain(
      "TEA-1,0840072826470,Milk tea,Default,Brown sugar boba,Drinks,,5.00,2.00,active",
    );
    expect(lines.filter((l) => l.includes(",Shirt,"))).toHaveLength(2);
    expect(lines).toContain("MUG,,Old mug,Default,,,,9.00,,archived");
    expect(lines.some((l) => l.startsWith(`,,"'=HYPERLINK(""x"")"`))).toBe(
      true,
    );
  });

  it("adds, orders, serves and removes photos; checks the file and who may change them", async () => {
    const { owner, tea } = await shop();
    const jpeg = await sharp({
      create: { width: 2400, height: 1600, channels: 3, background: "#c33" },
    })
      .withExif({ IFD0: { Copyright: "secret location" } })
      .jpeg()
      .toBuffer();
    const png = await sharp({
      create: { width: 50, height: 50, channels: 3, background: "#3c3" },
    })
      .png()
      .toBuffer();

    let images = (
      await owner
        .post(`/catalog/products/${tea.id}/images`, {
          data: jpeg.toString("base64"),
        })
        .expect(201)
    ).body.images;
    expect(images).toHaveLength(1);
    // Shrunk to fit 1200px, re-encoded as WebP without the camera data.
    expect(images[0]).toMatchObject({ position: 0, width: 1200, height: 800 });
    const full = await binary(owner, `/catalog/images/${images[0].id}`).expect(
      200,
    );
    expect(full.headers["content-type"]).toBe("image/webp");
    expect(full.headers["x-content-type-options"]).toBe("nosniff");
    expect(full.headers["cache-control"]).toContain("private");
    expect((full.body as Buffer).includes(Buffer.from("secret location"))).toBe(
      false,
    );
    const thumb = await binary(
      owner,
      `/catalog/images/${images[0].id}?size=thumb`,
    ).expect(200);
    expect((await sharp(thumb.body as Buffer).metadata()).width).toBe(160);

    images = (
      await owner
        .post(`/catalog/products/${tea.id}/images`, {
          data: `data:image/png;base64,${png.toString("base64")}`,
        })
        .expect(201)
    ).body.images;
    expect(images.map((i: { position: number }) => i.position)).toEqual([0, 1]);
    const second = images[1].id;
    expect(
      (await owner.get("/catalog/items").expect(200)).body.items[0].imageId,
    ).toBe(images[0].id);
    images = (await owner.post(`/catalog/images/${second}/main`).expect(200))
      .body.images;
    expect(images[0].id).toBe(second);
    expect(
      (await owner.get("/catalog/items").expect(200)).body.items[0].imageId,
    ).toBe(second);

    // Not an image by its bytes, or not a readable one.
    await owner
      .post(`/catalog/products/${tea.id}/images`, {
        data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString(
          "base64",
        ),
      })
      .expect(400);
    await owner
      .post(`/catalog/products/${tea.id}/images`, {
        data: Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2]).toString("base64"),
      })
      .expect(400);

    // Staff may look but not change.
    const staff = await owner.invite(await Client.signIn(app), "staff");
    await binary(staff, `/catalog/images/${second}`).expect(200);
    await staff
      .post(`/catalog/products/${tea.id}/images`, {
        data: png.toString("base64"),
      })
      .expect(403);
    await staff.delete(`/catalog/images/${second}`).expect(403);

    images = (await owner.delete(`/catalog/images/${second}`).expect(200)).body
      .images;
    expect(images).toHaveLength(1);
    expect(images[0].position).toBe(0);
    await owner.get(`/catalog/images/${second}`).expect(404);
  });

  it("replaces a photo in its own place, for managers only", async () => {
    const { owner, tea } = await shop();
    const png = async (background: string) =>
      (await sharp({ create: { width: 20, height: 20, channels: 3, background } }).png().toBuffer()).toString("base64");
    for (const c of ["#111", "#222", "#333"])
      await owner.post(`/catalog/products/${tea.id}/images`, { data: await png(c) }).expect(201);
    const before = (await owner.get(`/catalog/products/${tea.id}/images`).expect(200)).body.images;
    const after = (
      await owner.post(`/catalog/images/${before[1].id}/replace`, { data: await png("#c33") }).expect(200)
    ).body.images;
    expect(after.map((i: { position: number }) => i.position)).toEqual([0, 1, 2]);
    expect(after[0].id).toBe(before[0].id);
    expect(after[2].id).toBe(before[2].id);
    expect(after[1].id).not.toBe(before[1].id);
    await owner.get(`/catalog/images/${before[1].id}`).expect(404);
    // A bad file leaves the old photo where it was.
    await owner
      .post(`/catalog/images/${after[0].id}/replace`, { data: Buffer.from("<svg/>").toString("base64") })
      .expect(400);
    expect((await owner.get(`/catalog/products/${tea.id}/images`).expect(200)).body.images).toEqual(after);
    const staff = await owner.invite(await Client.signIn(app), "staff");
    await staff.post(`/catalog/images/${after[0].id}/replace`, { data: await png("#000") }).expect(403);
    const other = await shop();
    await other.owner.post(`/catalog/images/${after[0].id}/replace`, { data: await png("#000") }).expect(404);
  });

  it("caps photos per item", async () => {
    const { owner, tea } = await shop();
    const png = (
      await sharp({
        create: { width: 10, height: 10, channels: 3, background: "#33c" },
      })
        .png()
        .toBuffer()
    ).toString("base64");
    for (let n = 0; n < 10; n++)
      await owner
        .post(`/catalog/products/${tea.id}/images`, { data: png })
        .expect(201);
    await owner
      .post(`/catalog/products/${tea.id}/images`, { data: png })
      .expect(400);
  });

  it("keeps items and photos to their own business", async () => {
    const a = await shop();
    const b = await shop();
    const png = (
      await sharp({
        create: { width: 10, height: 10, channels: 3, background: "#333" },
      })
        .png()
        .toBuffer()
    ).toString("base64");
    const image = (
      await a.owner
        .post(`/catalog/products/${a.tea.id}/images`, { data: png })
        .expect(201)
    ).body.images[0];
    expect(
      (
        await b.owner.get("/catalog/items?search=TEA-1").expect(200)
      ).body.items.map((i: { id: string }) => i.id),
    ).toEqual([b.tea.id]);
    await b.owner.get(`/catalog/images/${image.id}`).expect(404);
    await b.owner.delete(`/catalog/images/${image.id}`).expect(404);
    await b.owner.post(`/catalog/images/${image.id}/main`).expect(404);
    await b.owner
      .post(`/catalog/products/${a.tea.id}/images`, { data: png })
      .expect(404);
    await b.owner.get(`/catalog/products/${a.tea.id}/images`).expect(404);
  });
});
