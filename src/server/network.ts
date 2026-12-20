import type { NetworkInterfaceInfo } from 'node:os';

export interface LanAddress {
  name: string;
  address: string;
}

const VIRTUAL =
  /vethernet|wsl|hyper-v|virtualbox|vbox|vmware|vmnet|docker|^br-|tailscale|zerotier|hamachi|wireguard|^wg|vpn|\btap\b|\btun|utun|nordlynx|bluetooth/i;

function score({ name, address }: LanAddress): number {
  let s = 0;
  if (VIRTUAL.test(name)) s -= 100;
  if (/wi-?fi|wlan|ethernet|^eth|^en/i.test(name)) s += 10;
  if (address.startsWith('192.168.')) s += 3;
  else if (address.startsWith('10.')) s += 2;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) s += 1;
  else s -= 50; // carrier-grade NAT (Tailscale) and public addresses
  return s;
}

/** Lists usable LAN IPv4 addresses, the likeliest first. */
export function listLanAddresses(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): LanAddress[] {
  const found: LanAddress[] = [];
  for (const [name, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (info.family !== 'IPv4' || info.internal || info.address.startsWith('169.254.')) continue;
      found.push({ name, address: info.address });
    }
  }
  return found.sort((a, b) => score(b) - score(a));
}
