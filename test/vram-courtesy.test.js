import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { createBrain } from '../server/brain.js';
import { loadConfig } from '../server/config.js';
import { DEFAULT_VRAM_LEASE, acquireVramLease, withVramLease } from '../server/vram-courtesy.js';

function startMockBroker(handler) {
  const events = [];
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        events.push(msg);
        handler(socket, msg, events);
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        port,
        events,
        close: () => new Promise((done) => {
          for (const s of sockets) s.destroy();
          server.close(() => done());
        }),
      });
    });
  });
}

function getUnusedPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function sendLine(socket, obj) {
  socket.write(`${JSON.stringify(obj)}\n`);
}

function waitForEvent(predicate, timeoutMs = 1500) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const val = predicate();
      if (val) {
        resolve(val);
        return;
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error('timed out waiting for broker event'));
        return;
      }
      setTimeout(check, 10);
    };
    check();
  });
}

test('config defaults include opt-in disabled vramLease block', () => {
  const cfg = loadConfig(['--config', 'none.json']);
  assert.deepEqual(cfg.vramLease, {
    enabled: false,
    host: '127.0.0.1',
    port: 7781,
    vramMb: 9000,
    priority: 5,
    preemptible: false,
    optional: true,
  });
  assert.equal(DEFAULT_VRAM_LEASE.enabled, false);
  assert.equal(DEFAULT_VRAM_LEASE.port, 7781);
});

test('disabled vramLease is a zero-network no-op passing null lease', async () => {
  let connections = 0;
  const server = net.createServer((s) => {
    connections++;
    s.destroy();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    for (const cfg of [null, undefined, { enabled: false, host: '127.0.0.1', port }, { host: '127.0.0.1', port }]) {
      const seen = await withVramLease(cfg, {}, async (lease) => {
        assert.equal(lease, null);
        return 'ok';
      });
      assert.equal(seen, 'ok');
    }
    const shortForm = await withVramLease(null, (lease) => {
      assert.equal(lease, null);
      return 42;
    });
    assert.equal(shortForm, 42);
    assert.equal(connections, 0);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('acquires and releases lease over loopback newline-JSON protocol with queued state', async () => {
  let queuedSent = false;
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') {
      if (!queuedSent) {
        queuedSent = true;
        sendLine(socket, { event: 'queued', position: 1 });
        setTimeout(() => {
          sendLine(socket, { event: 'granted', lease_id: 'abc123', total_mb: 16384 });
        }, 20);
      }
    } else if (msg.op === 'release') {
      socket.end();
    }
  });
  try {
    const queuedEvents = [];
    const result = await withVramLease(
      { enabled: true, host: '127.0.0.1', port: broker.port },
      {
        name: 'lype:test',
        onQueued: (m) => queuedEvents.push(m),
      },
      async (lease) => {
        assert.ok(lease);
        assert.equal(lease.id, 'abc123');
        assert.equal(lease.totalMb, 16384);
        assert.equal(lease.revokeRequested, false);
        return 'done';
      },
    );
    assert.equal(result, 'done');
    assert.deepEqual(queuedEvents, [{ event: 'queued', position: 1 }]);
    assert.deepEqual(broker.events, [
      { op: 'acquire', name: 'lype:test', vram_mb: 9000, priority: 5, preemptible: false },
      { op: 'release' },
    ]);
  } finally {
    await broker.close();
  }
});

test('forwards custom priority, preemptible, and vramMb fields', async () => {
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') sendLine(socket, { event: 'granted', lease_id: 'p9', total_mb: 24576 });
    if (msg.op === 'release') socket.end();
  });
  try {
    await withVramLease(
      { enabled: true, host: '127.0.0.1', port: broker.port, vramMb: 12000, priority: 3, preemptible: true },
      { name: 'override-job', priority: 9, preemptible: false, vramMb: 14000 },
      async (lease) => {
        assert.equal(lease.id, 'p9');
      },
    );
    assert.deepEqual(broker.events[0], {
      op: 'acquire',
      name: 'override-job',
      vram_mb: 14000,
      priority: 9,
      preemptible: false,
    });
    assert.deepEqual(broker.events[1], { op: 'release' });
  } finally {
    await broker.close();
  }
});

test('guarantees lease release when callback throws', async () => {
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') sendLine(socket, { event: 'granted', lease_id: 'err1', total_mb: 16384 });
    if (msg.op === 'release') socket.end();
  });
  try {
    await assert.rejects(
      () => withVramLease(
        { enabled: true, host: '127.0.0.1', port: broker.port },
        { name: 'boom' },
        async () => {
          throw new Error('boom inside fn');
        },
      ),
      /boom inside fn/,
    );
    assert.deepEqual(broker.events.map((e) => e.op), ['acquire', 'release']);
  } finally {
    await broker.close();
  }
});

test('abrupt socket close releases lease on broker side without explicit release message', async () => {
  let held = false;
  let closed = false;
  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.op === 'acquire') {
          held = true;
          sendLine(socket, { event: 'granted', lease_id: 'crash1', total_mb: 16384 });
        }
      }
    });
    socket.on('close', () => {
      held = false;
      closed = true;
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const lease = await acquireVramLease({ enabled: true, host: '127.0.0.1', port }, { name: 'crash-sim' });
    assert.equal(held, true);
    lease._destroy();
    await waitForEvent(() => closed);
    assert.equal(held, false);
    assert.equal(closed, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('ECONNREFUSED falls back transparently when optional is true (default)', async () => {
  const deadPort = await getUnusedPort();
  const value = await withVramLease(
    { enabled: true, host: '127.0.0.1', port: deadPort, optional: true },
    { name: 'opt-fallback' },
    async (lease) => {
      assert.equal(lease, null);
      return 'continued';
    },
  );
  assert.equal(value, 'continued');
});

test('ECONNREFUSED rejects fail-closed when optional is false', async () => {
  const deadPort = await getUnusedPort();
  let called = false;
  await assert.rejects(
    () => withVramLease(
      { enabled: true, host: '127.0.0.1', port: deadPort, optional: false },
      { name: 'strict' },
      async () => {
        called = true;
      },
    ),
    (err) => err && (err.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(err.message)),
  );
  assert.equal(called, false);
});

test('broker error event rejects even when optional is true', async () => {
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') {
      sendLine(socket, { event: 'error', message: 'request of 99999 MiB exceeds the 16384 MiB budget' });
      socket.end();
    }
  });
  try {
    await assert.rejects(
      () => withVramLease(
        { enabled: true, host: '127.0.0.1', port: broker.port, vramMb: 99999, optional: true },
        { name: 'too-big' },
        async () => 'should not run',
      ),
      /exceeds the 16384 MiB budget/,
    );
  } finally {
    await broker.close();
  }
});

test('acquire timeout falls back when optional is true and rejects when optional is false', async () => {
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') {
      sendLine(socket, { event: 'queued', position: 2 });
    }
  });
  try {
    const out = await withVramLease(
      { enabled: true, host: '127.0.0.1', port: broker.port, optional: true, timeoutMs: 60 },
      { name: 'slow-opt' },
      async (lease) => {
        assert.equal(lease, null);
        return 'fallback';
      },
    );
    assert.equal(out, 'fallback');

    await assert.rejects(
      () => withVramLease(
        { enabled: true, host: '127.0.0.1', port: broker.port, optional: false, timeoutMs: 60 },
        { name: 'slow-strict' },
        async () => 'nope',
      ),
      /timed out/i,
    );
  } finally {
    await broker.close();
  }
});

test('handles revoke event even when coalesced in same TCP chunk as granted', async () => {
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') {
      socket.write(
        `${JSON.stringify({ event: 'granted', lease_id: 'rev1', total_mb: 16384 })}\n`
        + `${JSON.stringify({ event: 'revoke', reason: 'preempted', lease_id: 'rev1' })}\n`,
      );
    }
    if (msg.op === 'release') socket.end();
  });
  try {
    let sawRevoke = null;
    await withVramLease(
      { enabled: true, host: '127.0.0.1', port: broker.port, preemptible: true },
      { onRevoke: (m) => { sawRevoke = m; } },
      async (lease) => {
        assert.equal(lease.id, 'rev1');
        assert.equal(lease.revokeRequested, true);
        assert.equal(lease.revokeReason, 'preempted');
        let lateSaw = null;
        lease.onRevoke((m) => { lateSaw = m; });
        assert.equal(lateSaw?.reason, 'preempted');
      },
    );
    assert.equal(sawRevoke?.event, 'revoke');
    assert.equal(sawRevoke?.lease_id, 'rev1');
  } finally {
    await broker.close();
  }
});

test('createBrain acquires a single vramlease around OpenAI complete including logprobs retry', async () => {
  let llmCalls = 0;
  const llmServer = http.createServer((req, res) => {
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      llmCalls++;
      if (llmCalls === 1) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'logprobs unsupported' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'hello' }, finish_reason: 'stop' }] })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => llmServer.listen(0, '127.0.0.1', r));
  const llmPort = llmServer.address().port;

  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') sendLine(socket, { event: 'granted', lease_id: 'brain1', total_mb: 16384 });
    if (msg.op === 'release') socket.end();
  });

  try {
    const brainCfg = {
      backend: 'openai',
      baseUrl: `http://127.0.0.1:${llmPort}/v1`,
      model: 'local-test',
      logprobs: true,
      timeoutSeconds: 10,
      temperature: 0.5,
      noThinking: false,
    };

    // Disabled: zero broker events.
    const disabledBrain = createBrain(brainCfg, { enabled: false, host: '127.0.0.1', port: broker.port });
    const out1 = await disabledBrain.complete({ system: 's', user: 'u', probe: true });
    assert.equal(out1.text, 'hello');
    assert.equal(broker.events.length, 0);

    // Enabled: wraps the full complete() call (reset llmCalls to trigger 400 retry inside one lease).
    llmCalls = 0;
    const enabledBrain = createBrain(brainCfg, {
      enabled: true,
      host: '127.0.0.1',
      port: broker.port,
      vramMb: 9000,
      priority: 5,
      preemptible: false,
      optional: true,
    });
    const out2 = await enabledBrain.complete({ system: 's', user: 'u', probe: true });
    assert.equal(out2.text, 'hello');
    assert.equal(llmCalls, 2);
    assert.deepEqual(broker.events, [
      { op: 'acquire', name: 'lype:local-test', vram_mb: 9000, priority: 5, preemptible: false },
      { op: 'release' },
    ]);
  } finally {
    await broker.close();
    await new Promise((r) => llmServer.close(r));
  }
});

test('ignores revoke events with missing or mismatched lease_id', async () => {
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') {
      sendLine(socket, { event: 'granted', lease_id: 'mine-1', total_mb: 16384 });
      sendLine(socket, { event: 'revoke', reason: 'wrong-id', lease_id: 'other-2' });
      sendLine(socket, { event: 'revoke', reason: 'missing-id' });
      setTimeout(() => {
        sendLine(socket, { event: 'revoke', reason: 'real', lease_id: 'mine-1' });
      }, 25);
    }
    if (msg.op === 'release') socket.end();
  });
  try {
    const seen = [];
    const lease = await acquireVramLease({ enabled: true, host: '127.0.0.1', port: broker.port }, {
      onRevoke: (m) => seen.push(m),
    });
    await waitForEvent(() => seen.length > 0);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].lease_id, 'mine-1');
    assert.equal(seen[0].reason, 'real');
    assert.equal(lease.revokeRequested, true);
    assert.equal(lease.revokeReason, 'real');
    await lease.release();
  } finally {
    await broker.close();
  }
});

test('fires disconnect revoke on unexpected broker close after grant, but not on intentional release', async () => {
  let dropSocket = null;
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') {
      dropSocket = socket;
      sendLine(socket, { event: 'granted', lease_id: 'disc-1', total_mb: 16384 });
    }
    if (msg.op === 'release') socket.end();
  });
  try {
    const lease1 = await acquireVramLease({ enabled: true, host: '127.0.0.1', port: broker.port });
    let revoked1 = null;
    lease1.onRevoke((m) => { revoked1 = m; });
    dropSocket.destroy();
    await waitForEvent(() => lease1.revokeRequested);
    assert.equal(lease1.revokeReason, 'disconnected');
    assert.deepEqual(revoked1, { event: 'revoke', reason: 'disconnected', lease_id: 'disc-1' });

    const lease2 = await acquireVramLease({ enabled: true, host: '127.0.0.1', port: broker.port });
    let revoked2 = null;
    lease2.onRevoke((m) => { revoked2 = m; });
    await lease2.release();
    assert.equal(lease2.revokeRequested, false);
    assert.equal(revoked2, null);
  } finally {
    await broker.close();
  }
});

test('caps incoming broker buffer length at 64 KiB before and after grant', async () => {
  let mode = 'no-nl';
  let activeSocket = null;
  const server = net.createServer((socket) => {
    activeSocket = socket;
    socket.on('data', () => {
      if (mode === 'no-nl') {
        socket.write('x'.repeat(65 * 1024));
      } else if (mode === 'big-line') {
        sendLine(socket, { event: 'granted', lease_id: 'a'.repeat(65 * 1024) });
      } else if (mode === 'post-grant') {
        sendLine(socket, { event: 'granted', lease_id: 'flood-1', total_mb: 16384 });
        setTimeout(() => socket.write('y'.repeat(65 * 1024)), 20);
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    await assert.rejects(
      () => acquireVramLease({ enabled: true, host: '127.0.0.1', port }),
      /maximum length/i,
    );
    mode = 'big-line';
    await assert.rejects(
      () => acquireVramLease({ enabled: true, host: '127.0.0.1', port }),
      /maximum length/i,
    );
    mode = 'post-grant';
    const lease = await acquireVramLease({ enabled: true, host: '127.0.0.1', port });
    await waitForEvent(() => lease.revokeRequested);
    assert.equal(lease.revokeReason, 'disconnected');
    activeSocket?.destroy();
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('validates finite positive integer port and vramMb without escaping optional fallback', async () => {
  const badConfigs = [
    { enabled: true, port: NaN },
    { enabled: true, port: 'not-a-port' },
    { enabled: true, port: 0 },
    { enabled: true, port: -1 },
    { enabled: true, port: 65536 },
    { enabled: true, port: 7781.5 },
    { enabled: true, port: 7781, vramMb: NaN },
    { enabled: true, port: 7781, vramMb: Infinity },
    { enabled: true, port: 7781, vramMb: 0 },
    { enabled: true, port: 7781, vramMb: -500 },
    { enabled: true, port: 7781, vramMb: 12.5 },
  ];
  for (const cfg of badConfigs) {
    // optional: true falls back cleanly to null lease.
    const out = await withVramLease({ ...cfg, optional: true }, async (lease) => {
      assert.equal(lease, null);
      return 'fallback';
    });
    assert.equal(out, 'fallback', `expected fallback for ${JSON.stringify(cfg)}`);

    // optional: false rejects cleanly with INVALID_CONFIG RangeError.
    await assert.rejects(
      () => withVramLease({ ...cfg, optional: false }, async () => 'nope'),
      (err) => err instanceof RangeError && err.vramLeaseCode === 'INVALID_CONFIG',
      `expected RangeError INVALID_CONFIG for ${JSON.stringify(cfg)}`,
    );

    // Direct acquireVramLease rejects asynchronously (no sync throw).
    await assert.rejects(
      acquireVramLease(cfg),
      (err) => err instanceof RangeError && err.vramLeaseCode === 'INVALID_CONFIG',
      `expected async RangeError for ${JSON.stringify(cfg)}`,
    );
  }
});

test('top-level await withVramLease settles release cleanly with exit code 0', async () => {
  const brokerErrors = [];
  const broker = await startMockBroker((socket, msg) => {
    if (msg.op === 'acquire') {
      socket.on('error', (err) => brokerErrors.push(err));
      socket.write(`${JSON.stringify({ event: 'granted', lease_id: 'L-tla', total_mb: 16384 })}\n`);
    } else if (msg.op === 'release') {
      setTimeout(() => {
        if (!socket.destroyed) socket.end();
      }, 30).unref?.();
    }
  });
  try {
    const script = `
      import { withVramLease } from './server/vram-courtesy.js';
      const out = await withVramLease(
        { enabled: true, host: '127.0.0.1', port: ${broker.port}, vramMb: 4096, optional: false },
        async (lease) => ({ id: lease.id, vramMb: lease.vramMb, totalMb: lease.totalMb }),
      );
      console.log(JSON.stringify(out));
    `;
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
        cwd: process.cwd(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', reject);
      child.on('close', (code) => resolve({ status: code, stdout, stderr }));
    });
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}; stderr=${result.stderr}`);
    assert.doesNotMatch(result.stderr, /unsettled top-level await/i);
    assert.deepEqual(JSON.parse(result.stdout.trim()), { id: 'L-tla', vramMb: 4096, totalMb: 16384 });
    assert.deepEqual(brokerErrors, [], 'expected graceful TCP FIN without ECONNRESET on broker');
    assert.deepEqual(broker.events.map((e) => e.op), ['acquire', 'release']);
  } finally {
    await broker.close();
  }
});
