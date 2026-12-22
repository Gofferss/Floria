-- Проверка миграции 052. Откатывается.
begin;

do $$
declare r jsonb; j jsonb; i integer; first_id uuid; n integer;
begin
  delete from photo_jobs; delete from photo_worker;

  -- одиночное фото, повтор того же сообщения
  r := photo_job_add(1, 100, null, 'f1', 'букет', 'Рождество', 3500);
  if not (r->>'created')::boolean or not (r->>'first')::boolean or r->>'worker' <> 'offline' then raise exception 'Первое фото: %', r; end if;
  first_id := (r->>'id')::uuid;
  r := photo_job_add(1, 100, null, 'f1', 'букет', 'Рождество', 3500);
  if (r->>'created')::boolean then raise exception 'Повтор создал второе задание'; end if;

  -- занятая видеокарта рисовать не берёт, а подписи берёт
  if photo_job_next('busy')->'job' <> 'null'::jsonb then raise exception 'Рисует во время игры'; end if;
  update photo_jobs set action = 'cards' where id = first_id;
  j := photo_job_next('busy');
  if j->'job'->>'id' <> first_id::text then raise exception 'Подписи не взял: %', j; end if;
  if photo_job_next('ready')->'job' <> 'null'::jsonb then raise exception 'Одно задание отдано дважды'; end if;
  update photo_worker set seen_at = now() - interval '5 minutes';
  if photo_job_add(2, 1, null, 'x', 'букет', null, null)->>'worker' <> 'ready' then raise exception 'Рисует, а считается выключенной'; end if;
  delete from photo_jobs where chat_id = 2;
  r := photo_job_finish(first_id, true);
  if not (r->>'updated')::boolean or (r->>'collage')::boolean then raise exception 'Завершение: %', r; end if;
  if (photo_job_finish(first_id, true)->>'updated')::boolean then raise exception 'Завершено дважды'; end if;

  -- брошенное задание возвращается дважды, на третий раз о нём узнаёт человек
  update photo_jobs set status = 'new', action = 'full' where id = first_id;
  for i in 1..3 loop
    j := photo_job_next('ready', true);
    if j->'job'->>'id' <> first_id::text or jsonb_array_length(j->'lost') <> 0 then raise exception 'Попытка %: %', i, j; end if;
  end loop;
  j := photo_job_next('ready', true);
  if j->'job' <> 'null'::jsonb or j->'lost'->0->>'id' <> first_id::text then raise exception 'Потерянное задание: %', j; end if;
  if (select status from photo_jobs where id = first_id) <> 'failed' then raise exception 'Не помечено неудачным'; end if;

  -- альбом из шести: один ответ, коллаж после последнего
  for i in 1..6 loop
    r := photo_job_add(1, 200 + i, 'alb', 'a' || i, 'букет', null, null);
    if (r->>'first')::boolean <> (i = 1) then raise exception 'Альбом, фото %: %', i, r; end if;
    if r->>'worker' <> 'ready' then raise exception 'Связь с программой: %', r; end if;
  end loop;
  for i in 1..6 loop
    j := photo_job_next('ready');
    if (j->'job'->>'message_id')::int <> 200 + i then raise exception 'Порядок альбома: %', j; end if;
    r := photo_job_finish((j->'job'->>'id')::uuid, true);
    if (r->>'collage')::boolean <> (i = 6) then raise exception 'Коллаж после фото %: %', i, r; end if;
  end loop;
  j := photo_job_next('busy');
  if j->'job'->>'kind' <> 'collage' or jsonb_array_length(j->'job'->'items') <> 6 then raise exception 'Коллаж: %', j; end if;
  perform photo_job_finish((j->'job'->>'id')::uuid, true);

  -- переделали одно фото альбома — второй коллаж сам не появляется
  update photo_jobs set status = 'new', seed = 2 where message_id = 203 and kind = 'photo';
  j := photo_job_next('ready');
  r := photo_job_finish((j->'job'->>'id')::uuid, true);
  if (r->>'collage')::boolean then raise exception 'Лишний коллаж'; end if;

  -- альбом из трёх — без коллажа
  for i in 1..3 loop perform photo_job_add(1, 300 + i, 'tri', 't' || i, 'букет', null, null); end loop;
  for i in 1..3 loop j := photo_job_next('ready'); r := photo_job_finish((j->'job'->>'id')::uuid, true); end loop;
  select count(*) into n from photo_jobs where kind = 'collage';
  if n <> 1 then raise exception 'Коллажей %', n; end if;

  begin
    insert into photo_jobs (chat_id, message_id) values (1, 999);
    raise exception 'Задание без фото прошло';
  exception when check_violation then null; end;

  if has_table_privilege('anon', 'public.photo_jobs', 'select') or has_table_privilege('authenticated', 'public.photo_jobs', 'select')
     or has_table_privilege('anon', 'public.photo_worker', 'select') then raise exception 'Очередь видна снаружи'; end if;
  if has_function_privilege('anon', 'public.photo_job_next(text, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.photo_job_add(bigint, bigint, text, text, text, text, integer)', 'execute')
     or has_function_privilege('anon', 'public.photo_job_finish(uuid, boolean, text)', 'execute') then raise exception 'Функции доступны снаружи'; end if;
  if (select count(*) from pg_class where oid in ('public.photo_jobs'::regclass, 'public.photo_worker'::regclass) and relrowsecurity) <> 2 then raise exception 'Нет RLS'; end if;
end $$;

select 'ВСЕ ПРОВЕРКИ 052 ПРОШЛИ' as result;

rollback;
