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

function run(command, args, cwd, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { cwd, timeout, maxBuffer: 10 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim() || error.message));
      resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

app.get('/health', (_req, res) => res.json({ ok: true, workspace: WORKSPACE_ROOT }));

app.post('/api/git/clone', async (req, res) => {
  try {
    const { name, url, branch } = req.body;
    if (!name || !/^https:\/\/github\.com\/[^/]+\/[^/]+(?:\.git)?$/i.test(url)) {
      throw new Error('A GitHub HTTPS repository URL is required');
    }
    const dir = repoDir(name);
    const args = ['clone'];
    if (branch) args.push('--branch', branch);
    args.push(url, dir);
    if (fs.existsSync(path.join(dir, '.git'))) {
      await run('git', ['-C', dir, 'fetch', '--all', '--prune'], dir);
      if (branch) await run('git', ['-C', dir, 'checkout', branch], dir);
    } else {
      fs.rmSync(dir, { recursive: true, force: true });
      await run('git', args, WORKSPACE_ROOT);
    }
    res.json({ ok: true, name: safeRepoName(name) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/git/action', async (req, res) => {
  try {
    const { repo, action, args = [], message } = req.body;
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

    const result = await run('git', ['-C', dir, ...gitArgs], dir);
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

  const child = spawn('/bin/bash', ['-lc', command], { cwd: repo, env: process.env });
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
  const room = new URL(request.url, 'http://localhost').searchParams.get('room') || 'default';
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
});
