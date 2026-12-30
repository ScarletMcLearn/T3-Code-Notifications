# T3 Code Notifier

Local Windows notifications for T3 Code (Beta) 0.1.17. Free, no network, no added packages. T3 Code is not modified; its database is opened read-only.

## Why not native settings
T3 Code's own notifications have two sounds, no volume control, no reminders, and show only the thread title.

**Turn them off** (T3 Code Settings, notifications = Off) or you get two banners and two sounds per event.

## Behaviour
| Event | Sound |
|---|---|
| Task completed | rising chime |
| Task failed | low descending buzz |
| Approval required | three knocks and a high note |
| Input required | two-part question tone |

- Banner shows event, thread, provider and project. Click opens the thread (`t3code://threads/...`).
- Approval/input banners stay on screen and repeat until answered (up to `max`).
- Sounds play one at a time; same-type events in one poll share one sound. Only one watcher runs.
- Subagent completions/failures are silent by default; their approval/input requests still alert.
- Interrupted or cancelled runs do not alert. Archived threads do not alert.

## Settings (`config.json`, reloaded automatically)
| Key | Meaning |
|---|---|
| `volume` | 0-100 |
| `boost` | 1 = none; 2-4 = louder through a soft limiter, never clips |
| `soundFiles` | e.g. `{"failure": "C:\\Windows\\Media\\chord.wav"}` (WAV only; volume/boost not applied) |
| `events` | enable or disable each type |
| `subagentCompletions` | also alert for subagents |
| `stickyRequests` | keep approval/input banners on screen |
| `reminders` | `enabled`, `intervalSeconds` (min 10), `max` |

Windows master volume and the mixer still apply. Do Not Disturb hides banners (sounds still play).

## Commands
- Install / autostart: `./install.ps1`
- Test: `./t3notify.ps1 test [completion|failure|approval|input|all] [--sound | --popup] [--volume 40] [--boost 2]` (changes nothing)
- Volume: `./t3notify.ps1 volume` shows it, `./t3notify.ps1 volume 60 [--boost 2]` saves it
- Log: `logs/notifier.log`

The watcher starts at logon (HKCU Run `T3CodeNotifier`) and stays idle while T3 Code is closed. Moving this folder or Node requires running `install.ps1` again.

## Limits
- Depends on T3 Code's internal database layout; an update may break it (see `poll error` in the log).
- Only this computer's T3 environment is watched, not linked remote environments.

## Rollback
1. `./uninstall.ps1` (stops the watcher, removes the two registry entries and `start-hidden.vbs`).
2. Set T3 Code notifications back to "Notifications and sound".
3. Delete this folder.
