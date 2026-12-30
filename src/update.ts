import { createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDirectory, installUpdate, parseBundle, status } from './store.ts';

const maxDownload = 32 * 1024 * 1024;
const configPath = join(dataDirectory, 'update.json');

function httpsUrl(input: string | URL) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('更新地址必须是公开 HTTPS 下载地址。');
  return url;
}

function publicKey(input: string) {
  const key = createPublicKey(input);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('更新公钥必须是 Ed25519 PEM 公钥。');
  return key;
}

export async function updateConfiguration() {
  try {
    return JSON.parse(await readFile(configPath, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { url: '', key: '' };
  }
}

export async function configureUpdate(url: string, key: string) {
  const settings = {
    url: httpsUrl(url).href,
    key: publicKey(key).export({ type: 'spki', format: 'pem' }),
  };
  await mkdir(dataDirectory, { recursive: true });
  const temporary = join(dataDirectory, `.update-${randomUUID()}`);
  try {
    await writeFile(temporary, JSON.stringify(settings));
    await rename(temporary, configPath);
  } finally {
    await rm(temporary, { force: true });
  }
  return settings;
}

async function download(input: string) {
  let url = httpsUrl(input);
  const signal = AbortSignal.timeout(60000);
  for (let redirects = 0; redirects <= 5; redirects++) {
    const response = await fetch(url, { redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) throw new Error('下载重定向缺少目标地址。');
      url = httpsUrl(new URL(location, url));
      continue;
    }
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxDownload) {
      await response.body?.cancel();
      throw new Error(`无法下载更新，或发布包超过大小限制（HTTP ${response.status}）。`);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxDownload) throw new Error('发布包超过 32 MiB。');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  }
  throw new Error('下载重定向次数过多。');
}

export function signRelease(bytes: Buffer, privatePem: Buffer) {
  parseBundle(bytes);
  const key = createPrivateKey(privatePem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('发布私钥必须是 Ed25519 PEM 私钥。');
  const signature = sign(null, bytes, key);
  const release = JSON.stringify({ payload: bytes.toString('base64'), signature: signature.toString('base64') });
  if (Buffer.byteLength(release) > maxDownload) throw new Error('发布包超过 32 MiB。');
  return release;
}

export async function updateFromRelease(localFile?: string) {
  const { url, key } = await updateConfiguration();
  if (!key) throw new Error('请先配置发布地址和公钥。');
  await status();
  const release = localFile ? await readFile(localFile) : await download(url);
  if (release.byteLength > maxDownload) throw new Error('发布包超过 32 MiB。');
  const { payload, signature } = JSON.parse(release.toString('utf8'));
  if (typeof payload !== 'string' || typeof signature !== 'string') throw new Error('发布包格式不正确。');
  const bytes = Buffer.from(payload, 'base64');
  if (!verify(null, bytes, publicKey(key), Buffer.from(signature, 'base64'))) throw new Error('发布签名验证失败。');
  return installUpdate(bytes);
}
