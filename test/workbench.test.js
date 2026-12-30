import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('MCP 检索、静态下载、Skill 更新和回退使用同一个知识库', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'tiecode-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  process.env.TIECODE_DATA_DIR = directory;
  const { configureUpdate, signRelease, updateFromRelease } = await import('../src/update.ts');
  const { prepareBundle } = await import('../src/prepare.ts');
  const { rollback } = await import('../src/store.ts');
  const mcp = new Client({ name: 'workbench-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../bin/tiecode-kb.js', import.meta.url)), 'serve'],
    env: { TIECODE_DATA_DIR: directory },
  });
  try {
    await mcp.connect(transport);
    assert.ok((await mcp.listTools()).tools.some(({ name }) => name === 'tiecode_compile'));
    const call = async (name, args) => {
      const result = await mcp.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result));
      return JSON.parse(result.content[0].text);
    };

    const [found] = await call('tiecode_search', { query: '数据库' });
    assert.match(found.title, /SQL/);
    const before = await call('tiecode_skill');
    assert.equal(before.version, '0.1.0-demo');

    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const url = 'https://releases.example.org/tiecode.json';
    await configureUpdate(url, publicKey.export({ type: 'spki', format: 'pem' }));
    const skill = '更新后的结绳工作流。';
    const markdown = '# 数据访问\n\n## 参数绑定\n\n参数与查询主体分开传递。\n';
    const layout = '忽略此行\n布局结构样例\n结束布局\n';
    await writeFile(join(directory, 'skill.md'), skill);
    await writeFile(join(directory, 'sql.md'), markdown);
    await writeFile(join(directory, 'layout.tly'), layout);
    const manifest = join(directory, 'manifest.json');
    await writeFile(manifest, JSON.stringify({ sequence: 1, version: '0.2.0-test', skillFile: 'skill.md', documents: [
      { id: 'sql', title: '参数查询手册', file: 'sql.md', platform: 'android', languageVersion: '47', revision: 'test-revision', symbols: ['查询_参数'] },
      { id: 'layout', title: '布局保留原文', file: 'layout.tly', lineStart: 2, lineEnd: 3 },
    ] }));
    const signed = signRelease(await prepareBundle(manifest), privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const broken = JSON.stringify({ ...JSON.parse(signed), signature: 'AAAA' });
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(broken));
    await assert.rejects(updateFromRelease(), /发布签名验证失败/);
    assert.equal((await call('tiecode_skill')).version, before.version);
    fetchMock.mock.mockImplementation(async (requestUrl, options) => {
      assert.equal(requestUrl.href, url);
      assert.equal(options.redirect, 'manual');
      return new Response(signed);
    });
    await updateFromRelease();
    assert.equal((await call('tiecode_skill')).skill, skill);
    const [section] = await call('tiecode_search', { query: '分开传递', platform: 'android', languageVersion: '47' });
    assert.equal(section.section, '数据访问 › 参数绑定');
    assert.equal(section.revision, 'test-revision');
    assert.equal((await call('tiecode_read_source', { reference: section.reference })).text, markdown);
    assert.deepEqual(await call('tiecode_search', { query: '分开传递', platform: 'linux' }), []);
    const [code] = await call('tiecode_search', { query: '布局结构' });
    const source = await call('tiecode_read_source', { reference: code.reference });
    assert.equal(source.lineStart, 2);
    assert.equal(source.text, '布局结构样例\n结束布局\n');
    assert.equal((await call('tiecode_read_source', { reference: found.reference })).version, before.version);
    await rollback();
    assert.equal((await call('tiecode_skill')).skill, before.skill);
  } finally {
    await mcp.close();
  }
});

test('LanceDB 原生混合检索召回无共同关键词的向量，精确符号优先', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'tiecode-hybrid-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { buildRagIndex, searchRag } = await import('../src/rag.ts');
  await buildRagIndex(directory, [
    { id: 'precise', title: '接口签名', source: 'a.t', symbols: ['读取#数据'], text: '独立说明', platform: 'android' },
    { id: 'semantic', title: '数据持久化', source: 'b.md', symbols: [], text: '将应用状态存储到本机', platform: 'android' },
    { id: 'other', title: '另一个平台', source: 'c.md', symbols: [], text: '将应用状态存储到本机', platform: 'linux' },
  ], async (texts) => texts.map((text) => text.includes('持久化') || text.includes('另一个平台') ? [1, 0] : [0, 1]));
  assert.deepEqual(await searchRag(directory, '固化', { platform: 'windows' }, [1, 0]), []);
  assert.deepEqual(await searchRag(directory, 'persist', { platform: 'android' }), []);
  assert.equal((await searchRag(directory, 'persist', { platform: 'android' }, [1, 0]))[0].id, 'semantic');
  assert.equal((await searchRag(directory, '读取#数据', {}, [1, 0]))[0].id, 'precise');
});
