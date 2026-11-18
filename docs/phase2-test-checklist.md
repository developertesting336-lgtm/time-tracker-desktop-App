# Phase 2 Manual Test Checklist: Active Window Proof of Concept

This checklist verifies that the background active window poller correctly detects window changes, handles null/error cases, and avoids crashing the desktop application.

## Manual Test Cases

- [ ] Switch between Chrome, VS Code and a terminal: logs update each time
- [ ] Switching tabs inside Chrome updates the title
- [ ] Minimize everything / show the desktop: no crash (null handled)
- [ ] Lock and unlock the screen: poller keeps running
- [ ] Run for 10 minutes: no errors or memory growth
- [ ] Permission missing (macOS/Linux): clear message, no crash

## Expected Log Output Format

```text
[HH:mm:ss] <App Name> | <Window Title>
```

Example:
```text
[12:03:41] Google Chrome | GitHub - Pull requests
```
