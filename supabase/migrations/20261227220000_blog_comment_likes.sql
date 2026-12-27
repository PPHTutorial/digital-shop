-- Add likes on blog comments (and replies) so readers can engage with
-- individual comments in a blog thread.
create table if not exists public.blog_comment_likes (
  comment_id uuid not null references public.blog_comments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);

create index if not exists blog_comment_likes_user_idx on public.blog_comment_likes (user_id);

alter table public.blog_comment_likes enable row level security;

drop policy if exists "users read own blog comment likes" on public.blog_comment_likes;
create policy "users read own blog comment likes"
on public.blog_comment_likes for select to authenticated
using (user_id = auth.uid());

drop policy if exists "users like blog comments" on public.blog_comment_likes;
create policy "users like blog comments"
on public.blog_comment_likes for insert to authenticated
with check (user_id = auth.uid());

drop policy if exists "users remove own blog comment likes" on public.blog_comment_likes;
create policy "users remove own blog comment likes"
on public.blog_comment_likes for delete to authenticated
using (user_id = auth.uid());

grant select, insert, delete on public.blog_comment_likes to authenticated;

-- Include comment like_count and viewer_liked in blog_post_engagement().
create or replace function public.blog_post_engagement(p_post_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with likes as (
    select count(*) as like_count,
           bool_or(user_id = auth.uid()) as viewer_liked
    from public.blog_post_likes
    where post_id = p_post_id
  ),
  saves as (
    select bool_or(user_id = auth.uid()) as viewer_saved
    from public.blog_post_saves
    where post_id = p_post_id and user_id = auth.uid()
  ),
  comments_base as (
    select c.id, c.parent_id, c.body, c.created_at, c.user_id,
           coalesce(pr.full_name, 'Reader') as author_name,
           (c.user_id = auth.uid()) as is_own,
           (select count(*) from public.blog_comment_likes cl where cl.comment_id = c.id) as like_count,
           exists (select 1 from public.blog_comment_likes cl where cl.comment_id = c.id and cl.user_id = auth.uid()) as viewer_liked
    from public.blog_comments c
    left join public.profiles pr on pr.id = c.user_id
    where c.post_id = p_post_id and (c.status = 'visible' or c.user_id = auth.uid() or public.is_admin())
    order by c.created_at asc
  )
  select jsonb_build_object(
    'like_count', (select coalesce(like_count, 0) from likes),
    'viewer_liked', (select coalesce(viewer_liked, false) from likes),
    'viewer_saved', (select coalesce(viewer_saved, false) from saves),
    'comment_count', (select count(*) from comments_base),
    'comments', (select coalesce(jsonb_agg(to_jsonb(comments_base)), '[]'::jsonb) from comments_base)
  );
$$;

grant execute on function public.blog_post_engagement(uuid) to anon, authenticated;
