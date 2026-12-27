# Security

**A paired phone can run commands on your PC.** Lock it with a code or your fingerprint, and pair only your own phones.

## If you lose a phone

**You have another paired device:** open Claudia there, tap the person button, then **Paired devices**, and remove the lost one. Also remove any device you don't know, because a paired phone can pair others.

**You have no other paired device:**

1. Press **Q** in the Claudia window on your PC.
2. Delete the file `C:\Users\<you>\.claude\claudia\devices.json`.
3. Start Claudia again and pair your new phone.

Remove the lost phone in [Tailscale](https://login.tailscale.com/admin/machines) too.

## How it protects you

- **Not on the internet.** Claudia listens on your PC only. Tailscale brings your own devices to it over HTTPS, and requests from the public internet are refused.
- **Pairing codes** work once, for 10 minutes, and stop after 5 wrong tries.
- **No passwords on file.** Only a hash of each phone's key is stored.
- **Your Claude login stays on the PC.** It is never sent to the phone or written to a log.
- **Notifications** are encrypted for your phone. They can show the chat's name and the start of an answer on the lock screen, but never a command.
- **Files:** a phone can open files that Claude names and those in the chat's project. Logins, keys, `.env` files and Claude's own folder are refused.

**The terminal has none of these limits.** In it, a paired phone can do anything you can, without being asked.

## What is kept on your PC

Everything is in `C:\Users\<you>\.claude\claudia`:

| File | What it holds |
|---|---|
| `devices.json` | The paired devices |
| `push.json` | The key for notifications |
| `approvals.json` | Whether Claude asks before it acts |
| `started.json` | Which chat was started from which |
| `uploads` | Files you sent, until you delete them |

What the terminal shows is never saved.

## Report a problem

Please don't describe a security problem in a public issue. Use [Report a vulnerability](https://github.com/Aethervox11945/claudia/security/advisories/new) instead.
