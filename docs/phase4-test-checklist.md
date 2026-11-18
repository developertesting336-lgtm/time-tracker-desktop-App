# Phase 4 Manual Test Checklist: Persistent Timer, SQLite & Idle Detection

This checklist verifies persistent time sessions, local database storage with SQLite, and auto-pause on user inactivity / lock screen.

## Manual Test Cases

- [ ] **Restart Persistence**: Start a timer, force-quit the app (kill it in Task Manager), reopen: the timer resumes running with the correct elapsed time.
- [ ] **Sleep / Wake**: Put PC to sleep / close laptop lid for a few minutes: on wake, elapsed time is still correct or paused appropriately.
- [ ] **Idle Auto-Pause**: With the 30-second test threshold (`IDLE_THRESHOLD_SECONDS = 30`), leave mouse and keyboard untouched for 30 seconds while the timer is running.
  - Verify that the app pauses the timer.
  - Verify that the yellow banner shows `"Paused due to inactivity"`.
  - Verify that the session duration in the timeline footer is back-dated (excluding the 30 idle seconds).
- [ ] **Lock Screen**: Lock Windows (<kbd>Win</kbd> + <kbd>L</kbd>) with timer running: timer pauses cleanly.
- [ ] **Single Active Timer Rule**: Select a project, start a timer, switch project, and start another: the first session stops cleanly in the database and only the new one is active.
- [ ] **Data Persistence**: Close and reopen the app: all previously completed sessions and activity events remain stored in SQLite and load into the timeline.

## Note on Idle Threshold
The current threshold is set to `30` seconds in `src/main/idleService.ts` for quick verification. Remember to change `IDLE_THRESHOLD_SECONDS` back to `300` (5 minutes) for everyday use.
