-- Проверка миграции 049. Откатывается.
begin;

do $$
declare
  cat uuid;
  n int;
begin
  select count(*) into n from products where is_addon;
  raise notice 'OK 1: колонка есть, дополнений сейчас %', n;

  insert into products (posiflora_product_id, name, slug, price, is_active, is_addon)
  values ('admin:test-049', 'Мишка', 'test-049-mishka', 700, true, true);
  raise notice 'OK 2: дополнение без категории заводится';

  insert into product_categories (name, slug) values ('Проверка 049', 'test-049') returning id into cat;
  begin
    update products set category_id = cat where slug = 'test-049-mishka';
    raise exception 'ТЕСТ 3: дополнение попало в категорию каталога';
  exception when check_violation then null;
  end;
  raise notice 'OK 3: в категорию каталога дополнение не положить';

  insert into products (posiflora_product_id, name, slug, price, category_id)
  values ('admin:test-049b', 'Букет', 'test-049-buket', 2500, cat);
  if (select is_addon from products where slug = 'test-049-buket') then raise exception 'ТЕСТ 4: букет стал дополнением'; end if;
  raise notice 'OK 4: новый букет дополнением не считается';

  if has_table_privilege('anon', 'public.products', 'INSERT') or has_column_privilege('anon', 'public.products', 'is_addon', 'UPDATE') then
    raise exception 'ТЕСТ 5: дополнение можно завести снаружи';
  end if;
  raise notice 'OK 5: снаружи дополнения не меняются';
end $$;

select 'ВСЕ ПРОВЕРКИ 049 ПРОШЛИ' as result;

rollback;
