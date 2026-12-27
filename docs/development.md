# For developers

[Back to the start page](../README.md)

A small Node.js helper runs on the PC and serves a Preact web app to the phone. Claude runs through the Claude Agent SDK, and Claude Code's own transcripts are the only source of a chat's history.

```
npm install
npm test        # type check, then all tests: real Claude Code, a mock API, temporary folders
npm run demo    # made-up chats on http://localhost:4518
```

| Folder | What is in it |
|---|---|
| `src/server` | The helper: chats, runs, approvals, pairing, notifications |
| `src/web` | The app on the phone |
| `src/shared` | What both use |
| `test` | Tests, the mock API and the demo |

- `start.cmd --local` leaves Tailscale alone.
- `start.cmd --port 4600` uses another port.
- `start.cmd --url https://...` is for an HTTPS proxy of your own.
- `restart.cmd` tries the new version first, waits for running answers and then swaps them. It also works from a chat on the phone.

The tests never touch your logins or chats. The app's code has to stay under 100 KB gzipped, which the build checks.
