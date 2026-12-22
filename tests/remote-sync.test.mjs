import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { snapshot } from '../plugins/worktree-overview/repository.mjs';

const server = fileURLToPath(new URL('../plugins/worktree-overview/server.mjs', import.meta.url));

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
  { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'wto-fetch-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const remote = join(dir, 'remote');
  const repo = join(dir, 'repo');
  git(dir, 'init', '--template=', '--initial-branch=main', remote);
  git(remote, 'commit', '--allow-empty', '-m', 'Base');
  // Keep panel tests independent of real chat metadata, caches and network credentials.
  writeFileSync(join(dir, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  function clone() {
    git(dir, 'clone', '--template=', remote, repo);
    git(repo, 'config', 'credential.helper', '');
    git(repo, 'config', 'http.proxy', '');
  }
  function panel() {
    const child = spawn(process.execPath, [server], {
      env: { ...process.env, PATH: dir + ':' + process.env.PATH, XDG_CACHE_HOME: dir }
    });
    const lines = createInterface({ input: child.stdout });
    t.after(() => { lines.close(); child.kill(); });
    let id = 0;
    async function call(name, args = {}) {
      const response = once(lines, 'line');
      child.stdin.write(JSON.stringify({
        jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: { directory: repo, ...args } }
      }) + '\n');
      const { result } = JSON.parse((await response)[0]);
      assert.ok(!result.isError, result.content[0].text);
      return result.structuredContent;
    }
    return {
      read: (branchRef, options) => call('read_worktree_overview', { branchRef, ...options }),
      fetch: () => call('fetch_worktree_remotes')
    };
  }
  return { dir, remote, repo, clone, panel };
}

function advance(repo, count, message) {
  for (let i = 1; i <= count; i++) git(repo, 'commit', '--allow-empty', '-m', message + ' ' + i);
}

test('fetch updates both comparisons, graph and branch list without moving local refs or writing files', async t => {
  const { dir, remote, repo, clone, panel } = fixture(t);
  for (const branch of ['integration', 'published', 'obsolete', 'stable']) git(remote, 'branch', branch);
  advance(remote, 12, 'Main');
  clone();
  const add = (branch, base) => {
    const path = join(dir, branch);
    git(repo, 'worktree', 'add', '--track', '-b', branch, path, 'origin/' + base);
    return path;
  };
  const feature = add('feature', 'integration');
  advance(feature, 3, 'Feature');
  const opened = await snapshot(feature, repo);
  assert.equal(opened.openedWorktree, feature);
  assert.equal(opened.worktrees.find(tree => tree.active).path, repo);
  assert.equal(opened.selectedBranch, '');
  advance(add('local', 'published'), 1, 'Local');
  add('stable', 'stable');
  add('obsolete', 'obsolete');
  git(repo, 'worktree', 'add', '--detach', join(dir, 'detached'));
  git(repo, 'worktree', 'add', '--no-track', '-b', 'untracked', join(dir, 'untracked'));
  git(repo, 'branch', 'protected');
  git(repo, 'config', '--add', 'remote.origin.fetch', '+refs/heads/main:refs/heads/protected');
  git(repo, 'tag', 'local-only');
  git(repo, 'config', 'fetch.pruneTags', 'true');
  writeFileSync(join(repo, 'keep'), 'staged');
  git(repo, 'add', 'keep');
  writeFileSync(join(repo, 'keep'), 'unstaged');
  writeFileSync(join(repo, 'untracked'), 'untouched');
  writeFileSync(join(repo, '.git/FETCH_HEAD'), 'existing fetch\n');
  const unchanged = () => [
    git(repo, 'for-each-ref', 'refs/heads', 'refs/tags'),
    git(repo, 'worktree', 'list', '--porcelain'),
    readFileSync(join(repo, '.git/index')), readFileSync(join(repo, '.git/FETCH_HEAD')),
    readFileSync(join(repo, 'keep')), readFileSync(join(repo, 'untracked'))
  ];
  const original = unchanged();
  advance(remote, 58, 'Remote update');
  git(remote, 'branch', 'new-branch');
  git(remote, 'update-ref', '-d', 'refs/heads/obsolete');
  const integration = join(dir, 'remote-integration');
  git(remote, 'worktree', 'add', integration, 'integration');
  advance(integration, 2, 'Integration');
  const client = panel();
  const cached = await client.read();
  assert.equal(cached.lastFetch, null);
  assert.equal(cached.worktrees[0].remote.state, 'synced');
  assert.ok(!cached.commits.some(commit => commit.subject === 'Remote update 58'));
  const status = await client.fetch();
  assert.equal(status.state, 'success');
  assert.ok(status.lastSuccess > 0);
  const data = await client.read();
  assert.equal(data.lastFetch, status.lastSuccess);
  assert.ok(data.commits.some(commit => commit.subject === 'Remote update 58'));
  assert.ok(data.branches.some(ref => ref.name === 'origin/new-branch' && ref.merged === false));
  assert.ok(!data.branches.some(ref => ref.name === 'origin/obsolete'));
  const trees = Object.fromEntries(data.worktrees.map(tree => [tree.branch, tree]));
  assert.deepEqual(trees.main.divergence, { ahead: 0, behind: 0 });
  assert.deepEqual(trees.main.remote, { name: 'origin/main', inferred: false, state: 'behind', ahead: 0, behind: 58 });
  assert.deepEqual(trees.feature.divergence, { ahead: 3, behind: 12 });
  assert.deepEqual(trees.feature.remote, { name: 'origin/integration', inferred: false, state: 'diverged', ahead: 3, behind: 2 });
  assert.equal(trees.feature.changes.total, 0);
  assert.equal(trees.main.changes.total, 2);
  assert.equal(trees.local.remote.state, 'ahead');
  assert.equal(trees.stable.remote.state, 'synced');
  assert.equal(trees.obsolete.remote.state, 'missing');
  assert.equal(trees.untracked.remote.state, 'untracked');
  assert.equal(trees[''].remote.state, 'untracked');
  assert.deepEqual(unchanged(), original);
  const filtered = await client.read('refs/remotes/origin/main');
  assert.equal(filtered.branches.find(branch => branch.ref === filtered.selectedBranch).mergeStatus.ahead, 58);
  assert.equal(filtered.commits[0].subject, 'Remote update 58');
  assert.equal(filtered.comparison.localRef, 'refs/heads/main');
  assert.equal(filtered.comparison.behind, 58);
  const incoming = await client.read('refs/remotes/origin/main', { behindOnly: true });
  assert.equal(incoming.commits.length, 58);
  assert.ok(incoming.commits.every(commit => commit.subject.startsWith('Remote update')));
  const fork = await client.read('refs/heads/feature');
  assert.equal(fork.comparison.remoteRef, 'refs/remotes/origin/integration');
  assert.deepEqual(fork.comparison.bases, [trees.stable.head]);
  const missing = await client.read(fork.comparison.remoteRef, { localRef: 'refs/heads/feature', behindOnly: true });
  assert.deepEqual(missing.commits.map(item => item.subject), ['Integration 2', 'Integration 1']);
  assert.equal(missing.comparison.ahead, 3);
  assert.equal(missing.comparison.behind, 2);
  const synced = await client.read('refs/remotes/origin/stable', { behindOnly: true });
  assert.deepEqual(synced.commits, []);
  const orphan = await client.read('refs/remotes/origin/new-branch');
  assert.equal(orphan.comparison, null);
  assert.equal(orphan.commits[0].subject, 'Remote update 58');
  assert.deepEqual(unchanged(), original);
});

test('incoming history uses the chosen local branch and paginates only the remote difference', async t => {
  const { remote, repo, clone } = fixture(t);
  clone();
  git(repo, 'branch', '--track', 'other', 'origin/main');
  advance(remote, 125, 'Incoming');
  git(repo, 'fetch', '--no-tags', 'origin');
  git(repo, 'update-ref', 'refs/heads/other', git(repo, 'rev-parse', 'origin/main~2'));
  const ref = 'refs/remotes/origin/main';
  const options = { localRef: 'refs/heads/main', behindOnly: true };
  const first = await snapshot(repo, repo, ref, 0, options);
  assert.equal(first.hasMore, true);
  assert.equal(first.commits.length, 120);
  const next = await snapshot(repo, repo, ref, first.nextOffset, options);
  assert.equal(next.hasMore, false);
  assert.equal(next.commits.length, 5);
  assert.deepEqual([...first.commits, ...next.commits].map(item => item.id),
    git(repo, 'rev-list', '--topo-order', 'main..origin/main').split('\n'));
  const other = await snapshot(repo, repo, ref, 0, { ...options, localRef: 'refs/heads/other' });
  assert.equal(other.comparison.localRef, 'refs/heads/other');
  assert.equal(other.commits.length, 2);
});

test('failed fetch keeps the previous timestamp and refs across panel restarts, including 401 and offline', async t => {
  const { remote, repo, clone, panel } = fixture(t);
  clone();
  const first = panel();
  await first.read();
  advance(remote, 1, 'Upstream');
  const success = await first.fetch();
  assert.equal(success.state, 'success');
  const client = panel();
  const previous = await client.read();
  assert.equal(previous.lastFetch, success.lastSuccess);
  const http = createServer((req, res) => {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="fixture"' });
    res.end();
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => http.close());
  git(repo, 'remote', 'set-url', 'origin', 'http://127.0.0.1:' + http.address().port + '/private-path');
  const auth = await client.fetch();
  assert.deepEqual(auth, { state: 'failed', reason: 'auth', lastSuccess: success.lastSuccess });
  http.close();
  await once(http, 'close');
  assert.deepEqual(await client.fetch(), { ...auth, reason: 'network' });
  const stale = await client.read();
  assert.deepEqual(stale.commits, previous.commits);
  assert.deepEqual(stale.worktrees[0].remote, previous.worktrees[0].remote);
  assert.equal(stale.lastFetch, success.lastSuccess);
  git(repo, 'remote', 'add', 'backup', remote);
  advance(remote, 1, 'Backup');
  assert.deepEqual(await client.fetch(), { ...auth, state: 'partial', reason: 'network' });
  assert.ok((await client.read()).branches.some(ref => ref.name === 'backup/main'));
  git(repo, 'remote', 'remove', 'backup');
  git(repo, 'remote', 'remove', 'origin');
  assert.deepEqual(await client.fetch(), { state: 'none' });
});

test('only mainline can use an unambiguous comparison without a configured remote upstream', async t => {
  const { remote, repo, clone } = fixture(t);
  git(remote, 'branch', 'feature');
  clone();
  git(repo, 'branch', '--unset-upstream', 'main');
  git(repo, 'worktree', 'add', '--no-track', '-b', 'feature', join(repo, '..', 'topic'), 'origin/feature');
  const { worktrees } = await snapshot(repo);
  assert.equal(worktrees[0].upstream, '');
  assert.equal(worktrees[0].remote.inferred, true);
  assert.equal(worktrees[0].remote.name, 'origin/main');
  assert.equal(worktrees[1].remote.state, 'untracked');
});

test('incomplete shallow history is not reported as a confirmed fork', async t => {
  const { dir, remote, repo } = fixture(t);
  git(remote, 'branch', 'topic');
  advance(remote, 1, 'Main');
  git(dir, 'clone', '--template=', '--depth=1', '--no-single-branch', 'file://' + remote, repo);
  git(repo, 'branch', '--set-upstream-to=origin/topic', 'main');
  const { worktrees } = await snapshot(repo);
  assert.equal(worktrees[0].remote.state, 'unknown');
  assert.equal(worktrees[0].remote.ahead, undefined);
});
