-- Rules for gifts, personal copies, product requests and online tools.
-- Run against a throwaway database that has every migration applied, never a
-- real one. Everything happens in one transaction that is rolled back.
--   psql -v ON_ERROR_STOP=1 -f tests/sql/gifts-requests-tools.sql
begin;

create function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), true);
  execute case when u is null then 'set local role anon' else 'set local role authenticated' end;
end $$;
create function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAILED: %', label; end if; raise notice 'ok  %', label; end $$;
create function pg_temp.fails(q text, pattern text, label text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm ~* pattern then raise notice 'ok  %', label; return; end if;
    raise exception 'FAILED: % (wrong error: %)', label, sqlerrm;
  end;
  raise exception 'FAILED: % (no error)', label;
end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'giver@example.com'), ('00000000-0000-0000-0000-00000000000b', 'friend@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'stranger@example.com'), ('00000000-0000-0000-0000-00000000000d', 'admin@example.com');
insert into public.profiles (id, full_name) select id, split_part(email, '@', 1) from auth.users on conflict (id) do nothing;
update public.profiles set role = 'admin', admin_tier = 'super_admin' where id = '00000000-0000-0000-0000-00000000000d';
insert into public.products (id, slug, title, price, file_path, is_published, file_type, file_size_bytes) values
  ('10000000-0000-0000-0000-000000000001', 'couples-budget-planner-t', 'Couples Budget Planner', 5, 'a.pdf', true, 'pdf', 1000),
  ('10000000-0000-0000-0000-000000000002', 'garden-t', 'Garden Planner', 5, 'b.pdf', true, 'pdf', 1000),
  ('10000000-0000-0000-0000-000000000003', 'draft-t', 'Draft', 5, 'c.pdf', false, 'pdf', 1000);
insert into public.tool_products values ('budget', '10000000-0000-0000-0000-000000000001');

create temp table t (k text primary key, v text);
grant all on t to anon, authenticated, service_role;

-- Gifts ----------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into t select 'order', public.create_order('[{"product_id":"10000000-0000-0000-0000-000000000001","quantity":1}]') ->> 'id';
select pg_temp.fails(format('select public.set_order_gift(%L, ''{"to_name":"  ","from_name":"Kofi"}'')', (select v from t where k = 'order')), 'both names', 'a gift needs both names');
select pg_temp.fails(format('select public.set_order_gift(%L, ''{"to_name":"Ama","from_name":"Kofi","recipient_email":"nope"}'')', (select v from t where k = 'order')), 'email', 'a bad email is refused');
select pg_temp.ok(public.set_order_gift((select v::uuid from t where k = 'order'), jsonb_build_object('to_name', E' Ama\n Serwaa ', 'from_name', 'Kofi', 'message', E'Line one\nLine two', 'recipient_email', 'Friend@Example.com'))
  = '{"to_name":"Ama Serwaa","from_name":"Kofi","message":"Line one\nLine two","recipient_email":"friend@example.com"}', 'gift saved and tidied, line breaks kept in the message');
select pg_temp.ok((public.order_extras((select v::uuid from t where k = 'order')) -> 'gift' ->> 'token') is null, 'no link before payment');
select pg_temp.ok(jsonb_array_length(public.my_gifts() -> 'sent') = 0, 'unpaid gifts are not listed');
select pg_temp.fails('select * from public.order_gifts', 'permission denied', 'the gifts table cannot be read directly');
select pg_temp.fails('select public.open_gift(''x'')', 'permission denied', 'buyers cannot call open_gift');

select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.fails(format('select public.set_order_gift(%L, ''{"to_name":"A","from_name":"B"}'')', (select v from t where k = 'order')), 'not found', 'nobody can touch another person''s order');
select pg_temp.ok(public.order_extras((select v::uuid from t where k = 'order')) is null, 'nobody can read another order''s gift');

reset role;
insert into t select 'token', token from public.order_gifts;
select pg_temp.ok(length((select v from t where k = 'token')) = 64, 'token is 64 characters');
select pg_temp.ok(public.open_gift((select v from t where k = 'token')) ->> 'state' = 'missing', 'an unpaid gift does not open');
update public.orders set status = 'paid', paid_at = now() where id = (select v::uuid from t where k = 'order');
select pg_temp.ok(public.open_gift((select v from t where k = 'token'), '00000000-0000-0000-0000-00000000000a') @> '{"state":"ready","is_giver":true}', 'the giver can check the gift');
select pg_temp.ok((select first_opened_at is null from public.order_gifts), 'the giver checking does not count as opening it');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.ok((public.order_extras((select v::uuid from t where k = 'order')) -> 'gift' ->> 'token') = (select v from t where k = 'token'), 'the giver gets the link once paid');
select pg_temp.ok(public.set_order_gift((select v::uuid from t where k = 'order'), '{"to_name":"Ama","from_name":"Kofi"}') ->> 'to_name' = 'Ama', 'a typo can be fixed until it is opened');
select pg_temp.fails(format('select public.claim_gift(%L)', (select v from t where k = 'token')), 'You sent', 'the giver cannot keep it');
reset role;
select pg_temp.ok(public.open_gift((select v from t where k = 'token')) -> 'items' -> 0 ->> 'file_path' = 'a.pdf', 'the friend opens it without an account');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.fails(format('select public.set_order_gift(%L, ''{"to_name":"X","from_name":"Y"}'')', (select v from t where k = 'order')), 'opened', 'an opened gift is fixed');
select pg_temp.ok(not public.owns_tool('budget'), 'giving a budget planner away does not unlock the tool for the giver');

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.ok(not public.owns_tool('budget'), 'no tool before the gift is saved');
select pg_temp.ok(public.claim_gift((select v from t where k = 'token')) ->> 'claimed' = 'true', 'the friend saves it to an account');
select pg_temp.ok(public.owns_tool('budget'), 'the friend now has the online budget');
select pg_temp.ok(public.my_gifts() -> 'received' -> 0 ->> 'from_name' = 'Kofi', 'and sees it under gifts');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.fails(format('select public.claim_gift(%L)', (select v from t where k = 'token')), 'another account', 'a second person cannot take it');
reset role;
update public.order_gifts set download_count = 29;
select pg_temp.ok(public.open_gift((select v from t where k = 'token'), null, true) ->> 'state' = 'ready', 'download 30 works');
select pg_temp.ok(public.open_gift((select v from t where k = 'token'), null, true) ->> 'state' = 'limit', 'download 31 is refused');

-- Personal copies -------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into t select 'order2', public.create_order('[{"product_id":"10000000-0000-0000-0000-000000000002","quantity":1}]') ->> 'id';
select pg_temp.fails(format('select public.set_personal_copy(%L, %L, ''{"line":"x"}'')', (select v from t where k = 'order2'), '10000000-0000-0000-0000-000000000002'), 'name', 'a copy needs a name');
select pg_temp.fails(format('select public.set_personal_copy(%L, %L, ''{"name":"Ama"}'')', (select v from t where k = 'order2'), '10000000-0000-0000-0000-000000000001'), 'not in this order', 'only for products in the order');
select pg_temp.ok(public.set_personal_copy((select v::uuid from t where k = 'order2'), '10000000-0000-0000-0000-000000000002', '{"name":"Ɛfua Ọlá","evil":"x","ink":"#fff"}') -> 'fields' = '{"name":"Ɛfua Ọlá","ink":"#fff"}', 'Akan and Yoruba letters are kept, unknown keys dropped');
select pg_temp.fails(format('select public.set_order_gift(%L, ''{"to_name":"A","from_name":"B"}'')', (select v from t where k = 'order')), 'opened', 'paid gift stays closed');
reset role;
update public.orders set status = 'paid', paid_at = now() where id = (select v::uuid from t where k = 'order2');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.fails(format('select public.set_order_gift(%L, ''{"to_name":"A","from_name":"B"}'')', (select v from t where k = 'order2')), 'can no longer', 'a paid order cannot become a gift');
do $$ begin for i in 1..5 loop perform public.set_personal_copy((select v::uuid from t where k = 'order2'), '10000000-0000-0000-0000-000000000002', jsonb_build_object('name', 'Try ' || i)); end loop; end $$;
select pg_temp.ok((public.set_personal_copy((select v::uuid from t where k = 'order2'), '10000000-0000-0000-0000-000000000002', '{"name":"Try 5"}') ->> 'changes_left')::int = 0, 'saving the same words again is free');
select pg_temp.fails(format('select public.set_personal_copy(%L, %L, ''{"name":"Try 6"}'')', (select v from t where k = 'order2'), '10000000-0000-0000-0000-000000000002'), 'five times', 'five corrections after paying');

-- Product requests ------------------------------------------------------------
select pg_temp.as_user(null);
select pg_temp.fails('select public.ask_for_product(''A beekeeping log book'')', 'permission denied', 'visitors must sign in to ask');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into t select 'req', public.ask_for_product('A beekeeping log book', 'For two hives') -> 'request' ->> 'id';
select pg_temp.ok((public.product_request_board('vote') ->> 'total')::int = 0, 'a new request is not public');
select pg_temp.ok((public.product_request_board('mine') -> 'items' -> 0 ->> 'votes')::int = 1, 'its author sees it, with their own vote');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.ok(public.ask_for_product('a BEEKEEPING log book') @> '{"result":"voted","request":null}', 'asking for the same thing adds a vote and reveals nothing unapproved');
select pg_temp.fails(format('select public.vote_product_request(%L, true)', (select v from t where k = 'req')), 'closed', 'no voting before approval');
select pg_temp.fails(format('select public.admin_set_product_request(%L, ''open'')', (select v from t where k = 'req')), 'permission', 'customers cannot approve');
select pg_temp.fails('select public.admin_product_requests()', 'permission', 'customers cannot read the admin list');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.ok(public.admin_set_product_request((select v::uuid from t where k = 'req'), 'open') @> '{"status":"open","told":1}', 'admin approves, author told');
select pg_temp.ok(public.admin_product_requests('open') @> '{"counts":{"open":1},"items":[{"asked_by":"giver"}]}', 'admin list and counts');
select pg_temp.as_user(null);
select pg_temp.ok(public.product_request_board('vote') @> '{"total":1,"items":[{"votes":2,"voted":false,"mine":false}]}', 'visitors see the board');
select pg_temp.ok((public.product_request_board('vote') -> 'items' -> 0) ? 'asked_by' = false, 'the board never names the asker');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.ok((public.vote_product_request((select v::uuid from t where k = 'req'), true) ->> 'votes')::int = 3, 'vote');
select pg_temp.ok((public.vote_product_request((select v::uuid from t where k = 'req'), true) ->> 'votes')::int = 3, 'voting twice counts once');
select pg_temp.ok((public.vote_product_request((select v::uuid from t where k = 'req'), false) ->> 'votes')::int = 2, 'a vote can be taken back');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.fails(format('select public.admin_set_product_request(%L, ''live'', ''draft-t'')', (select v from t where k = 'req')), 'published', 'an unpublished product cannot be announced');
select pg_temp.ok(public.admin_set_product_request((select v::uuid from t where k = 'req'), 'live', 'garden-t') @> '{"told":2,"product":{"slug":"garden-t"}}', 'everyone who voted is told');
select pg_temp.ok((public.admin_set_product_request((select v::uuid from t where k = 'req'), 'live', 'garden-t') ->> 'told')::int = 0, 'but only once');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.ok(public.my_notifications() -> 'items' @> '[{"link":"/product/garden-t"}]', 'the notification opens the product');
do $$ begin for i in 1..5 loop perform public.ask_for_product('Another product number ' || i); end loop; end $$;
select pg_temp.fails('select public.ask_for_product(''Another product number 6'')', 'five products today', 'five requests a day');

-- Online tools ----------------------------------------------------------------
select pg_temp.ok(public.save_tool('budget', '{"v":1}', 0) @> '{"saved":true,"revision":1}', 'first save');
select pg_temp.ok(public.save_tool('budget', '{"v":2}', 1) @> '{"saved":true,"revision":2}', 'second save');
select pg_temp.ok(public.save_tool('budget', '{"v":9}', 1) @> '{"saved":false,"revision":2,"data":{"v":2}}', 'an old device gets the newer document back');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.fails('select public.save_tool(''budget'', ''{}'', 0)', 'needs a product', 'no saving without a product');
select pg_temp.ok(public.my_tool('budget') @> '{"owned":false,"data":null}', 'and nobody sees another person''s budget');
select pg_temp.as_user(null);
select pg_temp.ok(public.tool_offers('budget') @> '[{"slug":"couples-budget-planner-t"}]', 'visitors see which products include it');
select pg_temp.fails('select public.my_tool(''budget'')', 'permission denied', 'visitors have no saved tool');
reset role;
update public.orders set status = 'refunded' where id = (select v::uuid from t where k = 'order');
select pg_temp.ok(public.open_gift((select v from t where k = 'token')) ->> 'state' = 'refunded', 'a refunded gift closes');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.ok(not public.owns_tool('budget'), 'and the tool goes with it');
rollback;
