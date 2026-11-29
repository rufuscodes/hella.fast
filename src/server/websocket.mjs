import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { CONFIG } from './config.mjs';
import { getClientIp, verifyWebSocketOrigin } from './security.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
const WS_KEY_RE = /^[A-Za-z0-9+/]{22}==$/;

function buildFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

export class WSClient extends EventEmitter {
  constructor(socket, req, ip) {
    super();
    this.socket = socket;
    this.req = req;
    this.ip = ip;
    this.closed = false;
    this.lastPong = Date.now();
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentBytes = 0;

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._handleClose());
    socket.on('error', () => this._handleClose());
  }

  sendJson(obj) {
    if (this.closed || this.socket.destroyed) return false;
    // Backpressure guard: prevent memory exhaustion from stalled clients
    if (this.socket.writableLength > 128 * 1024) {
      this.close(1008, 'Slow consumer');
      return false;
    }
    const payload = Buffer.from(JSON.stringify(obj), 'utf8');
    this.socket.write(buildFrame(0x1, payload));
    return true;
  }

  ping() {
    if (this.closed || this.socket.destroyed) return;
    this.socket.write(buildFrame(0x9, Buffer.alloc(0)));
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    this.closed = true;
    try {
      const reasonBuf = Buffer.from(reason.slice(0, 100), 'utf8');
      const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      if (!this.socket.destroyed) {
        this.socket.write(buildFrame(0x8, payload));
        this.socket.end();
      }
    } catch {
      // Ignore write-after-end
    }
    this.emit('close');
  }

  _handleClose() {
    if (this.closed) return;
    this.closed = true;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this.emit('close');
  }

  _onData(chunk) {
    if (this.closed) return;
    if (this._buffer.length + chunk.length > CONFIG.MAX_WS_FRAME_BYTES * 2) {
      this.close(1009, 'Frame too large');
      return;
    }
    this._buffer = this._buffer.length === 0 ? chunk : Buffer.concat([this._buffer, chunk]);

    while (this._buffer.length >= 2) {
      const b0 = this._buffer[0];
      const b1 = this._buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;

      if (rsv !== 0) {
        this.close(1002, 'Unsupported RSV');
        return;
      }
      // RFC 6455: all client frames MUST be masked
      if (!masked) {
        this.close(1002, 'Unmasked client frame');
        return;
      }

      let offset = 2;
      if (payloadLen === 126) {
        if (this._buffer.length < 4) return;
        payloadLen = this._buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buffer.length < 10) return;
        const bigLen = this._buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(CONFIG.MAX_WS_FRAME_BYTES)) {
          this.close(1009, 'Payload too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > CONFIG.MAX_WS_FRAME_BYTES) {
        this.close(1009, 'Payload too large');
        return;
      }

      const frameTotal = offset + 4 + payloadLen;
      if (this._buffer.length < frameTotal) return;

      const maskKey = this._buffer.subarray(offset, offset + 4);
      const maskedPayload = this._buffer.subarray(offset + 4, frameTotal);
      const payload = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = maskedPayload[i] ^ maskKey[i & 3];
      }

      this._buffer = this._buffer.subarray(frameTotal);

      // Handle control frames (RFC 6455: MUST NOT be fragmented and MUST be <= 125 bytes)
      if (opcode >= 0x8) {
        if (!fin || payloadLen > 125) {
          this.close(1002, 'Invalid control frame');
          return;
        }
        if (opcode === 0x8) {
          this.close(1000, 'Normal');
          return;
        }
        if (opcode === 0x9) {
          if (!this.socket.destroyed) {
            this.socket.write(buildFrame(0xA, payload));
          }
          continue;
        }
        if (opcode === 0xA) {
          this.lastPong = Date.now();
          continue;
        }
        this.close(1002, 'Unknown control opcode');
        return;
      }

      // Data frames (strict fragmentation state machine: 0x1 starts, 0x0 continues)
      if (opcode === 0x1 || opcode === 0x0) {
        const inFragment = this._fragments.length > 0;
        if (opcode === 0x0 && !inFragment) {
          this.close(1002, 'Unexpected continuation frame');
          return;
        }
        if (opcode === 0x1 && inFragment) {
          this.close(1002, 'Interleaved data frame');
          return;
        }

        this._fragmentBytes += payload.length;
        if (this._fragmentBytes > CONFIG.MAX_WS_FRAME_BYTES) {
          this.close(1009, 'Message too large');
          return;
        }
        this._fragments.push(payload);
        if (fin) {
          const full = this._fragments.length === 1
            ? this._fragments[0]
            : Buffer.concat(this._fragments);
          this._fragments = [];
          this._fragmentBytes = 0;
          let decoded;
          try {
            decoded = UTF8_DECODER.decode(full);
          } catch {
            this.close(1007, 'Invalid UTF-8');
            return;
          }
          this.emit('message', decoded);
        }
      } else {
        this.close(1003, 'Unsupported opcode');
        return;
      }
    }
  }
}

export class WSServer extends EventEmitter {
  constructor() {
    super();
    this.clients = new Set();
    this.ipCounts = new Map();

    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      for (const client of this.clients) {
        if (now - client.lastPong > 65_000) {
          client.close(1001, 'Heartbeat timeout');
        } else {
          client.ping();
        }
      }
    }, 25_000);
    if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();
  }

  handleUpgrade(req, socket, head) {
    const ip = getClientIp(req);
    const upgradeHeader = (req.headers.upgrade || '').toLowerCase();
    const key = req.headers['sec-websocket-key'];
    const version = req.headers['sec-websocket-version'];

    if (upgradeHeader !== 'websocket' || typeof key !== 'string' || !WS_KEY_RE.test(key) || version !== '13') {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!verifyWebSocketOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (this.clients.size >= CONFIG.MAX_TOTAL_WS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const currentForIp = this.ipCounts.get(ip) || 0;
    if (currentForIp >= CONFIG.MAX_WS_PER_IP) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const client = new WSClient(socket, req, ip);
    this.clients.add(client);
    this.ipCounts.set(ip, currentForIp + 1);

    client.on('close', () => {
      this.clients.delete(client);
      const count = (this.ipCounts.get(ip) || 1) - 1;
      if (count <= 0) this.ipCounts.delete(ip);
      else this.ipCounts.set(ip, count);
    });

    this.emit('connection', client, req);

    if (head && head.length > 0) {
      client._onData(head);
    }
  }

  closeAll() {
    clearInterval(this.heartbeatTimer);
    for (const client of this.clients) {
      client.close(1001, 'Server shutting down');
    }
    this.clients.clear();
    this.ipCounts.clear();
  }
}
