import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { git } from '../plugins/worktree-overview/repository.mjs';

const server = fileURLToPath(new URL('../plugins/worktree-overview/server.mjs', import.meta.url));

function request(method, params) {
  const output = execFileSync(process.execPath, [server], {
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n',
    encoding: 'utf8',
    timeout: 20_000
  });
  const response = JSON.parse(output);
  assert.equal(response.error, undefined);
  return response.result;
}

async function createRepository(directory, name) {
  const repo = join(directory, name, 'repo');
  const worktree = join(directory, name, 'source');
  await git(directory, ['init', '--template=', '--initial-branch=main', repo]);
  await git(repo, [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Worktree Test', '-c', 'user.email=worktree-test@example.invalid',
    'commit', '--allow-empty', '-m', 'Fixture'
  ]);
  await git(repo, ['-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '-b', 'integration', worktree]);
  return { repo, worktree };
}

function removeWorktree(path, cwd) {
  return request('tools/call', {
    name: 'remove_worktree',
    arguments: { path },
    _meta: { cwd }
  });
}

test('remove_worktree uses only the target path to locate the worktree', async t => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'wto-remove-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const [target, current] = await Promise.all([
    createRepository(directory, 'Target Project'),
    createRepository(directory, 'Chat Project')
  ]);

  const tools = request('tools/list').tools;
  const { inputSchema } = tools.find(tool => tool.name === 'remove_worktree');
  assert.deepEqual(Object.keys(inputSchema.properties), ['path']);
  assert.deepEqual(inputSchema.required, ['path']);
  assert.equal(inputSchema.additionalProperties, false);

  const protectedResult = removeWorktree(current.worktree, current.worktree);
  assert.equal(protectedResult.isError, true);
  assert.equal(protectedResult.content[0].text, '当前聊天正在使用此工作区。');

  const result = removeWorktree(target.worktree, current.worktree);
  assert.deepEqual(result.structuredContent, {
    removedPath: target.worktree,
    branch: 'integration',
    branchPreserved: true
  });
  assert.equal(existsSync(target.worktree), false);
  assert.ok(existsSync(current.worktree));
  assert.ok(existsSync(target.repo));

  const entries = await git(target.repo, ['worktree', 'list', '--porcelain']);
  assert.equal(entries.includes(`worktree ${target.worktree}\n`), false);
  assert.match(await git(current.repo, ['worktree', 'list', '--porcelain']), /branch refs\/heads\/integration\n/);
  await git(target.repo, ['show-ref', '--verify', 'refs/heads/integration']);
});
