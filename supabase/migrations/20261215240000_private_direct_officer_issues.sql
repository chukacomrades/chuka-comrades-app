drop policy if exists "Landlords read issues for own hostels" on public.hostel_issues;
create policy "Landlords read landlord-directed issues for own hostels" on public.hostel_issues for select to authenticated using(landlord_user_id=auth.jwt()->>'sub' and target='landlord' and status<>'escalated');

drop policy if exists "Issue participants read issue messages" on public.hostel_issue_messages;
create policy "Issue participants read permitted issue messages" on public.hostel_issue_messages for select to authenticated using(exists(
  select 1 from public.hostel_issues i where i.id=issue_id and (
    i.student_user_id=auth.jwt()->>'sub'
    or (i.landlord_user_id=auth.jwt()->>'sub' and i.target='landlord' and i.status<>'escalated')
    or (lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true')
  )
));
