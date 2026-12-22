import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { git, repositoryRoot } from './repository.mjs';

const inFlight = new Map();
const cache = join(process.env.XDG_CACHE_HOME || join(homedir(), 'Library', 'Caches'), 'worktree-overview');

// Keep only a timestamp outside the worktree. Linked worktrees share the primary root.
async function timestampFile(root) {
  const { birthtimeMs } = await stat(join(root, '.git'));
  const key = createHash('sha256').update(JSON.stringify([root, birthtimeMs])).digest('hex');
  return join(cache, key + '.last-fetch');
}

export async function lastSuccessfulFetch(root) {
  try {
    const time = Number(await readFile(await timestampFile(root), 'utf8'));
    if (Number.isSafeInteger(time) && time > 0) return time;
  } catch {
    // The cache is optional, including on the first run.
  }
  return null;
}

async function rememberFetch(root, time) {
  try {
    const file = await timestampFile(root);
    await mkdir(cache, { recursive: true, mode: 0o700 });
    const temp = file + '.' + process.pid;
    await writeFile(temp, String(time), { mode: 0o600, flag: 'wx' });
    await rename(temp, file);
  } catch {
    // A read-only cache should not turn a successful fetch into a failure.
  }
}

function fetchError(error) {
  if (error.killed) return 'timeout';
  // Never forward stderr: Git errors may contain credentials and private URLs.
  const message = error.stderr || '';
  if (/authentication|permission denied|could not read (username|password)|unable to get password|terminal prompts disabled|access denied|\b(401|403)\b/i.test(message)) return 'auth';
  if (/timed? out|timeout/i.test(message)) return 'timeout';
  if (/could not resolve|failed to connect|network is unreachable|connection (refused|reset)|unable to access/i.test(message)) return 'network';
  return 'failed';
}

async function fetchOne(root, name, deadline) {
  try {
    // Restrict destinations even if a mirror or a custom refspec maps into local
    // branches/tags. An empty refmap also disables Git's opportunistic updates.
    const configured = await git(root, ['config', '--get-all', 'remote.' + name + '.fetch'])
      .catch(error => { if (error.code === 1) return ''; throw error; });
    const prefix = 'refs/remotes/' + name + '/';
    const specs = configured.split('\n').filter(spec =>
      spec.startsWith('^') || (/^\+?refs\/heads\//.test(spec) && spec.split(':')[1]?.startsWith(prefix)));
    if (!specs.some(spec => !spec.startsWith('^'))) specs.push('+refs/heads/*:' + prefix + '*');
    const timeout = deadline - Date.now();
    if (timeout <= 0) return 'timeout';
    await git(root, [
      '-c', 'core.hooksPath=/dev/null', '-c', 'credential.interactive=false',
      '-c', 'fetch.all=false', 'fetch', '--quiet', '--atomic', '--prune', '--no-prune-tags',
      '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance',
      '--refmap=', '--', name, ...specs
    ], timeout, {
      LC_ALL: 'C', GIT_ASKPASS: '/usr/bin/false', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never',
      GIT_ALLOW_PROTOCOL: 'https:http:ssh:git:file'
    });
    return null;
  } catch (error) {
    return fetchError(error);
  }
}

async function fetchAll(root) {
  const names = (await git(root, ['remote'])).split('\n').filter(Boolean);
  if (!names.length) return { state: 'none' };
  const deadline = Date.now() + 45_000;
  const failures = [];
  for (let i = 0; i < names.length; i += 3) {
    const results = await Promise.all(names.slice(i, i + 3).map(name => fetchOne(root, name, deadline)));
    failures.push(...results.filter(Boolean));
  }
  if (failures.length) {
    return {
      state: failures.length === names.length ? 'failed' : 'partial',
      reason: failures[0], lastSuccess: await lastSuccessfulFetch(root)
    };
  }
  const lastSuccess = Date.now();
  await rememberFetch(root, lastSuccess);
  return { state: 'success', lastSuccess };
}

export async function fetchRemotes(directory) {
  const { root, common } = await repositoryRoot(directory);
  if (!inFlight.has(common)) {
    inFlight.set(common, fetchAll(root).finally(() => inFlight.delete(common)));
  }
  return inFlight.get(common);
}
