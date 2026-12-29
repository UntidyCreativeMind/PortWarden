# PortWarden

Express backend (`backend/`) that also serves the React frontend (`frontend/`). It manages UFW on a host over SSH.

## Rule: keep the README current with every change

Any change to PortWarden includes its README update in the same piece of work. The task isn't done until this is:

1. **Instructions**: update every part of `README.md` the change affects: install, host configuration, using it, backup, security notes, environment variables. Re-read the affected steps against the code; don't just append a note.
2. **Host commands**: if a command in `backend/services/ssh.js` is added or changed, update both the `portwarden-ssh` wrapper and the sudoers lines in the README, and tell the user that existing installs must update them on the host.
3. **Screenshots**: if the change affects how any page looks, regenerate the screenshots (below), look at each image, and keep the ones that changed. Add a new shot to `capture.js` and the README for any new page.
4. If a change affects nothing in the README (such as an internal refactor), say so in the final summary.

Never put real ports, IP addresses, keys or container names in the README or screenshots.

## Tests

`cd backend && npm test` checks how Allow/Block turns into UFW rules. Run it after changing `backend/services/ufwRules.js` or `ssh.js`.

## Dependencies

The Docker build installs exactly what the `package-lock.json` files list, so commit them with every dependency change. CI starts the image, logs in and tests SSH before publishing it, and runs the same checks on pull requests. Dependabot opens update pull requests monthly (`.github/dependabot.yml`).

## Regenerating screenshots

Needs Node 22.22+ (the Docker image uses 26) and Chrome (or set `CHROME_PATH` to another Chromium browser). Docker and a real host aren't needed: `tools/screenshots` runs a temporary copy of the app against a fake host.

```bash
(cd backend && npm ci)
(cd frontend && npm ci && npm run build)
(cd tools/screenshots && npm ci && npm run capture)
```

Images are written to `docs/screenshots/`. If a change adds a host command, teach it to `tools/screenshots/fake-host.js` too.
