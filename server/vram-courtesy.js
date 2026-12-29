// Opt-in cooperative client for the local vramlease TCP broker (newline-JSON protocol).
// Holding the TCP socket open holds the VRAM lease; closing it (or exiting/crashing) releases immediately.
import net from 'node:net';

export const DEFAULT_VRAM_LEASE = Object.freeze({
  enabled: false,
  host: '127.0.0.1',
  port: 7781,
  vramMb: 9000,
  priority: 5,
  preemptible: false,
  optional: true,
  connectTimeoutMs: 2000,
});

const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNRESET',
  'EPIPE',
  'EACCES',
]);

const UNREACHABLE_LEASE_CODES = new Set([
  'CONNECT_TIMEOUT',
  'ACQUIRE_TIMEOUT',
  'BROKER_CLOSED',
]);

function encodeMsg(obj) {
  return `${JSON.stringify(obj)}\n`;
}

function makeLeaseError(message, leaseCode, cause) {
  const err = new Error(message);
  if (leaseCode) err.vramLeaseCode = leaseCode;
  if (cause) err.cause = cause;
  return err;
}

const MAX_BUFFER_BYTES = 64 * 1024;

function isUnreachableError(err) {
  if (!err) return false;
  if (UNREACHABLE_LEASE_CODES.has(err.vramLeaseCode)) return true;
  if (UNREACHABLE_CODES.has(err.code)) return true;
  return false;
}

function parsePort(value) {
  const numeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  const port = numeric ? Number(value) : NaN;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    const err = new RangeError(`vramlease: invalid port ${JSON.stringify(value)} (expected integer 1-65535)`);
    err.vramLeaseCode = 'INVALID_CONFIG';
    throw err;
  }
  return port;
}

function parseVramMb(value) {
  const numeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  const vramMb = numeric ? Number(value) : NaN;
  if (!Number.isSafeInteger(vramMb) || vramMb <= 0) {
    const err = new RangeError(`vramlease: invalid vramMb ${JSON.stringify(value)} (expected positive integer)`);
    err.vramLeaseCode = 'INVALID_CONFIG';
    throw err;
  }
  return vramMb;
}

function resolveOptions(cfg, opts = {}) {
  const base = cfg && typeof cfg === 'object' ? cfg : {};
  const over = opts && typeof opts === 'object' ? opts : {};
  return {
    host: String(over.host ?? base.host ?? DEFAULT_VRAM_LEASE.host),
    port: parsePort(over.port ?? base.port ?? DEFAULT_VRAM_LEASE.port),
    name: String(over.name ?? base.name ?? `lype:${process.pid}`),
    vramMb: parseVramMb(over.vramMb ?? over.vram_mb ?? base.vramMb ?? base.vram_mb ?? DEFAULT_VRAM_LEASE.vramMb),
    priority: Math.trunc(Number(over.priority ?? base.priority ?? DEFAULT_VRAM_LEASE.priority)),
    preemptible: Boolean(over.preemptible ?? base.preemptible ?? DEFAULT_VRAM_LEASE.preemptible),
    optional: (over.optional ?? base.optional ?? DEFAULT_VRAM_LEASE.optional) !== false,
    connectTimeoutMs: Math.max(0, Number(over.connectTimeoutMs ?? base.connectTimeoutMs ?? DEFAULT_VRAM_LEASE.connectTimeoutMs)),
    timeoutMs: Math.max(0, Number(over.timeoutMs ?? base.timeoutMs ?? 0)),
    onQueued: typeof over.onQueued === 'function' ? over.onQueued : null,
    onRevoke: typeof over.onRevoke === 'function' ? over.onRevoke : null,
  };
}

/**
 * Connect to a vramlease broker and acquire a cooperative VRAM lease.
 * Returns a lease handle with `{ id, totalMb, revokeRequested, onRevoke(fn), release() }`.
 */
export function acquireVramLease(cfg, opts = {}) {
  return new Promise((resolve, reject) => {
    let o;
    try {
      o = resolveOptions(cfg, opts);
    } catch (err) {
      reject(err);
      return;
    }

    let settled = false;
    let released = false;
    let buffer = '';
    let lease = null;
    let connectTimer = null;
    let acquireTimer = null;
    const revokeListeners = [];
    if (o.onRevoke) revokeListeners.push(o.onRevoke);

    const clearTimers = () => {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      if (acquireTimer) {
        clearTimeout(acquireTimer);
        acquireTimer = null;
      }
    };

    const triggerRevoke = (msg) => {
      if (!lease || lease.revokeRequested) return;
      lease.revokeRequested = true;
      lease.revokeReason = msg.reason ?? 'preempted';
      for (const fn of revokeListeners.splice(0)) {
        try {
          fn(msg);
        } catch {
          // Listener errors must never disrupt lease teardown.
        }
      }
    };

    const notifyDisconnect = () => {
      if (settled && lease && !released && !lease.revokeRequested) {
        triggerRevoke({ event: 'revoke', reason: 'disconnected', lease_id: lease.id });
      }
    };

    const socket = net.createConnection({ host: o.host, port: o.port });
    socket.setNoDelay(true);
    socket.setEncoding('utf8');

    const fail = (err) => {
      clearTimers();
      if (!settled) {
        settled = true;
        if (!socket.destroyed) socket.destroy();
        reject(err);
      }
    };

    let releasePromise = null;
    const release = () => {
      if (releasePromise) return releasePromise;
      released = true;
      clearTimers();
      releasePromise = new Promise((doneResolve) => {
        if (socket.destroyed) {
          doneResolve();
          return;
        }
        let finished = false;
        const done = () => {
          if (finished) return;
          finished = true;
          clearTimeout(guard);
          socket.removeListener('close', done);
          socket.removeListener('error', done);
          doneResolve();
        };
        const guard = setTimeout(() => {
          if (!socket.destroyed) socket.destroy();
          done();
        }, 500);
        socket.once('close', done);
        socket.once('error', done);
        if (socket.writable) {
          try {
            socket.end(encodeMsg({ op: 'release' }), () => {
              if (!socket.destroyed) socket.destroy();
            });
          } catch {
            socket.destroy();
            done();
          }
        } else {
          socket.destroy();
          done();
        }
      });
      return releasePromise;
    };

    if (o.connectTimeoutMs > 0) {
      connectTimer = setTimeout(() => {
        fail(makeLeaseError(`vramlease: connection to ${o.host}:${o.port} timed out after ${o.connectTimeoutMs}ms`, 'CONNECT_TIMEOUT'));
      }, o.connectTimeoutMs);
      connectTimer.unref?.();
    }

    if (o.timeoutMs > 0) {
      acquireTimer = setTimeout(() => {
        fail(makeLeaseError(`vramlease: acquire timed out after ${o.timeoutMs}ms`, 'ACQUIRE_TIMEOUT'));
      }, o.timeoutMs);
      acquireTimer.unref?.();
    }

    socket.once('connect', () => {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      if (settled || socket.destroyed) return;
      try {
        socket.write(encodeMsg({
          op: 'acquire',
          name: o.name,
          vram_mb: o.vramMb,
          priority: o.priority,
          preemptible: o.preemptible,
        }));
      } catch (err) {
        fail(err);
      }
    });

    const handleMessage = (msg) => {
      if (!msg || typeof msg !== 'object') return;
      const event = msg.event;
      if (!settled) {
        if (event === 'granted') {
          clearTimers();
          settled = true;
          lease = {
            id: msg.lease_id ?? null,
            vramMb: o.vramMb,
            totalMb: Number.isFinite(msg.total_mb) ? msg.total_mb : null,
            revokeRequested: false,
            revokeReason: null,
            onRevoke(fn) {
              if (typeof fn !== 'function') return;
              if (lease.revokeRequested) fn({ event: 'revoke', reason: lease.revokeReason, lease_id: lease.id });
              else revokeListeners.push(fn);
            },
            release,
            // Internal socket handle for diagnostics/tests that simulate abrupt process drop.
            _destroy() {
              clearTimers();
              if (!socket.destroyed) socket.destroy();
            },
          };
          resolve(lease);
        } else if (event === 'error') {
          fail(makeLeaseError(`vramlease: ${msg.message || 'error'}`, 'BROKER_ERROR'));
        } else if (event === 'queued') {
          o.onQueued?.(msg);
        }
        return;
      }
      if (event === 'revoke' && lease && !lease.revokeRequested) {
        if (!lease.id || msg.lease_id !== lease.id) return;
        triggerRevoke(msg);
      }
    };

    socket.on('data', (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const raw = buffer.slice(0, nl);
        if (Buffer.byteLength(raw, 'utf8') > MAX_BUFFER_BYTES) {
          const err = makeLeaseError('vramlease: broker line exceeded maximum length', 'PROTOCOL_ERROR');
          if (!settled) fail(err);
          else if (!socket.destroyed) socket.destroy();
          return;
        }
        const line = raw.trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch (err) {
          if (!settled) {
            fail(makeLeaseError(`vramlease: invalid JSON from broker`, 'PROTOCOL_ERROR', err));
            return;
          }
          continue;
        }
        handleMessage(msg);
        if (socket.destroyed) return;
      }
      if (!socket.destroyed && Buffer.byteLength(buffer, 'utf8') > MAX_BUFFER_BYTES) {
        const err = makeLeaseError('vramlease: broker line exceeded maximum length', 'PROTOCOL_ERROR');
        if (!settled) fail(err);
        else socket.destroy();
      }
    });

    socket.on('error', (err) => {
      if (!settled) fail(err);
      else notifyDisconnect();
    });

    socket.on('close', () => {
      clearTimers();
      if (!settled) {
        fail(makeLeaseError('vramlease: broker closed the connection', 'BROKER_CLOSED'));
      } else {
        notifyDisconnect();
      }
    });
  });
}

/**
 * Run `fn(lease)` while holding a cooperative vramlease lease when enabled.
 * - When `!cfg || !cfg.enabled`, executes `fn(null)` immediately with zero network traffic.
 * - When `optional` is true (default), unreachable brokers (`ECONNREFUSED`, timeout, closed) or invalid config fall back to `fn(null)`.
 * - Guarantees release in `finally` (and socket close releases immediately on crash).
 */
export async function withVramLease(cfg, opts, fn) {
  let options = opts;
  let callback = fn;
  if (typeof opts === 'function') {
    callback = opts;
    options = {};
  }
  if (!cfg || cfg.enabled !== true) {
    return callback(null);
  }
  const optional = (options?.optional ?? cfg?.optional ?? DEFAULT_VRAM_LEASE.optional) !== false;
  let lease = null;
  try {
    lease = await acquireVramLease(cfg, options);
  } catch (err) {
    if (optional && (isUnreachableError(err) || err?.vramLeaseCode === 'INVALID_CONFIG')) {
      return callback(null);
    }
    throw err;
  }
  try {
    return await callback(lease);
  } finally {
    await lease.release();
  }
}
