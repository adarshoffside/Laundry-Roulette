# Laundry Day Roulette — Full-stack project

A full-stack hostel laundry slot-booking and traceable bag-management application.

## Included
- Student signup/sign-in using Supabase Auth
- Student profile creation after signup
- Role-aware student / staff / admin access
- Live machine availability from PostgreSQL
- 15-minute booking slots and database-side atomic capacity control
- Bundle ID generation
- QR code for booking identification
- Student booking history and cancellation
- Laundry tracking events
- Staff queue and status transitions
- Machine status management API
- Admin slot-generation API
- Responsive frontend
- API and deployment notes

## Requirements
- Node.js 20 or newer
- Supabase project
- VS Code (recommended)

## Setup
1. Extract the ZIP and open the project folder in VS Code.
2. In Supabase, create a project.
3. Open Supabase Dashboard → SQL Editor → New query.
4. Paste and run the complete `supabase/schema.sql`.
5. In Supabase Dashboard → Project Settings → API, copy:
   - Project URL
   - Publishable key / anon public key
   - Secret key / service_role key (keep private)
6. Copy `.env.example` to `.env`.
7. Fill in the Supabase values in `.env`.
8. In terminal, run:

   ```bash
   npm install
   npm run dev
   ```

9. Open http://localhost:3000

## First admin account
1. Sign up through the website with your own email.
2. Verify your email if Supabase email confirmation is enabled.
3. In Supabase → SQL Editor, run this query with your own email:

   ```sql
   update public.profiles
   set role = 'admin'
   where id = (select id from auth.users where email = 'YOUR_EMAIL_HERE');
   ```

4. Sign out and sign in again.
5. Admin-only slot generation endpoint can now be called (see API_REFERENCE.md).
6. Promote staff accounts similarly with `role = 'staff'`.

Do not let users self-select staff or admin roles.

## Generate slots
Call the admin endpoint once for each date that should be bookable:

```bash
curl -X POST http://localhost:3000/api/admin/slots/generate \
  -H "Authorization: Bearer YOUR_ADMIN_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-10","capacity":3}'
```

Change the date and capacity to match your actual laundry operation.

## Optional email notifications (Resend)\n1. Create a Resend account and verify a sending domain.\n2. Create an API key.\n3. Set `RESEND_API_KEY` and `EMAIL_FROM` in `.env`.\n4. Staff status changes will trigger an email to the student's signup email.\n\n## Important production checklist
- Keep `.env` out of Git. Never expose `SUPABASE_SERVICE_ROLE_KEY` in browser code.
- Configure `APP_ORIGIN` to your deployed frontend origin.
- Use HTTPS in production.
- Add a real staff approval/onboarding process.
- Review Supabase RLS and test with separate student/staff accounts.
- Configure email confirmation and password reset.
- Add rate limiting, audit/monitoring and backups before real deployment.
- The app's slot duration and windows are currently configured in `server.js`; adjust them to actual hostel timings.
- QR code identifies the booking; staff must still verify the physical bag tag and student collection process.
- Optional status-update email notifications are sent through Resend when `RESEND_API_KEY` and `EMAIL_FROM` are configured. If not configured, the core app works without email.

## Project naming
“Laundry Day” identifies the recurring hostel chore. “Roulette” captures the uncertainty students experience when they visit a shared laundry counter without knowing whether capacity is available. The platform replaces that uncertainty with availability visibility, advance booking, and traceable pickup.

## Email verification setup (required for the signup experience)

1. In Supabase, open **Authentication → Sign In / Providers → Email** and enable the Email provider.
2. Turn **Confirm email** ON. This makes Supabase send a verification email before a new student can sign in.
3. Open **Authentication → URL Configuration**. Set the Site URL to `http://localhost:3000` for local testing and add `http://localhost:3000/**` to Redirect URLs. For a deployed app, add its HTTPS domain too.
4. In **SQL Editor**, run the complete `supabase/schema.sql` file. This creates the profile-on-signup trigger and the tables/RPCs required by the backend.
5. Create at least one machine record in the `machines` table so the dashboard has something to display. Generate booking slots using the admin endpoint after assigning an account the `admin` role (see API_REFERENCE.md).

After a student submits **Create account**, the app displays a dedicated **Check your email** screen, shows the email address, and provides a **Resend verification email** action. The student must click the Supabase confirmation link, then return to the app and sign in.

For local laptop-only testing, `PUBLIC_APP_URL=http://localhost:3000` is fine. For QR scans from a phone on the same Wi-Fi, use your laptop's IPv4 address as described below. Supabase's built-in email sender is suitable for basic testing but has sending limits; configure custom SMTP in Supabase for reliable real-world delivery.


## Scan booking QR codes with a phone (local demo)

1. Connect the laptop and phone to the same Wi-Fi network.
2. On Windows, run `ipconfig` in Command Prompt and find the active Wi-Fi adapter's IPv4 Address.
3. In `.env`, set `PUBLIC_APP_URL=http://YOUR_LAPTOP_IPV4:3000` (example `http://192.168.1.25:3000`). Do not use `localhost` for the phone QR.
4. Restart the server with `npm.cmd run dev`.
5. On the phone, open `http://YOUR_LAPTOP_IPV4:3000` once. If it cannot connect, allow Node.js through Windows Defender Firewall on Private networks.
6. Generate/open the booking QR again; old QR codes contain the old localhost link and must be regenerated.
7. Scan. The phone opens `/track.html` and checks progress every 15 seconds. Keep the laptop and server running.

Run `supabase/PROFILE_SIGNUP_REPAIR.sql` in Supabase SQL Editor if signup shows “Database error saving new user”.


## SQL files
- `supabase/COMPLETE_SETUP.sql`: initial full database setup. Run once on a fresh project.
- `supabase/PROFILE_SIGNUP_REPAIR.sql`: repair the signup/profile trigger if signup reports a database error. Run only when needed.
- Do not rerun setup SQL on every app start. Normal website use does not require opening SQL Editor.
