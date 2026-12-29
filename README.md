# PortWarden

A web dashboard for a Linux host that shows every listening port (host processes and Docker containers), whether UFW allows it over TCP, UDP or both, and lets you allow or block ports from the browser.

![PortWarden dashboard with ports grouped into UFW Rules, Docker Published and Host Only](docs/screenshots/dashboard.png)

## Install (Portainer)

1. In Portainer, go to **Stacks**, click **Add stack**, choose **Web editor**, and paste in [`docker-compose.yml`](docker-compose.yml). You don't need to set any environment variables.
2. Deploy the stack.
3. Open the `portwarden` container's **Logs** in Portainer. On first run it prints a generated password for the `admin` user.
4. Open `http://<host>:9876`, log in as `admin`, and change the password under Settings.

   ![PortWarden login page](docs/screenshots/login.png)

The image is `ghcr.io/untidycreativemind/portwarden:latest`. GitHub Actions builds and publishes it on every push to `main`. To update, open the stack in Portainer and click **Update the stack** with **Re-pull image and redeploy** turned on.

Without Portainer, the same file works with `docker compose up -d`.

## Host configuration

PortWarden generates its own SSH key on first start and keeps it in its data volume. To let it connect to the host:

1. In PortWarden, go to **Settings** and copy the **authorized_keys Line**. It is PortWarden's public key with the restrictions from step 2b already filled in, including the address range of PortWarden's own Docker network.

   ![Settings page with host details, the authorized_keys line, password change and backup](docs/screenshots/settings.png)

2. On the host, set up a dedicated user that can run only the exact commands PortWarden needs. This takes three layers, so a leaked key can do no more than change single-port UFW rules.

   **a. Create the user and install the command wrapper.** The wrapper is the only thing the key is allowed to run. It rejects anything that isn't one of PortWarden's own commands.

```bash
sudo adduser --disabled-password --gecos "" portwarden

sudo tee /usr/local/bin/portwarden-ssh > /dev/null <<'EOF'
#!/bin/sh
# Forced command for PortWarden's SSH key: runs only PortWarden's own commands.
cmd="$SSH_ORIGINAL_COMMAND"
deny() { echo "portwarden-ssh: command not allowed" >&2; exit 1; }
# Plain letters, digits, spaces, '/' and '-' only: no newlines, quotes or shell syntax
case "$cmd" in
  ""|*[!a-z0-9/\ -]*) deny ;;
esac
printf '%s\n' "$cmd" | grep -Eqx 'sudo -n (ss -tulpn|ufw status numbered|ufw allow [0-9]{1,5}(/(tcp|udp))?|ufw --force delete [0-9]{1,6})' || deny
exec $cmd
EOF
sudo chmod 755 /usr/local/bin/portwarden-ssh
```

   **b. Authorize the key, restricted to that wrapper.** The line you copied starts with `restrict`, which turns off shells, terminals, and port forwarding, so the key can't be used to tunnel into services bound to `127.0.0.1`. `command=` makes the key run only the wrapper. `from=` limits which addresses can use the key, and PortWarden fills it in from its own Docker network. If PortWarden runs on a different machine than the one it manages, change `from=` to that machine's IP.

```bash
sudo mkdir -p /home/portwarden/.ssh
echo 'PASTE-THE-AUTHORIZED-KEYS-LINE-HERE' \
  | sudo tee /home/portwarden/.ssh/authorized_keys
sudo chown -R portwarden:portwarden /home/portwarden/.ssh
sudo chmod 700 /home/portwarden/.ssh && sudo chmod 600 /home/portwarden/.ssh/authorized_keys
```

   **c. Allow only the exact sudo commands.** Open the file with `sudo visudo -f /etc/sudoers.d/portwarden` and add:

```
Cmnd_Alias PORTWARDEN = /usr/bin/ss -tulpn, /usr/sbin/ss -tulpn, \
                        /usr/sbin/ufw status numbered, \
                        /usr/sbin/ufw allow *, /usr/sbin/ufw --force delete *
portwarden ALL=(root) NOPASSWD: PORTWARDEN
```

`ss` is at `/usr/bin/ss` on Ubuntu/Debian and `/usr/sbin/ss` on some other distros. Listing both is harmless. Check yours with `command -v ss`.

Don't shorten this to a bare `/usr/sbin/ufw, /usr/bin/ss`. That lets the user run them with *any* arguments as root: `ss -D <file>` overwrites any file on the host, `ss -K` kills connections, and `ufw disable` or `ufw reset` wipes the firewall.

If PortWarden shows `All configured authentication methods failed`, run `sudo grep portwarden /var/log/auth.log | tail -5` on the host. A line saying `not from a permitted host (host=…)` shows the address PortWarden really connects from. Put that address's range in `from=`.

If PortWarden shows `command not allowed` or `Permission denied` after an update, the update needs a new command. Check this section for the current wrapper and sudoers lines.

3. Back in Settings, set the Host IP to the server's LAN address (for example `192.168.1.3`), set the SSH username to `portwarden`, leave the key path as the generated key, and save. The Docker bridge address (`172.17.0.1`) is often blocked by UFW.

## Using it

- **Sections**: ports are grouped into three sections. Click a section header to collapse or expand it.
  - **UFW Rules**: ports with explicit UFW rules.
  - **Docker Published**: ports published by containers. Docker's own firewall rules bypass UFW, so Allow/Block doesn't affect these.
  - **Host Only**: ports listening on the host with no UFW rule.
- **Sort**: click any column header. Click again to reverse the order. The sort applies to all sections.
- **Listening**: shows whether each port is listening on TCP, UDP or both.
- **UFW Allowed**: shows which protocols UFW currently allows for the port. An amber **limited** badge means UFW allows it only from certain addresses or on one network interface. Hover over the badge to see which.
- **Allow / Block**: pick TCP, UDP or TCP + UDP, then click Allow or Block. Other protocols on that port are left alone. Blocking TCP on port 22 asks for confirmation first, because it can lock PortWarden and you out of the host.
- **Limited rules**: Allow always opens a port to everyone, but it never widens an existing limited rule. Block removes limited rules for the protocols you pick. If a single limited rule covers both TCP and UDP, PortWarden can't block just one of them: block both, or change the rule on the host.
- **Manual entry**: the last row opens a port that isn't listening yet.

## Backup and restore

Go to Settings, then Backup & Restore, and click **Download Backup** to save your custom port names and host connection settings as a JSON file. After a reinstall, upload that file under **Restore**:

- **Merge** keeps your existing names and overwrites names for ports that are in the backup.
- **Replace** deletes all existing names first.

Host connection settings are restored only if you tick the checkbox. Backups never contain the SSH password, the SSH private key, login accounts or the token signing secret. If you delete the data volume, PortWarden generates a new SSH key, and you will need to add its public key to the host again.

Custom names are also stored in the `portwarden-data` Docker volume, so they survive container rebuilds as long as you don't delete that volume.

## Security notes

- Login is rate-limited to 10 failed attempts per IP every 15 minutes.
- Passwords are hashed with PBKDF2-SHA512 at 310,000 iterations. Hashes from older versions are upgraded the next time you log in.
- Changing your password logs out every other session.
- The token signing secret is randomly generated and stored in the data volume.
- The SSH host key is pinned the first time PortWarden connects. If the key changes later, PortWarden refuses to connect until you click Reset in Settings.
- The SSH password is never sent back to the browser.
- PortWarden reaches Docker through a read-only socket proxy, never the raw Docker socket.
- PortWarden serves plain HTTP. If you need to reach it from outside your LAN, put it behind a reverse proxy with TLS.

## Optional environment variables

You don't need any of these. They're only for overriding defaults:

| Variable | Default |
| --- | --- |
| `ADMIN_PASSWORD` | Random password, printed in the logs on first run only |
| `JWT_SECRET` | Random secret, stored in the data volume |
| `HOST_IP` | `172.17.0.1`. Only used for the first-run default; you can also change it in Settings |
| `DOCKER_HOST` | The local socket if it's mounted, otherwise `docker-proxy:2375` |
