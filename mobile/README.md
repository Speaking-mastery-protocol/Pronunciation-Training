# Pronunciation phone app (installable, works offline)

A separate copy of the Pronunciation app. It uses the same accounts and the same Google Sheet as the live app, and needs no change to the Apps Script.
Address once published: https://speaking-mastery-protocol.github.io/Pronunciation-Training/mobile/

## Installing
- **iPhone/iPad:** open the address in Safari, Share, Add to Home Screen. Open the app from the home screen and log in there.
- **Android:** open the address in Chrome, tap Install.

The first login needs a connection.

## How it works
- All items, plus the last 10 sessions, are kept on the phone. Unsynced sessions are always kept, even above 10.
- New items and finished sessions are saved on the phone first, then sent in order when the app is open and connected. Nothing is sent in the middle of a session.
- The server ends each login after 6 hours. Learners can keep practicing, and their work syncs once they log in again.
- If the phone closes the app during a session, the learner can continue it or save it as incomplete.
- Logging out removes the copy on the phone, unless some work has not synced. That work waits for the same learner to log in again.
- The teacher dashboard works here too, but only with a connection.

## Files
- `js/offline.js`: storage and sync. It does not touch the screens.
- `js/mobile.js`: sync status, logging in again, interrupted sessions and installing.
- `sw.js`: keeps the app's files on the phone. New files must be added to its list. Updates show the second time the app is opened.
- `js/app.js` and `css/styles.css` started as copies of the live app's files. Changes to the live app are not copied here automatically.

Tests: `CODE_GS=/path/to/Code.gs node --test tests/offline.test.js`. `Code.gs` holds the teacher code, so **never add it to this repository**.
