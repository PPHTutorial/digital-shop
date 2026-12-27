-- Aggregate public engagement counts (likes, saves, visible comments) for a
-- batch of blog posts so the Journal listing cards can show them in one trip
-- without exposing who saved which post.
create or replace function public.blog_post_counts(p_post_ids uuid[])
returns table (
  post_id uuid,
  like_count bigint,
  save_count bigint,
  comment_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id as post_id,
    coalesce(l.cnt, 0) as like_count,
    coalesce(s.cnt, 0) as save_count,
    coalesce(c.cnt, 0) as comment_count
  from unnest(coalesce(p_post_ids, '{}'::uuid[])) as ids(id)
  join public.blog_posts p on p.id = ids.id and p.status = 'published'
  left join (
    select post_id, count(*) as cnt from public.blog_post_likes group by post_id
  ) l on l.post_id = p.id
  left join (
    select post_id, count(*) as cnt from public.blog_post_saves group by post_id
  ) s on s.post_id = p.id
  left join (
    select post_id, count(*) as cnt from public.blog_comments where status = 'visible' group by post_id
  ) c on c.post_id = p.id;
$$;

grant execute on function public.blog_post_counts(uuid[]) to anon, authenticated;
