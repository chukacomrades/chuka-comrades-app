create or replace function public.landlord_escalate_hostel_issue(p_issue_id uuid,p_message text)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; issue public.hostel_issues%rowtype;
begin
  select * into issue from public.hostel_issues where id=p_issue_id for update;
  if not found or issue.landlord_user_id is distinct from caller then raise exception 'This is not an issue for your hostel' using errcode='42501'; end if;
  if issue.target<>'landlord' or issue.status not in ('awaiting_landlord','awaiting_student','escalated') then raise exception 'Only an open landlord-directed issue can be forwarded to the accommodation manager'; end if;
  if length(trim(coalesce(p_message,'')))<2 then raise exception 'Add a short note explaining why the issue needs manager attention'; end if;
  insert into public.hostel_issue_messages(issue_id,sender_user_id,sender_role,message) values(p_issue_id,caller,'landlord',trim(p_message));
  update public.hostel_issues set target='officer',status='officer_review',last_response_at=now(),updated_at=now() where id=p_issue_id;
end $$;
revoke all on function public.landlord_escalate_hostel_issue(uuid,text) from public,anon;
grant execute on function public.landlord_escalate_hostel_issue(uuid,text) to authenticated;
