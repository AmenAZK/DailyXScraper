import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { AUDIO_DIR } from './ai/narrator.js';
import { DATA_DIR, DB_PATH, DB_SNAPSHOT_PATH, ensureDataDir } from './config.js';
import {
  closeDbCleanly,
  createVerifiedSnapshot,
  getAllEditionsWithStories,
  verifyDatabaseIntegrity,
} from './db.js';

export type StorageBackendKind = 's3' | 'github-release' | 'local-dir';

export interface RestoreResult {
  restored: boolean;
  needsBootstrap: boolean;
  backend: StorageBackendKind;
  dbAssetName?: string;
  audioFilesRestored: number;
  editionCount: number;
  storyCount: number;
  tweetCount: number;
}

export interface PersistResult {
  backend: StorageBackendKind;
  dbAssetName: string;
  compressedBytes: number;
  snapshotBytes: number;
  audioFilesBundled: number;
  editionCount: number;
  storyCount: number;
  tweetCount: number;
}

interface S3Config {
  bucket: string;
  region: string;
  endpoint?: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
}

interface GitHubReleaseConfig {
  owner: string;
  repo: string;
  tag: string;
  token: string;
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 90_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function resolveStorageBackend(): StorageBackendKind {
  const explicit = (process.env.DB_STORAGE_BACKEND || 'auto').trim().toLowerCase();
  if (explicit === 'local-dir') return 'local-dir';
  if (explicit === 's3' || explicit === 'r2') return 's3';
  if (explicit === 'github-release' || explicit === 'gh-release') return 'github-release';

  if (
    process.env.DB_S3_BUCKET?.trim() &&
    process.env.DB_S3_ACCESS_KEY_ID?.trim() &&
    process.env.DB_S3_SECRET_ACCESS_KEY?.trim()
  ) {
    return 's3';
  }
  if (process.env.DB_LOCAL_BACKUP_DIR?.trim()) {
    return 'local-dir';
  }
  return 'github-release';
}

function getS3Config(): S3Config {
  const bucket = process.env.DB_S3_BUCKET?.trim() || '';
  const accessKeyId = process.env.DB_S3_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.DB_S3_SECRET_ACCESS_KEY?.trim() || '';
  const endpoint = process.env.DB_S3_ENDPOINT?.trim() || undefined;
  const region = (process.env.DB_S3_REGION?.trim() || (endpoint ? 'auto' : 'us-east-1'));
  const prefix = (process.env.DB_S3_PREFIX?.trim() || 'daily-signal').replace(/^\/+|\/+$/g, '');

  if (!bucket || !accessKeyId || !secretAccessKey) {
    throw new Error(
      'S3/R2 storage selected, but DB_S3_BUCKET, DB_S3_ACCESS_KEY_ID, and DB_S3_SECRET_ACCESS_KEY must all be set.',
    );
  }

  return { bucket, region, endpoint, prefix, accessKeyId, secretAccessKey };
}

function getGitHubReleaseConfig(): GitHubReleaseConfig {
  const token = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  const repoSlug = (process.env.GITHUB_REPOSITORY || '').trim();
  const tag = (process.env.DB_RELEASE_TAG || 'db-snapshot').trim();

  if (!token) {
    throw new Error(
      'GitHub Release storage requires GH_TOKEN or GITHUB_TOKEN with contents: write permission.',
    );
  }
  const [owner, repo] = repoSlug.split('/');
  if (!owner || !repo) {
    throw new Error(
      'GitHub Release storage requires GITHUB_REPOSITORY in "owner/repo" format.',
    );
  }

  return { owner, repo, tag, token };
}

function getLocalBackupDir(): string {
  const dir = process.env.DB_LOCAL_BACKUP_DIR?.trim();
  if (!dir) {
    throw new Error('local-dir storage requires DB_LOCAL_BACKUP_DIR to be set.');
  }
  return path.resolve(dir);
}

// ---------- AWS Signature V4 (Cloudflare R2 / S3 / B2) ----------

function buildS3Request(
  cfg: S3Config,
  method: 'GET' | 'PUT' | 'HEAD',
  key: string,
  body?: Buffer,
  contentType?: string,
): { url: string; headers: Record<string, string> } {
  const cleanKey = key.replace(/^\/+/, '');
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body ?? Buffer.alloc(0));

  let baseUrl: URL;
  let canonicalPath: string;
  if (cfg.endpoint) {
    baseUrl = new URL(cfg.endpoint.replace(/\/+$/, ''));
    const basePath = baseUrl.pathname.replace(/\/+$/, '');
    const encodedSegments = [cfg.bucket, ...cleanKey.split('/')]
      .map(encodeRfc3986)
      .join('/');
    canonicalPath = `${basePath}/${encodedSegments}`;
  } else {
    baseUrl = new URL(`https://${cfg.bucket}.s3.${cfg.region}.amazonaws.com`);
    canonicalPath = `/${cleanKey.split('/').map(encodeRfc3986).join('/')}`;
  }

  const host = baseUrl.host;
  const url = `${baseUrl.protocol}//${host}${canonicalPath}`;

  const signedHeaderMap: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    signedHeaderMap['content-type'] = contentType;
  }

  const sortedKeys = Object.keys(signedHeaderMap).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${signedHeaderMap[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalPath,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, cfg.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url,
    headers: {
      ...signedHeaderMap,
      Authorization: authorization,
    },
  };
}

async function s3GetObject(cfg: S3Config, key: string): Promise<Buffer | null> {
  const { url, headers } = buildS3Request(cfg, 'GET', key);
  const res = await fetchWithTimeout(url, { method: 'GET', headers });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`S3 GET ${key} failed (${res.status}): ${errText || res.statusText}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function s3PutObject(
  cfg: S3Config,
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  const { url, headers } = buildS3Request(cfg, 'PUT', key, body, contentType);
  const res = await fetchWithTimeout(url, {
    method: 'PUT',
    headers: {
      ...headers,
      'content-length': String(body.length),
    },
    body: new Uint8Array(body),
  });
  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`S3 PUT ${key} failed (${res.status}): ${errText || res.statusText}`);
  }
}

// ---------- GitHub Draft Release Asset Backend ----------

interface GhReleaseAsset {
  id: number;
  name: string;
  size: number;
  created_at: string;
  updated_at: string;
}

interface GhRelease {
  id: number;
  tag_name: string;
  draft: boolean;
  assets: GhReleaseAsset[];
}

function ghHeaders(token: string, accept = 'application/vnd.github+json'): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'daily-signal-db-sync',
  };
}

async function findGitHubSnapshotRelease(cfg: GitHubReleaseConfig): Promise<GhRelease | null> {
  const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/releases?per_page=50`;
  const res = await fetchWithTimeout(url, { headers: ghHeaders(cfg.token) });
  if (!res.ok) {
    const txt = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`GitHub list releases failed (${res.status}): ${txt || res.statusText}`);
  }
  const releases = (await res.json()) as GhRelease[];
  return releases.find((r) => r.tag_name === cfg.tag) || null;
}

async function ensureGitHubSnapshotRelease(cfg: GitHubReleaseConfig): Promise<GhRelease> {
  const existing = await findGitHubSnapshotRelease(cfg);
  if (existing) return existing;

  // Create as a DRAFT release so snapshot assets stay hidden from anonymous users even on public repos
  const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/releases`;
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      ...ghHeaders(cfg.token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tag_name: cfg.tag,
      name: 'Daily Signal Durable DB Snapshot (Automated)',
      body: 'Automated atomic SQLite snapshots (scrubbed of all runtime secrets) and active audio bundles for The Daily Signal.',
      draft: true,
      prerelease: false,
    }),
  });
  if (!res.ok) {
    const txt = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`GitHub create release failed (${res.status}): ${txt || res.statusText}`);
  }
  return (await res.json()) as GhRelease;
}

async function downloadGitHubAsset(cfg: GitHubReleaseConfig, assetId: number): Promise<Buffer> {
  const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/releases/assets/${assetId}`;
  const res = await fetchWithTimeout(url, {
    headers: ghHeaders(cfg.token, 'application/octet-stream'),
    redirect: 'follow',
  });
  if (!res.ok) {
    const txt = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`GitHub download asset ${assetId} failed (${res.status}): ${txt || res.statusText}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function uploadGitHubAsset(
  cfg: GitHubReleaseConfig,
  releaseId: number,
  name: string,
  body: Buffer,
  contentType: string,
): Promise<GhReleaseAsset> {
  const url = `https://uploads.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`;
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      ...ghHeaders(cfg.token),
      'Content-Type': contentType,
      'Content-Length': String(body.length),
    },
    body: new Uint8Array(body),
  });
  if (!res.ok) {
    const txt = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`GitHub upload asset ${name} failed (${res.status}): ${txt || res.statusText}`);
  }
  return (await res.json()) as GhReleaseAsset;
}

async function deleteGitHubAsset(cfg: GitHubReleaseConfig, assetId: number): Promise<void> {
  const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/releases/assets/${assetId}`;
  const res = await fetchWithTimeout(url, {
    method: 'DELETE',
    headers: ghHeaders(cfg.token),
  });
  if (!res.ok && res.status !== 404) {
    console.warn(`[Storage] Warning: failed to prune old GitHub asset ${assetId} (${res.status}).`);
  }
}

// ---------- Cross-Platform Active Audio Bundle (.bin.gz) ----------

const AUDIO_BUNDLE_MAGIC = 'DSAUDIO1';

function collectActiveAudioFileNames(): string[] {
  const editions = getAllEditionsWithStories(3);
  const names = new Set<string>();
  for (const ed of editions) {
    if (ed.audioUrlEn) names.add(path.basename(ed.audioUrlEn));
    if (ed.audioUrlFr) names.add(path.basename(ed.audioUrlFr));
    for (const s of ed.stories) {
      if (s.audioUrlEn) names.add(path.basename(s.audioUrlEn));
      if (s.audioUrlFr) names.add(path.basename(s.audioUrlFr));
    }
  }
  return Array.from(names).filter((n) => /^[A-Za-z0-9._-]+$/.test(n));
}

function packActiveAudioBundle(): { buffer: Buffer | null; count: number } {
  if (!fs.existsSync(AUDIO_DIR)) return { buffer: null, count: 0 };
  const fileNames = collectActiveAudioFileNames();
  const entries: Array<{ name: string; data: Buffer }> = [];

  for (const name of fileNames) {
    const full = path.join(AUDIO_DIR, name);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      entries.push({ name, data: fs.readFileSync(full) });
    }
  }
  if (entries.length === 0) return { buffer: null, count: 0 };

  const manifest = entries.map((e) => ({ name: e.name, size: e.data.length }));
  const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf-8');
  const header = Buffer.alloc(12);
  header.write(AUDIO_BUNDLE_MAGIC, 0, 'ascii');
  header.writeUInt32BE(manifestBuf.length, 8);

  const raw = Buffer.concat([header, manifestBuf, ...entries.map((e) => e.data)]);
  return { buffer: zlib.gzipSync(raw, { level: 1 }), count: entries.length };
}

function unpackAudioBundle(gzBuffer: Buffer): number {
  const raw = zlib.gunzipSync(gzBuffer);
  if (raw.length < 12 || raw.toString('ascii', 0, 8) !== AUDIO_BUNDLE_MAGIC) {
    throw new Error('Corrupted audio bundle header.');
  }
  const manifestLen = raw.readUInt32BE(8);
  if (12 + manifestLen > raw.length) {
    throw new Error('Corrupted audio bundle manifest length.');
  }
  const manifest = JSON.parse(raw.subarray(12, 12 + manifestLen).toString('utf-8')) as Array<{
    name: string;
    size: number;
  }>;

  ensureDataDir();
  fs.mkdirSync(AUDIO_DIR, { recursive: true });

  let offset = 12 + manifestLen;
  let restored = 0;
  for (const entry of manifest) {
    const safeName = path.basename(String(entry.name || ''));
    const size = Number(entry.size || 0);
    if (!safeName || !/^[A-Za-z0-9._-]+$/.test(safeName) || size < 0 || offset + size > raw.length) {
      throw new Error(`Invalid audio bundle entry: ${safeName}`);
    }
    const target = path.join(AUDIO_DIR, safeName);
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, raw.subarray(offset, offset + size));
    fs.renameSync(tmp, target);
    offset += size;
    restored += 1;
  }
  return restored;
}

// ---------- GitHub Actions Output Helper ----------

function writeGithubOutputs(outputs: Record<string, string>): void {
  const outPath = process.env.GITHUB_OUTPUT;
  if (!outPath) return;
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${v}`);
  fs.appendFileSync(outPath, `${lines.join('\n')}\n`, 'utf-8');
}

function removeAuxSqliteFiles(dbPath: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const aux = `${dbPath}${suffix}`;
    if (fs.existsSync(aux)) {
      fs.unlinkSync(aux);
    }
  }
}

// ---------- Public Restore & Persist Operations ----------

/**
 * Fail-closed durable DB restore.
 * - If remote snapshot exists: downloads, decompresses, verifies `PRAGMA integrity_check === 'ok'`,
 *   atomically installs `data/daily-signal.db`, and restores active audio bundle if present.
 * - If remote snapshot does NOT exist:
 *     - When `allowBootstrap === false` (default): THROWS immediately so CI exits 1 with $0 API spend!
 *     - When `allowBootstrap === true` (explicit `bootstrap_fresh_db: true`): allows clean first-run bootstrap.
 * - Any auth/network/corruption error ALWAYS throws, even if `allowBootstrap === true`.
 */
export async function restoreDurableDb(options: {
  allowBootstrap: boolean;
}): Promise<RestoreResult> {
  const backend = resolveStorageBackend();
  ensureDataDir();
  closeDbCleanly();

  let dbGzBuffer: Buffer | null = null;
  let dbAssetName: string | undefined;
  let audioGzBuffer: Buffer | null = null;

  if (backend === 's3') {
    const cfg = getS3Config();
    const dbKey = `${cfg.prefix}/daily-signal.db.gz`;
    const audioKey = `${cfg.prefix}/daily-signal-audio.bin.gz`;
    console.log(`[Storage:S3] Restoring s3://${cfg.bucket}/${dbKey}...`);
    dbGzBuffer = await s3GetObject(cfg, dbKey);
    if (dbGzBuffer) {
      dbAssetName = dbKey;
      try {
        audioGzBuffer = await s3GetObject(cfg, audioKey);
      } catch (err) {
        console.warn(
          `[Storage:S3] Audio bundle restore skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  } else if (backend === 'local-dir') {
    const dir = getLocalBackupDir();
    const dbPathGz = path.join(dir, 'daily-signal.db.gz');
    const audioPathGz = path.join(dir, 'daily-signal-audio.bin.gz');
    console.log(`[Storage:LocalDir] Restoring from ${dbPathGz}...`);
    if (fs.existsSync(dbPathGz)) {
      dbGzBuffer = fs.readFileSync(dbPathGz);
      dbAssetName = 'daily-signal.db.gz';
      if (fs.existsSync(audioPathGz)) {
        audioGzBuffer = fs.readFileSync(audioPathGz);
      }
    }
  } else {
    const cfg = getGitHubReleaseConfig();
    console.log(
      `[Storage:GitHubRelease] Looking up release tag "${cfg.tag}" in ${cfg.owner}/${cfg.repo}...`,
    );
    const release = await findGitHubSnapshotRelease(cfg);
    if (release) {
      const dbAssets = release.assets
        .filter((a) => /^daily-signal(?:-\d{8}T\d{6}Z)?\.db\.gz$/.test(a.name))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (dbAssets.length > 0) {
        dbAssetName = dbAssets[0].name;
        console.log(
          `[Storage:GitHubRelease] Downloading ${dbAssetName} (${dbAssets[0].size} bytes)...`,
        );
        dbGzBuffer = await downloadGitHubAsset(cfg, dbAssets[0].id);

        const audioAssets = release.assets
          .filter((a) => /^daily-signal-audio(?:-\d{8}T\d{6}Z)?\.bin\.gz$/.test(a.name))
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        if (audioAssets.length > 0) {
          try {
            audioGzBuffer = await downloadGitHubAsset(cfg, audioAssets[0].id);
          } catch (err) {
            console.warn(
              `[Storage:GitHubRelease] Audio bundle download skipped: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
    }
  }

  // FAIL-CLOSED GATE: Refuse to proceed silently if no durable DB exists!
  if (!dbGzBuffer) {
    if (!options.allowBootstrap) {
      writeGithubOutputs({ restored: 'false', needs_bootstrap: 'false' });
      throw new Error(
        `FAIL-CLOSED RESTORE GATE: No durable SQLite snapshot was found in backend "${backend}". ` +
          `Aborting BEFORE scraping or calling any LLM ($0 API spend). ` +
          `If this is an intentional first-time initialization, trigger workflow_dispatch with bootstrap_fresh_db=true (or pass --allow-bootstrap).`,
      );
    }

    console.log(
      `[Storage] No remote snapshot found, and explicit bootstrap_fresh_db=true was supplied. Allowing fresh DB bootstrap.`,
    );
    writeGithubOutputs({ restored: 'false', needs_bootstrap: 'true' });
    return {
      restored: false,
      needsBootstrap: true,
      backend,
      audioFilesRestored: 0,
      editionCount: 0,
      storyCount: 0,
      tweetCount: 0,
    };
  }

  // Decompress into temp file and verify SQLite integrity BEFORE touching live DB_PATH
  const rawDb = zlib.gunzipSync(dbGzBuffer);
  const tmpRestorePath = path.join(DATA_DIR, `restore.${process.pid}.${Date.now()}.tmp.db`);
  try {
    fs.writeFileSync(tmpRestorePath, rawDb);
    const check = verifyDatabaseIntegrity(tmpRestorePath);
    if (!check.ok) {
      throw new Error(
        `Restored snapshot "${dbAssetName}" failed SQLite integrity check: ${check.error || check.integrityOutput}`,
      );
    }

    removeAuxSqliteFiles(DB_PATH);
    fs.renameSync(tmpRestorePath, DB_PATH);

    let audioFilesRestored = 0;
    if (audioGzBuffer) {
      try {
        audioFilesRestored = unpackAudioBundle(audioGzBuffer);
      } catch (err) {
        console.warn(
          `[Storage] Could not unpack audio bundle (DB restore still valid): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    console.log(
      `[Storage] Restored verified SQLite DB (${check.sizeBytes} bytes, integrity=ok, ` +
        `editions=${check.editionCount}, stories=${check.storyCount}, tweets=${check.tweetCount}, audioFiles=${audioFilesRestored}).`,
    );

    // Record restored edition count baseline so persistDurableDb refuses to silently shrink history
    try {
      fs.writeFileSync(
        path.join(DATA_DIR, '.restored-baseline.json'),
        JSON.stringify({
          editionCount: check.editionCount,
          restoredAt: new Date().toISOString(),
          dbAssetName,
        }),
        'utf-8',
      );
    } catch {
      // Non-fatal
    }

    writeGithubOutputs({ restored: 'true', needs_bootstrap: 'false' });

    return {
      restored: true,
      needsBootstrap: false,
      backend,
      dbAssetName,
      audioFilesRestored,
      editionCount: check.editionCount,
      storyCount: check.storyCount,
      tweetCount: check.tweetCount,
    };
  } catch (err) {
    if (fs.existsSync(tmpRestorePath)) {
      try {
        fs.unlinkSync(tmpRestorePath);
      } catch {
        // Ignore
      }
    }
    throw err;
  }
}

/**
 * Produces an atomic, secret-scrubbed, integrity-checked SQLite snapshot (`VACUUM INTO`),
 * compresses it, and uploads it (plus active audio bundle) to the durable storage backend.
 */
export async function persistDurableDb(): Promise<PersistResult> {
  const backend = resolveStorageBackend();

  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`Cannot persist: SQLite database does not exist at ${DB_PATH}.`);
  }

  // 1. Atomic single-file snapshot (VACUUM INTO) + physical secret scrubbing + PRAGMA integrity_check
  const snapReport = createVerifiedSnapshot(DB_SNAPSHOT_PATH);

  // Anti-history-loss guard: refuse to silently persist a DB with fewer editions than we restored!
  const baselinePath = path.join(DATA_DIR, '.restored-baseline.json');
  if (process.env.ALLOW_SHRINK_DB !== 'true' && fs.existsSync(baselinePath)) {
    try {
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf-8')) as {
        editionCount?: number;
      };
      if (
        typeof baseline.editionCount === 'number' &&
        baseline.editionCount > 0 &&
        snapReport.editionCount < baseline.editionCount
      ) {
        throw new Error(
          `ANTI-HISTORY-LOSS GUARD: Refusing to persist snapshot with ${snapReport.editionCount} edition(s) ` +
            `(restored baseline had ${baseline.editionCount}). Past editions must never be silently dropped.`,
        );
      }
    } catch (guardErr) {
      if (guardErr instanceof Error && guardErr.message.includes('ANTI-HISTORY-LOSS GUARD')) {
        throw guardErr;
      }
    }
  }

  const rawSnap = fs.readFileSync(snapReport.dbPath);
  const gzDb = zlib.gzipSync(rawSnap, { level: 9 });

  // Verify gzip round-trip before uploading
  const roundTrip = zlib.gunzipSync(gzDb);
  if (!roundTrip.equals(rawSnap)) {
    throw new Error('Gzip compression round-trip mismatch on SQLite snapshot.');
  }

  // 2. Pack active audio files (latest 3 editions) before closing DB
  const audioBundle = packActiveAudioBundle();

  // Flush & close DB cleanly before network upload
  closeDbCleanly();

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  let dbAssetName = 'daily-signal.db.gz';

  if (backend === 's3') {
    const cfg = getS3Config();
    const dbKey = `${cfg.prefix}/daily-signal.db.gz`;
    const audioKey = `${cfg.prefix}/daily-signal-audio.bin.gz`;
    await s3PutObject(cfg, dbKey, gzDb, 'application/gzip');
    dbAssetName = dbKey;
    if (audioBundle.buffer) {
      await s3PutObject(cfg, audioKey, audioBundle.buffer, 'application/gzip');
    }
    console.log(
      `[Storage:S3] Uploaded ${dbKey} (${gzDb.length} bytes gz from ${snapReport.sizeBytes} bytes SQLite, ` +
        `editions=${snapReport.editionCount}, stories=${snapReport.storyCount}, tweets=${snapReport.tweetCount}, audio=${audioBundle.count}).`,
    );
  } else if (backend === 'local-dir') {
    const dir = getLocalBackupDir();
    fs.mkdirSync(dir, { recursive: true });
    const tmpDb = path.join(dir, `daily-signal.db.gz.${process.pid}.tmp`);
    fs.writeFileSync(tmpDb, gzDb);
    fs.renameSync(tmpDb, path.join(dir, 'daily-signal.db.gz'));
    if (audioBundle.buffer) {
      const tmpAudio = path.join(dir, `daily-signal-audio.bin.gz.${process.pid}.tmp`);
      fs.writeFileSync(tmpAudio, audioBundle.buffer);
      fs.renameSync(tmpAudio, path.join(dir, 'daily-signal-audio.bin.gz'));
    }
    console.log(
      `[Storage:LocalDir] Persisted daily-signal.db.gz (${gzDb.length} bytes gz, integrity=ok, audio=${audioBundle.count}) to ${dir}.`,
    );
  } else {
    const cfg = getGitHubReleaseConfig();
    const release = await ensureGitHubSnapshotRelease(cfg);
    if (!release.draft) {
      console.warn(
        `[Storage:GitHubRelease] WARNING: Release "${cfg.tag}" is NOT a draft release. ` +
          `While runtime_secrets are scrubbed from every snapshot, configuring private Cloudflare R2/S3 (DB_S3_BUCKET) or keeping the release draft is strongly recommended.`,
      );
    }

    // Upload under a unique timestamped name FIRST so previous backups remain intact if upload fails mid-flight
    dbAssetName = `daily-signal-${stamp}.db.gz`;
    await uploadGitHubAsset(cfg, release.id, dbAssetName, gzDb, 'application/gzip');

    if (audioBundle.buffer) {
      const audioAssetName = `daily-signal-audio-${stamp}.bin.gz`;
      await uploadGitHubAsset(
        cfg,
        release.id,
        audioAssetName,
        audioBundle.buffer,
        'application/gzip',
      );
    }

    // Prune older snapshots AFTER new upload succeeds, keeping 3 generations of DB + 2 of audio
    const refreshed = await findGitHubSnapshotRelease(cfg);
    if (refreshed) {
      const oldDbAssets = refreshed.assets
        .filter((a) => /^daily-signal(?:-\d{8}T\d{6}Z)?\.db\.gz$/.test(a.name))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(3);
      for (const old of oldDbAssets) {
        await deleteGitHubAsset(cfg, old.id);
      }

      const oldAudioAssets = refreshed.assets
        .filter((a) => /^daily-signal-audio(?:-\d{8}T\d{6}Z)?\.bin\.gz$/.test(a.name))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(2);
      for (const old of oldAudioAssets) {
        await deleteGitHubAsset(cfg, old.id);
      }
    }

    console.log(
      `[Storage:GitHubRelease] Uploaded ${dbAssetName} to ${release.draft ? 'private draft ' : ''}release "${cfg.tag}" ` +
        `(${gzDb.length} bytes gz from ${snapReport.sizeBytes} bytes SQLite, editions=${snapReport.editionCount}, stories=${snapReport.storyCount}, tweets=${snapReport.tweetCount}, audio=${audioBundle.count}).`,
    );
  }

  return {
    backend,
    dbAssetName,
    compressedBytes: gzDb.length,
    snapshotBytes: snapReport.sizeBytes,
    audioFilesBundled: audioBundle.count,
    editionCount: snapReport.editionCount,
    storyCount: snapReport.storyCount,
    tweetCount: snapReport.tweetCount,
  };
}
