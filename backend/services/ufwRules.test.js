import test from 'node:test';
import assert from 'node:assert/strict';
import { isRestricted, planPortRules } from './ufwRules.js';

const rule = (protocol, from = 'Anywhere', extra = {}) =>
    ({ to: '8080', protocol, action: 'ALLOW', direction: 'IN', from, ...extra });
const LAN = '192.168.1.0/24';
const BOTH = { tcp: true, udp: true };
const TCP = { tcp: true, udp: false };
const NONE = { tcp: false, udp: false };

const check = (name, rules, want, add, deleted) => test(name, () => {
    const plan = planPortRules(rules, 8080, want);
    assert.deepEqual(plan.add, add);
    assert.deepEqual(rules.map(plan.shouldDelete), deleted);
});

check('allow both on a new port uses one rule', [], BOTH, ['8080'], []);
check('allow one protocol on a new port', [], TCP, ['8080/tcp'], []);
check('adding UDP to open TCP combines them', [rule('tcp')], BOTH, ['8080'], [true]);
check('blocking UDP narrows an open rule', [rule('Any'), rule('Any', 'Anywhere (v6)')], TCP, ['8080/tcp'], [true, true]);
check('blocking UDP keeps an open TCP rule', [rule('tcp'), rule('udp')], TCP, [], [false, true]);
check('block both removes everything, restricted too', [rule('Any'), rule('tcp', LAN)], NONE, [], [true, true]);
check('adding UDP leaves LAN-only TCP alone', [rule('tcp', LAN)], BOTH, ['8080/udp'], [false]);
check('adding UDP leaves interface-only TCP alone', [rule('tcp', 'Anywhere', { interface: 'eth0' })], BOTH, ['8080/udp'], [false]);
check('blocking UDP leaves LAN-only TCP alone', [rule('tcp', LAN), rule('udp')], TCP, [], [false, true]);
check('open TCP stays open next to a LAN-only rule', [rule('Any'), rule('tcp', LAN)], TCP, ['8080/tcp'], [true, false]);
check('other ports and DENY rules are ignored', [rule('tcp', 'Anywhere', { to: '80' }), rule('tcp', 'Anywhere', { action: 'DENY' })], NONE, [], [false, false]);

test('refuses to split a restricted rule', () => {
    assert.throws(() => planPortRules([rule('Any', LAN)], 8080, TCP), /limited to 192\.168\.1\.0\/24/);
});

test('recognizes rules open to everyone', () => {
    for (const from of ['Anywhere', 'Anywhere (v6)', 'Anywhere                   # Web']) {
        assert.equal(isRestricted(rule('tcp', from)), false, from);
    }
    assert.equal(isRestricted(rule('tcp', LAN)), true);
});
