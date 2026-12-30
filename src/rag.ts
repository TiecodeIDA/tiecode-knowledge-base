import { col, connect, Index, type Expr, type Table } from '@lancedb/lancedb';
import { createHash } from 'node:crypto';
import type { Embed } from './embedding.ts';

export type KnowledgeDocument = {
  id: string;
  title: string;
  source: string;
  symbols: string[];
  text: string;
  format?: 'markdown' | 'text' | 'tiecode';
  platform?: string;
  languageVersion?: string;
  path?: string;
  revision?: string;
  lineStart?: number;
};
export type SearchFilters = { platform?: string; languageVersion?: string };

export function tokenize(text: string) {
  const parts = text.normalize('NFKC').toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}_]+/gu) ?? [];
  return parts.flatMap((part) => {
    if (!/^\p{Script=Han}/u.test(part)) return [part];
    const chars = [...part];
    return chars.flatMap((char, i) => i + 1 < chars.length ? [char, char + chars[i + 1]] : [char]);
  });
}

export function documentFormat(doc: KnowledgeDocument) {
  if (doc.format) return doc.format;
  const path = doc.path ?? doc.source;
  if (/\.(?:t|tly)$/i.test(path)) return 'tiecode';
  return /\.mdx?$/i.test(path) ? 'markdown' : 'text';
}

async function passages(doc: KnowledgeDocument) {
  const format = documentFormat(doc);
  // Keep each explicit TieCode file or example intact. No generic tokenizer interprets its declarations.
  if (format === 'tiecode') return [{ text: doc.text, section: '' }];
  const { MDocument } = await import('@mastra/rag');
  const split = { strategy: 'recursive' as const, maxSize: 800, overlap: 80, separators: ['\n\n', '\n', ' ', ''] };
  if (format === 'text') {
    const chunks = await MDocument.fromText(doc.text).chunk(split);
    return chunks.map(({ text }) => ({ text, section: '' }));
  }
  const sections = await MDocument.fromMarkdown(doc.text).chunk({
    strategy: 'markdown', stripHeaders: false,
    headers: [['#', 'h1'], ['##', 'h2'], ['###', 'h3'], ['####', 'h4'], ['#####', 'h5'], ['######', 'h6']],
  });
  const chunks = [];
  for (const { text, metadata } of sections) {
    const section = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((key) => metadata[key]).filter(Boolean).join(' › ');
    const pieces = await MDocument.fromText(text).chunk(split);
    chunks.push(...pieces.map((piece) => ({ text: piece.text, section })));
  }
  return chunks;
}

function symbolTerm(symbol: string) {
  // Keep the single token below the full-text tokenizer's default length limit.
  return 'tiesymbol' + createHash('sha256').update(symbol.trim().normalize('NFKC').toLowerCase()).digest('hex').slice(0, 24);
}

export function documentMetadata(doc: KnowledgeDocument) {
  return {
    path: doc.path ?? '', revision: doc.revision ?? '', platform: doc.platform ?? '',
    languageVersion: doc.languageVersion ?? '', lineStart: doc.lineStart ?? 0,
  };
}

export async function buildRagIndex(directory: string, documents: KnowledgeDocument[], embed?: Embed) {
  const rows = [];
  for (const doc of documents) {
    const chunks = await passages(doc);
    for (const [i, { text, section }] of (chunks.length ? chunks : [{ text: doc.text, section: '' }]).entries()) {
      rows.push({
        id: doc.id, title: doc.title, source: doc.source, section, text, ...documentMetadata(doc),
        exact: i === 0 ? doc.symbols.map(symbolTerm).join(' ') : '',
        terms: tokenize([doc.title, ...doc.symbols, section, text].join(' ')).join(' '),
      });
    }
  }
  const database = await connect(directory);
  try {
    // Bound inference batches and write vectors incrementally rather than holding the full matrix in JS memory.
    let table: Table | undefined;
    try {
      const batchSize = embed ? 16 : 512;
      for (let start = 0; start < rows.length; start += batchSize) {
        const slice = rows.slice(start, start + batchSize);
        const vectors = embed && await embed(slice.map(({ title, section, text }) => `${title}\n${section}\n${text}`.slice(0, 1600)), 'passage');
        const batch = vectors ? slice.map((row, index) => ({ ...row, vector: vectors[index] })) : slice;
        if (table) await table.add(batch);
        else table = await database.createTable('chunks', batch);
      }
      if (!table) throw new Error('没有可索引的资料。');
      const config = () => Index.fts({ baseTokenizer: 'whitespace', stem: false, removeStopWords: false, asciiFolding: false });
      await table.createIndex('terms', { config: config() });
      await table.createIndex('exact', { config: config() });
    } finally {
      table?.close();
    }
    const indexed = await database.openTable('chunks');
    try {
      if (await indexed.countRows() !== rows.length) throw new Error('RAG 索引试读未通过。');
    } finally {
      indexed.close();
    }
    return rows.length;
  } finally {
    database.close();
  }
}

export async function searchRag(directory: string, query: string, filters: SearchFilters, vector?: number[]) {
  const terms = [...new Set(tokenize(query))].join(' ');
  if (!terms && !vector) return [];
  const columns = ['id', 'title', 'source', 'section', 'text', 'path', 'revision', 'platform', 'languageVersion', 'lineStart'];
  let condition = filters.platform ? col('platform').eq(filters.platform) : undefined;
  if (filters.languageVersion) {
    const language = col('languageVersion').eq(filters.languageVersion);
    condition = condition?.and(language) ?? language;
  }
  const database = await connect(directory);
  try {
    const table = await database.openTable('chunks');
    try {
      const filter = <T extends { where(expr: Expr): T }>(builder: T) => condition ? builder.where(condition) : builder;
      const exact = await filter(table.search(symbolTerm(query), 'fts', 'exact')).select([...columns, '_score']).limit(80).toArray();
      const neighbors = vector && filter(table.vectorSearch(vector)).column('vector').distanceType('cosine');
      const hits = neighbors && terms
        ? await neighbors.fullTextSearch(terms, { columns: ['terms'] }).limit(80).toArray()
        : neighbors
          ? await neighbors.select([...columns, '_distance']).limit(80).toArray()
          : await filter(table.search(terms, 'fts', 'terms')).select([...columns, '_score']).limit(80).toArray();
      // If an exact symbol also matched semantically or lexically, use its better contextual excerpt.
      const hitById = new Map([...hits].reverse().map((hit) => [hit.id, hit]));
      const unique = new Map<string, (typeof hits)[number]>();
      for (const hit of exact) unique.set(hit.id, hitById.get(hit.id) ?? hit);
      for (const hit of hits) if (!unique.has(hit.id)) unique.set(hit.id, hit);
      return [...unique.values()].slice(0, 8);
    } finally {
      table.close();
    }
  } finally {
    database.close();
  }
}
