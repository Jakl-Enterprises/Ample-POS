-- WooCommerce stores can be connected alongside Shopify (one of each per business;
-- the existing integration_connections_one_active index is per provider).
-- Additive: widens a check constraint. No rows change.
alter table integration_connections drop constraint integration_connections_provider_check;
alter table integration_connections add constraint integration_connections_provider_check check (provider in ('shopify', 'woocommerce'));
