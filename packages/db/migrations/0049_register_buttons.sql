-- Register buttons: the products a business chooses to show as buttons on the register,
-- in the order it sets. quick_key still says whether a product has a button;
-- quick_key_position is where it sits (0 first).
-- Additive: a new nullable column. Products that already had a button keep it,
-- in name order as before. pos_app already has update on products.
alter table products add column quick_key_position integer check (quick_key_position >= 0);

update products p set quick_key_position = o.n
from (
  select id, (row_number() over (partition by tenant_id order by lower(name), id) - 1)::int as n
  from products where quick_key
) o
where p.id = o.id;
