-- More item details for the Items sidebar: a second category and the item's
-- condition on the product; a sale price (optionally limited to a date range),
-- a retail ("compare at") price, weight and dimensions on each variant.
-- While a sale price is in effect the register charges it instead of the
-- regular price. Sale dates are days in the business's time zone, both inclusive.
alter table products
  add column category2 text check (char_length(category2) <= 100),
  add column condition text check (char_length(condition) <= 50);

alter table product_variants
  add column sale_price_minor bigint check (sale_price_minor >= 0),
  add column sale_starts_on date,
  add column sale_ends_on date,
  add column retail_minor bigint check (retail_minor >= 0),
  add column weight_lb numeric(10, 3) check (weight_lb >= 0),
  add column length_in numeric(10, 2) check (length_in >= 0),
  add column width_in numeric(10, 2) check (width_in >= 0),
  add column height_in numeric(10, 2) check (height_in >= 0),
  add constraint product_variants_sale_dates check (sale_ends_on is null or sale_starts_on is null or sale_ends_on >= sale_starts_on);
