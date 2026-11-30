const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { WebSocketServer } = require('ws');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const PORT = Number(process.env.PORT || 8787);
const WORKSPACE_ROOT = path.resolve(process.env.CODYX_WORKSPACE || path.join(__dirname, 'workspace'));
const AI_KEY = process.env.CODYX_AI_KEY || '';
const AI_BASE = (process.env.CODYX_AI_BASE || 'https://api.openai.com/v1').replace(/\/$/, '');
const AI_MODEL = process.env.CODYX_AI_MODEL || 'gpt-4o-mini';
const ACCESS_TOKEN = process.env.CODYX_ACCESS_TOKEN || crypto.randomBytes(24).toString('hex');

fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });

const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json({ limit: '10mb' }));

function safeRepoName(name) {
  const safe = String(name || '').replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^-+|-+$/g, '');
  if (!safe) throw new Error('Invalid repository name');
  return safe;
}

function repoDir(name) {
  const dir = path.join(WORKSPACE_ROOT, safeRepoName(name));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function workspacePath(repo, relativePath) {
  const base = repoDir(repo);
  const normalized = String(relativePath || '').replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || normalized.split('/').some(part => part === '..' || part === '.' || part === '.git')) {
    throw new Error('A safe relative file path is required');
  }
  const target = path.resolve(base, normalized);
  if (!target.startsWith(`${base}${path.sep}`)) throw new Error('Path is outside the workspace');
  let current = base;
  for (const part of normalized.split('/')) {
    current = path.join(current, part);
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) {
      throw new Error('Symbolic links are not supported in workspace files');
    }
  }
  return target;
}

function gitAuthEnv(token) {
  if (!token) return {};
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

function childEnvironment(extra = {}) {
  const allowed = ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'SYSTEMROOT'];
  const env = Object.fromEntries(allowed.filter(key => process.env[key]).map(key => [key, process.env[key]]));
  return { ...env, GIT_TERMINAL_PROMPT: '0', ...extra };
}

function run(command, args, cwd, timeout = 120000, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { cwd, timeout, maxBuffer: 10 * 1024 * 1024, env: childEnvironment(extraEnv) }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim() || error.message));
      resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/api', (req, res, next) => {
  const authorization = req.get('authorization') || '';
  const supplied = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const expectedBuffer = Buffer.from(ACCESS_TOKEN);
  const suppliedBuffer = Buffer.from(supplied);
  if (expectedBuffer.length !== suppliedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    return res.status(401).json({ error: 'Valid CodyX backend token required' });
  }
  next();
});

app.post('/api/git/clone', async (req, res) => {
  try {
    const { name, url, branch, githubToken } = req.body;
    if (!name || !/^https:\/\/github\.com\/[^/]+\/[^/]+(?:\.git)?$/i.test(url || '')) {
      throw new Error('A GitHub HTTPS repository URL is required');
    }
    const safeName = safeRepoName(name);
    const dir = path.join(WORKSPACE_ROOT, safeName);
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
    const args = ['clone'];
    if (branch) args.push('--branch', branch);
    args.push(url, dir);
    if (fs.existsSync(path.join(dir, '.git'))) {
      await run('git', ['-C', dir, 'fetch', '--all', '--prune'], dir, 120000, gitAuthEnv(githubToken));
      if (branch) await run('git', ['-C', dir, 'checkout', branch], dir);
    } else {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) throw new Error('Workspace directory already exists and is not a Git repository');
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
      await run('git', args, WORKSPACE_ROOT, 120000, gitAuthEnv(githubToken));
    }
    const identity = await run('git', ['-C', dir, 'config', '--local', '--get', 'user.name'], dir).catch(() => ({ stdout: '' }));
    if (!identity.stdout) await run('git', ['-C', dir, 'config', '--local', 'user.name', 'CodyX User'], dir);
    const email = await run('git', ['-C', dir, 'config', '--local', '--get', 'user.email'], dir).catch(() => ({ stdout: '' }));
    if (!email.stdout) await run('git', ['-C', dir, 'config', '--local', 'user.email', 'codyx@users.noreply.github.com'], dir);
    const currentBranch = await run('git', ['-C', dir, 'branch', '--show-current'], dir);
    res.json({ ok: true, name: safeName, branch: currentBranch.stdout });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/workspaces', (_req, res) => {
  const workspaces = fs.readdirSync(WORKSPACE_ROOT, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && fs.existsSync(path.join(WORKSPACE_ROOT, entry.name, '.git')))
    .map(entry => entry.name);
  res.json({ workspaces });
});

app.get('/api/workspaces/:repo/files', (req, res) => {
  try {
    const root = repoDir(req.params.repo);
    const files = [];
    function walk(directory, relative = '') {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'build' || entry.isSymbolicLink()) continue;
        const relativePath = relative ? `${relative}/${entry.name}` : entry.name;
        const absolutePath = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(absolutePath, relativePath);
        else if (entry.isFile()) files.push({ name: entry.name, path: relativePath, type: 'file' });
        if (files.length > 5000) throw new Error('Workspace contains more than 5000 files');
      }
    }
    walk(root);
    res.json({ files });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/workspaces/:repo/file', (req, res) => {
  try {
    const target = workspacePath(req.params.repo, req.query.path);
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('File is not a regular file or exceeds 2 MB');
    res.json({ path: req.query.path, content: fs.readFileSync(target, 'utf8') });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.put('/api/workspaces/:repo/file', (req, res) => {
  try {
    const target = workspacePath(req.params.repo, req.body.path);
    if (typeof req.body.content !== 'string') throw new Error('File content must be text');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, req.body.content, 'utf8');
    res.json({ ok: true, path: req.body.path });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/git/action', async (req, res) => {
  try {
    const { repo, action, args = [], message, githubToken } = req.body;
    const dir = repoDir(repo);
    let gitArgs;
    if (action === 'status') gitArgs = ['status', '--short', '--branch'];
    else if (action === 'pull') gitArgs = ['pull', '--ff-only'];
    else if (action === 'push') gitArgs = ['push'];
    else if (action === 'branch') gitArgs = ['branch', '--list', '--all'];
    else if (action === 'checkout') gitArgs = ['checkout', ...args];
    else if (action === 'createBranch') gitArgs = ['switch', '-c', String(args[0])];
    else if (action === 'merge') gitArgs = ['merge', '--no-edit', String(args[0])];
    else if (action === 'commit') gitArgs = ['add', '-A'];
    else if (action === 'log') gitArgs = ['log', '-30', '--pretty=%h %d %s'];
    else throw new Error('Unknown git action');

    const result = await run('git', ['-C', dir, ...gitArgs], dir, 120000, gitAuthEnv(githubToken));
    if (action === 'commit') {
      if (!message) throw new Error('A commit message is required');
      const commit = await run('git', ['-C', dir, 'commit', '-m', message], dir);
      res.json({ ok: true, stdout: `${result.stdout}\n${commit.stdout}`.trim() });
    } else {
      res.json({ ok: true, stdout: result.stdout });
    }
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/ai/chat', async (req, res) => {
  if (!AI_KEY) return res.status(503).json({ error: 'CODYX_AI_KEY is not configured on the server' });
  try {
    const response = await fetch(`${AI_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${AI_KEY}` },
      body: JSON.stringify({
        model: req.body.model || AI_MODEL,
        temperature: req.body.temperature ?? 0.2,
        messages: req.body.messages,
        ...(Array.isArray(req.body.tools) ? {
          tools: req.body.tools,
          tool_choice: req.body.tool_choice || 'auto',
        } : {}),
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `AI error ${response.status}`);
    res.json(data);
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

app.post('/api/terminal', async (req, res) => {
  const command = String(req.body.command || '').trim();
  if (!command) return res.status(400).json({ error: 'Command is required' });
  const repo = req.body.repo ? repoDir(req.body.repo) : WORKSPACE_ROOT;
  if (!command.match(/^[\w\s./"'*?&|;$<>:@=+-]+$/)) return res.status(400).json({ error: 'Command contains unsupported characters' });
  const blocked = /(^|[;&|]\s*)(rm\s+-rf\s+\/|shutdown|reboot|mkfs|dd\s)/i;
  if (blocked.test(command)) return res.status(400).json({ error: 'Destructive command blocked' });

  const child = spawn('/bin/bash', ['-lc', command], { cwd: repo, env: childEnvironment() });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk.toString(); });
  child.stderr.on('data', chunk => { stderr += chunk.toString(); });
  child.on('close', code => res.json({ code, stdout, stderr }));
  child.on('error', error => res.status(500).json({ error: error.message }));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/collaboration' });
const rooms = new Map();

wss.on('connection', (socket, request) => {
  const search = new URL(request.url, 'http://localhost').searchParams;
  if (search.get('token') !== ACCESS_TOKEN) {
    socket.close(1008, 'Unauthorized');
    return;
  }
  const room = search.get('room') || 'default';
  if (!rooms.has(room)) rooms.set(room, new Set());
  rooms.get(room).add(socket);

  socket.on('message', data => {
    let message;
    try { message = JSON.parse(data.toString()); } catch { return; }
    message.sessionId = crypto.randomUUID();
    const payload = JSON.stringify(message);
    for (const peer of rooms.get(room) || []) {
      if (peer !== socket && peer.readyState === peer.OPEN) peer.send(payload);
    }
  });
  socket.on('close', () => {
    rooms.get(room)?.delete(socket);
    if (!rooms.get(room)?.size) rooms.delete(room);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`CodyX server listening on http://0.0.0.0:${PORT}`);
  console.log(`Workspace: ${WORKSPACE_ROOT}`);
  if (!process.env.CODYX_ACCESS_TOKEN) console.log(`Generated backend token (save in app Settings): ${ACCESS_TOKEN}`);
});
