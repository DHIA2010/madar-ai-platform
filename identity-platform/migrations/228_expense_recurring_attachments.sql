-- Expenses: receipts attached to an expense, and expenses that repeat.

-- The receipt or invoice files of an expense (private files, read back through the server).
alter table expenses add column if not exists attachment_urls jsonb not null default '[]'::jsonb;
-- Set on an expense that a repeating expense created.
alter table expenses add column if not exists recurrence_id uuid;

-- An expense that repeats (rent, salaries, a subscription): Madar adds one expense on each due
-- date, from start_date on, until end_date when there is one.
create table if not exists expense_recurrences (
  id uuid primary key,
  organization_id uuid not null references organizations(id),
  workspace_id uuid not null references workspaces(id),
  category_id uuid not null references expense_categories(id),
  name text not null,
  amount numeric(14,2) not null check (amount > 0),
  payment_method varchar(16) not null,
  tax_inclusive boolean not null default false,
  notes text,
  -- weekly | monthly | quarterly | yearly
  frequency varchar(12) not null,
  start_date date not null,
  -- The next due date; null once the last one has been added.
  next_date date,
  end_date date,
  -- How many expenses it has added so far (the next one is start_date + this many periods).
  occurrences integer not null default 0,
  -- active | paused | ended
  status varchar(8) not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_expense_recurrences_org
  on expense_recurrences(organization_id) where deleted_at is null;

-- One expense for each due date of a repeating expense, however many times it is asked for.
create unique index if not exists uq_expenses_recurrence_day
  on expenses(recurrence_id, expense_date) where recurrence_id is not null;
