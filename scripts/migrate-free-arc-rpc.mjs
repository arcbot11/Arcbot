// Explicit operator migration. Run --apply only after review and tests.
// Reads existing deployment credentials from the process; never logs their values.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const projectId = 'prj_wW370pAYgHmuiPA7zqeS1IIhGDti';
const wanted = {
  ARC_MAINNET_RPC_URL: 'https://rpc.mainnet.arc.io',
  ARC_RPC_FALLBACK_URLS: 'https://rpc.drpc.mainnet.arc.io',
  ARC_READ_ONLY_RPC_URLS: 'https://rpc.blockdaemon.mainnet.arc.io',
};
const remove = ['ARC_DRPC_HTTP_URL'];
const team = process.env.VERCEL_TEAM_ID;
const token = process.env.VERCEL_ACCESS_TOKEN;
if (!team || !token) throw Error('Existing Vercel credentials are required');
const suffix = '?teamId=' + encodeURIComponent(team);
async function api(path, method = 'GET', body) {
  const r = await fetch('https://api.vercel.com' + path + suffix, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw Error(`Vercel ${method} ${path} HTTP ${r.status}`);
  return r.status === 204 ? {} : await r.json();
}
const project = await api('/v9/projects/' + projectId);
if (project.name !== 'arcbot') throw Error('Unexpected Vercel project');
const listed = (await api('/v10/projects/' + projectId + '/env')).envs;
const backendEntry = listed.find(e => e.key === 'NEXT_PUBLIC_CONVEX_URL' && e.target.includes('production'));
if (!backendEntry) throw Error('Production backend is not configured');
const backend = await api(`/v1/projects/${projectId}/env/${backendEntry.id}`);
const deployTarget = process.env.CONVEX_DEPLOY_KEY?.match(/^(dev|prod):([^|]+)\|/);
if (!deployTarget || backend.value !== process.env.NEXT_PUBLIC_CONVEX_URL ||
    new URL(backend.value).hostname !== deployTarget[2] + '.convex.cloud') throw Error('Existing backend identity mismatch');
console.log(JSON.stringify({ project: project.name, backend: new URL(backend.value).hostname,
  settings: wanted, remove, apply: process.argv.includes('--apply') }));
if (!process.argv.includes('--apply')) process.exit(0);

// Only RPC settings are backed up; unrelated production secrets stay untouched.
const previous = [];
for (const e of listed.filter(e => e.target.includes('production') && [...Object.keys(wanted), ...remove].includes(e.key))) {
  const plain = await api(`/v1/projects/${projectId}/env/${e.id}`);
  previous.push({ key: e.key, value: plain.value, type: e.type, target: e.target });
}
mkdirSync('.deployment-private', { recursive: true });
// Never overwrite the original rollback snapshot on a repeated invocation.
try {
  writeFileSync('.deployment-private/rpc-migration-backup-20261201.json', JSON.stringify({ previous,
    localRpc: Object.fromEntries([...Object.keys(wanted), ...remove].map(key => [key, process.env[key] ?? null])) }, null, 2), { flag: 'wx' });
} catch (error) { if (error.code !== 'EEXIST') throw error; }

for (const [key, value] of Object.entries(wanted)) {
  const entries = listed.filter(e => e.key === key && e.target.includes('production'));
  if (entries.length > 1) throw Error(`Ambiguous production setting ${key}`);
  if (entries.length) await api(`/v9/projects/${projectId}/env/${entries[0].id}`, 'PATCH', { key, value, type: 'plain', target: entries[0].target });
  else await api(`/v10/projects/${projectId}/env`, 'POST', { key, value, type: 'plain', target: ['production'] });
  console.log(JSON.stringify({ scope: 'Vercel', key, updated: true }));
}
for (const key of remove) for (const e of listed.filter(e => e.key === key && e.target.includes('production'))) {
  const remaining = e.target.filter(t => t !== 'production');
  if (remaining.length) await api(`/v9/projects/${projectId}/env/${e.id}`, 'PATCH', { target: remaining });
  else await api(`/v9/projects/${projectId}/env/${e.id}`, 'DELETE');
  console.log(JSON.stringify({ scope: 'Vercel production', key, removed: true }));
}
function convex(args) {
  // The verified deployment key selects the site's existing backend, including
  // when that backend is labelled dev. Do not redirect it with --prod.
  const r = spawnSync(process.execPath, ['--use-system-ca', 'node_modules/convex/bin/main.js', 'env', ...args],
    { encoding: 'utf8', timeout: 45000, windowsHide: true });
  if (r.status !== 0) throw Error(`Convex environment command failed (${args[0]} ${args[1]})`);
}
for (const [key, value] of Object.entries(wanted)) {
  convex(['set', key, value]); console.log(JSON.stringify({ scope: 'Convex', key, updated: true }));
}
convex(['remove', 'ARC_DRPC_HTTP_URL']);
console.log(JSON.stringify({ scope: 'Convex', key: 'ARC_DRPC_HTTP_URL', removed: true }));
let local = readFileSync('.env.local', 'utf8');
const replaced = [...Object.keys(wanted), ...remove];
local = local.split(/\r?\n/).filter(line => !replaced.some(key => line.startsWith(key + '='))).join('\n');
local = local.trimEnd() + '\n' + Object.entries(wanted).map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
writeFileSync('.env.local', local);
console.log('Local and production RPC settings migrated. Existing wallet and transaction state untouched.');
