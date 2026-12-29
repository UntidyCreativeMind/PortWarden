// A pretend Linux host for screenshots and manual testing: an SSH server that answers
// PortWarden's four commands, and a Docker API that lists a few made-up containers.
import http from 'http';
import ssh2 from 'ssh2';

const SS_OUTPUT = `Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process
tcp   LISTEN 0      128    0.0.0.0:22         0.0.0.0:*         users:(("sshd",pid=812,fd=3))
tcp   LISTEN 0      511    0.0.0.0:80         0.0.0.0:*         users:(("nginx",pid=1201,fd=6),("nginx",pid=1202,fd=6))
tcp   LISTEN 0      511    0.0.0.0:443        0.0.0.0:*         users:(("nginx",pid=1201,fd=7),("nginx",pid=1202,fd=7))
udp   UNCONN 0      0      0.0.0.0:51820      0.0.0.0:*
tcp   LISTEN 0      4096   0.0.0.0:8096       0.0.0.0:*         users:(("docker-proxy",pid=2310,fd=4))
tcp   LISTEN 0      4096   0.0.0.0:3000       0.0.0.0:*         users:(("docker-proxy",pid=2355,fd=4))
tcp   LISTEN 0      4096   127.0.0.53:53      0.0.0.0:*         users:(("systemd-resolve",pid=640,fd=14))
udp   UNCONN 0      0      127.0.0.53:53      0.0.0.0:*         users:(("systemd-resolve",pid=640,fd=13))
tcp   LISTEN 0      50     0.0.0.0:445        0.0.0.0:*         users:(("smbd",pid=990,fd=30))
udp   UNCONN 0      0      0.0.0.0:5353       0.0.0.0:*         users:(("avahi-daemon",pid=701,fd=12))
`;

const CONTAINERS = [
    { name: 'jellyfin', port: 8096 },
    { name: 'grafana', port: 3000 }
].map(({ name, port }, i) => ({
    Id: `demo${i}`, Names: [`/${name}`], State: 'running',
    Ports: [{ IP: '0.0.0.0', PrivatePort: port, PublicPort: port, Type: 'tcp' }]
}));

export const DEFAULT_RULES = [
    { to: '22/tcp', from: '192.168.1.0/24' },
    { to: '80/tcp', from: 'Anywhere' },
    { to: '443', from: 'Anywhere' },
    { to: '51820/udp', from: 'Anywhere' }
];

const listen = (server) => new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});

export const startFakeHost = async ({ rules = DEFAULT_RULES } = {}) => {
    const state = { rules: rules.map(r => ({ ...r })), commands: [] };

    const run = (command) => {
        state.commands.push(command);
        if (command === 'sudo -n ss -tulpn') return SS_OUTPUT;
        if (command === 'sudo -n ufw status numbered') {
            const lines = state.rules.map((r, i) =>
                `[${String(i + 1).padStart(2)}] ${r.to.padEnd(26)} ALLOW IN    ${r.from}`);
            return `Status: active\n\n     To                         Action      From\n     --                         ------      ----\n${lines.join('\n')}\n`;
        }
        const allow = command.match(/^sudo -n ufw allow (\d+(?:\/(?:tcp|udp))?)$/);
        if (allow) {
            // Like real ufw: one IPv4 and one IPv6 rule, with IPv4 rules numbered first
            const firstV6 = state.rules.findIndex(r => r.to.includes('(v6)'));
            state.rules.splice(firstV6 < 0 ? state.rules.length : firstV6, 0, { to: allow[1], from: 'Anywhere' });
            state.rules.push({ to: `${allow[1]} (v6)`, from: 'Anywhere (v6)' });
            return 'Rule added\n';
        }
        const del = command.match(/^sudo -n ufw --force delete (\d+)$/);
        if (del && state.rules[del[1] - 1]) {
            state.rules.splice(del[1] - 1, 1);
            return 'Rule deleted\n';
        }
        return null;
    };

    const hostKey = ssh2.utils.generateKeyPairSync('ed25519').private;
    const sshServer = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
        client.on('authentication', (ctx) => ctx.accept());
        client.on('error', () => { /* client went away */ });
        client.on('session', (accept) => {
            accept().on('exec', (acceptExec, reject, info) => {
                const stream = acceptExec();
                const output = run(info.command);
                if (output === null) stream.stderr.write('command not allowed\n');
                else stream.write(output);
                stream.exit(output === null ? 1 : 0);
                stream.end();
            });
        });
    });
    const dockerServer = http.createServer((req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(CONTAINERS));
    });

    return {
        state,
        sshPort: await listen(sshServer),
        dockerPort: await listen(dockerServer),
        close() {
            sshServer.close();
            dockerServer.close();
        }
    };
};
