// Regenerates the README screenshots in docs/screenshots against a fake host, so they never
// show real ports, addresses or keys. See CLAUDE.md for how to run it.
import { spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';
import { startFakeHost } from './fake-host.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(repo, 'docs', 'screenshots');
const PASSWORD = 'demo-password';
const NAMES = { 22: 'SSH', 80: 'Web', 443: 'Web (HTTPS)', 51820: 'WireGuard', 8096: 'Jellyfin', 3000: 'Grafana', 445: 'File share' };

for (const needed of ['frontend/dist/index.html', 'backend/node_modules']) {
    if (!fs.existsSync(path.join(repo, needed))) {
        throw new Error(`Missing ${needed}: install the backend and build the frontend first`);
    }
}

const freePort = () => new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = s.address();
        s.close(() => resolve(port));
    });
});

// Run a throwaway copy, so an existing backend/data is never touched
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'portwarden-shots-'));
let host, backend, browser;
try {
    const dataDir = path.join(repo, 'backend', 'data');
    fs.cpSync(path.join(repo, 'backend'), path.join(work, 'backend'), {
        recursive: true,
        filter: (src) => src !== dataDir && path.basename(src) !== '.env'
    });
    fs.cpSync(path.join(repo, 'frontend', 'dist'), path.join(work, 'frontend', 'dist'), { recursive: true });

    host = await startFakeHost();

    // PortWarden always uses SSH port 22, so point the copy at the fake host's port instead
    const sshFile = path.join(work, 'backend', 'services', 'ssh.js');
    const source = fs.readFileSync(sshFile, 'utf8');
    const patched = source.replace('port: 22,', `port: ${host.sshPort},`);
    if (patched === source) throw new Error('Could not find the SSH port in services/ssh.js; update capture.js');
    fs.writeFileSync(sshFile, patched);

    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    backend = spawn(process.execPath, ['server.js'], {
        cwd: path.join(work, 'backend'),
        stdio: ['ignore', 'inherit', 'inherit'],
        env: {
            ...process.env, PORT: port, ADMIN_PASSWORD: PASSWORD, HOST_IP: '127.0.0.1',
            JWT_SECRET: '', DB_PATH: '', DOCKER_HOST: `tcp://127.0.0.1:${host.dockerPort}`
        }
    });
    for (let i = 0; ; i++) {
        if (await fetch(`${base}/api/health`).then(r => r.ok, () => false)) break;
        if (i > 75) throw new Error('Backend did not start');
        await new Promise(r => setTimeout(r, 200));
    }

    const call = async (url, body, token) => {
        const res = await fetch(`${base}/api${url}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(body)
        });
        if (!res.ok) throw new Error(`${url}: ${await res.text()}`);
        return res.json();
    };
    const { token } = await call('/login', { username: 'admin', password: PASSWORD });
    await call('/settings', { ssh_username: 'portwarden' }, token);
    for (const [p, name] of Object.entries(NAMES)) await call('/custom-name', { port: p, name }, token);

    browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || undefined,
        channel: process.env.CHROME_PATH ? undefined : 'chrome'
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1360, height: 850 });

    // Show what a real install would show, not this machine's paths and addresses
    await page.setRequestInterception(true);
    page.on('request', async (req) => {
        if (new URL(req.url()).pathname !== '/api/settings') return req.continue();
        const real = await fetch(req.url(), { headers: req.headers() }).then(r => r.json());
        const keyPath = '/app/backend/data/ssh/id_ed25519';
        req.respond({
            contentType: 'application/json',
            body: JSON.stringify({
                ...real,
                host_ip: '192.168.1.3',
                ssh_key_path: keyPath,
                managed_key_path: keyPath,
                ssh_authorized_line: real.ssh_authorized_line
                    .replace(/^restrict,(from="[^"]*",)?/, 'restrict,from="172.16.0.0/12",')
            })
        });
    });

    fs.mkdirSync(outDir, { recursive: true });
    const shoot = async (name, url, ready) => {
        await page.goto(base + url);
        await page.waitForFunction(ready, { timeout: 15000 });
        await page.evaluate(() => document.fonts.ready);
        await new Promise(r => setTimeout(r, 500)); // let CSS animations finish
        await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true });
        console.log(`docs/screenshots/${name}.png`);
    };

    await shoot('login', '/login', () => !!document.querySelector('.login-card'));
    await page.evaluate((t) => localStorage.setItem('token', t), token);
    await shoot('dashboard', '/', () => document.body.innerText.includes('jellyfin') && document.body.innerText.includes('sshd'));
    await shoot('settings', '/settings', () => !!document.querySelector('.public-key')?.value);
} finally {
    await browser?.close();
    if (backend && backend.exitCode === null) {
        backend.kill();
        await new Promise(r => backend.once('exit', r));
    }
    host?.close();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
