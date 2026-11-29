import http from 'node:http';
import { CONFIG } from './config.mjs';
import { createDatabase } from './db.mjs';
import { SlidingWindowLimiter, safeParseRequestUrl } from './security.mjs';
import { WSServer } from './websocket.mjs';
import { RoomManager } from './rooms.mjs';
import { createRequestHandler, getRequestUser } from './routes.mjs';
import { createUploadStore } from './uploads.mjs';
import { GoogleOAuthManager } from './oauth.mjs';

export function createApp({ dbPath = CONFIG.DB_PATH, uploadsDir = CONFIG.UPLOADS_DIR } = {}) {
  const db = createDatabase(dbPath);
  const rateLimiter = new SlidingWindowLimiter();
  const wsServer = new WSServer();
  const roomManager = new RoomManager(db, rateLimiter);
  const uploadStore = createUploadStore(uploadsDir);
  const oauthManager = new GoogleOAuthManager();

  const handler = createRequestHandler({ db, roomManager, rateLimiter, uploadStore, oauthManager });
  const server = http.createServer(handler);

  // Harden Node HTTP server timeouts against Slowloris attacks
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 30_000;

  wsServer.on('connection', (client, req) => {
    const { user } = getRequestUser(req, db);
    roomManager.attachClient(client, user);
  });

  server.on('upgrade', (req, socket, head) => {
    const url = safeParseRequestUrl(req);
    if (!url) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wsServer.handleUpgrade(req, socket, head);
  });

  const sessionPruneTimer = setInterval(() => {
    try {
      db.pruneExpiredSessions();
    } catch {
      // Ignore during shutdown
    }
  }, 60 * 60_000);
  if (sessionPruneTimer.unref) sessionPruneTimer.unref();

  async function close() {
    clearInterval(sessionPruneTimer);
    wsServer.closeAll();
    roomManager.destroy();
    rateLimiter.destroy();
    oauthManager.destroy();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }

  return { server, db, wsServer, roomManager, rateLimiter, uploadStore, oauthManager, close };
}

// Direct CLI entrypoint
const isMain = process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url;
if (isMain) {
  const app = createApp();
  app.server.listen(CONFIG.PORT, CONFIG.HOST, () => {
    console.log(
      `[hella.fast] Bay Area Typing & Texting Arena live at http://${CONFIG.HOST}:${CONFIG.PORT} (rufus.codes)`
    );
  });

  const shutdown = async () => {
    console.log('\n[hella.fast] Shutting down cleanly...');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
