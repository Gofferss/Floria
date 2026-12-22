-- ================================================================
-- 052. Фото букета через бота: очередь заданий.
--
-- Владелец присылает боту фото, бот кладёт его сюда. Рисует не сервер, а
-- программа на компьютере владельца (tools/photo-worker): она спрашивает
-- задания у сайта, делает сторис, пост и фото для сайта и сама отправляет
-- их в чат. Компьютер бывает выключен, поэтому нужна очередь.
--
--   * одно сообщение — одно задание: повтор от Telegram второго не создаст;
--   * задание, брошенное на полпути (компьютер выключили), вернётся в
--     очередь, но не больше трёх раз — дальше о нём узнаёт владелец;
--   * альбом из шести фото сам превращается ещё и в коллаж.
--
-- Сами фото здесь не хранятся, только номер файла в Telegram.
-- Повторный запуск ничего не меняет.
-- ================================================================
begin;

create table if not exists public.photo_jobs (
  id           uuid primary key default gen_random_uuid(),
  chat_id      bigint not null,
  message_id   bigint not null,
  group_id     text,
  kind         text not null default 'photo' check (kind in ('photo', 'collage')),
  file_id      text,
  items        uuid[],
  noun         text not null default 'букет' check (noun in ('букет', 'композиция')),
  title        text check (char_length(title) between 1 and 40),
  price        integer check (price between 1 and 1000000),
  seed         integer not null default 1 check (seed > 0),
  -- full — рисовать заново, cards — только подписи, files — прислать без сжатия
  action       text not null default 'full' check (action in ('full', 'cards', 'files')),
  status       text not null default 'new' check (status in ('new', 'working', 'done', 'failed')),
  attempts     integer not null default 0,
  error        text,
  claimed_at   timestamptz,
  finished_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint photo_jobs_one_per_message unique (chat_id, message_id, kind),
  constraint photo_jobs_has_source check (
    (kind = 'photo' and file_id is not null) or (kind = 'collage' and cardinality(items) = 6)
  )
);

create index if not exists idx_photo_jobs_queue on public.photo_jobs (created_at) where status in ('new', 'working');
create index if not exists idx_photo_jobs_group on public.photo_jobs (chat_id, group_id) where group_id is not null;

-- Когда программа на компьютере последний раз выходила на связь.
create table if not exists public.photo_worker (
  id       boolean primary key default true check (id),
  state    text not null default 'ready' check (state in ('ready', 'busy')),
  seen_at  timestamptz not null default now()
);

comment on table public.photo_jobs is 'Фото букетов от владельца: очередь для программы на его компьютере (tools/photo-worker)';
comment on table public.photo_worker is 'Программа обработки фото: ready — свободна, busy — видеокарта занята; когда была на связи';

drop trigger if exists photo_jobs_updated_at on public.photo_jobs;
create trigger photo_jobs_updated_at before update on public.photo_jobs
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------
-- Положить фото в очередь. created=false — такое сообщение уже было,
-- first=true — первое фото альбома (или одиночное): отвечаем один раз.
-- ----------------------------------------------------------------
create or replace function public.photo_job_add(
  p_chat bigint, p_message bigint, p_group text, p_file text, p_noun text, p_title text, p_price integer
) returns jsonb
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_id     uuid;
  v_first  boolean := true;
  v_ahead  integer;
  v_worker photo_worker%rowtype;
begin
  -- Фото альбома приходят отдельными запросами одновременно: без замка
  -- каждое посчитало бы себя первым, и бот ответил бы шесть раз.
  if p_group is not null then
    perform pg_advisory_xact_lock(hashtextextended('photo:' || p_chat || ':' || p_group, 0));
    v_first := not exists (select 1 from photo_jobs where chat_id = p_chat and group_id = p_group);
  end if;

  insert into photo_jobs (chat_id, message_id, group_id, file_id, noun, title, price)
  values (p_chat, p_message, p_group, p_file, p_noun, p_title, p_price)
  on conflict on constraint photo_jobs_one_per_message do nothing
  returning id into v_id;

  select count(*) into v_ahead from photo_jobs
   where status in ('new', 'working') and id is distinct from v_id
     and (p_group is null or group_id is distinct from p_group);
  select * into v_worker from photo_worker;

  return jsonb_build_object(
    'id', v_id, 'created', v_id is not null, 'first', v_first, 'ahead', v_ahead,
    -- Пока программа рисует, она на связь не выходит: занятое задание — тоже связь.
    'worker', case
      when exists (select 1 from photo_jobs where status = 'working' and claimed_at > now() - interval '15 minutes') then 'ready'
      when v_worker.seen_at > now() - interval '90 seconds' then v_worker.state
      else 'offline' end
  );
end $$;

-- ----------------------------------------------------------------
-- Взять следующее задание. p_state='busy' — видеокарта занята, отдаём
-- только то, что рисовать не надо. p_restarted — программа запущена
-- заново: всё, что она делала до этого, точно брошено.
-- lost — задания, которые бросали трижды: о них пишет бот.
-- ----------------------------------------------------------------
create or replace function public.photo_job_next(p_state text, p_restarted boolean default false)
returns jsonb
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_job  photo_jobs%rowtype;
  v_lost jsonb;
begin
  insert into photo_worker (id, state, seen_at) values (true, p_state, now())
  on conflict (id) do update set state = excluded.state, seen_at = excluded.seen_at;

  with stale as (
    update photo_jobs
       set status = case when attempts >= 3 then 'failed' else 'new' end,
           error = case when attempts >= 3 then 'Обработка трижды прервалась' else error end,
           finished_at = case when attempts >= 3 then now() end
     where status = 'working' and (p_restarted or claimed_at < now() - interval '15 minutes')
    returning id, chat_id, title, status
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'chat_id', chat_id, 'title', title)), '[]')
    into v_lost from stale where status = 'failed';

  update photo_jobs set status = 'working', claimed_at = now(), attempts = attempts + 1, error = null
   where id = (
     select id from photo_jobs
      where status = 'new' and (p_state = 'ready' or action <> 'full' or kind = 'collage')
      order by (action = 'full' and kind = 'photo'), created_at, message_id
      limit 1 for update skip locked
   )
  returning * into v_job;

  return jsonb_build_object('job', case when v_job.id is null then null else to_jsonb(v_job) end, 'lost', v_lost);
end $$;

-- ----------------------------------------------------------------
-- Задание закончено. Если это было последнее фото альбома и их ровно
-- шесть, ставим в очередь коллаж. updated=false — задание не в работе.
-- ----------------------------------------------------------------
create or replace function public.photo_job_finish(p_id uuid, p_ok boolean, p_error text default null)
returns jsonb
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_job     photo_jobs%rowtype;
  v_items   uuid[];
  v_message bigint;
  v_open    integer;
  v_collage uuid;
begin
  update photo_jobs
     set status = case when p_ok then 'done' else 'failed' end, error = left(p_error, 500), finished_at = now(), attempts = 0
   where id = p_id and status = 'working'
  returning * into v_job;
  if not found then return jsonb_build_object('updated', false); end if;

  if p_ok and v_job.kind = 'photo' and v_job.group_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('photo:' || v_job.chat_id || ':' || v_job.group_id, 0));
    select array_agg(id order by message_id) filter (where status = 'done'), min(message_id), count(*) filter (where status <> 'done')
      into v_items, v_message, v_open
      from photo_jobs where chat_id = v_job.chat_id and group_id = v_job.group_id and kind = 'photo';
    if v_open = 0 and cardinality(v_items) = 6 then
      insert into photo_jobs (chat_id, message_id, group_id, kind, items)
      values (v_job.chat_id, v_message, v_job.group_id, 'collage', v_items)
      on conflict on constraint photo_jobs_one_per_message do nothing
      returning id into v_collage;
    end if;
  end if;

  return jsonb_build_object('updated', true, 'collage', v_collage is not null, 'chat_id', v_job.chat_id, 'title', v_job.title);
end $$;

alter table public.photo_jobs enable row level security;
alter table public.photo_worker enable row level security;
revoke all on public.photo_jobs, public.photo_worker from anon, authenticated;
grant select, insert, update, delete on public.photo_jobs, public.photo_worker to service_role;

revoke all on function public.photo_job_add(bigint, bigint, text, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.photo_job_next(text, boolean) from public, anon, authenticated;
revoke all on function public.photo_job_finish(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.photo_job_add(bigint, bigint, text, text, text, text, integer) to service_role;
grant execute on function public.photo_job_next(text, boolean) to service_role;
grant execute on function public.photo_job_finish(uuid, boolean, text) to service_role;

commit;
