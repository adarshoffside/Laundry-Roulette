# API Reference

Base URL locally: `http://localhost:3000`

All protected endpoints require:
`Authorization: Bearer <SUPABASE_ACCESS_TOKEN>`

JSON requests should use `Content-Type: application/json`.

## Health
- `GET /api/health` — service health check.

## Authentication
- `POST /api/auth/signup`
  ```json
  {"email":"student@example.com","password":"password123","full_name":"Student Name","hostel":"BH-2","room_number":"304"}
  ```
- `POST /api/auth/login`
  ```json
  {"email":"student@example.com","password":"password123"}
  ```
  Response includes `session.access_token`. Store it in the browser and send it as Bearer token.
- `GET /api/auth/me` — current user and profile.
- `POST /api/auth/logout` — sign out endpoint; clear local token in client.

## Availability and slots
- `GET /api/availability?date=YYYY-MM-DD`
- `GET /api/slots?date=YYYY-MM-DD&window=morning`
  - `window`: `morning`, `afternoon`, `evening`

## Student bookings
- `POST /api/bookings`
  ```json
  {"service_date":"2026-12-10","slot_id":"SLOT_UUID","wash_type":"regular","bag_size":"medium"}
  ```
  `wash_type`: `regular|delicate|heavy|quick`
  `bag_size`: `small|medium|large`
- `GET /api/bookings/me`
- `GET /api/bookings/:bundleId`
- `POST /api/bookings/:bundleId/cancel`
- `GET /api/bookings/:bundleId/qr`

## Staff
- `GET /api/staff/bookings?date=YYYY-MM-DD`
- `PATCH /api/staff/bookings/:bundleId/status`
  ```json
  {"status":"received","note":"Bag tagged at counter"}
  ```
  Allowed forward transitions:
  `booked -> received -> washing -> ready -> picked_up`
- `GET /api/staff/machines`
- `PATCH /api/staff/machines/:id`
  ```json
  {"status":"maintenance"}
  ```

## Admin
- `POST /api/admin/slots/generate`
  ```json
  {"date":"2026-12-10","capacity":3}
  ```
  Creates 15-minute slots in the configured windows. Existing slots are not overwritten.

## Errors
Errors return JSON:
```json
{"error":"Human-readable error"}
```
Common status codes: 400 invalid input, 401 unauthenticated, 403 insufficient role, 404 not found, 409 slot conflict, 500 server error.

## Frontend API integrations
The included frontend already calls the auth, availability, slot, booking, tracking, QR and staff endpoints. You do not need to manually paste API URLs into each screen. Configure the Supabase environment variables and run the app.
\n## External services / API keys\n- **Supabase** is required: project URL, anon/publishable key, and service-role/secret key.\n- **Resend** is optional: API key and verified sender address for status-update emails.\n- **QR codes** use the server-side `qrcode` npm package; no API key or third-party QR API is required.\n- The frontend and backend are served by the same Express app locally, so no separate frontend API base URL is required.\n