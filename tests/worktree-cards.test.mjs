import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { panelHtml } from '../plugins/worktree-overview/panel.mjs';

const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// Runs inside the real panel, with local fixtures in place of the Codex host.
function inspectCards() {
  const mainline = { name: 'master', ref: 'refs/heads/master' };
  const current = {
    name: 'Wukong', path: '/repo', active: true, branch: 'master', changes: { total: 1 },
    chats: Array.from({ length: 77 }, () => ({ name: 'A long conversation title '.repeat(5) })),
    divergence: { ahead: 0, behind: 0 },
    remote: { name: 'origin/master', state: 'behind', ahead: 0, behind: 58 }
  };
  const feature = {
    ...current, primary: true, name: 'long-name-'.repeat(12), branch: 'feature/' + 'x'.repeat(100),
    divergence: { ahead: 3, behind: 12 },
    remote: { name: 'upstream/' + 'long-name-'.repeat(32), state: 'diverged', ahead: 1, behind: 2 }
  };
  const other = { ...current, path: '/other', active: false, branch: 'other', changes: { total: 0 } };
  state.locatedTreePath = current.path;
  const grid = document.createElement('div');
  grid.className = 'worktrees';
  document.body.append(grid);

  function sample(lang, width, worktrees) {
    document.documentElement.lang = lang;
    grid.style.width = width + 'px';
    grid.innerHTML = worktreeRows({ mainline, worktrees }, new Map());
    i18n.apply(grid);
    return Array.from(grid.children, card => {
      const comparison = card.querySelector('.tree-divergence');
      return {
        width: card.offsetWidth, overflow: card.scrollWidth - card.clientWidth,
        badges: card.querySelectorAll('.pill').length,
        more: card.querySelector('.tree-chat-more')?.textContent,
        label: comparison?.textContent, hint: comparison?.title,
        remote: card.querySelector('.tree-remote')?.textContent,
        remoteHint: card.querySelector('.tree-remote')?.title,
        status: card.querySelector('.sync-state').textContent,
        clean: Boolean(card.querySelector('.clean'))
      };
    });
  }
  document.body.textContent = JSON.stringify({
    single: sample('en', 354, [current]),
    stacked: sample('en', 354, [feature, other]),
    columns: sample('zh-CN', 427, [feature, other]),
    unknown: sample('zh-CN', 190, [{ ...other, divergence: undefined, remote: { state: 'untracked' } }]),
    extra: sample('en', 190, ['ahead', 'synced', 'missing', 'untracked', 'unknown'].map(state =>
      ({ ...other, remote: { state } })))
  });
}

function browserResult(t, markup) {
  const dir = mkdtempSync(join(tmpdir(), 'wto-cards-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'panel.html');
  writeFileSync(file, markup);
  const html = execFileSync(chrome, [
    '--headless', '--disable-background-networking', '--no-first-run', '--window-size=374,800',
    '--user-data-dir=' + join(dir, 'profile'), '--virtual-time-budget=3000', '--dump-dom', pathToFileURL(file).href
  ], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(html.match(/<body>(.*?)<\/body>/s)[1]);
}

test('worktree cards fit narrow panels and compare each checkout with both refs', t => {
  if (!existsSync(chrome)) return t.skip('Set CHROME_BIN to a Chrome or Chromium executable');
  const { single, stacked, columns, unknown, extra } = browserResult(t,
    panelHtml().replace('</body>', `<script>(${inspectCards})();</script></body>`));
  assert.equal(single[0].width, 354);
  assert.equal(single[0].badges, 2);
  assert.equal(single[0].more, '+76');
  assert.equal(single[0].label, 'vs. mainline ↑0 ↓0');
  assert.equal(single[0].remote, 'Remote origin/master ↑0 ↓58');
  assert.equal(single[0].status, 'Remote updates');
  assert.match(single[0].remoteHint, /origin\/master.*58 commits behind/);
  assert.deepEqual(stacked.map(card => card.width), [354, 354]);
  assert.deepEqual(columns.map(card => card.width), [210, 210]);
  for (const card of [...single, ...stacked, ...columns, ...unknown, ...extra]) assert.equal(card.overflow, 0);
  assert.equal(stacked[0].label, 'vs. mainline ↑3 ↓12');
  assert.match(stacked[0].hint, /master.*3 commits ahead.*12 commits behind/);
  assert.equal(stacked[0].status, 'Diverged');
  assert.equal(stacked[1].label, 'vs. mainline ↑0 ↓0');
  assert.equal(columns[0].label, '相对主线 ↑3 ↓12');
  assert.match(columns[0].hint, /master.*领先 3 个提交.*落后 12 个提交/);
  assert.equal(columns[0].status, '双方分叉');
  assert.equal(columns[1].clean, true);
  assert.equal(columns[1].status, '远程有更新');
  assert.equal(columns[1].remote, '远程 origin/master ↑0 ↓58');
  assert.equal(unknown[0].label, '相对主线 —');
  assert.equal(unknown[0].status, '未关联远程分支');
  assert.equal(unknown[0].remote, undefined);
  assert.deepEqual(extra.map(card => card.status), [
    'Unpushed commits', 'In sync', 'Remote branch missing', 'No remote upstream', 'Remote status unknown'
  ]);
});

// Simulate the panel host, holding the first fetch until the cached graph is interactive.
async function exercisePanel(html) {
  const frame = document.querySelector('iframe');
  const result = { fetches: 0 };
  const local = { id: 'a', short: 'a', parents: [], subject: 'Local' };
  const latest = { id: 'b', short: 'b', parents: ['a'], subject: 'Incoming' };
  const mainline = { ref: 'refs/heads/main', name: 'main', kind: 'local', oid: 'a' };
  const lastSuccess = 1700000000000;
  let release;
  let updated = false;
  window.onmessage = ({ data: { id, method, params }, source }) => {
    if (id === undefined) return;
    const reply = structuredContent => source.postMessage({ jsonrpc: '2.0', id, result: { structuredContent } }, '*');
    if (method === 'ui/initialize') return reply({});
    if (params.name === 'open_worktree_overview') return reply({ cwd: '/repo' });
    if (params.name === 'fetch_worktree_remotes') {
      result.fetches++;
      if (result.fetches > 1) return reply({ state: 'failed', reason: 'auth', lastSuccess });
      release = () => { updated = true; reply({ state: 'success', lastSuccess }); };
      return;
    }
    const remote = { name: 'origin/main', state: updated ? 'behind' : 'synced', ahead: 0, behind: updated ? 1 : 0 };
    reply({
      repo: 'repo', root: '/repo', mainline, commits: updated ? [latest, local] : [local],
      branches: [mainline, { kind: 'remote', name: remote.name, ref: 'refs/remotes/origin/main', oid: updated ? 'b' : 'a' }],
      worktrees: [{ path: '/repo', name: 'repo', branch: 'main', head: 'a', changes: { total: 0 }, remote }]
    });
  };
  frame.srcdoc = html;
  const get = selector => frame.contentDocument.querySelector(selector);
  const waitFor = async check => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    if (!check()) throw new Error('Panel did not reach ' + check.toString());
  };
  try {
    await waitFor(() => release && get('.fetching'));
    get('#toggle-workspaces').click();
    result.before = [get('.subject').textContent, get('.worktrees').hidden, get('#branch-filter').disabled];
    release();
    await waitFor(() => get('.fetch-status time') && !get('#refresh').disabled);
    result.after = [get('.subject').textContent, get('.tree-remote').textContent];
    get('#refresh').click();
    await waitFor(() => get('.fetch-warning'));
    result.stale = [get('.subject').textContent, get('.fetch-warning').textContent, get('time').dateTime];
  } catch (error) {
    result.error = error.message;
  }
  document.body.textContent = JSON.stringify(result);
}

test('open renders cached data before fetch and refresh retains the graph on authentication failure', t => {
  if (!existsSync(chrome)) return t.skip('Set CHROME_BIN to a Chrome or Chromium executable');
  const panel = JSON.stringify(panelHtml().replace('<html>', '<html lang="en">')).replaceAll('<', '\\u003c');
  const result = browserResult(t, `<!doctype html><body><iframe></iframe><script>(${exercisePanel})(${panel});</script></body>`);
  assert.deepEqual(result, {
    fetches: 2,
    before: ['Local', false, false],
    after: ['Incoming', 'Remote origin/main ↑0 ↓1'],
    stale: ['Incoming', 'Remote authentication failed · Data may be out of date', '2023-11-14T22:13:20.000Z']
  });
});
