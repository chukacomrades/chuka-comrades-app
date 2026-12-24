# Chuka Study Labs — standalone Supabase setup (Increment 2)

This increment creates an independent Supabase backend for Study Labs. It does
not use the main Chuka Comrades Supabase project's tables, helper functions,
admin list, API URL, or API key.

## Architecture

- Firebase Authentication remains the identity provider (same Google sign-in).
- A dedicated Supabase project stores Study Labs data and validates Firebase ID tokens using Third-Party Auth.
- Google Drive stores the actual lecture notes, CATs, past papers and assignment attachments.
- Supabase stores the academic catalogue, student profiles/enrolments, Drive file IDs and metadata, submissions, assignments, moderation state, and WhatsApp notification outbox. Shared resources are keyed by `sl_units.id`, so a unit mapped to multiple programmes uses one resource library.

## 1. Create the dedicated Supabase project

1. Create a new project in the Supabase Dashboard named **Chuka Study Labs**.
2. Choose a strong database password and save it securely.
3. In **Project Settings → API**, copy the Project URL and the **publishable key**. Do not copy a secret or service-role key into the frontend.

## 2. Connect Firebase as Third-Party Auth

1. Open the Firebase Console for the same Firebase project used by Chuka Comrades.
2. Copy the Firebase **Project ID** (not the display name and not the Web API key).
3. In the new Supabase project, open **Authentication → Third-Party Auth → Add provider → Firebase**.
4. Enter the Firebase Project ID and save the integration.
5. Firebase ID tokens must contain the custom claim `role: "authenticated"`. Supabase uses this claim to assign the Postgres `authenticated` role. The included `functions/set-firebase-role-claim.ts` is a Firebase Functions v2 user-created trigger to add it to new accounts. Merge it into the existing Firebase Functions project and deploy it. Existing Firebase users require a one-time Admin SDK backfill before they can use Study Labs.
6. After a claim is assigned, force-refresh the user's Firebase ID token once (`getIdToken(true)`) or sign out and back in.

Official guide: https://supabase.com/docs/guides/auth/third-party/firebase-auth

## 3. Apply the Study Labs database migrations

1. In the **new Study Labs Supabase project**, open **SQL Editor**.
2. Run `migrations/202611250001_study_labs_v2_standalone.sql` first.
3. Run `migrations/202611260001_study_labs_whatsapp_native_access.sql` second.
4. Confirm the `sl_*` tables appear in Table Editor, including identity links,
   student-unit memberships and WhatsApp registration/link/upload records.
5. Both migrations are standalone for the dedicated Study Labs project. Never
   run them in the main Chuka Comrades Supabase project.

## 4. Bootstrap the first Study Labs administrator

The admin allow-list is separate from Chuka Comrades. Get the administrator's Firebase UID from Firebase Console → Authentication → Users, then run this in the new Study Labs SQL Editor:

```sql
insert into public.sl_admins (user_id, email, display_name)
values ('PASTE_FIREBASE_UID', 'admin@example.com', 'Study Labs Admin')
on conflict (user_id) do update
set email = excluded.email,
    display_name = excluded.display_name;
```

Replace all three sample values. Use the administrator's Firebase UID as `user_id` unless the account has already been linked to a WhatsApp-first canonical Study Labs profile; in that case use the canonical `student_id`.

## 5. Deploy the account-linking function

Deploy `supabase/functions/study-labs-link-identity/index.ts` as the
`study-labs-link-identity` Supabase Edge Function using
`supabase functions deploy study-labs-link-identity --no-verify-jwt`. The standard Supabase
function secrets `SUPABASE_URL`, `SUPABASE_ANON_KEY` (or
`SUPABASE_PUBLISHABLE_KEY`) and `SUPABASE_SERVICE_ROLE_KEY` must be available.
The function validates the signed-in Firebase token through the Study Labs
`sl_uid()` RPC before using the service role to create or consume one-time
link codes.

## 6. Configure the app

Add these to the app's local `.env` (the values are available from the new Study Labs Supabase project):

```dotenv
VITE_STUDY_LABS_SUPABASE_URL=https://YOUR-STUDY-LABS-PROJECT.supabase.co
VITE_STUDY_LABS_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
```

Restart Vite after editing `.env`. The new client is `src/lib/studyLabsSupabase.ts` and deliberately does not replace `src/lib/supabase.ts`, which belongs to other Chuka Comrades features.

## Security notes

- Student records use a canonical text `user_id`. A Firebase UID maps to that canonical ID through `sl_identity_links`; a WhatsApp-first account can exist before it has a Firebase UID. Existing Firebase-only profiles continue to resolve to their Firebase UID until linked.
- Firebase UIDs are not UUIDs. RLS resolves the authenticated Firebase JWT through `sl_uid()`, not `auth.uid()`.
- The migrations grant the `authenticated` role access only through row-level security policies. WhatsApp registration sessions, link codes, identity mappings and upload-intake records are server-only. The Firebase `role` custom claim is therefore required.
- The first admin must be bootstrapped through the Supabase SQL Editor. Only existing Study Labs admins can manage the `sl_admins` table through the app.
- Student enrolments start as `pending_verification`; only an admin can activate them. Student-selected units also start pending and must be activated before resources are accessible.
- WhatsApp-first profiles use a generated canonical ID such as `wa_<uuid>`. When linked, the Firebase UID maps to that same profile through `sl_identity_links`.
- Never expose a Supabase secret/service-role key in Vite, browser code, WhatsApp clients, or a public repository.
- Drive uploads/downloads and WhatsApp agent requests must be handled by trusted server-side code. The browser should never receive Drive credentials or Supabase service-role credentials.
- Assignment notification records are intentionally inaccessible to normal app clients; the central WhatsApp agent worker processes the outbox.
- Students select their own units in `sl_student_units`; a unit becomes accessible only when its membership status is `active`.

## Tables in this foundation

- Catalogue: `sl_faculties`, `sl_departments`, `sl_programmes`, `sl_units`, `sl_programme_units`
- Identity and cohort: `sl_admins`, `sl_student_profiles`, `sl_enrollments`
- Learning materials: `sl_resources`, `sl_resource_submissions`
- Assignments: `sl_assignments`, `sl_assignment_attachments`
- WhatsApp: `sl_identity_links`, `sl_whatsapp_registration_sessions`, `sl_whatsapp_link_codes`, `sl_whatsapp_upload_intake`, `sl_assignment_notification_outbox`
- Unit access: `sl_student_units`

This increment establishes the dedicated backend, WhatsApp service adapter and
Firebase identity bridge. The current React page has had its AI features removed
but still uses the legacy Apps Script API; switching the app and admin screens
to this dedicated backend is the next build step.

### Backfill existing Firebase users

From a trusted machine with `firebase-admin` installed and credentials for the
correct Firebase project:

```bash
npm install firebase-admin
# Set GOOGLE_APPLICATION_CREDENTIALS to the service-account JSON path first.
node supabase/study-labs/scripts/backfill-firebase-role-claim.mjs
```

The script preserves existing custom claims and adds `role: "authenticated"`.
Keep the service-account JSON outside the repository and delete/revoke any
short-lived credential file after use. After the backfill, affected users must
refresh their Firebase ID token before accessing Study Labs.
