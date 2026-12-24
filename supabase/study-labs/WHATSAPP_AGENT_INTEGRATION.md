# Study Labs integration contract for the existing central WhatsApp agent

This contract extends the existing Chuka Comrades WhatsApp number. Do not create
another WhatsApp number or bot for Study Labs. The agent must route messages to
a dedicated Study Labs service module and the dedicated Study Labs Supabase
project. Hostel and eFootball services remain separate and unchanged.

## Required capabilities

The student must be able to complete these tasks without opening the app:

1. Register: full name, email (if available), faculty, department, programme,
   year of study and semester.
2. View/update their academic profile and selected units.
3. Browse approved lecture notes, CATs and past papers.
4. Upload supported documents and images to a selected unit.
5. Check their own submissions and moderation status.
6. Add and view assignments/deadlines and receive opted-in cohort notifications.

The app must offer the same academic functions. Both channels resolve to one
canonical Study Labs student record.

## Identity and registration

- Derive the WhatsApp number from the authenticated `whatsapp-web.js` client
  session and resolved sender ID. Never trust a phone number typed into chat.
- Persist registration progress in `sl_whatsapp_registration_sessions` so a bot restart does not force the student to begin again.
- On confirmed registration, the trusted backend creates a canonical student
  ID such as `wa_<random-uuid>`, a `sl_student_profiles` row, a verified
  `sl_identity_links` row (`identity_type='whatsapp'`), and a
  `sl_enrollments` row with `status='pending_verification'`.
- Do not grant access to cohort-restricted materials until academic enrollment
  and the student's selected units are approved/active.
- When the student later signs into the app with Firebase, link the Firebase
  UID to the existing canonical student ID using a short-lived one-time code.
- For an app-first student, use the reverse flow to link the verified WhatsApp
  sender to the existing Firebase-backed profile.
- Generate random codes, store only a cryptographic hash in
  `sl_whatsapp_link_codes`, expire them quickly, rate-limit attempts, and mark
  each code consumed exactly once. Never ask for a Firebase password or Google
  verification code in WhatsApp.

## Service boundary

The WhatsApp agent calls a trusted server-side Study Labs adapter. That adapter
may use the Study Labs Supabase service-role key and Google Drive credentials,
but those secrets must never be sent to the WhatsApp client, browser, or public
repository. The browser uses only the Study Labs Supabase publishable key and
Firebase ID token.

Provider-neutral adapter operations:

- `registration.start(senderPhone, providerMessageId)`
- `registration.continue(senderPhone, answer)`
- `registration.confirm(senderPhone)`
- `identity.createLinkCode(firebaseUid | studentId, purpose)`
- `identity.consumeLinkCode(code, verifiedSenderPhone | firebaseUid)`
- `profile.get(studentId)`
- `units.listForStudent(studentId)` / `units.requestAdd(studentId, programmeUnitId)`
- `resources.search(studentId, programmeUnitId, resourceType)`
- `resources.createSubmission(studentId, programmeUnitId, metadata, driveFileId)`
- `resources.listMySubmissions(studentId)`
- `assignments.create(studentId, programmeUnitId, details)`
- `assignments.listForStudent(studentId)`

These are adapter operations, not public endpoints. The implementation should
use parameterized database calls and verify that the sender is linked to the
student before reading or mutating student data.

## Document upload flow

1. Ask the student to select a unit and resource type.
2. Receive the media event and download the attachment through the authenticated
   WhatsApp Web client session.
3. Enforce the allowed file extensions and 10 MB size limit.
4. Upload the original file to the designated Google Drive folder using a
   trusted server credential.
5. Insert an idempotent row in `sl_whatsapp_upload_intake` using the provider
   message ID, then create `sl_resource_submissions` with
   `submission_channel='whatsapp'` and `status='pending'`.
6. Tell the student that the submission is awaiting moderation. Do not expose
   it in the shared library until an admin approves it.
7. Return the submission status when requested.

A duplicate provider message ID must not create a second file or submission.
Actual document bytes live in Google Drive; Supabase stores Drive IDs and
metadata only.

## Resource access flow

- List only approved resources for a unit the student is actively enrolled in.
- Verify active unit membership before retrieving an approved document.
- Deliver supported files up to 10 MB directly as WhatsApp documents. Larger files
  are directed to the app; permanent public Drive links are not created.
- Never use public, permanent Drive sharing links as the source of truth.

## Assignments and notifications

- Keep student-submitted assignments visibly labelled `Student submitted`.
- Preserve lecturer/admin notices as separate source labels.
- Queue WhatsApp notifications only for active cohort members who opted in and
  have a verified WhatsApp identity/number.
- The sender processes `sl_assignment_notification_outbox` with retries and
  idempotency. Do not send directly from a database trigger.

## Menu suggestion

1. My academic profile
2. My units
3. Lecture notes
4. CATs
5. Past papers
6. Upload learning material
7. My submissions
8. Assignments and deadlines
9. Add a unit
10. Notifications and settings

## Deployment and remaining app work

This update includes the central WhatsApp agent module (`study-labs.js`) and a
separate Apps Script adapter (`StudyLabsWhatsApp.gs`). The agent routes Study
Labs commands on the existing number; the adapter handles registration, unit
selection, Google Drive uploads, approved-resource delivery, submissions,
assignments, notifications and account linking. Deploy and test these pieces
using the root `README.md` before treating the WhatsApp workflow as live.

The React Study Labs page now removes AI scan/Q&A and external video/wiki
features, retains app uploads for lecture notes, CATs and past papers, and adds
WhatsApp entry links. It still uses the old Apps Script API for its app-side
registration, catalogue, upload and moderation flows. Switching that React
page and its admin screens to the dedicated Study Labs Supabase project is the
next app-side increment. The included Firebase identity helper prepares the
linking step, but the visible app linking form is not yet included.
