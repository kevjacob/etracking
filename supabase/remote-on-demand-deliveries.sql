-- Run in hosted Supabase SQL Editor (and local Studio) so mobile + website share jobs.

create table if not exists public.on_demand_deliveries (
  id uuid primary key default gen_random_uuid(),
  job_no text not null default '',
  customer_name text not null default '',
  contact_phone text not null default '',
  pickup_address text not null default '',
  dropoff_address text not null default '',
  requested_date date,
  requested_slot text not null default '',
  status text not null default 'Requested',
  status_updated_at timestamptz not null default now(),
  assigned_driver_id uuid references public.employees(id),
  vehicle text not null default '',
  dmr_dsr_name text not null default '',
  remark text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.on_demand_deliveries add column if not exists vehicle text not null default '';
alter table public.on_demand_deliveries add column if not exists dmr_dsr_name text not null default '';
alter table public.on_demand_deliveries add column if not exists estimated_pallets integer;

create index if not exists on_demand_deliveries_created_at_idx
  on public.on_demand_deliveries (created_at desc);

alter table public.on_demand_deliveries enable row level security;

drop policy if exists "Allow all for anon" on public.on_demand_deliveries;
create policy "Allow all for anon"
  on public.on_demand_deliveries for all to anon using (true) with check (true);

drop policy if exists "Allow all for authenticated" on public.on_demand_deliveries;
create policy "Allow all for authenticated"
  on public.on_demand_deliveries for all to authenticated using (true) with check (true);

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'on_demand_deliveries'
  ) then
    execute 'alter publication supabase_realtime add table public.on_demand_deliveries';
  end if;
end $$;

notify pgrst, 'reload schema';
