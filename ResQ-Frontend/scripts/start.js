#!/usr/bin/env node
/**
 * `npm start`: starts Metro for the dev client on this computer's current Wi-Fi/LAN address.
 * Virtual adapters (VirtualBox, Hyper-V, VPN, link-local 169.254.x) are skipped, so the QR code
 * always points at an address the phone can reach, even after the router hands out a new IP.
 * The app then talks to the backend on that same address (see src/config/env.ts).
 */
const os = require('os');
const { spawn } = require('child_process');

const VIRTUAL = /virtualbox|vmware|vethernet|hyper-v|npcap|loopback|wsl|docker|tailscale|zerotier|vpn|anchorfree/i;

function lanAddress() {
  const candidates = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      if (a.address.startsWith('192.168.56.')) continue; // VirtualBox host-only default range
      candidates.push({ name, address: a.address });
    }
  }
  const wifi = candidates.find((c) => /wi-?fi|wlan|wireless/i.test(c.name));
  return (wifi || candidates[0] || {}).address;
}

const ip = lanAddress();
const env = { ...process.env };
if (ip) {
  env.REACT_NATIVE_PACKAGER_HOSTNAME = ip;
  console.log(`Metro will be reachable at ${ip}:8081 (backend expected at ${ip}:3000)`);
} else {
  console.warn('No LAN address found; Expo will pick one itself.');
}

const child = spawn('npx', ['expo', 'start', '--dev-client', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});
child.on('exit', (code) => process.exit(code ?? 0));
