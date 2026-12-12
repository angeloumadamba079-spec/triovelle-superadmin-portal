-- Module tables for the TRIOVELLE portal.
-- Apply in the Supabase SQL editor after confirming organizations has an id primary key.
-- The organization_id type is read from the existing organizations.id column so foreign
-- keys work whether that key is UUID, integer, or another supported PostgreSQL type.
-- Inspect the existing schema and policies before applying:
-- select table_name, column_name, data_type
-- from information_schema.columns
-- where table_schema = 'public'
-- order by table_name, ordinal_position;
-- select tc.table_name, kcu.column_name, ccu.table_name as referenced_table,
--        ccu.column_name as referenced_column
-- from information_schema.table_constraints tc
-- join information_schema.key_column_usage kcu
--   on tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema
-- join information_schema.constraint_column_usage ccu
--   on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
-- where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public';

create or replace function public.is_trio_super_admin()
returns boolean
language sql
stable
as $$
    select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'super_admin';
$$;

revoke all on function public.is_trio_super_admin() from public;
grant execute on function public.is_trio_super_admin() to authenticated;

do $$
declare
    org_id_type text;
begin
    select format_type(attribute.atttypid, attribute.atttypmod)
    into org_id_type
    from pg_attribute attribute
    where attribute.attrelid = 'public.organizations'::regclass
      and attribute.attname = 'id'
      and attribute.attnum > 0
      and not attribute.attisdropped;

    if org_id_type is null then
        raise exception 'public.organizations must have an id column before applying this migration';
    end if;

    execute format($ddl$
        create table if not exists public.products (
            id uuid primary key default gen_random_uuid(),
            organization_id %1$s not null references public.organizations(id) on delete restrict,
            product_name text not null,
            description text,
            category text not null,
            price numeric(12,2) not null check (price >= 0),
            status text not null default 'Active' check (status in ('Active', 'Inactive')),
            created_at timestamptz not null default now(),
            updated_at timestamptz not null default now(),
            unique (organization_id, id)
        )
    $ddl$, org_id_type);

    execute format($ddl$
        create table if not exists public.staff_profiles (
            id uuid primary key references auth.users(id) on delete cascade,
            organization_id %1$s not null references public.organizations(id) on delete restrict,
            full_name text not null,
            email text not null unique,
            role text not null check (role in ('organization_admin', 'staff')),
            status text not null default 'Active' check (status in ('Active', 'Inactive')),
            created_at timestamptz not null default now(),
            updated_at timestamptz not null default now()
        )
    $ddl$, org_id_type);

    execute format($ddl$
        create table if not exists public.customers (
            id uuid primary key default gen_random_uuid(),
            organization_id %1$s not null references public.organizations(id) on delete restrict,
            customer_name text not null,
            email text,
            phone text,
            address text,
            created_at timestamptz not null default now(),
            updated_at timestamptz not null default now(),
            unique (organization_id, id)
        )
    $ddl$, org_id_type);

    execute format($ddl$
        create table if not exists public.transactions (
            id uuid primary key default gen_random_uuid(),
            organization_id %1$s not null references public.organizations(id) on delete restrict,
            customer_id uuid,
            transaction_number text not null unique,
            total_amount numeric(12,2) not null default 0 check (total_amount >= 0),
            payment_method text not null,
            status text not null default 'Pending'
                check (status in ('Pending', 'Processing', 'Completed', 'Cancelled', 'Refunded')),
            created_at timestamptz not null default now(),
            updated_at timestamptz not null default now(),
            unique (organization_id, id),
            foreign key (organization_id, customer_id)
                references public.customers(organization_id, id) on delete restrict
        )
    $ddl$, org_id_type);

    execute format($ddl$
        create table if not exists public.transaction_items (
            id uuid primary key default gen_random_uuid(),
            organization_id %1$s not null references public.organizations(id) on delete restrict,
            transaction_id uuid not null,
            product_id uuid,
            quantity integer not null check (quantity > 0),
            unit_price numeric(12,2) not null check (unit_price >= 0),
            created_at timestamptz not null default now(),
            foreign key (organization_id, transaction_id)
                references public.transactions(organization_id, id) on delete cascade,
            foreign key (organization_id, product_id)
                references public.products(organization_id, id) on delete restrict
        )
    $ddl$, org_id_type);

    execute format($ddl$
        create table if not exists public.inventory_items (
            id uuid primary key default gen_random_uuid(),
            organization_id %1$s not null references public.organizations(id) on delete restrict,
            product_id uuid not null,
            available_quantity integer not null default 0 check (available_quantity >= 0),
            minimum_stock integer not null default 0 check (minimum_stock >= 0),
            created_at timestamptz not null default now(),
            updated_at timestamptz not null default now(),
            foreign key (organization_id, product_id)
                references public.products(organization_id, id) on delete restrict,
            unique (organization_id, product_id)
        )
    $ddl$, org_id_type);

    execute format($ddl$
        create table if not exists public.inventory_adjustments (
            id uuid primary key default gen_random_uuid(),
            inventory_id uuid not null references public.inventory_items(id) on delete restrict,
            quantity_delta integer not null check (quantity_delta <> 0),
            note text not null,
            actor_id uuid references auth.users(id) on delete set null,
            created_at timestamptz not null default now()
        )
    $ddl$, org_id_type);

    execute format($ddl$
        create table if not exists public.activity_logs (
            id uuid primary key default gen_random_uuid(),
            actor_id uuid references auth.users(id) on delete set null,
            organization_id %1$s references public.organizations(id) on delete set null,
            activity_type text not null,
            description text not null,
            table_name text not null,
            record_id text,
            metadata jsonb not null default '{}'::jsonb,
            created_at timestamptz not null default now()
        )
    $ddl$, org_id_type);
end
$$;

create table if not exists public.system_settings (
    setting_key text primary key,
    setting_value jsonb not null,
    updated_by uuid references auth.users(id) on delete set null,
    updated_at timestamptz not null default now()
);

create index if not exists products_org_idx on public.products(organization_id);
create index if not exists staff_profiles_org_idx on public.staff_profiles(organization_id);
create index if not exists customers_org_idx on public.customers(organization_id);
create index if not exists transactions_org_date_idx on public.transactions(organization_id, created_at desc);
create index if not exists transactions_customer_idx on public.transactions(customer_id);
create index if not exists transaction_items_transaction_idx on public.transaction_items(transaction_id);
create index if not exists inventory_org_idx on public.inventory_items(organization_id);
create index if not exists inventory_adjustments_item_date_idx on public.inventory_adjustments(inventory_id, created_at desc);
create index if not exists activity_logs_date_idx on public.activity_logs(created_at desc);
create index if not exists activity_logs_org_idx on public.activity_logs(organization_id);

-- Use a generated trigger function to cast the organization key to its actual DB type.
do $$
declare
    org_id_type text;
    table_name text;
begin
    select format_type(attribute.atttypid, attribute.atttypmod)
    into org_id_type
    from pg_attribute attribute
    where attribute.attrelid = 'public.organizations'::regclass
      and attribute.attname = 'id'
      and attribute.attnum > 0
      and not attribute.attisdropped;

    execute format($fn$
        create or replace function public.record_module_activity_typed()
        returns trigger
        language plpgsql
        security definer
        set search_path = public, pg_temp
        as $body$
        declare
            source_row jsonb;
            old_row jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
            new_row jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
            changed_keys jsonb;
            organization_key %1$s;
        begin
            source_row := case when tg_op = 'DELETE' then old_row else new_row end;
            if tg_table_name = 'organizations' then
                organization_key := nullif(source_row ->> 'id', '')::%1$s;
            else
                organization_key := nullif(source_row ->> 'organization_id', '')::%1$s;
            end if;
            if tg_table_name = 'inventory_adjustments' then
                select organization_id into organization_key
                from public.inventory_items
                where id = (source_row ->> 'inventory_id')::uuid;
            elsif tg_table_name = 'transaction_items' then
                select organization_id into organization_key
                from public.transactions
                where id = (source_row ->> 'transaction_id')::uuid;
            end if;
            if tg_op = 'INSERT' then
                select coalesce(jsonb_agg(keys.key), '[]'::jsonb) into changed_keys
                from jsonb_object_keys(new_row) as keys(key);
            elsif tg_op = 'DELETE' then
                select coalesce(jsonb_agg(keys.key), '[]'::jsonb) into changed_keys
                from jsonb_object_keys(old_row) as keys(key);
            else
                select coalesce(jsonb_agg(new_values.key), '[]'::jsonb) into changed_keys
                from jsonb_each(new_row) as new_values
                where old_row -> new_values.key is distinct from new_values.value;
            end if;
            if tg_table_name = 'staff_profiles' and auth.uid() is null then
                return case when tg_op = 'DELETE' then old else new end;
            end if;
            insert into public.activity_logs (
                actor_id, organization_id, activity_type, description,
                table_name, record_id, metadata
            ) values (
                auth.uid(), organization_key, tg_table_name || '_' || lower(tg_op),
                initcap(lower(tg_op)) || ' ' || replace(tg_table_name, '_', ' '),
                tg_table_name, source_row ->> 'id',
                jsonb_build_object('changed_columns', changed_keys)
            );
            return case when tg_op = 'DELETE' then old else new end;
        end;
        $body$;
    $fn$, org_id_type);

    foreach table_name in array array[
        'organizations', 'products', 'staff_profiles', 'customers',
        'transactions', 'transaction_items', 'inventory_items',
        'inventory_adjustments', 'system_settings'
    ] loop
        if to_regclass('public.' || table_name) is not null then
            execute format('drop trigger if exists %I on public.%I', table_name || '_activity_audit', table_name);
            execute format(
                'create trigger %I after insert or update or delete on public.%I for each row execute function public.record_module_activity_typed()',
                table_name || '_activity_audit', table_name
            );
        end if;
    end loop;
end
$$;

grant all on public.products, public.staff_profiles, public.customers,
    public.transactions, public.transaction_items, public.inventory_items,
    public.inventory_adjustments, public.activity_logs, public.system_settings
to service_role;

create or replace function public.prevent_activity_log_mutation()
returns trigger
language plpgsql
as $$
begin
    raise exception 'Activity log records are immutable';
end;
$$;

drop trigger if exists activity_logs_immutable on public.activity_logs;
create trigger activity_logs_immutable
before update or delete on public.activity_logs
for each row execute function public.prevent_activity_log_mutation();

create or replace function public.require_inventory_adjustment()
returns trigger
language plpgsql
as $$
begin
    if new.available_quantity is distinct from old.available_quantity
       and coalesce(current_setting('app.inventory_adjustment', true), '') <> 'on' then
        raise exception 'Change stock through adjust_inventory_stock so an adjustment is recorded';
    end if;
    return new;
end;
$$;

drop trigger if exists inventory_quantity_requires_adjustment on public.inventory_items;
create trigger inventory_quantity_requires_adjustment
before update of available_quantity on public.inventory_items
for each row execute function public.require_inventory_adjustment();

create or replace function public.adjust_inventory_stock(
    p_inventory_id uuid,
    p_quantity_delta integer,
    p_note text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    current_quantity integer;
begin
    if not public.is_trio_super_admin() then
        raise exception 'Only a super admin can adjust inventory';
    end if;
    if p_quantity_delta = 0 or nullif(trim(p_note), '') is null then
        raise exception 'A non-zero quantity and reason are required';
    end if;
    select available_quantity into current_quantity
    from public.inventory_items
    where id = p_inventory_id
    for update;
    if not found then
        raise exception 'Inventory item not found';
    end if;
    if current_quantity + p_quantity_delta < 0 then
        raise exception 'An inventory adjustment cannot make stock negative';
    end if;
    perform set_config('app.inventory_adjustment', 'on', true);
    update public.inventory_items
    set available_quantity = current_quantity + p_quantity_delta,
        updated_at = now()
    where id = p_inventory_id;
    insert into public.inventory_adjustments (
        inventory_id, quantity_delta, note, actor_id
    ) values (p_inventory_id, p_quantity_delta, trim(p_note), auth.uid());
end;
$$;

revoke all on function public.adjust_inventory_stock(uuid, integer, text) from public;
grant execute on function public.adjust_inventory_stock(uuid, integer, text) to authenticated;

do $$
declare
    table_name text;
begin
    foreach table_name in array array[
        'products', 'staff_profiles', 'customers', 'transactions',
        'transaction_items', 'inventory_items', 'inventory_adjustments',
        'activity_logs', 'system_settings'
    ] loop
        execute format('alter table public.%I enable row level security', table_name);
        execute format('drop policy if exists %I on public.%I', table_name || '_super_admin_all', table_name);
        execute format('drop policy if exists %I on public.%I', table_name || '_super_admin_read', table_name);
        if table_name = 'activity_logs' then
            execute format(
                'create policy %I on public.%I for select to authenticated using (public.is_trio_super_admin())',
                table_name || '_super_admin_read', table_name
            );
            execute format('revoke insert, update, delete on public.%I from authenticated', table_name);
            execute format('grant select on public.%I to authenticated', table_name);
        elsif table_name = 'staff_profiles' then
            execute format(
                'create policy %I on public.%I for select to authenticated using (public.is_trio_super_admin())',
                table_name || '_super_admin_read', table_name
            );
            execute format('revoke insert, update, delete on public.%I from authenticated', table_name);
            execute format('grant select on public.%I to authenticated', table_name);
        else
            execute format(
                'create policy %I on public.%I for all to authenticated using (public.is_trio_super_admin()) with check (public.is_trio_super_admin())',
                table_name || '_super_admin_all', table_name
            );
            execute format('grant select, insert, update, delete on public.%I to authenticated', table_name);
        end if;
    end loop;
end
$$;

-- Review organizations.id and any existing table policies before deployment.
-- Existing organization data is preserved; these tables start empty and show no sample metrics.
-- Set app_metadata.role = 'super_admin' on trusted administrator Auth users using a
-- server-side Supabase Auth Admin API call. Never set privileged roles from client metadata.
-- Inspect the existing organizations policies before exposing them through this portal:
-- select policyname, cmd, roles, qual, with_check
-- from pg_policies where schemaname = 'public' and tablename = 'organizations';
