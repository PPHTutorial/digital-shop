-- Contact addresses move to the canonical domain (digistorify.com).
-- Only rows still holding the old seeded values are touched; anything an admin
-- has already customised is left alone.

update public.site_settings
set support_email = 'support@digistorify.com'
where id = 1 and support_email in ('hello@codeinktechnologies.com', 'legal@codeinktechnologies.com');

update public.cms_documents
set draft = replace(draft::text, 'legal@codeinktechnologies.com', 'support@digistorify.com')::jsonb
where draft::text like '%legal@codeinktechnologies.com%';

update public.cms_documents
set published = replace(published::text, 'legal@codeinktechnologies.com', 'support@digistorify.com')::jsonb
where published::text like '%legal@codeinktechnologies.com%';
