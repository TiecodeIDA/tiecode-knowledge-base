import { connect, type Table } from '@lancedb/lancedb';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { embeddingDirectory, embeddingProfile, localEmbedder } from './embedding.ts';
import { buildRagIndex, documentFormat, documentMetadata, searchRag, tokenize, type KnowledgeDocument, type SearchFilters } from './rag.ts';

const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;
const snapshotPattern = /^[0-9a-f]{64}$/;
export const documentSchema = z.object({
  id: z.string().regex(idPattern),
  title: z.string().min(1).max(300),
  source: z.string().min(1).max(2000),
  symbols: z.array(z.string().max(100)).max(30).default([]),
  text: z.string().min(1).max(50000),
  format: z.enum(['markdown', 'text', 'tiecode']).optional(),
  platform: z.string().min(1).max(80).optional(),
  languageVersion: z.string().min(1).max(80).optional(),
  path: z.string().min(1).max(1000).optional(),
  revision: z.string().min(1).max(200).optional(),
  lineStart: z.number().int().positive().max(10_000_000).optional(),
});
const bundleSchema = z.object({
  schema: z.literal(1),
  sequence: z.number().int().nonnegative(),
  version: z.string().min(1).max(80),
  skill: z.string().min(1).max(16000),
  documents: z.array(documentSchema).min(1).max(20000),
});
type Pointer = { current: string; previous: string | null };
type Snapshot = Omit<z.infer<typeof bundleSchema>, 'documents'> & { snapshot: string; count: number };
type Status = Omit<Snapshot, 'skill'> & { previous: string | null; directory: string };

export const dataDirectory = process.env.TIECODE_DATA_DIR || join(
  process.env.XDG_DATA_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || join(homedir(), '.local', 'share'),
  'tiecode-workbench',
);

export function parseBundle(bytes: Buffer) {
  const bundle = bundleSchema.parse(JSON.parse(bytes.toString('utf8')));
  if (new Set(bundle.documents.map(({ id }) => id)).size !== bundle.documents.length) {
    throw new Error('资料标识重复。');
  }
  return bundle;
}

function ragPath(directory: string, withVectors = false) {
  const identity = withVectors && embeddingDirectory
    ? `-${embeddingProfile}-${createHash('sha256').update(embeddingDirectory).digest('hex').slice(0, 16)}` : '';
  return join(directory, `rag-v1${identity}`);
}

async function ragIndexExists(directory: string) {
  return Boolean(await readJson(join(directory, 'ready.json')));
}

async function indexPassages(directory: string, documents: KnowledgeDocument[], withVectors: boolean) {
  const target = ragPath(directory, withVectors);
  if (await ragIndexExists(target)) return;
  const staging = join(directory, `.rag-${randomUUID()}`);
  try {
    const count = await buildRagIndex(staging, documents, withVectors ? await localEmbedder() : undefined);
    await writeFile(join(staging, 'ready.json'), JSON.stringify({ count }));
    await rename(staging, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

async function savePointer(pointer: Pointer) {
  const pending = join(dataDirectory, `.current-${randomUUID()}`);
  try {
    await writeFile(pending, JSON.stringify(pointer));
    await rename(pending, join(dataDirectory, 'current.json'));
  } finally {
    await rm(pending, { force: true });
  }
}

async function withUpdateLock<T>(callback: () => Promise<T>, wait = false): Promise<T> {
  await mkdir(dataDirectory, { recursive: true });
  const lock = join(dataDirectory, '.update-lock');
  for (let attempt = 0; ; attempt++) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (!wait || attempt >= 40) throw new Error('知识库正在更新。如果上次更新被强制中止，请确认进程已退出后清理 .update-lock。');
      await delay(100);
    }
  }
  try {
    return await callback();
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

async function snapshotInfo(snapshot: string) {
  if (!snapshotPattern.test(snapshot ?? '')) throw new Error('快照标识无效。');
  const info = await readJson<Snapshot>(join(dataDirectory, 'snapshots', snapshot, 'metadata.json'));
  if (!info) throw new Error('找不到知识库快照。');
  return info;
}

async function withTable<T>(path: string, callback: (table: Table) => Promise<T>) {
  const database = await connect(path);
  try {
    const table = await database.openTable('documents');
    try {
      return await callback(table);
    } finally {
      table.close();
    }
  } finally {
    database.close();
  }
}

async function install(bytes: Buffer, { seed = false } = {}): Promise<Status> {
  const { documents, skill, ...metadata } = parseBundle(bytes);
  const snapshot = createHash('sha256').update(bytes).digest('hex');
  return withUpdateLock(async () => {
    const pointer = await readJson<Pointer>(join(dataDirectory, 'current.json'));
    if (pointer && (seed || pointer.current === snapshot)) return status();
    if (pointer && metadata.sequence <= (await snapshotInfo(pointer.current)).sequence) {
      throw new Error('发布序号没有增加；使用回退功能切换到旧版本。');
    }
    const parent = join(dataDirectory, 'snapshots');
    const directory = join(parent, snapshot);
    await mkdir(parent, { recursive: true });
    if (!(await readJson(join(directory, 'metadata.json')))) {
      const staging = join(parent, `.staging-${randomUUID()}`);
      await mkdir(staging);
      try {
        const index = join(staging, 'index');
        const database = await connect(index);
        try {
          const rows = documents.map((doc) => ({
            id: doc.id, title: doc.title, source: doc.source, text: doc.text,
            symbols: JSON.stringify(doc.symbols), format: documentFormat(doc), ...documentMetadata(doc),
          }));
          const table = await database.createTable('documents', rows);
          table.close();
        } finally {
          database.close();
        }
        const count = await withTable(index, (table) => table.countRows());
        if (count !== documents.length) throw new Error('索引试读未通过。');
        await indexPassages(staging, documents, false);
        if (embeddingDirectory) {
          try {
            await indexPassages(staging, documents, true);
          } catch (error) {
            console.error(`已保留全文索引；向量索引可通过 reindex 重试：${error instanceof Error ? error.message : String(error)}`);
          }
        }
        await writeFile(join(staging, 'metadata.json'), JSON.stringify({ ...metadata, snapshot, count, skill }));
        await rename(staging, directory);
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    }
    await savePointer({ current: snapshot, previous: pointer?.current ?? null });
    return status();
  }, seed);
}

export const installUpdate = (bytes: Buffer) => install(bytes);

let bootstrap: Promise<Status> | undefined;
export async function status(): Promise<Status> {
  const pointer = await readJson<Pointer>(join(dataDirectory, 'current.json'));
  if (!pointer) {
    bootstrap ??= readFile(new URL('../data/demo.json', import.meta.url))
      .then((bytes) => install(bytes, { seed: true }))
      .finally(() => { bootstrap = undefined; });
    return bootstrap;
  }
  const { skill, ...info } = await snapshotInfo(pointer.current);
  return { ...info, previous: pointer.previous, directory: dataDirectory };
}

export async function rollback() {
  await status();
  return withUpdateLock(async () => {
    const pointer = await readJson<Pointer>(join(dataDirectory, 'current.json'));
    if (!pointer?.previous) throw new Error('没有可回退的上一版。');
    await snapshotInfo(pointer.previous);
    await savePointer({ current: pointer.previous, previous: pointer.current });
    return status();
  });
}

export async function currentSkill() {
  const { snapshot } = await status();
  const { version, skill } = await snapshotInfo(snapshot);
  return { version, snapshot, skill };
}

export async function reindex() {
  await status();
  return withUpdateLock(async () => {
    const { snapshot, version } = await status();
    const directory = join(dataDirectory, 'snapshots', snapshot);
    const documents = await withTable(join(directory, 'index'), async (table) => {
      const rows = await table.query().limit(20000).toArray();
      return rows.map((row) => documentSchema.parse({
        id: row.id, title: row.title, source: row.source, symbols: JSON.parse(row.symbols), text: row.text,
        format: row.format || undefined, path: row.path || undefined, revision: row.revision || undefined,
        platform: row.platform || undefined, languageVersion: row.languageVersion || undefined, lineStart: Number(row.lineStart) || undefined,
      }));
    });
    await indexPassages(directory, documents, false);
    if (embeddingDirectory) await indexPassages(directory, documents, true);
    return { version, mode: embeddingDirectory ? 'hybrid' : 'full-text' };
  });
}

function provenance(row: { path?: string; revision?: string; platform?: string; languageVersion?: string; lineStart?: number }) {
  const { path, revision, platform, languageVersion, lineStart } = row;
  return { path: path || undefined, revision: revision || undefined, platform: platform || undefined,
    languageVersion: languageVersion || undefined, lineStart: Number(lineStart) || undefined };
}

export async function search(query: string, filters: SearchFilters = {}) {
  const { snapshot, version } = await status();
  const input = query.trim().slice(0, 200);
  if (!input) return [];
  const directory = join(dataDirectory, 'snapshots', snapshot);
  const lexical = ragPath(directory);
  const semantic = ragPath(directory, true);
  // Every new snapshot has a lexical index that is usable even when the configured model is absent later.
  if (await ragIndexExists(lexical)) {
    let vector;
    if (semantic !== lexical && await ragIndexExists(semantic)) {
      try {
        [vector] = await (await localEmbedder())([input], 'query');
      } catch (error) {
        console.error(`本地嵌入不可用，本次仅使用全文检索：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const hits = await searchRag(vector ? semantic : lexical, input, filters, vector);
    return hits.map(({ id, title, source, text, section, ...row }) => ({
      reference: `${snapshot}:${id}`, title, source, version, excerpt: text.slice(0, 200), section: section || undefined, ...provenance(row),
    }));
  }
  // Snapshots installed before RAG have no platform/version metadata. Fail closed on explicit filters.
  if (filters.platform || filters.languageVersion) return [];
  const tokens = [...new Set(tokenize(input))];
  if (!tokens.length) return [];
  const results = await withTable(join(directory, 'index'), (table) =>
    table.search(tokens.join(' '), 'fts', 'terms').select(['id', 'title', 'source', 'symbols', 'text', '_score']).limit(30).toArray());
  const normalized = input.normalize('NFKC').toLowerCase();
  const exact = ({ symbols }: { symbols: string }) => Number(JSON.parse(symbols).some((symbol: string) => symbol.normalize('NFKC').toLowerCase() === normalized));
  return results.sort((a, b) => exact(b) - exact(a)).slice(0, 8).map(({ id, title, source, text }) => ({
    reference: `${snapshot}:${id}`, title, source, version, excerpt: text.slice(0, 200),
  }));
}

export async function readSource(reference: string) {
  const [snapshot, id, extra] = reference.split(':');
  if (!snapshotPattern.test(snapshot) || !idPattern.test(id ?? '') || extra !== undefined) throw new Error('来源标识无效。');
  const { version } = await snapshotInfo(snapshot);
  const rows = await withTable(join(dataDirectory, 'snapshots', snapshot, 'index'), (table) =>
    table.query().where(`id = '${id}'`).limit(1).toArray());
  if (!rows.length) throw new Error('找不到该条资料。');
  const { title, source, text } = rows[0];
  return { title, source, text, version, ...provenance(rows[0]) };
}
