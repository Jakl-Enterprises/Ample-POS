-- Custom items and price overrides at the register.
--   Custom item: an item line with no product (variant_id null), never tracked in stock.
--   Price override: an item line sold at a price the cashier typed; original_price_minor
--   keeps the catalog price it replaced, for the audit log and reports.
alter table sale_lines add column original_price_minor bigint check (original_price_minor >= 0);

alter table sale_lines drop constraint sale_lines_kind;
alter table sale_lines add constraint sale_lines_kind check (
  (kind = 'item' and gift_card_code is null
    and (variant_id is not null or (track_inventory = false and original_price_minor is null)))
  or (kind = 'gift_card' and variant_id is null and gift_card_code is not null and discount_minor = 0 and tax_minor = 0 and quantity = 1)
  or (kind = 'account_payment' and variant_id is null and gift_card_code is null and discount_minor = 0 and tax_minor = 0 and quantity = 1)
);

-- New permission. Roles made from now on get it from the Manager template; this gives it
-- to the Manager role of businesses that already exist.
update roles set permissions = array_append(permissions, 'pos.price_override')
where key = 'manager' and is_system and not ('pos.price_override' = any (permissions));
