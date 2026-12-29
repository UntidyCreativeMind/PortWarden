import { PROTOCOLS } from '../security.js';

// Protocols an inbound ALLOW rule opens, or [] if the rule isn't one for a single port
export const ruleProtocols = (rule) => {
    if (rule.action !== 'ALLOW' || rule.direction !== 'IN' || !/^\d+$/.test(rule.to)) return [];
    return rule.protocol === 'Any' ? [...PROTOCOLS] : PROTOCOLS.filter(p => p === rule.protocol);
};

// True when the rule doesn't apply to everyone: limited to a source or a network interface.
// Anything not recognized as plain "Anywhere" counts as restricted.
export const isRestricted = (rule) =>
    !!rule.interface || !/^Anywhere(\s+\([^)]*\))*\s*(#.*)?$/.test(rule.from);

// Work out how to make UFW allow exactly the wanted protocols ({ tcp, udp }) for a port.
// Returns { add: ['8080/tcp', ...], shouldDelete: (rule) => bool }.
//
// PortWarden can only add rules that are open to everyone, so a restricted rule is either kept
// as it is or deleted, never replaced: replacing it would open the port to everyone.
export const planPortRules = (rules, port, want) => {
    const isForPort = (r) => Number(r.to) === port && ruleProtocols(r).length > 0;
    const portRules = rules.filter(isForPort);
    const hasUnwanted = (r) => ruleProtocols(r).some(p => !want[p]);
    const covers = (list, proto) => list.some(r => ruleProtocols(r).includes(proto));

    const mixed = portRules.find(r => isRestricted(r) && hasUnwanted(r) && ruleProtocols(r).some(p => want[p]));
    if (mixed) {
        const limit = mixed.interface ? `interface ${mixed.interface}` : mixed.from;
        throw new Error(`Port ${port} has one rule for both TCP and UDP that is limited to ${limit}. `
            + 'PortWarden can\'t split it without opening the port to everyone. Block TCP + UDP, or change the rule on the host.');
    }

    const kept = portRules.filter(r => !hasUnwanted(r));
    const keptOpen = kept.filter(r => !isRestricted(r));
    const open = portRules.filter(r => !isRestricted(r));

    // A protocol needs a new rule if nothing kept allows it, or if it was open to everyone and
    // only a restricted rule would be left
    const missing = PROTOCOLS.filter(p => want[p] && !covers(keptOpen, p) && (covers(open, p) || !covers(kept, p)));

    // One protocol-less rule instead of separate tcp/udp rules, unless one of them is restricted
    const combine = missing.length > 0 && PROTOCOLS.every(p => want[p] && (missing.includes(p) || covers(keptOpen, p)));

    return {
        add: combine ? [`${port}`] : missing.map(p => `${port}/${p}`),
        shouldDelete: (r) => isForPort(r)
            && (hasUnwanted(r) || (combine && !isRestricted(r) && r.protocol !== 'Any'))
    };
};
