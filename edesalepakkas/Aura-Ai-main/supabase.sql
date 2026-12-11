create table items (id text primary key, kind text, data jsonb, deleted boolean default false, updated_at timestamptz default clock_timestamp());
create function touch() returns trigger language plpgsql as $$ begin new.updated_at = clock_timestamp(); return new; end $$;
create trigger touch before update on items for each row execute function touch();
alter table items enable row level security;
create policy aura_items on items for all to anon using (true) with check (true);
grant select, insert, update on items to anon;
insert into storage.buckets (id, name, public) values ('aura', 'aura', true);
create policy aura_upload on storage.objects for insert to anon with check (bucket_id = 'aura');
