-- The Electronic Menu, second step: a customer who orders for pickup is saved in the business's
-- customers (marked as coming from the menu), an order is closed by its payment, and each
-- rating keeps the time it was given.

-- Where a customer first came from, when an app added them by itself ('menu'). Null: added by
-- the staff, an import, or another app that does not say.
alter table customers add column if not exists source varchar(20);

alter table menu_orders add column if not exists customer_id uuid;
alter table menu_orders add column if not exists rated_at timestamptz;
