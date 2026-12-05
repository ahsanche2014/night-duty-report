# Control Duty Report (PWA)

Phone app for control duty officers to log building-wise night surveillance findings (housekeeping, safety, security, working environment) with photos
and generate a one-sheet Excel report (photos embedded) to share on WhatsApp.

- Everything runs on the phone: no server, no database, no login.
- Works offline after the first open. Drafts auto-save on the phone (IndexedDB).
- First open: one-time profile (name, designation), pre-fills every report. No login or server.
- Each user can add or remove buildings and floors; changes stay on that phone only. Removed items can be restored.
- Settings backup file (profile + building list) to move to a new phone.
- Visible creator credit at the bottom of the app; tap for contact (call, WhatsApp).
- Review screen before every send: check details, edit any finding, then confirm.
- Photos are compressed to ~100 KB each so the Excel stays WhatsApp-friendly.

## Change buildings / floors
Edit `config.js` only. Then bump `CACHE_VERSION` in `sw.js` and the `?v=` numbers in `index.html` so phones pick up the change.

## Excel layout
SL | Building | Floor / Area | Finding | Photos (2 per row; more photos continue on extra rows).
Building cell is merged across all its findings. A4 portrait, fit to width.

## Install on phone
Open the link in Chrome (Android) or Safari (iPhone) > menu > "Add to Home Screen".
