# Manual Test Checklist (Phase 4: Timer + Idle + Presence)

This document provides step-by-step instructions to manually verify timer accuracy, presence detection, idle back-dating, lock/sleep handling, and single instance lifecycle.

---

### Core Manual Checks

#### 1. Lock Screen Test (Win + L)
- **Steps**:
  1. Start the timer in Google Chrome. Note elapsed time (e.g. 30 seconds).
  2. Confirm Current Activity shows **Google Chrome** and the current page title.
  3. Press **Win + L** to lock the Windows screen.
  4. Wait for **2 minutes** while the screen remains locked.
  5. Unlock the screen and look at Time Tracker.
- **Expected Results**:
  - The Activity Card displays **"Desktop"** (never Google Chrome or any stale app).
  - The Timer card shows badge **"⏸ Paused: screen locked"** and displays only **ONE** resume button: **"Resume"**.
  - Elapsed time is still 30 seconds (~0 seconds added during lock).
  - No `explorer.exe`, `File Explorer`, `LockApp.exe`, or `LogonUI.exe` rows are written to SQLite.

#### 2. Resume After Lock
- **Steps**:
  1. Following the lock screen test above, click the **"Resume"** button.
- **Expected Results**:
  - The timer continues counting immediately from the paused value (e.g. 00:00:30 -> 00:00:31).
  - No lock screen time is added to accumulated work.
  - Active tracking resumes, updating from "Desktop" to the active window once focused.

#### 3. Activity State While Locked
- **Steps**:
  1. Start timer in VS Code or Chrome.
  2. Lock workstation with Win+L.
  3. Inspect activity state (via secondary monitor, remote session, or inspection log).
- **Expected Results**:
  - `activityState.status` is `'locked'`, `appName: null`, `windowTitle: null`.
  - The Activity Card renders *"Screen locked, tracking paused"*, never showing the previous application name.
  - Any in-flight poll that resolves after the lock is invalidated and cannot overwrite the locked state.

#### 4. Laptop Lid Close / Sleep
- **Steps**:
  1. Start the timer in an application and let it run for 1 minute.
  2. Close the laptop lid or trigger Windows Sleep mode for **5 minutes**.
  3. Reopen the lid / wake the computer and log in.
- **Expected Results**:
  - Timer card shows **"⏸ Paused: PC asleep"** with the single **"Resume"** button.
  - The 5-minute sleep duration is completely excluded from elapsed work.
  - Activity Card shows **"Desktop"** until a window is focused.
  - Clicking **"Resume"** continues timer from the pre-sleep accumulated duration.

---

### Additional Scenarios

#### 5. Fixed 30-Second Idle Auto-Pause (No Back-Dating)
- **Steps**:
  1. Start the timer, don't touch keyboard or mouse for 30 seconds: timer pauses and elapsed time matches wall-clock time (no 30s deduction), activity card shows "Idle, tracking paused".
  2. Move the mouse: timer stays paused until Resume is clicked.
  3. Click Resume: time continues from the paused value, with no idle time added.
  4. Start the timer and keep using the computer normally for 2 minutes: no pause triggers.
- **Expected Results**:
  - Inactivity pauses at the fixed 30-second mark without requiring user configuration.
  - The pause timestamp equals Date.now() at detection, so elapsed time matches wall-clock time (includes the 30 idle seconds; no 30s deduction).
  - Activity card reflects "Idle, tracking paused" and transitions to "Desktop" on mouse movement, with the timer remaining securely paused.
  - Clicking "Resume" resumes tracking from the paused value with no additional away time added.

#### 6. Force-Kill Crash Recovery
- **Steps**:
  1. Start timer and work for 2 minutes.
  2. Force-kill `time-tracker` via Windows Task Manager (`Ctrl + Shift + Esc` -> End Task).
  3. Wait 10 minutes before relaunching the app.
- **Expected Results**:
  - App launches cleanly; recovery banner states: *"Timer was stopped at HH:MM because the app closed."*
  - Session duration in Today's Saved Sessions equals ~2 minutes (the last heartbeat before kill).
  - The 10-minute downtime is completely excluded.

#### 7. One Active Timer Rule
- **Steps**:
  1. Start timer on Project A.
  2. Select Project B and click Start Timer.
- **Expected Results**:
  - Project A entry is stopped and saved to SQLite.
  - Project B begins at 00:00:00 as the only running timer in SQLite.

#### 8. Window Close Independence
- **Steps**:
  1. Start timer.
  2. Click the window close button (`✕`).
  3. Work in other applications for 1 minute, then reopen the app from the taskbar.
- **Expected Results**:
  - The window restores from background.
  - Timer continued running uninterrupted.
  - Foreground activity segments from the hidden period appear in the timeline.

#### 9. Single Instance Lock
- **Steps**:
  1. With Time Tracker running, launch a second instance.
- **Expected Results**:
  - The second instance exits immediately; the existing window is focused.

#### 10. Viewing Time Tracker Window ('self' Status)
- **Steps**:
  1. Run the timer in Chrome, then click our app window: card shows "Viewing Time Tracker", timer keeps running, no row for our app in the DB.
  2. Click back to Chrome: card shows Chrome again within about 1 second.
  3. Minimize everything and click the empty desktop: card shows "Desktop".
- **Expected Results**:
  - Focusing Time Tracker window immediately displays *"Viewing Time Tracker"* with note *"Not logged as activity"*.
  - The timer continues running without interruption; no `activity_segments` rows are written for Time Tracker.
  - Switching back to Chrome immediately resumes polling and displays Chrome in the Activity Card within about 1 second, starting a new segment in SQLite.
  - Clicking the empty desktop transitions status to *"Desktop"* with `appName: null`.

---

## Phase 5: Tray & Background Verification Checklist

#### 11. Close to Tray & Background Running
- **Steps**:
  1. Start the timer, click the window `✕` button.
- **Expected Results**:
  - The window disappears and is hidden from the taskbar (`skipTaskbar(true)`).
  - The tray icon remains visible in the system tray notification area.
  - The process continues running without interruption.

#### 12. Reopening from Tray
- **Steps**:
  1. Wait 1 minute while the app is hidden in the tray.
  2. Click the tray icon or right-click and select **"Show App"**.
- **Expected Results**:
  - Window restores and focuses.
  - Elapsed time is correct and matches wall-clock elapsed time.
  - Foreground activity segments from the hidden period appear in the activity timeline.

#### 13. Lock Screen While Hidden
- **Steps**:
  1. With the window hidden to tray and timer running, press **Win + L** to lock the workstation.
  2. Wait 30 seconds and log back into Windows.
- **Expected Results**:
  - Timer paused with reason `'locked'`.
  - Tray tooltip and menu status line read: **"Paused: screen locked"**.

#### 14. Idle Auto-Pause While Hidden & Tray Resume
- **Steps**:
  1. With the window hidden to tray and timer running, leave keyboard and mouse untouched for 30 seconds.
  2. Check the tray menu: timer is paused with **"Paused: idle"**.
  3. Click **"Resume"** directly in the tray menu without opening the window.
- **Expected Results**:
  - Timer resumes running directly from the tray; tray menu updates to **"Running: HH:MM:SS"**.

#### 15. Tray Pause/Resume Sync
- **Steps**:
  1. Open the app window and check the Pause/Resume button.
  2. Open the tray menu and compare state.
  3. Pause the timer from the tray menu.
- **Expected Results**:
  - In-app timer updates immediately to the paused state with matching badge.
  - Tray menu Pause/Resume item changes label between "Pause" and "Resume" dynamically.

#### 16. Single Instance Enforcement
- **Steps**:
  1. With Time Tracker already running, launch `time-tracker.exe` again.
- **Expected Results**:
  - Only one instance of the app exists.
  - The existing window is restored, brought to the foreground, and focused.
  - No duplicate timer or activity poller is launched.

#### 17. Boot Auto-Start (Enabled by Default)
- **Steps**:
  1. Ensure "Start on login" is checked in the tray menu.
  2. Reboot or log out and log back in (in packaged build).
- **Expected Results**:
  - The app launches automatically in the background with `--hidden`.
  - Only the system tray icon appears (no main window popped up).
  - No timer is auto-started; crash recovery evaluates any previous session cleanly.

#### 18. Toggle Auto-Start Off
- **Steps**:
  1. Click the "Start on login" checkbox in the tray menu to uncheck it.
  2. Verify setting is persisted in SQLite `settings` table (`start_on_login` = `'false'`).
  3. Reboot or re-login.
- **Expected Results**:
  - The app does not auto-start.

#### 19. Tray Quit with Confirmation
- **Steps**:
  1. Start the timer and right-click the tray icon.
  2. Click **"Quit"**.
  3. Confirm dialog: "A timer is running. Quit and stop tracking?".
  4. Click "Quit and Stop Tracking".
- **Expected Results**:
  - State and open activity segment are flushed and closed in SQLite.
  - Process exits cleanly.
  - Relaunching the app recovers the session properly with the accurate stopped timestamp.
