create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_.]{3,20}$'),
  display_name text not null default '',
  partner_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'task' check (kind in ('task','mission')),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  assigned_to uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  note text not null default '' check (char_length(note) <= 300),
  category text not null default 'outro',
  lat double precision,
  lng double precision,
  place text not null default '',
  reward text not null default '',
  due_at timestamptz,
  status text not null default 'pending' check (status in ('pending','active','done')),
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create index items_assigned_idx on public.items(assigned_to);
create index items_created_idx on public.items(created_by);
create index items_updated_idx on public.items(updated_at);

-- parceiro confirmado = os dois apontam um pro outro
create or replace function public.my_partner() returns uuid
language sql stable security definer set search_path = public as $$
  select p.partner_id from profiles p
  join profiles q on q.id = p.partner_id and q.partner_id = p.id
  where p.id = auth.uid()
$$;

create or replace function public.touch_item() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    if new.status = 'done' and old.status <> 'done' then new.done_at := now(); end if;
    if new.status <> 'done' then new.done_at := null; end if;
  end if;
  return new;
end $$;
create trigger items_touch before insert or update on public.items
for each row execute function public.touch_item();

alter table public.profiles enable row level security;
alter table public.items enable row level security;

create policy "ver meu perfil e do parceiro" on public.profiles for select to authenticated
  using (id = auth.uid() or partner_id = auth.uid() or id = public.my_partner());
create policy "editar meu perfil" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy "ver itens do casal" on public.items for select to authenticated
  using (created_by = auth.uid() or assigned_to = auth.uid());
create policy "criar itens" on public.items for insert to authenticated
  with check (created_by = auth.uid() and (assigned_to = auth.uid() or assigned_to = public.my_partner()));
create policy "atualizar itens" on public.items for update to authenticated
  using (created_by = auth.uid() or assigned_to = auth.uid())
  with check (
    (created_by = auth.uid() or assigned_to = auth.uid())
    and (assigned_to = auth.uid() or assigned_to = public.my_partner())
  );
create policy "apagar meus itens" on public.items for delete to authenticated
  using (created_by = auth.uid());

create or replace function public.link_partner(p_username text) returns text
language plpgsql security definer set search_path = public as $$
declare target uuid; back uuid;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  select id, partner_id into target, back from profiles where username = lower(trim(p_username));
  if target is null then return 'not_found'; end if;
  if target = auth.uid() then return 'self'; end if;
  update profiles set partner_id = target where id = auth.uid();
  if back = auth.uid() then return 'linked'; end if;
  return 'waiting';
end $$;

create or replace function public.unlink_partner() returns void
language sql security definer set search_path = public as $$
  update profiles set partner_id = null where id = auth.uid();
$$;

create or replace function public.pending_invites() returns table(username text, display_name text)
language sql stable security definer set search_path = public as $$
  select p.username, p.display_name from profiles p
  where p.partner_id = auth.uid()
    and p.id is distinct from (select partner_id from profiles where id = auth.uid())
$$;

revoke execute on function public.link_partner(text) from anon, public;
revoke execute on function public.unlink_partner() from anon, public;
revoke execute on function public.pending_invites() from anon, public;
revoke execute on function public.my_partner() from anon, public;
grant execute on function public.link_partner(text), public.unlink_partner(), public.pending_invites(), public.my_partner() to authenticated;

alter publication supabase_realtime add table public.items, public.profiles;
alter table public.items replica identity full;
