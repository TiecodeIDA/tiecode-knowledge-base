import { isAbsolute } from 'node:path';

export type Embed = (texts: string[], kind: 'query' | 'passage') => Promise<number[][]>;
export const embeddingDirectory = process.env.TIECODE_EMBEDDING_DIR;
export const embeddingProfile = 'multilingual-e5-small-q8';

let model: Promise<Embed> | undefined;

export async function localEmbedder(): Promise<Embed> {
  if (!embeddingDirectory || !isAbsolute(embeddingDirectory)) {
    throw new Error('TIECODE_EMBEDDING_DIR 必须指向本地 multilingual-e5-small 模型的绝对路径。');
  }
  const directory = embeddingDirectory;
  model ??= (async (): Promise<Embed> => {
    const { env, pipeline } = await import('@huggingface/transformers');
    env.allowRemoteModels = false;
    const extractor = await pipeline('feature-extraction', directory, { dtype: 'q8', device: 'cpu', local_files_only: true });
    return async (texts, kind) => {
      const result = await extractor(texts.map((text) => `${kind}: ${text}`), { pooling: 'mean', normalize: true });
      const vectors = result.tolist() as number[][];
      if (vectors.length !== texts.length || vectors.some((row) => row.length !== 384 || row.some((value) => !Number.isFinite(value)) || !row.some(Boolean))) {
        throw new Error('本地嵌入模型未返回有效的 384 维向量。');
      }
      return vectors;
    };
  })().catch((error) => {
    model = undefined;
    throw error;
  });
  return model;
}
