# Chuka Comrades PWA rebuild

This workspace is the section by section rebuild of Chuka Comrades. The first copied section is the complete landing page and its Google sign-in flow. Firebase Authentication handles sign-in; Supabase is the data platform.

## Local setup

1. Run `npm ci`.
2. Copy `.env.example` to `.env.local`.
3. Add the browser Firebase configuration and Supabase project URL and anon key for the new projects.
4. Run `npm run dev`.

Only browser-safe Firebase configuration and the Supabase anon key belong in `.env.local`. Never put service-role keys or private credentials in frontend variables or Git. Configure the new Supabase project to accept Firebase ID tokens before using features that query protected data.

## First copied section

- `src/pages/Landing.tsx` and `src/pages/Landing.css` contain the landing page.
- `src/components/GoogleSignInButton.tsx` and its stylesheet provide the Google sign-in button used by the landing page's sign-in dialog.
- `src/lib/firebase.ts` initializes Firebase Auth from environment variables.
- `src/lib/supabase.ts` initializes the Supabase client with Firebase ID tokens.

The remaining app sections are present as source reference and can be rebuilt in later stages.
# GitHub Pages build

Run `npm ci` followed by `npm run build:github` to generate the static site in `dist/` for the `chuka-comrades-app` repository path. Chuka City is included in the output.

The Vite environment variables must be available during the build. Frontend values are embedded in the generated JavaScript.
