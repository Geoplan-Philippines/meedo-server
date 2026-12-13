/**
 * Drive an isolated Meedo API for verification.
 *
 * From the meedo-server repo root:
 *   node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs launch
 *   node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs doctor
 *   node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET /api/v1/health
 *   node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs cleanup
 *
 * Face recognition is paused. Migration SQL is applied with the vector
 * extension omitted and face_embeddings.embedding stored as real[].
 * The helper never connects the API to the meedo or meedo_bench databases.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import pg from 'pg';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(skillRoot, '..', '..', '..');
const runDir = path.join(skillRoot, 'run');
const evidenceRoot = path.join(skillRoot, 'evidence');
const statePath = path.join(runDir, 'state.json');
const cookiePath = path.join(runDir, 'cookies.json');

const FORBIDDEN_DATABASES = new Set(['meedo', 'meedo_bench', 'postgres', 'template0', 'template1']);
const DATABASE_NAME_PATTERN = /^meedo_verify_[0-9]{8}t[0-9]{6}$/;
const SECRET_KEYS = new Set(['token', 'accessToken', 'refreshToken', 'idToken', 'password']);
const VERIFY_AUTH_SECRET = 'meedo-verify-only-secret-not-for-production';

function fail(message) {
  console.error(message);
  process.exit(1);
}

function safe(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/postgresql:\/\/[^@\s]+@/gi, 'postgresql://[redacted]@');
}

function readState() {
  if (!fs.existsSync(statePath)) return null;
  return JSON.parse(fs.readFileSync(statePath, 'utf8'));
}

function writeState(state) {
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
}

function assertVerifyDatabase(name) {
  if (!DATABASE_NAME_PATTERN.test(name) || FORBIDDEN_DATABASES.has(name)) {
    throw new Error(`Refusing database name ${name}. Verification only uses meedo_verify_<runId>.`);
  }
}

function sourceDatabaseUrl() {
  dotenv.config({ path: path.join(repoRoot, '.env'), quiet: true });
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error('DATABASE_URL is missing from .env. Copy .env.example and point it at local Postgres.');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('DATABASE_URL in .env is not a valid URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('Verification requires a PostgreSQL DATABASE_URL.');
  }
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error(`Refusing non-local database host ${url.hostname}.`);
  }
  return url;
}

function databaseUrl(source, databaseName) {
  const url = new URL(source.toString());
  url.pathname = `/${databaseName}`;
  if (!url.searchParams.has('schema')) url.searchParams.set('schema', 'public');
  return url.toString();
}

function verificationEnv(databaseUrlValue, apiPort) {
  const apiBase = `http://127.0.0.1:${apiPort}`;
  return {
    ...process.env,
    NODE_ENV: 'development',
    APP_URL: apiBase,
    PORT: String(apiPort),
    DATABASE_URL: databaseUrlValue,
    BETTER_AUTH_SECRET: VERIFY_AUTH_SECRET,
    CORS_ALLOWED_ORIGINS: apiBase,
    PUBLIC_SUBMIT_DAILY_CAP: '1000',
    FACE_RECOGNITION_API_URL: 'http://127.0.0.1:9',
    FACE_RECOGNITION_API_TIMEOUT_MS: '1000',
    APPTIVO_API_KEY: 'verify-not-used',
    APPTIVO_API_ACCESS_KEY: 'verify-not-used',
    CLOUDINARY_API_KEY_SECRET: 'verify-not-used',
    CLOUDINARY_API_KEY: 'verify-not-used',
    CLOUDINARY_CLOUD_NAME: 'verify-not-used',
    PRESET_NAME: 'verify-not-used',
    CLOUDINARY_BASE_URL: 'https://example.invalid/verify',
    HIKVISION_HOST: '',
    HIKVISION_USERNAME: '',
    HIKVISION_PASSWORD: '',
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
    CLIENT_URL: '',
    RESEND_API_KEY: '',
    MAIL_FROM: '',
    RESEND_INVITE_TEMPLATE_ID: '',
  };
}

function canListen(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

async function freePort(start, forbidden) {
  for (let port = start; port < start + 20; port += 1) {
    if (forbidden.has(port)) continue;
    if (await canListen(port)) return port;
  }
  throw new Error(`No free TCP port from ${start}.`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runBun(args, env, timeout) {
  const result = spawnSync('bun', args, {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
    timeout,
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}

function migrationFiles() {
  const root = path.join(repoRoot, 'prisma', 'migrations');
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => path.join(root, name, 'migration.sql'))
    .filter((file) => fs.existsSync(file));
}

/** Face recognition is paused. Match the live database, which stores embeddings as float arrays. */
function withoutFaceExtension(sql, fileName) {
  const next = sql
    .replaceAll(
      'CREATE EXTENSION IF NOT EXISTS "vector";',
      '-- verification scaffolding: face-recognition extension omitted',
    )
    .replaceAll('"embedding" vector NOT NULL', '"embedding" real[] NOT NULL');
  if (/\bvector\b/i.test(next)) {
    throw new Error(`${path.basename(path.dirname(fileName))} still references the face-recognition column type. Refusing to apply it.`);
  }
  return next;
}

async function withClient(connectionString, fn) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function createDatabase(adminUrl, databaseName) {
  assertVerifyDatabase(databaseName);
  await withClient(adminUrl, async (client) => {
    const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
    if (existing.rowCount > 0) throw new Error(`Database ${databaseName} already exists.`);
    await client.query(`CREATE DATABASE ${databaseName}`);
  });
}

async function applyMigrations(connectionString) {
  const files = migrationFiles();
  if (files.length === 0) throw new Error('No Prisma migration SQL files were found.');
  await withClient(connectionString, async (client) => {
    for (const file of files) {
      const migrationName = path.basename(path.dirname(file));
      if (migrationName === '20261126050000_org_scope_leads_and_subscribers') {
        await client.query(`
          INSERT INTO organizations (id, name, slug, created_at, updated_at)
          SELECT gen_random_uuid()::text, 'Geoplan Philippines Inc.', 'geoplan-philippines-inc', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
          WHERE NOT EXISTS (
            SELECT 1 FROM organizations WHERE slug = 'geoplan-philippines-inc'
          )
        `);
      }
      const sql = withoutFaceExtension(fs.readFileSync(file, 'utf8'), file);
      try {
        await client.query(sql);
      } catch (error) {
        throw new Error(`Migration ${path.basename(path.dirname(file))} failed: ${safe(error)}`);
      }
      console.log(`applied ${path.basename(path.dirname(file))}`);
    }
  });
}

function cimProcesses() {
  const result = spawnSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress',
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('Could not list processes.');
  const parsed = JSON.parse(result.stdout || '[]');
  return Array.isArray(parsed) ? parsed : [parsed];
}

function descendantsOf(rows, rootPid) {
  const children = new Map();
  for (const row of rows) {
    const parent = Number(row.ParentProcessId);
    const id = Number(row.ProcessId);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(id);
  }
  const seen = new Set([rootPid]);
  const stack = [rootPid];
  while (stack.length) {
    const current = stack.pop();
    for (const child of children.get(current) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      stack.push(child);
    }
  }
  return seen;
}

function listeningPids(port) {
  const result = spawnSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
  const pids = new Set();
  const pattern = new RegExp(`:${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)`, 'g');
  for (const match of (result.stdout ?? '').matchAll(pattern)) pids.add(Number(match[1]));
  return [...pids];
}

function commandLine(rows, pid) {
  const row = rows.find((item) => Number(item.ProcessId) === pid);
  return typeof row?.CommandLine === 'string' ? row.CommandLine : '';
}

function isApiCommand(command) {
  return /bun|node|nest/i.test(command);
}

async function healthIsUp(apiBase) {
  const response = await fetch(`${apiBase}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
  const text = await response.text();
  if (response.status !== 200) return false;
  const body = JSON.parse(text);
  const payload = body?.info?.database ? body : body?.data;
  return payload?.status === 'ok' && payload?.info?.database?.status === 'up';
}

async function waitForHealth(apiBase, pid) {
  const started = Date.now();
  while (Date.now() - started < 240000) {
    if (!processAlive(pid)) throw new Error('API process exited before it became ready. See run/api.log.');
    try {
      if (await healthIsUp(apiBase)) return;
    } catch {
      // Process is still booting.
    }
    await sleep(2000);
  }
  throw new Error('API health check did not report the database up within 240s. See run/api.log.');
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readCookies() {
  if (!fs.existsSync(cookiePath)) return {};
  return JSON.parse(fs.readFileSync(cookiePath, 'utf8'));
}

function writeCookies(jar) {
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(cookiePath, JSON.stringify(jar));
}

function storeCookies(jar, response) {
  const lines = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  for (const line of lines) {
    const [pair] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const expired = /max-age=0/i.test(line) || /expires=thu, 01 jan 1970/i.test(line);
    if (expired || value.length === 0) delete jar[name];
    else jar[name] = value;
  }
  return lines.map((line) => line.split('=')[0].trim());
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [
      key,
      SECRET_KEYS.has(key) ? '[redacted]' : redact(child),
    ]));
  }
  return value;
}

function expandTokens(state, value) {
  return value
    .replaceAll('{attendanceThrough}', state.attendanceThrough ?? '')
    .replaceAll('{attendanceFrom}', state.attendanceFrom ?? '')
    .replaceAll('{apiBase}', state.apiBase);
}

function resolveTarget(state, rawPath) {
  const expanded = expandTokens(state, rawPath);
  const api = new URL(state.apiBase);
  const target = expanded.startsWith('http://') || expanded.startsWith('https://')
    ? new URL(expanded)
    : new URL(expanded, state.apiBase);
  if (target.origin !== api.origin) {
    throw new Error(`Refusing ${target.origin}. This run only drives ${state.apiBase}.`);
  }
  if (!target.pathname.startsWith('/api/')) throw new Error('Only /api/ paths are driven.');
  if (target.port === '8000') throw new Error('Refusing port 8000.');
  return target;
}

async function dropDatabase(source, databaseName) {
  assertVerifyDatabase(databaseName);
  const adminUrl = databaseUrl(source, 'postgres');
  await withClient(adminUrl, async (client) => {
    await client.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [databaseName],
    );
    await client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  });
}

function killApi(state) {
  if (!state.apiPid) return;
  const rows = cimProcesses();
  const command = commandLine(rows, state.apiPid);
  if (!processAlive(state.apiPid)) return;
  if (!isApiCommand(command)) {
    throw new Error(`Refusing to kill pid ${state.apiPid}; it is not the verification API.`);
  }
  const killed = spawnSync('taskkill', ['/PID', String(state.apiPid), '/T', '/F'], { encoding: 'utf8' });
  if (killed.status !== 0 && processAlive(state.apiPid)) {
    throw new Error(`Could not stop verification API pid ${state.apiPid}.`);
  }
}

async function launch() {
  if (fs.existsSync(statePath)) {
    fail('A verification instance is already recorded. Run doctor, or cleanup before launching another.');
  }
  if (!fs.existsSync(path.join(repoRoot, 'node_modules', '@nestjs', 'core'))
    || !fs.existsSync(path.join(repoRoot, 'node_modules', 'resend', 'package.json'))) {
    fail('Dependencies are missing. From the meedo-server root run: bun install');
  }
  const prismaTypes = fs.readFileSync(path.join(repoRoot, 'node_modules', '.prisma', 'client', 'index.d.ts'), 'utf8');
  if (!prismaTypes.includes('export type AuditLog =')) {
    fail('Prisma client has no AuditLog model. schema.prisma must include it, then run: bunx prisma generate');
  }
  const bun = runBun(['--version'], process.env, 15000);
  if (bun.status !== 0) fail('bun is required on PATH.');

  const source = sourceDatabaseUrl();
  const runId = timestampId(new Date());
  const databaseName = `meedo_verify_${runId}`;
  const apiPort = await freePort(18080, new Set([8000, 4200, 5432, 54321]));
  const apiBase = `http://127.0.0.1:${apiPort}`;
  const appDatabaseUrl = databaseUrl(source, databaseName);
  const state = {
    runId,
    repoRoot,
    apiBase,
    apiPort,
    pgHost: source.hostname,
    pgPort: Number(source.port || 5432),
    databaseName,
    databaseUrl: appDatabaseUrl,
    apiPid: null,
    attendanceFrom: null,
    attendanceThrough: null,
    faceExtensionOmitted: true,
    startedAt: new Date().toISOString(),
  };

  try {
    writeState(state);
    console.log(`launch runId=${runId} api=${apiBase} database=${databaseName}`);
    await createDatabase(databaseUrl(source, 'postgres'), databaseName);
    await applyMigrations(appDatabaseUrl);

    const env = verificationEnv(appDatabaseUrl, apiPort);
    const seed = runBun(['./prisma/seed.ts'], env, 180000);
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'seed.log'), `${seed.stdout ?? ''}\n${seed.stderr ?? ''}`);
    if (seed.status !== 0) throw new Error(`Seed failed.\n${seed.stderr || seed.stdout}`);
    const dates = String(seed.stdout).match(/\((\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})\)/);
    if (!dates) throw new Error('Seed finished without the attendance date range.');
    state.attendanceFrom = dates[1];
    state.attendanceThrough = dates[2];
    writeState(state);
    console.log(`seed attendance ${state.attendanceFrom} to ${state.attendanceThrough}`);

    const logPath = path.join(runDir, 'api.log');
    const child = spawn('bun', ['run', 'start'], {
      cwd: repoRoot,
      env,
      detached: true,
      stdio: ['ignore', fs.openSync(logPath, 'a'), fs.openSync(logPath, 'a')],
      windowsHide: true,
    });
    child.unref();
    if (!child.pid) throw new Error('API process did not start.');
    state.apiPid = child.pid;
    writeState(state);
    await waitForHealth(apiBase, child.pid);
    console.log(`ready api=${apiBase} pid=${child.pid} database=${databaseName} attendanceThrough=${state.attendanceThrough}`);
  } catch (error) {
    console.error(safe(error));
    for (const name of ['seed.log', 'api.log']) {
      const file = path.join(runDir, name);
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      console.error(`--- ${name} ---`);
      console.error(text.slice(-4000));
    }
    try {
      await cleanup({ quiet: true });
    } catch (cleanupError) {
      console.error(safe(cleanupError));
    }
    process.exit(1);
  }
}

function timestampId(now) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}t${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

async function doctor() {
  const state = readState();
  if (!state) fail('not ready: no verification instance is recorded');
  const problems = [];
  try {
    assertVerifyDatabase(state.databaseName);
  } catch (error) {
    problems.push(safe(error));
  }
  if (state.apiPort === 8000) problems.push('API port is 8000');
  if ([5432, 54321].includes(state.pgPort) && !state.databaseName?.startsWith('meedo_verify_')) {
    problems.push('Postgres port is shared and the database is not a verification database');
  }
  if (!state.apiPid || !processAlive(state.apiPid)) problems.push('API process is not running');

  let rows = [];
  try {
    rows = cimProcesses();
  } catch (error) {
    problems.push(safe(error));
  }
  if (state.apiPid && rows.length) {
    const command = commandLine(rows, state.apiPid);
    if (!isApiCommand(command)) problems.push(`pid ${state.apiPid} is not a bun, node, or nest process`);
    const listeners = listeningPids(state.apiPort);
    const family = descendantsOf(rows, state.apiPid);
    if (listeners.length === 0) problems.push(`nothing is listening on ${state.apiPort}`);
    for (const pid of listeners) {
      if (!family.has(pid)) problems.push(`port ${state.apiPort} is owned by pid ${pid}, not this run`);
    }
  }

  try {
    if (!(await healthIsUp(state.apiBase))) problems.push('health check did not report the database up');
  } catch (error) {
    problems.push(`health check failed: ${safe(error)}`);
  }

  try {
    const hello = await fetch(`${state.apiBase}/api/v1`, { signal: AbortSignal.timeout(3000) });
    const text = (await hello.text()).trim();
    if (hello.status !== 200 || text !== 'Hello World!') problems.push(`GET /api/v1 returned ${hello.status} ${text}`);
  } catch (error) {
    problems.push(`GET /api/v1 failed: ${safe(error)}`);
  }

  try {
    await withClient(state.databaseUrl, async (client) => {
      const current = await client.query('SELECT current_database() AS name');
      if (current.rows[0]?.name !== state.databaseName) problems.push('connected database does not match this run');
      const admin = await client.query('SELECT email FROM users WHERE email = $1', ['admin@geoplanph.com']);
      if (admin.rowCount !== 1) problems.push('seeded admin user is missing');
    });
  } catch (error) {
    problems.push(`database check failed: ${safe(error)}`);
  }

  if (problems.length) fail(`not ready: ${problems.join('; ')}`);
  console.log(`ready api=${state.apiBase} pid=${state.apiPid} database=${state.databaseName} attendanceThrough=${state.attendanceThrough}`);
}

async function request(argv) {
  const state = readState();
  if (!state) fail('No verification instance is recorded. Run launch, then doctor.');
  const options = parseRequestArgs(argv);
  const target = resolveTarget(state, options.path);
  const jar = options.noCookie ? {} : readCookies();
  const headers = {
    Accept: 'application/json, text/plain',
    Origin: state.apiBase,
  };
  if (!options.noCookie && Object.keys(jar).length) {
    headers.Cookie = Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; ');
  }
  let body;
  if (options.bodyFile) {
    headers['Content-Type'] = 'application/json';
    body = fs.readFileSync(options.bodyFile, 'utf8');
  }
  const response = await fetch(target, { method: options.method, headers, body, signal: AbortSignal.timeout(20000) });
  const cookieTarget = options.noCookie ? {} : jar;
  const setCookieNames = storeCookies(cookieTarget, response);
  if (!options.noCookie) writeCookies(jar);
  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  const redacted = redact(parsed);
  const evidence = {
    request: { method: options.method, path: `${target.pathname}${target.search}` },
    status: response.status,
    setCookieNames,
    body: redacted,
  };
  if (options.evidence) writeEvidence(state, options.evidence, evidence);
  console.log(`status=${response.status}`);
  if (setCookieNames.length) console.log(`setCookieNames=${setCookieNames.join(',')}`);
  console.log(typeof redacted === 'string' ? redacted : JSON.stringify(redacted, null, 2));
  if (options.expect !== null && response.status !== options.expect) {
    fail(`expected status ${options.expect}`);
  }
}

function parseRequestArgs(argv) {
  const [method, requestPath, ...rest] = argv;
  if (!method || !requestPath) fail('Usage: request <METHOD> <PATH> [--body-file file] [--evidence relative] [--expect status] [--no-cookie]');
  const options = {
    method: method.toUpperCase(),
    path: requestPath,
    bodyFile: null,
    evidence: null,
    expect: null,
    noCookie: false,
  };
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === '--no-cookie') {
      options.noCookie = true;
      continue;
    }
    const value = rest[index + 1];
    if (!value) fail(`Missing value for ${flag}`);
    if (flag === '--body-file') options.bodyFile = path.resolve(value);
    else if (flag === '--evidence') options.evidence = value;
    else if (flag === '--expect') options.expect = Number(value);
    else fail(`Unknown argument ${flag}`);
    index += 1;
  }
  if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(options.method)) fail(`Unsupported method ${options.method}`);
  if (options.evidence && (path.isAbsolute(options.evidence) || options.evidence.split(/[\\/]/).includes('..'))) {
    fail('Evidence path must stay inside the run evidence directory.');
  }
  return options;
}

function writeEvidence(state, relativePath, payload) {
  const destination = path.join(evidenceRoot, state.runId, relativePath);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(payload, null, 2));
  console.log(`evidence=${destination}`);
}

async function cleanup(options = {}) {
  const state = readState();
  if (!state) {
    if (!options.quiet) console.log('No verification instance is recorded. Nothing was stopped.');
    return;
  }
  try {
    assertVerifyDatabase(state.databaseName);
  } catch (error) {
    fail(safe(error));
  }
  if (state.apiPid) {
    try {
      killApi(state);
    } catch (error) {
      console.error(safe(error));
    }
  }
  const source = sourceDatabaseUrl();
  await dropDatabase(source, state.databaseName);
  fs.rmSync(runDir, { recursive: true, force: true });
  if (!options.quiet) console.log(`removed ${state.databaseName} and stopped pid ${state.apiPid ?? 'none'}. Evidence is kept.`);
}

const [command, ...argv] = process.argv.slice(2);
if (command === 'launch') await launch();
else if (command === 'doctor') await doctor();
else if (command === 'request') await request(argv);
else if (command === 'cleanup') await cleanup();
else {
  fail('Usage: node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs <launch|doctor|request|cleanup>');
}
