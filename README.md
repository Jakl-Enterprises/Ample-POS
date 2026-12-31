# POS Hub

A modular, multi-tenant point-of-sale platform. Each business picks the modules it
needs (catalog, inventory, checkout, time clock, scheduling, website sync,
reporting) on one shared foundation of businesses, locations, people, roles,
devices and an audit trail.

![Modules page](docs/screenshots/tools.png)

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Foundation: businesses, locations, roles and permissions, invitations, devices, module entitlements, audit log, outbox, admin hub | **Done** |
| 2 | Product catalog and inventory ledger with count sessions | **Done** |
| 3 | Mobile counting app (Expo, offline SQLite queue, barcode scanning) | **Done** |
| 4 | POS checkout, refunds, registers, card payments (simulated + Stripe server side) | **Done** |
| 4b | Native register app with the Stripe Terminal reader SDK | **Done** |
| 5 | Shopify sync (mappings, field ownership, webhooks, reconciliation) | **Done** |
| 5 | WooCommerce sync (same model as Shopify, one stock location) | **Done** |
| 6 | Time clock, scheduling, reporting (Tasks was retired later) | **Done** |
| 6 | Team members added by hand, with PIN sign-in and clock-in | **Done** |
| 7 | Subscription billing tied to enabled modules | **Done** |
| 8 | Customers: profiles, purchase history, receipts to the customer | **Done** |
| 9 | Loyalty rewards: a reward at each spending threshold, used at the register | **Done** |
| 10 | Gift cards: sell, reload, pay with, refund | **Done** |
| 11 | Purchase orders: suppliers, ordering, receiving into stock | **Done** |
| 12 | New web hub layout: top menus, own quick links, global search on the dashboard (stage 1 of 3) | **Done** |
| 13 | Dashboard: today's cards, store picker, quick actions, recent activity (stage 2 of 3) | **Done** |

Every tool has working screens, and businesses pay only for the tools they turn on.

## Layout

```
apps/api         NestJS API (one transaction per request, RLS-scoped)
apps/web         Next.js admin hub
apps/mobile      Expo app for handhelds: pairing, offline scan-to-count
packages/db      SQL migrations, Drizzle schema, migrator
packages/modules Module registry, permissions catalog, built-in roles
packages/sync    API client and offline sync engine shared by devices
```

## The web hub's layout

- **Top menus.** Dashboard, Point of Sale, Inventory, Receiving, Customers,
  Employees, Reports and Settings, each showing only the pages a person's role
  and the business's tools allow. The open menu's pages are a row of tabs under
  the top bar; a page with parts of its own (Business details and Locations &
  taxes) keeps its own tabs below that.
- **Quick links.** The left sidebar holds each person's own links, in their
  order. *Customize* opens a list to tick pages and drag them into order;
  *Use the standard links* goes back to Dashboard, Make a Sale and Products.
  The choice is saved to the person's account for that business
  (`GET/PUT/DELETE /quick-links`), so it follows them to any computer; only
  pages in their menus can be chosen, and links to pages they can no longer
  open drop out. *Collapse* shrinks the sidebar to icons, remembered per browser.
  Super admins also get *Admin Dashboard* there and in the account menu.
- **Search.** The bar over every page finds items (name, SKU, barcode),
  customers (name, email, phone), receipt numbers and gift cards, and lists the
  matches to pick from. Each kind is fetched with the person's own sign-in, so
  they only find what they could open anyway. A USB scanner types into it like
  a keyboard; the scan button reads a barcode with the camera in browsers that
  have a built-in barcode reader (such as Chrome on Android, Mac and
  ChromeOS, but not on Windows) and says so elsewhere.
- **Clock In/Out** sits in the top bar for anyone who can clock in. On phones
  and tablets the menus fold into the menu button.
- **Account menu** (the person's name, top right): Your account, then
  **Modules**, **Card payments** and **Subscription** for whoever may manage
  them (the owner by default; `modules.manage`, `pos.payments.manage`,
  `billing.manage`), then Switch business and Sign out. These pages are not in
  the Settings menu and can't be quick links. `GET /navigation` returns them
  as `account`, apart from the top menus in `sections`.
- **Width.** Pages use the full width of the window, as lists, tables and
  dashboards need the room; forms and settings keep a comfortable reading width.

## Wording: sale vs. transaction

A *sale* is one still being rung up (Make a Sale, held sales, the cart). Once
it's finished it's a *transaction*: the Transactions and Transaction history
pages, the dashboard's Transactions today card, reports and receipts history.
"Sales tax" and "Point of Sale" keep their usual names. Code, API paths and
event names (`/sales`, `sale.completed`) are unchanged.

## The editing panel (right sidebar)

Items, Customers, Team, Suppliers and Purchase orders open a row in the right sidebar instead of
leaving the list. On a computer screen the sidebar is docked to the window's right edge, the full
height under the menus, and the list makes room for it. It slides in when a row opens and out on
Close. *Collapse* (the arrow) folds it to a thin rail with the item's name; the item stays open and
anything typed is kept, and clicking the rail brings it back. Opening another row shows the sidebar
again. With nothing open, the rail stays on these pages and reopens the last item opened there in
this browser tab. Opening a row also changes the address: the address gets `?open=<id>` (so a reload or a shared link
reopens it, and the list's search and filters stay), the row is highlighted,
and Close or Escape goes back to the list. On a phone or tablet the panel fills
the screen. Search results for items and customers open them this way.

- **Item**: shown read-only (photos, description, category, item #, UPC, price,
  cost, variants, main vendor and vendor item #) until *Edit*, which turns the
  panel into the forms; saving or *Cancel* goes back. With Inventory on (and
  `inventory.read`), it shows stock on hand at each open location per variant,
  with totals and low stock marked (`GET /inventory/products/:id/levels`).
- **Customer**: visits, spending and balances; name, email, phone and note.
- **Team member**: role and status, a new starting PIN, or a password reset link.
- **Supplier**: name, contact, email, phone and notes; archive or restore; their
  latest orders, which open in the purchase order panel.
- **Purchase order**: what was ordered and received, receiving a delivery into
  stock, closing a short order or canceling, and past deliveries. A draft is
  edited and placed on its full page, which has room for the item search.

Saving uses the same server actions and permissions as before (the API checks
them); without the permission the panel is read-only. The full pages are still
there (*Open full page*) for price levels, suppliers, reorder points, store
credit, pricing, rewards and history.

## The dashboard

- **Cards for today** (`GET /dashboard/summary`): transactions (completed sales minus
  refunds, in each store's own time zone), items at or below their reorder
  point (opens Stock levels filtered to low stock), employees clocked in and
  scheduled, and open purchase orders with how many are overdue or due today.
  Each card appears only when its tool is on and the person's role can see it.
- **Store picker.** With more than one store, the cards, the week's sales chart
  and the sales in the activity list can be narrowed to one store; the choice
  is remembered on that computer (a cookie per business).
- **Quick actions** are the six pages the person opens most over the last 30
  days, topped up with common pages. The hub counts one visit per page opened
  (`POST /quick-links/visits`, detail pages count toward their menu page);
  `GET /quick-links/ranked` returns the order. Counts are per person and day,
  only pages in their menus count, and a background job deletes counts older
  than 30 days every 6 hours.
- **Recent activity** (`GET /dashboard/activity`) merges sales, refunds,
  deliveries received and audit-log changes, newest first, with links to the
  record. People with `audit.read` (owners and managers) see the whole
  business; everyone else sees only their own.

## How tenant isolation works

- Every business-owned table has a Postgres row-level security policy on
  `tenant_id = app_current_tenant()`.
- The API connects as the restricted `pos_app` role (no superuser, no BYPASSRLS).
- Each request runs in one transaction that sets `app.user_id` and, for
  business routes, `app.tenant_id` from the `X-Tenant-Id` header. The
  interceptor then checks membership, the route's `@RequirePermission`, and
  its `@RequireModule` entitlement before the handler runs.
- Cross-business operations (sign-in, listing your businesses, creating a
  business, accepting an invitation) go through `SECURITY DEFINER` functions
  that only act for `app.user_id`.
- The audit log is append-only for `pos_app`.
- Members can only grant, or act on holders of, permissions they hold themselves.
- Roles are edited on one grid: permissions down the side, roles across the top.
  One save (`PUT /roles/permissions`) covers every role in a single transaction
  and skips roles that didn't change, so a member can save the grid without
  touching roles they may not change. The grid greys out those boxes.

## How inventory works

- **Items page** (Inventory → Items, `catalog.read`). Cards for Total Items
  (active), Total Quantity and Inventory Value (on hand × full price; both
  need Inventory and `inventory.read`), and Needs Web Sync (coming with Sync to
  Web). A category and status filter, search by title, item #, UPC or
  description, *Export* (CSV, one row per variant, with the same filters),
  *Add New Item* and *Print Tags* (coming). One row per product; several
  variants show as "3 variants" with the price range and total quantity.
  Ticking rows selects them for *Bulk Actions* (Sync to Web and Print Tags,
  both coming) and opens the last one ticked in the panel; clicking a row
  opens it too. API: `GET /catalog/items`, `/catalog/items/summary`,
  `/catalog/items/categories`, `/catalog/items/export.csv`.
- **Item photos.** Up to 10 per item; the first is the main one, shown in the
  list. Uploads (PNG, JPEG or WebP by their bytes, up to 8 MB) are shrunk to fit
  1200 px and re-encoded as WebP, which drops camera and location data, with a
  160 px square copy for lists. They are stored in the database per business
  and served only to its members (`GET /catalog/images/:id?size=thumb`);
  `POST /catalog/products/:id/images`, `POST /catalog/images/:id/main` and
  `DELETE /catalog/images/:id` need `catalog.manage`.
- **Products and variants.** Every product has at least one variant (the sellable
  item). Variants carry the SKU, price and cost in integer cents, and any number
  of barcodes. SKUs and barcodes are unique within a business.
- **Edits are versioned.** Product and variant updates send the version they
  started from; a stale version gets `409 version_conflict` with the current
  data instead of silently overwriting someone else's change.
- **Stock is a ledger.** Receipts, adjustments, transfers and count corrections
  are append-only `stock_movements`. A database trigger keeps `stock_levels` in
  step, and the app role cannot update balances or edit movements directly.
- **Retries are safe.** Stock operations accept an `idempotencyKey`; resending
  the same request returns the original result without moving stock again.
- **Counts compare against the moment of counting.** Staff record count entries
  (several people can count the same item; offline devices can resend entries
  safely). On approval, each item's count is compared with the ledger balance
  as of when it was counted, so a sale that happens during the count is not
  booked as shrinkage. Counting (`inventory.count`) and approving
  (`inventory.count.approve`) are separate permissions.

![Count review](docs/screenshots/count-review.png)

Quantities are whole units for now; weighed and measured items come later.

## Purchase orders

The **Purchase orders** tool (included with Inventory) covers buying stock from
suppliers.

- **Suppliers** have a name, contact person, email, phone and notes. They can
  be archived when no longer used.
- **Ordering:** start an order for a supplier and a location, then add
  stocked items with a quantity and cost each. Costs start from each item's
  current cost. *Add everything with N or fewer in stock* adds the
  location's low items that aren't already on an open order.
- **Placing:** email the order to the supplier from the app (when email is
  set up), or mark it placed after sending it another way. Only drafts can be
  edited.
- **Receiving:** enter what arrived. Stock goes in at the order's location
  through the inventory ledger (`receive` movements that point at the
  order), and item costs update to what the order paid (optional). Deliveries
  can come in parts; extra units are fine. A retried *Receive* never adds
  stock twice.
- **Finishing:** an order is received once everything has arrived. *Close*
  ends a short order, and an order nothing arrived for can be canceled.
- **Permissions:** `purchasing.manage` (suppliers and orders; managers) and
  `purchasing.receive` (receive deliveries; managers and staff).
- **On the phone:** deliveries can also be received by scanning, in the
  mobile app (see *Mobile counting app*).

## Checkout and payments

- **Registers.** A cashier opens a register with a starting float (from the web
  hub, or on a paired register device). Closing it compares the cash counted
  with the float plus cash sales minus cash refunds and records the over/short.
  *Point of Sale → Make a Sale* goes straight to the register you have open on
  the web (one per person signed in), or shows the form to open one (store and
  starting cash). Closing is part of *Point of Sale → End of Day* (needs
  `pos.register.manage`; Owner and Manager have it): it lists every shift with
  expected and counted cash, and each open register has *Cash counted* and
  *Close*; the over/short shows after closing. The Transactions page lists
  transactions only. Only managers close registers, on the web or a tablet:
  the server refuses anyone without `pos.register.manage`, and a cashier's
  tablet doesn't show *Close register* (Switch user to a manager's PIN to
  close).
- **Custom items and price changes** (needs `pos.price_override`; Owner and
  Manager have it). *Custom item* beside the search box rings up something
  that isn't in the catalog: a description, price and quantity. It's taxed
  like any item and never touches stock. *Change price* under a cart line sells a
  catalog item at a price the cashier types (typing the catalog price back
  undoes it). Both are recorded in the audit log (`sale.price_override`, with the
  catalog price replaced), and the sale page shows "price changed from…".
  Typed prices stay put if the customer changes; the customer's discount %
  still applies.
- **Holding sales.** *Hold sale* (under the cart, with an optional name such as
  "Blue jacket") parks the cart, its customer, gift cards and any payment on
  account, so the cashier can serve the next person. *Held sales (N)* beside the
  search box lists what's on hold at that location; any register open there can
  *Resume* one into an empty cart (prices come from the catalog at that moment,
  except prices typed with *Change price*; items archived meanwhile, and custom
  items for a cashier without `pos.price_override`, are left out and the register
  says so) or *Discard* it.
  Resuming removes it at once, so two registers can't both take it. Up to 50 per
  location. Holding, resuming and discarding are in the audit log.
  The tablet register holds and resumes too (*Hold sale* and *Held sales* under
  the cart), sharing the same list. A held sale with a custom item, gift card,
  changed price or line discount is marked *resume it on the web register*: the
  tablet can't ring those up, so it never takes one off hold.
- **Register buttons.** Under the search box, the web register shows buttons
  for the products the business chose, in the order it chose; there are no
  category tabs. People with `catalog.manage` (Owner and Manager) press *Edit
  buttons* to find products to add, move them with the arrows, remove them, and
  save; or tick *Button on the register* on a product, which puts it last. Every
  register in the business shows the same buttons, and changes are in the audit
  log. A product with several variants opens its options; one with a single
  variant goes straight into the cart. Up to 200 buttons; archived products and
  variants are left out. The tablet register shows the same buttons above the
  cart; it downloads them with the products (and *More → Update products*), so
  they work offline too. Buttons are changed on the web register.
- **Returns at the register** (needs `pos.refund`; Owner and Manager have it).
  Scan the barcode on the receipt into the search box (or press *Return* and
  type the receipt number) to bring up the sale and what can still come back
  (each item's price, how many are left after earlier refunds). Choose the
  items, whether they go back in stock, and a reason; the money goes back the
  way it was paid: cash from the cashier's open register, cards to the card,
  Interac debit on the card reader, store credit and charge accounts to the
  customer's account. It's the same refund as on the sale page, so partial
  returns, restocking and the audit log work the same. The tablet app does it
  too: scan the receipt with the camera or a scanner on the register screen, or
  choose *Return* under *More*. Staff without `pos.refund` who scan a receipt
  are told to ask a manager.
- **Receipt barcode.** Receipts carry the receipt number as a Code 128 barcode
  (`RCPT1042`) on the printed page, emails, and ESC/POS and Star thermal
  printers, under the *Receipt barcode* block on the Receipt Designer page (hide it
  there to leave it off). Layouts saved before it existed get it at the end.
  Voided and unfinished sales print none.
- **Sales.** The server prices every sale from the catalog. Prices are entered
  before tax; each location has a sales tax rate, and tax is rounded per line.
  Line discounts need `pos.discount`. A sale completes once its payments cover
  the total: it gets the next receipt number and, if Inventory is on, stock
  goes down.
- **Payments.** Cash records what was tendered and the change. Card payments go
  through a processor behind one interface:
  - `PAYMENTS_PROVIDER=simulated` (default) keeps payments in memory; the
    register shows *Simulate approved card* / *Simulate decline*.
  - `PAYMENTS_PROVIDER=stripe` creates card-present PaymentIntents for Stripe
    Terminal and updates them from Stripe's webhook (`POST /webhooks/stripe`,
    signature checked) or when the register asks.
  A declined card stays pending so the customer can try another card; while a
  card is pending nothing else can be charged, so a sale can't be overpaid.
- **Retries are safe.** Sale, payment and refund ids come from the client and
  double as the processor's idempotency keys. Re-sending a request after a
  timeout returns the original result instead of charging or refunding twice.
- **Refunds.** Pick items and quantities; the amount includes their tax.
  Partial refunds split a line to the cent. Money goes back to the original
  payments, most recent first: cards through the processor, cash from the
  refunding cashier's open register. Optionally put items back in stock.

![Register](docs/screenshots/register.png)

## Receipts

One layout (`packages/receipts`) is used for every receipt, so printed and
emailed receipts always match. It shows:
- the business name, the store's name and address (from Locations), and the
  phone, website and footer message from Settings → Receipt Designer;
- the logo: the separate *Receipt logo* from Settings → Business details when
  one is uploaded (for example a black-and-white version for receipt
  printers), otherwise the business logo. Both are PNG, JPEG or WebP up to
  1 MB, checked by their bytes, stored privately and served only to members
  (`GET/PUT/DELETE /tenant/logo` and `/tenant/receipt-logo`, changes need
  `tenant.manage`). The business logo also shows top left in the hub.
  The receipt logo stands in for the business name: wherever it prints
  (HTML, email, thermal printers) the name block is left off, while plain
  text without a picture keeps the name. With only the business logo, the
  name prints as usual;
- the receipt number, the time in the store's time zone, and the cashier's
  first name;
- the lines after discounts, which add up to the subtotal, then tax and total;
- cash given and change, card amounts, and refunds.

- **Printing** works without printer integrations:
  - *Web hub:* a sale's page has *Print receipt*, which opens a printable page
    sized for 80 mm receipt paper. Any printer the computer can use works.
  - *Register app:* *Print receipt* goes through the phone's print service
    (AirPrint, Android printing), which most Epson and Star receipt printers
    support.
- **Email** (needs `RESEND_API_KEY`): from the sale page or the register's paid
  screen. A typed address isn't stored; the audit log only notes that a
  receipt was sent, with a masked address. A receipt can be sent 5 times an hour.
  When the sale has a customer with an email, the receipt goes there by default.

## Customers

The **Customers** tool (free, needs Point of sale) keeps a list of the people
who buy from the business.

- **At checkout**, the web register and the register app have *Add customer*:
  search by name, email or phone, or add someone new. A customer can also be
  put on, changed or taken off a sale later from its page.
- **Each customer** has a name and, optionally, an email, phone and note.
  Emails are stored lowercased and phones as digits, and no two customers in a
  business share an email or phone. Adding a duplicate picks the customer
  already on file instead.
- **A customer's page** shows their purchases, visits, total spent after
  refunds, and last visit.
- **Permissions:** `customers.use` (look up and add; managers and staff) and
  `customers.manage` (edit and delete; managers).
- **Deleting** a customer removes their details for good. Their sales stay, without a
  customer. Customers belong to one business, like everything else (row-level
  security).

## Loyalty rewards

The **Loyalty rewards** tool (included in every plan, needs Customers) runs a
rewards program: customers who join build up spending toward a threshold, and
each time they reach it they earn a reward they can use on a later sale. It has
its own **Rewards** menu (for `loyalty.manage`): **Overview**, **Members**,
**Redemption History** and **Program Settings**.

- **Program Settings:** an on/off switch (off: nothing earns, no prompts, no
  reward can be used; rewards and settings are kept). *Earning:* the purchase
  threshold (default $100), the reward as $ off or % off the sale it's used on
  (default $5), and when rewards expire (none, 15, 30, 60, 90 days or custom,
  counted from the day it's earned). *Spending past the threshold*, one of
  three: earn every reward reached and carry the rest ($250 on $100 earns 2,
  carries $50); earn one per sale and carry the rest; or earn one and start
  again from $0. *Purchase tracking period:* a start date and an end date or
  *No end date*. *Program options:* enroll every customer automatically, prompt
  the cashier to enroll a customer who isn't a member, tell the cashier when a
  sale earns a reward, and hold new rewards for N days before they can be used.
- **Earning:** when a member's sale is paid, what they spent after discounts and
  before tax counts toward the threshold, if the sale's local date is in the
  tracking period and they joined before it. Gift cards and payments on account
  don't count. A refund takes its share back, which can take progress below $0;
  rewards already earned stay. Changing the customer on a paid sale moves its
  credit. Each sale's credit is kept in an append-only ledger
  (`reward_credits`), so it always adds up to what the sale counts for now.
- **Using a reward:** on the payment step (web register or register app),
  before any payment, the cashier taps one of the customer's usable rewards and
  the whole reward goes on the sale: a dollar reward takes no more than the
  items come to; a percent reward takes that share of them. It's a discount
  spread over the lines, so tax is charged on what's left. It can be taken back
  off until a payment is made, and a voided sale gives it back. One reward per
  sale. Older register apps that send no reward id get the oldest usable one.
- **Members, history and corrections:** customers join from the register prompt
  or their page. Customer pages show progress and every reward; managers can
  issue a dollar reward by hand or void an open one, each with a reason, and
  take someone out of the program (their open rewards stay). Every change is
  in the audit log.
- **Receipts** show the reward as its own row, the rewards the sale earned and
  how far the customer is from the next one.
- **From points (migration 0056):** the old points program is replaced. Each
  customer's points balance became one open dollar reward at the business's old
  rate (100 points = $5 unless changed), usable at once and never expiring, and
  they joined the program; the points ledger is kept as history with a closing
  adjustment. Businesses that had the tool on start with the program on.

## Gift cards

The **Gift cards** tool ($4.99/month per location, needs Point of sale) sells gift cards at the
register and takes them as payment.

- **Selling** (web register, *Sell a gift card*): add an amount to the sale,
  with no tax and no discount. Leave the code blank to make up a 16-character
  code; the receipt shows it. Or scan or type a printed card's code. A code
  that's already in use reloads that card. The money goes on the card when
  the sale is paid.
- **Paying** (web register and register app): enter or scan the code. The
  card pays what's due, or as much as it holds; the rest can go on another
  card, cash or a bank card. *Undo* puts the money back while the sale is
  open, and canceling the sale returns it too.
- **Refunds** follow the money. Refunding a sale paid by gift card puts the
  money back on the card. Refunding a gift card purchase takes it off the
  card, so only money still on it can be refunded.
- **Balances** live in an append-only ledger (`gift_card_entries`). The
  register can check a card's balance by code (limited to 30 lookups per 10
  minutes per person). Managers (`giftcards.manage`) see full codes and
  history, give out cards without a sale, adjust balances with a reason, and
  void lost or stolen cards.
- Gift card purchases don't count toward rewards (spending the card does), and
  aren't counted as product sales in reports. Register summaries and the sales
  report show gift card payments separately.

## Shopify sync

Turn on **Website sync**, then connect a store from the Website sync page.

**Who owns what**

| Data | Source of truth | Direction |
|---|---|---|
| Product names, variants, SKUs, barcodes, prices | Shopify | Imported into Ample POS (matched by SKU first, so nothing is duplicated) |
| Stock at linked locations | Ample POS | Pushed to Shopify's "available" quantity |
| Online orders | Shopify | Recorded as sales at the location you choose; cancellations restock |

**How it stays correct**

- *Compare-and-swap.* Every stock push says what Shopify should currently have
  (`changeFromQuantity`). If an online sale changed it meanwhile, Shopify
  refuses, we re-read, and retry once the order has been recorded, so a push
  never erases an online sale.
- *Idempotency keys* on every inventory write (required by Shopify since
  2026-04), so a retried push is applied once.
- *No surprise zeros.* The first time an item is linked at a location where
  Ample POS has no stock record, Shopify's count is adopted as starting stock.
  Nothing is pushed while the Inventory tool is off.
- *Webhooks are only a nudge.* Signatures are checked, duplicates dropped, and
  the worker re-reads the product or order from Shopify rather than trusting
  the webhook body. A scheduled reconcile (every 15 minutes) catches anything a
  webhook missed.
- *Background worker.* Stock pushes and webhook handling run from the outbox
  with retries and exponential backoff, inside the API process by default
  (`WORKER_ENABLED`).

**Connecting**

- *Connect with Shopify* (recommended): set `SHOPIFY_CLIENT_ID` and
  `SHOPIFY_CLIENT_SECRET` from Ample POS's app in the Shopify Dev Dashboard and
  allow `<WEB_URL>/shopify/callback` as a redirect URL. Merchants approve
  access on Shopify. Tokens expire hourly and are refreshed automatically; if
  Shopify refuses a refresh (e.g. the app was uninstalled) the store is marked
  "reconnect needed".
- *Existing custom app token*: for stores that already have an app created in
  the Shopify admin (Shopify no longer allows new ones).

Credentials are encrypted with `SECRETS_KEY` (AES-256-GCM) and never returned
by the API. Written against Shopify Admin API version 2026-10.

## WooCommerce sync

The same Website sync page connects a WooCommerce store (one Shopify and one
WooCommerce store per business can be connected at once). It works like
Shopify sync:

| Data | Source | What happens |
|---|---|---|
| Product names, variations, SKUs, GTINs, regular prices | WooCommerce | Imported into Ample POS (matched by SKU first). Grouped and external products are skipped |
| Stock | Ample POS | Our on-hand count at the chosen location is sent to WooCommerce's stock quantity |
| Paid online orders (processing, on hold, completed) | WooCommerce | Recorded as sales at that location; a cancelled order puts the stock back |

- *One location.* WooCommerce keeps one stock count per item, so the business
  chooses which Ample POS location the website shows. Nothing is sent until one
  is chosen.
- *No compare-and-swap in WooCommerce,* so each update first reads the store's
  count. If it moved since our last update (usually an online order not yet
  recorded) the update waits for the retry a little later. A change made in
  the gap between that read and the write can still be overwritten.
- *Starting stock.* The first time an item is linked and Ample POS has no
  stock record, WooCommerce's count is adopted rather than overwritten with zero.
- *Connecting.* In WordPress: WooCommerce → Settings → Advanced → REST API →
  Add key, with Read/Write permission. The store must use https. Ample POS
  refuses addresses that are IP addresses or resolve to private networks, follows
  no redirects, and limits time and size per request.
- *Webhooks* ("Turn on live updates") are created for product and order topics,
  signed with a secret Ample POS makes for the connection; deliveries are
  verified (HMAC-SHA256), de-duplicated, rate-limited, and the worker re-reads
  the product or order from the store. Running it again repairs webhooks that
  WooCommerce turned off after failed deliveries. Reconciliation runs on the
  same schedule as Shopify's.

## Time clock, scheduling and reports

- **Punches are permanent.** Clocking in, out and breaks adds a row to
  `time_punches`; the database refuses updates and deletes except the void
  columns. A missed punch is added by a manager with a reason, and a wrong one
  is voided with a reason, so the timecard keeps its full history. Managers
  cannot correct or approve their own time; another manager or the owner must.
- **Timecards** pair punches into shifts per person, count days in the
  location's time zone, flag open or odd shifts, and show weekly overtime past
  40 hours. Approving a week saves the minutes; if a punch in that week changes
  later, the approval shows as out of date.
- **Scheduling.** Shifts start as drafts and staff see them only once the week
  is published. The database rejects overlapping shifts for the same person.
  With the time clock on, timecards show scheduled minutes next to worked.
  The schedule has a Week view (shifts by person) and a Month view (a calendar
  of the month, with Publish this month); a day's number opens its week.
- **Tasks was retired.** The tool, its checklists and one-off tasks, and their
  saved data were removed (migration `0053_remove_tasks.sql`). Businesses that
  paid for it have the charge taken off their subscription, and its
  permissions are gone from roles and API keys.
- **Reports.** Sales by store day (gross, discounts, tax, refunds, net), totals
  by payment method, top products and a CSV download; stock value at cost; and
  hours worked with net sales per labor hour. Each section appears when its
  tool is on.

## Public website

The web app's front door (`apps/web/app/(site)`): a home page, Features,
Pricing, and **Start free trial** (`/start`). Prices come from
`GET /public/pricing`, which needs no sign-in and includes any changes the
super admin made, so the website always matches what companies are billed.

- **Signup** picks a plan (`/start?plan=growth` from a pricing card), an
  optional online store, the business name and, for new visitors, an account.
  It creates the business on that plan with the included tools on.
- **Free trial** opens the new business. **Subscribe now** goes straight to
  checkout; the plan is still free until the trial ends, and an online store's
  setup fee is charged then.
- **Email confirmation.** When new accounts must confirm their email, the
  choices wait in a cookie and `/start/confirm` finishes setup once the link
  is opened (the confirmation page links back to it).
- **Dashboards.** Signed-in visitors see *Your dashboard* in the header, which
  lists their businesses. Super admins also get the super admin dashboard
  from their account page and the businesses list.

## Subscription (billing)

- **Free trial, then a plan.** Every business gets 14 days free, then pays
  for one of three plans (in `packages/modules/src/plans.ts`):

  | Plan    | First location | Each extra location | Open registers per location |
  | ------- | -------------- | ------------------- | --------------------------- |
  | Starter | $39/mo         | $19/mo              | 1                           |
  | Growth  | $59/mo         | $29/mo              | 5                           |
  | Pro     | $79/mo         | $39/mo              | 10                          |

  Every plan includes the point of sale, product catalog, reports, customers,
  loyalty and purchase orders. Inventory, time clock, scheduling and
  gift cards are paid add-ons at $4.99/mo each, charged per active location
  (the super admin can change any of these prices). Opening a register
  past the plan's limit returns `409 register_limit`.
- **Website options.** Each is $9.99/mo for syncing (the plan's sync fee,
  the same on every plan): *Website sync* for a site the business already has
  (no setup fee), *Online store* (a simple store we set up, $399 once) or
  *Website + online store* (multi-page, $599 once). Any option unlocks website
  sync; without one, turning that tool on returns `409 website_addon_required`.
  A setup fee goes on the Checkout session, or on the next invoice if the
  business already subscribes. Setup fees already paid are remembered
  (`website_setup_paid_minor`), so switching only ever charges the difference.
  The pricing page's "custom website" line links to `CONTACT_EMAIL` when set.
- **Prices are editable.** The super admin changes plan prices, register
  limits and setup fees under Plans & prices, and moves any company between
  plans (a website option added there carries no setup fee). Subscriptions on
  a changed plan update in the background.
- **Stripe does the money.** Subscribing opens Stripe Checkout; invoices, cards
  and cancellation are in Stripe's customer portal. Ample POS creates its
  Stripe products and prices on first use (found by lookup key; a new price
  gets a new key, so existing prices are never edited). Every subscription
  carries the plan as its base item.
- **The plan follows the business.** Turning tools on or off, or adding and
  archiving locations, updates the subscription in the background (prorated),
  through the same outbox worker as Shopify sync.
- **Webhooks are a nudge.** `POST /webhooks/stripe-billing` checks the
  signature, then re-reads the customer's subscription from Stripe; the event
  body is never trusted for state.
- **Lapsed means read-only, not locked out.** If the trial ends without a
  subscription, or the subscription is canceled or unpaid, paid tools reject
  changes with `402 subscription_required` but everything stays viewable and
  included tools keep working. A failed payment (`past_due`) keeps working while
  Stripe retries, with a banner. Handhelds keep unsynced scans and send them
  once the business subscribes.
- The trial end is set by the database when a business is created; the API
  role cannot change it.

Locally, `BILLING_PROVIDER=simulated` subscribes without a card. For Stripe set
`BILLING_PROVIDER=stripe`, `BILLING_STRIPE_SECRET_KEY` and
`BILLING_STRIPE_WEBHOOK_SECRET`, and point a webhook (subscription, invoice
and checkout events) at `/webhooks/stripe-billing`. Turn on the customer
portal in the Stripe dashboard.

## Register app

The same Expo app becomes a register when it is paired as a *Register* device
(Devices → Register device → type Register); paired as a *Handheld* it counts
stock as before.

- **Selling.** Open the register with the starting cash, then scan (camera or a
  hardware scanner) or search by name to build the cart. *Charge* creates the
  sale on the server, which prices it (tax, rounding); payment can be cash,
  card, or both. Closing the register compares counted cash with expected.
- **More.** The *More* button opens a menu screen: Held sales and Return;
  Update products, Print tags and Receive a delivery; Card reader and Close
  register (each shown only when the person may use it).
- **Retries are safe.** The sale id and each payment id are made on the
  register, so a retried request after a dropped connection returns the same
  sale or payment instead of a second one. A declined card keeps its payment
  open, and *try again* resumes it. *Edit cart* voids the unpaid sale and
  starts a new one.
- **Card readers (Stripe Terminal).** Tap to Pay on the phone or tablet, or a
  Bluetooth reader such as the Stripe M2. The app asks our API for a
  connection token (`POST /terminal/connection-token`), so it never holds a
  Stripe key. Readers are registered to the store: the API creates a Stripe
  Terminal Location from the store's address the first time and updates it when
  the address changes. A store needs a street address (Locations page) before
  readers connect.
- **The reader is not the source of truth.** After the reader says approved,
  the app asks the server to re-read the PaymentIntent from Stripe, and only
  then is the sale paid (the payment webhook does the same).
- **Test mode.** With `PAYMENTS_PROVIDER=simulated` the payment screen shows
  Approve and Decline buttons instead of a reader. With Stripe test keys,
  *Use a simulated reader* connects Stripe's virtual reader.

The card reader SDK is native code, so card readers need a development or store
build (`npx expo run:ios`, `npx expo run:android`, or EAS Build); in Expo Go the
register still works with cash and the simulated processor. Android needs 8.0
(API 26) or newer.

## Printers

Devices → **Printers** keeps each location's receipt printers and tag (label)
printers, connected by **USB** (plugged into the register), a **network share**
(`\\PC\Printer` or `smb://pc/printer`) or an **IP address** (raw printing,
port 9100 by default). Each has a printer language (ESC/POS or Star for
receipts; ZPL, EPL or TSPL for tags; or the system print dialog) and a paper
or tag size. A receipt printer belongs to one register (at most one each);
tag printers belong to the location and are shared by every device there.
Devices learn theirs from `GET /device` (`printers`).

**Barcode scanners** (Symbol/Zebra and others; USB, Bluetooth or serial) can be
attached to any device at their location: registers, handhelds or kiosks,
more than one each (`/scanners`, `scanners` in `GET /device`). Revoking a
device frees its receipt printer and scanners.

**Printing from the tablet app.** The register app prints a receipt as soon as
a sale is paid, on the register's receipt printer, and opens the cash drawer
plugged into it for cash sales. *Print receipt* prints it again. **Print tags**
(register menu, or the handheld home screen) scans or searches products,
takes a number of copies, and prints on one of the location's tag printers.

- **IP printers** get raw commands straight over the network (port 9100):
  ESC/POS or Star for receipts, ZPL, TSPL or EPL for tags (`react-native-tcp-socket`).
- **USB, network share and "System print dialog" printers** go through the
  tablet's print service (Android printing, AirPrint), so the printer needs
  setting up on the tablet once.
- Without a receipt printer, *Print receipt* opens the print dialog as before.

The commands are built in `packages/receipts/src/printing.ts` (receipts at the
paper width, plain ASCII; tags with name, price and a Code 128 barcode that
narrows on small tags; long names shortened). The tablet keeps its last printer
list, so printing works offline. The TCP module is native: build a new version of
the app to get it. Sending print jobs from the register app is the next step;
this stores the setup the app will use.

## Mobile counting app

`apps/mobile` is an Expo (SDK 54) app for phones and rugged handhelds.

1. **Sign in** with your account (dev sign-in for now).
2. **Pair** the device: in the admin hub go to Devices → Register device
   (type *Handheld*) and scan the QR code it shows. The code carries the API
   address, the business and the device credential; the credential is kept in
   the phone's secure keychain. Revoking the device in the hub stops it at once.
3. **Count**: start or open a count for the device's location, then scan with
   the camera or a hardware scanner (which types the code and presses enter).

Counting works offline. The app downloads the catalog to look up barcodes
locally, and every scan is stored in SQLite with its own ID before it is sent.
The sync engine (`packages/sync`) retries when the network returns; the
server ignores entries it already has, so a lost response never double-counts.
Entries undone before syncing are never sent. If the count was closed on the
web in the meantime, its entries are shown as refused rather than lost.

**Receiving deliveries** (with Purchase orders on, for people who may
receive): *Receive a delivery* on the counts screen, or in the register's
*More* menu, lists the orders placed for the device's location. On an order,
each scan adds one of that item (an item that isn't on the order is called
out). Use − / + or type a number to adjust, or tap *Everything arrived*.
*Receive* puts the stock in, and item costs update unless turned off.
Receiving needs a connection. If it drops, the counts stay on screen and
the retry reuses the delivery's ID, so nothing is counted twice.

Run it with `pnpm --filter @pos/mobile start` and open it in Expo Go or a
development build. Set `PUBLIC_API_URL` for the web app (and the app's server
field) to an address the phone can reach, such as your machine's LAN IP.

## Accounts and sign-in

`AUTH_MODE=password` (the default) uses Ample POS's own accounts.

- **Accounts.** Anyone can create an account with an email and password (at
  least 10 characters). Owners then invite people to a business; an invitee
  creates an account and enters the invitation code. Accounts carried over
  from demo mode keep their businesses when the same email signs up.
- **Passwords** are hashed with scrypt (parameters stored per hash). The
  application role cannot read the credentials, session or reset tables; it
  only calls narrow database functions.
- **Sessions** are opaque tokens (`<id>.<secret>`, only a hash of the secret is
  stored) that last 30 days. Every request checks them, so *Sign out*,
  *Sign out on every device* and password changes take effect at once. The hub
  keeps the token in an httpOnly cookie; the app keeps it in the device keychain.
- **Guessing is throttled**: 10 wrong passwords lock an account for 15
  minutes, and failures are also limited per email and per network address
  (`TRUST_PROXY` says which proxies' `X-Forwarded-For` to believe).
- **Email verification** (on whenever email can be sent). New accounts get a
  confirmation link (valid 24 hours, *Send it again* on the businesses page).
  Until they confirm, they can't create a business or accept an invitation
  locked to their email; open invitation codes still work. Resetting a password
  through an emailed link also confirms the email, so someone who signed up
  with your address can be locked out by you resetting it. Without email
  nothing is held back, since there would be no way to confirm.
- **Changing email** (Your account page) needs the current password. With
  email available, a link goes to the new address and the change happens when
  it is opened; the old address is then told. Links already sent to the old
  address stop working. Without email the change is immediate.
- **Two-step sign-in** (Your account page, per account; recommended for
  owners): an authenticator app (RFC 6238 codes, 30-second steps, one step of
  clock drift) plus 10 one-time recovery codes, stored only as hashes. Signing
  in then takes the password, then a code; the two are linked by a challenge
  that expires after 10 minutes or 5 wrong codes. A code can't be reused.
  Password resets (emailed or from the Team page) still ask for the code, so an
  inbox alone doesn't open the account. Turning it off or making new recovery
  codes needs the password and a code. Someone who loses both their phone and
  their recovery codes can't be let back in from inside Ample POS yet.
- **Forgotten passwords.** With `RESEND_API_KEY` set, *Forgot password?* emails
  a link that works once for an hour. Without email, an owner (or anyone with
  *members.manage*) can create a one-time reset link on the Team page, valid 24
  hours, but only for members who belong to no other business, so one business
  can never take over an account used elsewhere. Resetting signs out every device.

### Team members with a PIN

The Team page has two tabs. **Invite** is the email invitation above. **Add**
creates someone by hand, for people without an email: a name, a role (any role
except Owner) and a starting PIN like 1234.

- **Signing in.** Each location gets its own staff sign-in link (Team → Add →
  *Make link*), meant to be bookmarked on that location's computer or tablet.
  People tap their name, type their PIN and land on *Clock in / out*, with that
  location chosen; *Done, sign out* returns to the names for the next person.
  The link works from anywhere. It holds 32 random bytes and only its hash is
  stored, so it is shown once; *Make a new link* stops the old one.
- **First sign-in.** A PIN a manager chose can't be used as is: the person
  must choose their own (4 to 8 digits, not one digit repeated and not a run
  like 1234 or 9876) before they are signed in.
- **Guessing.** 5 wrong PINs in a row lock that person for 15 minutes; 10 lock
  them until a manager sets a new starting PIN on the Team page, which also
  signs them out. Per address and per link there are further limits (30 and
  100 wrong PINs per 15 minutes). PINs are stored as scrypt hashes like
  passwords, never logged, and locks are in the audit log.
- **What a PIN opens.** A PIN sign-in lasts 12 hours and opens only the
  business it belongs to, with the person's role. It can't create a business,
  accept an invitation, or touch password or two-step settings. Suspending
  someone ends their PIN sign-ins at once. PIN members can't be made owners:
  owner powers stay behind an email and password.
- **On the tablet app.** A paired register or handheld works like a location's
  link: with no one signed in it shows *Who's signing in?*, people tap their
  name and type their PIN on the number pad (choosing their own the first
  time), and the device's location is where they sign in. The device's own
  pairing credential is what lets it ask (`/pin-device/people` and
  `/pin-device/login`). *More → Switch user* on the register (or the handheld's
  menu) ends that person's sign-in and brings the names back; the device stays
  paired, keeps its products, and an open register stays open for the next
  person. Count entries still waiting to upload must upload before switching,
  so they're saved under the right person. When a 12-hour PIN sign-in runs
  out, the register goes back to the names. *Sign in with email* is still there.

## Card payments (merchant setup)

Each business chooses how it takes cards on **Card payments** (account menu, top right)
(owners only, `pos.payments.manage`). Cash and gift cards work without either.

- **Ample POS payments (built-in):**
  - A Stripe **Express** account under the platform's Stripe account (Stripe
    Connect). *Set up with Stripe* creates the account and sends the owner to
    Stripe's hosted form (business details, bank account, ID check).
  - When they come back, or when Stripe sends `account.updated` to the Connect
    webhook, the status is re-read from Stripe. Card payments start once
    Stripe enables charges.
  - Payments are direct charges on the business's account (`Stripe-Account`
    header), so money goes straight to them and they pay Stripe's fees.
    **Ample POS takes no fee.**
  - *Payouts and balance* opens their Express dashboard.
- **Their own Stripe account:**
  - The owner pastes a secret or restricted key. It's checked with Stripe,
    stored encrypted with `SECRETS_KEY`, and never shown again.
  - Optionally they add a webhook in their own Stripe at
    `/api/webhooks/stripe/merchant/<business id>` with its signing secret.
- **Who gets the money:** a business that hasn't set up takes no cards with
  `PAYMENTS_PROVIDER=stripe`, so nothing lands in the platform account. The
  older `STRIPE_ACCOUNT` setting still sends everyone to one account. In
  development (`simulated`), businesses without a setup keep the simulator.
- **Refunds:** every card payment records the Stripe account that took it, so
  refunds and checks go back through that account even after the business
  switches setups. Each account also gets its own Stripe Terminal record of
  each store, for card readers.
- **Super admin:** the dashboard shows each company's setup (mode, account,
  whether Stripe lets it charge and pay out, what Stripe still needs, but never
  keys). It flags onboarding that's stuck or accounts Stripe disabled, and can
  switch a company's card payments off with a reason.

Platform settings: `STRIPE_SECRET_KEY` (with Connect enabled on that
account), `STRIPE_WEBHOOK_SECRET`, and `STRIPE_CONNECT_WEBHOOK_SECRET` for a
Connect webhook at `/api/webhooks/stripe-connect` listening to
`account.updated` and `payment_intent.*`.

### Helcim

A third choice, for businesses that use Helcim and its Smart Terminal or Card
Reader:

- **Connecting:** the owner pastes a Helcim API token (All Tools →
  Integrations → API Access Configuration, with General, Transaction
  Processing and Payment Hardware access). It's checked with Helcim and stored
  encrypted with `SECRETS_KEY`.
- **New Helcim accounts:** with `HELCIM_PARTNER_TOKEN` set, *Open a Helcim
  account* sends the owner to Helcim's sign-up under Ample POS, prefilled from
  the business when `HELCIM_PARTNER_API_TOKEN` is set. When Helcim approves the
  business, its partner webhook (`/api/webhooks/helcim/partner`, signed with
  `HELCIM_PARTNER_VERIFIER_TOKEN`) sends the account's token and the business
  switches to Helcim if cards were off.
- **Card readers:** each is added by the 4-character code it shows in Pairing
  mode, at a store, and can be paired with one register. A card payment goes to
  the register's reader, else the store's only reader; with several, the
  register asks which.
- **Payments:** Ample POS asks Helcim to put the amount on the reader, with the
  payment's id as Helcim's invoice number. The sale completes when the
  business's Helcim webhook (`/api/webhooks/helcim/merchant/<business id>`,
  Card Transaction and Terminal Cancel, signed with its verifier token) says the
  card went through, or when the register checks. Either way the result is read
  back from Helcim. A decline or a cancel on the reader ends the payment. If a
  card is approved after the cashier canceled, it goes back on the sale while
  the sale still needs it; otherwise the payment is flagged to refund in Helcim.
- **Webhook safety:** a Helcim delivery older than five minutes, or with a bad
  signature, is refused, and one sent again with the same webhook id is
  acknowledged without being handled twice. Every payment webhook address is
  rate-limited per sender, with a much smaller allowance for bad signatures.
- **Refunds:** credit cards are refunded through Helcim's Payment API.
  Helcim only refunds Interac debit on a reader with the customer's card, so
  a refund that goes back to debit asks for the reader first. The sale page
  sends the amount to the reader, waits for the card, and once Helcim
  confirms the money went back, records the refund. Nothing is recorded
  until then. If the card goes in after the cashier stopped waiting, the
  money is still found, and the sale page asks to record it. Helcim's refund
  carries no reference to the sale, so it's matched by the card and the
  amount. Helcim may refuse a debit refund until the day's batch is closed.
- Both registers take Helcim cards. Nothing connects to the tablet: the server
  puts the amount on the reader, and the register checks every couple of
  seconds until the customer pays, the card is declined or the cashier
  cancels. Pairing a reader with the tablet's register device (Card payments
  page) means it never asks which reader.

## Super admin dashboard

`/platform` is for Ample POS staff: everyone whose email is in
`PLATFORM_ADMIN_EMAILS` (comma-separated). With built-in accounts, that
account's email must be confirmed and two-step sign-in turned on, because
the dashboard can switch off any business. Admins get a *Super admin* button
on the *Your businesses* page.

- **Overview:** card setups (built-in, onboarding, own Stripe), monthly recurring revenue, companies by billing standing,
  sales processed across all companies per day (with signups), how customers
  paid, the busiest companies and open issues, over 7, 30 or 90 days.
- **Companies:** search by name, link or member email, and filter by trial,
  subscribed, payment failing, trial ended or suspended. Each company shows
  its MRR, last 30 days of sales, tools, stores, people, last activity and
  issues.
- **A company's page:**
  - its issues, sales and billing, people, stores and devices;
  - every transaction (how it was paid, refunds) and its recent activity;
  - **tools:** turn any tool on or off for this company, make it **free**
    here (on, not billed), or **block** it (off, and the company can't turn it
    back on);
  - **suspend** it with a reason: everyone is locked out (web, registers and
    handhelds) and sees the reason until it's restored. Nothing is deleted.
  - Changes show in the company's own audit log as made by "Ample POS support",
    and billing follows them.
- **Issues**, found from the data and cleared once fixed:
  - subscription payments failing, and trials ended without a subscription;
  - card payments failing (3+ a day) or stuck pending for over 30 minutes;
  - refunds the processor refused;
  - background jobs failing repeatedly;
  - Shopify connections in error, and unresolved store sync problems;
  - registers left open for over a day.
- **Activity:** every company's audit log in one feed, or one company's.
- **Modules & prices:**
  - Switch a module off for everyone. It disappears for every company and stops
    being billed until switched back on.
  - Change a module's monthly price, or clear it to go back to the built-in
    price. Subscriptions move to the new price at their next update.
- **Support view:** open any business read-only, exactly as its owner sees
  it, for an hour (`POST /platform/companies/:id/support` with a reason). The
  API lets the admin in as a non-member with every permission but refuses any
  change (`support_read_only`); it re-checks that they're still staff on every
  request. The visit and the reason go in the business's own audit log
  (`support.view_started` / `support.view_ended`). A banner in the business
  view says it's a support view, with a button to end it.
- **Free accounts:** make a business free (your own test businesses, staff,
  partners) with a reason. It's never billed, checkout is refused, and paid
  tools never go read-only (billing standing `free`). Ending it gives a
  14-day trial so nobody is locked out at once. Filter companies by *Free*.
- **Business details:** rename a business, move the end of its free trial
  (pick a date, or add 7/14/30/90 days, counted from today if it already
  ended; until it subscribes; up to a year out), and change its owner (an existing
  member; current owners step down to a role you choose, or stay owners).
- **People** (`/platform/users`): find anyone by name, email or business, or
  filter to unconfirmed emails, locked-out or turned-off accounts. For someone:
  their businesses and roles, how they sign in, and what support did. Support
  can make a password reset link (emailed, and shown to pass on; 24 hours),
  confirm their email, turn off two-step sign-in (signs them out everywhere),
  or turn the account off with a reason: they can't sign in, and existing
  sessions stop at once. Staff accounts can't be turned off.
- **Admin log:** every change made from the dashboard, and by whom.

The dashboard reads through its own database role, `pos_platform`. It's
created next to `pos_app` with the same password, and row-level security
applies to it too. Policies let it read every business. It can change only
tool settings, suspensions, the tool catalog and its own log, and can't read
passwords, sessions or two-step secrets.

## Import & export

Business → **Import & export** (needs `data.manage`, owners by default) brings
a business's data in from another system, starting with **QuickBooks POS**.

- **Files:** Excel workbooks (.xlsx, first sheet; date cells become dates) or CSV / tab-separated
  exports of the item list (products and stock), the customer list, the vendor list,
  gift card balances, loyalty points, or sales history. The .xlsx reader is built
  in (no dependency): shared and inline strings, numbers, booleans and dates.
  Up to 20,000 rows and 10 MB per file. Excel files are saved as CSV first.
- **Presets** match column names: QuickBooks POS (Item Number, Item Name,
  Attribute, Size, Department Name, Regular Price, Average Unit Cost, UPC,
  Alternate Lookup, Qty 1, First/Last Name, EMail, Phone 1, Company...), our
  own export columns, or a best guess for other systems. Any column can be
  re-mapped on the preview.
- **Preview first:** every row is marked new, update or skipped (with the reason),
  and nothing is saved until *Import*. Items match existing ones by SKU / item
  number, then barcode; customers by email, then phone; suppliers by name.
  Items with an attribute or size become variants of one product.
- **Stock:** quantities are set (not added) at the chosen location, as one stock
  adjustment.
- **Big imports** run in the background, in one transaction, so a run that's
  cut off saves nothing. A running import touches a heartbeat every 30
  seconds; if Ample POS restarts under it (an update, for example), the
  heartbeat stops and within two minutes the import is back at preview, saying
  so, and can be run again. The Migration Assistant (1.0.16 and later) starts
  that part again by itself, up to twice.
- **Parts that can't be previewed** (Ample POS briefly unavailable, answering
  502, 503 or 504) are sent again by the Migration Assistant (1.0.17 and
  later) up to three times. One that still fails is named in the log, and
  *Import everything* sends it again before importing it, so no part is left
  out quietly.
- **Items with vendors** (Purchase orders on) are saved in groups of 500 like
  other items: missing vendors are created, and each item's vendor, part
  number and cost are set as its main supplier together.
- **Undo:** each import records what it created and the values it changed
  (`import_batch_items`), so it can be undone. New products are archived and
  their barcodes freed, changed values restored, the stock adjustment reversed,
  and new customers removed unless they've bought something since.
- **Undo all** (Import & export, *Start over*): undoes every finished import,
  newest first, each in its own transaction, in the background, after the
  owner types UNDO ALL. One cut off by a restart stays undone; starting again
  finishes the rest. Refused while an import is running.
- **Gift cards** (needs Gift cards on): matched by code. A new card is loaded
  with the file's balance; an existing one gets an adjustment up or down to it.
  Undo voids new cards that haven't been spent and reverses the adjustments.
- **Loyalty points** (needs Loyalty on): matched to an existing customer by
  email, then phone, then a name only one customer has. The file's points
  become one open dollar reward at the points rate (100 points = $5 unless
  changed) and the customer joins the program. Importing again replaces an
  unused reward from an earlier points import; undo voids the reward (unless
  it was used) and puts back the one it replaced.
- **Transaction history** goes into `sales_history`, not `sales`: it never touches
  stock, payments, tills or receipts numbering. Lines are linked to products by
  SKU and to customers by email or name where they match. It counts in
  `/reports/sales` (days, totals with `importedMinor`, top products) and shows
  on the customer page as *Before Ample POS*. Undo deletes the batch's lines.
- **More QuickBooks POS data:** the item list's Price 2–5, Vendor Name, Order
  Cost and Reorder Point set the item's level prices (`variant_prices`), its
  supplier with their cost (`supplier_products`, needs Purchasing; a missing
  supplier is created) and its reorder point at the chosen location
  (`reorder_points`). The customer list's Store Credit and Account Balance set
  the customer's balances (`customer_account_entries`, append-only, set by the
  difference like loyalty), and Account Limit, Price Level and Discount % their
  pricing. All of it is undone with the import. Price levels 2–5 can be renamed
  (`PUT /catalog/price-levels`, Products → *Price level names*); each product's
  page edits level prices, suppliers and reorder points
  (`/catalog/variants/:id/{details,prices,suppliers,reorder-points}`); Stock
  levels shows reorder points and filters to *Low stock only*
  (`GET /inventory/levels?low=true`); the customer page shows and adjusts store
  credit and the charge account (`POST /customers/:id/accounts/:account/adjust`).
- **At the register:** with a customer on the sale, it can be paid with their
  store credit (`method: 'store_credit'`, up to the balance) or charged to their
  account (`method: 'charge'`, only with an account limit set, and only up to
  it). Both are payments linked to the customer (`payments.customer_id`) and
  entries in `customer_account_entries` (`kind: 'sale'`, with the sale and
  payment). Canceling the payment or voiding the sale puts them back, and a
  refund sends money back to the account it came from (`kind: 'refund'`). A
  **payment on account** is a sale line like a gift card
  (`{ accountPayment: { amountMinor } }`, no tax, up to what's owed), paid with
  any tender except the same charge account; it comes off the balance when the
  sale is paid (`kind: 'payment'`) and goes back on if refunded. Receipts show
  the balances left, register totals add store credit and charges, and a
  customer with a balance can't be deleted.
- **Customer pricing at checkout:** a sale with a customer on a price level
  charges that level's price for items that have one (others stay at the
  regular price), and their discount % comes off each item after any discount
  the cashier gave (`sale_lines.price_level`, `customer_discount_minor`, part of
  `discount_minor` like a loyalty reward; `sales.price_level`,
  `customer_discount_bps`). Changing an unpaid sale's customer prices it again,
  keeping the cashier's discounts; once money is taken, prices stay. The web
  register previews it (`GET /customers/:id/pricing?variantIds=`), and receipts
  say "Wholesale prices · 10% customer discount".
- **Item photos and Cloudflare R2:** photos uploaded in Ample POS are re-encoded
  as WebP (a large copy and a 160px list copy). With the five `R2_*` settings
  they're saved to an R2 bucket as `<tenant>/<product>/<photo>.webp` and
  `-thumb.webp`, and browsers load them from the bucket's public domain
  (`product_images.storage_key`, `external_url`); without them they stay in the
  database. Replacing or removing a photo deletes its R2 copies. A connected
  app can also send photo links (`imageUrls`): kept as the address, shown from
  their host, never fetched by the server. `node dist/photos-to-r2.js --apply`
  (in apps/api, with `ADMIN_DATABASE_URL` and the R2 settings) copies photos
  still in the database to R2 and keeps the database copies as a backup.
- **Sale prices:** a variant's sale price (`sale_price_minor`) is charged
  instead of its regular price while it's in effect: from `sale_starts_on` to
  `sale_ends_on`, both inclusive and either open-ended, counted in the store's
  time zone. A customer on a price level pays the lower of their level's price
  and the sale price. Catalog reads give the registers today's price as
  `currentPriceMinor` (with `onSale`); `priceMinor` stays the regular price.
  Variants also keep a retail ("compare at") price, weight (lb) and dimensions
  (in), and products a second category and a condition (migration 0058).
- **Reorder suggestions** (Purchasing → *Reorder suggestions*,
  `GET /purchase-orders/reorder?locationId=`): items at or below their reorder
  point at a location once open orders (drafts included) are counted, grouped
  by main supplier with their part number and cost. Each item suggests its
  reorder quantity, or enough to get back above the point. Tick items, adjust
  quantities, and each group becomes a draft purchase order. Stock levels'
  *Low stock only* view links there.
- **Migration Assistant** (`apps/migration-assistant`): a Windows app run on
  the QuickBooks POS computer. It reads items (with level prices, vendor,
  order cost and reorder point), departments, stock, customers (with store
  credit, account balance and pricing), vendors and sales history through the QuickBooks POS SDK and sends them
  through these same imports (as QuickBooks POS columns), so preview, undo and
  the reconciliation report work the same. It pairs with a one-time code
  (Import & export → *Make a pairing code*, `POST
  /migration/assistant/pairing-codes`, valid 15 minutes) that it trades for an
  import-only API key (`POST /migration/assistant/pair`). The deploy builds the
  `.exe` (Dockerfile) and Import & export offers the download. See its README
  for the first test on a store PC.
- **Reconciliation** (`GET /migration/reconciliation`, Import & export → *Check
  the migration*): for each import, what the file said against what Ample POS
  has now, found the same way the import matched them. Items, units on hand,
  inventory value at cost and at retail; customers; suppliers; gift cards and
  balances owed; rewards from loyalty points; store credit and charge account
  balances; sales lines, receipts, sales and tax.
  Every line that differs (missing, price, cost, on hand, balance, points) is
  listed, and the whole report downloads as CSV. The owner signs it off
  (`POST /migration/sign-off`); the report is kept with the sign-off
  (`migration_signoffs`) and audited. Import files are kept after importing
  for this.
- **Export** (`GET /exports/{products,customers,suppliers}.csv`) writes the
  same columns the import reads, so a file can be edited and imported back.
  Cells that look like spreadsheet formulas are written as text.

## API for other apps

A business can connect its own systems (a hub, an ERP, a supplier feed) under
**API & webhooks** in the dashboard. The public guide is at `/developers`.

- **API keys** (`ak_<id>_<secret>`) belong to one business and are sent as
  `Authorization: Bearer`. No `X-Tenant-Id` is needed. A key acts for the
  person who created it with the permissions chosen for it, and never more
  than that person has now; read-only keys can't change anything. Only a hash
  is stored. Keys can't manage keys or reach routes outside the business, and
  stop working if the creator leaves. Requests are audited with the key.
- **Every existing endpoint works with a key.** For pushing data in, there are
  two bulk endpoints: `POST /integrations/products/upsert` (by SKU, up to
  500 rows) and `POST /integrations/inventory/levels` (set on-hand counts,
  recorded as one adjustment). Each row succeeds or fails on its own.
- **Change feed.** `GET /events?after=<id>` lists public events (products,
  variants, `inventory.changed` with the new on-hand count, sales, customers,
  purchase orders, locations) oldest first. Keys only see the types their
  permissions allow.
- **Webhooks.** The same events are POSTed to each registered URL with an
  `Ample-Signature: t=…,v1=<HMAC-SHA256 of "t.body">` header, from the
  worker. Failures retry with backoff for about a day, then show as failed with
  a retry button. Events and deliveries are written in the same transaction as
  the change. Webhook URLs on private networks are refused (set
  `WEBHOOK_ALLOW_PRIVATE=true` only for local development). Signing secrets are
  sealed with `SECRETS_KEY` when it's set.

## Deploying to Render

`render.yaml` is a Render Blueprint: one Docker web service and one Postgres
database. In Render choose **New → Blueprint**, connect this GitHub repository
and apply. The first deploy builds the image, creates the restricted database
role, runs the migrations and starts the app at `https://<service>.onrender.com`.

- One container runs both parts (`deploy/start.mjs`): the admin hub on the
  public port and the API on an internal one. The hub forwards `/api/*` to the
  API, so phones pair with and webhooks go to `https://<service>.onrender.com/api`.
- **Custom domain:** the Blueprint's `domains` adds `amplepos.net` (Render adds
  `www.amplepos.net`, redirecting to it) and `PUBLIC_URL=https://amplepos.net`
  makes emailed links, device pairing, webhooks and the Migration Assistant
  use it. Point DNS at Render: for the root domain an `A` record to Render's
  load balancer IP (shown on the service's Custom Domains page) or an
  `ALIAS`/`ANAME`/flattened `CNAME` to `<service>.onrender.com`, and a `CNAME`
  for `www` to `<service>.onrender.com`. Render issues the HTTPS certificate
  once DNS resolves. The `.onrender.com` address keeps working.
- Migrations run on every start and are skipped when already applied.
- Secrets (`APP_DB_PASSWORD`, `SECRETS_KEY`) are generated by Render. Stripe and Shopify keys are added later in the service's Environment
  settings; webhook addresses are under `/api/webhooks/...`.
- Set `PLATFORM_ADMIN_EMAILS` to your own email to use the super admin
  dashboard (see *Super admin dashboard*).
- Sign-in uses built-in accounts (see *Accounts and sign-in*). Add
  `RESEND_API_KEY` and `EMAIL_FROM` to let people reset forgotten passwords by
  email. With a Resend key set, new accounts must confirm their email before
  creating a business, so `EMAIL_FROM` must be on a domain verified in Resend;
  until then Resend only delivers to your own Resend account's address. The
  super admin's **Email** page shows the setup, sends a test email (showing
  Resend's own error), and can confirm someone's address by hand.
- The Blueprint uses Render's smallest paid plans: `0.5c-512mb` for the web
  service ($7/month) and `0.1c-256mb` for Postgres ($6/month, 15 GB disk).
  Free plans sleep after 15 idle minutes (background jobs pause) and the free
  database is deleted 30 days after it's created, which takes the app down.
  A Blueprint sync changes the plan of an existing database; Render keeps its
  data, but a database can't go back to a legacy plan once moved.

Build and run the same image locally with
`docker build -t ample-pos . && docker run -p 3000:3000 -e ADMIN_DATABASE_URL=... -e APP_DB_PASSWORD=... ample-pos`.

## Running locally

Requires Node 22+, pnpm 10 and Postgres 16 (or `docker compose up -d`).

```bash
cp .env.example .env
pnpm install
pnpm build
pnpm db:setup          # creates the pos_app role and runs migrations
pnpm --filter @pos/api start
pnpm --filter @pos/web start   # http://localhost:3000
```

Create an account on the sign-in page. `AUTH_MODE=dev` instead lets anyone
sign in as any email (handy for quick local experiments only), and
`AUTH_MODE=jwks` accepts tokens from an external identity provider (Clerk,
Auth0 or similar) via `AUTH_JWKS_URL` and `AUTH_ISSUER`. To try confirmation
and reset emails locally, set `EMAIL_DEV_LOG=true`: emails are printed to the
API's log instead of sent (refused in production).

## Tests

```bash
pnpm test
```

API tests run against a real Postgres. They recreate a `pos_hub_test` database
using `TEST_ADMIN_DATABASE_URL` (default
`postgres://postgres:postgres@localhost:5432/postgres`).

## Adding a module

1. Add its definition (dependencies, permissions, nav) to `packages/modules/src/registry.ts`.
2. Add tables in a new migration with the `tenant_isolation` policy and `pos_app` grants.
3. Add controllers guarded with `@RequireModule('<id>')` and `@RequirePermission(...)`.
4. Record changes with `Events.record(...)` so they reach the audit log and outbox.
