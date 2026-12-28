import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { RoomManager } from './roomManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const app = express();
app.disable('x-powered-by');

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: Date.now(), service: 'rzuty-karne-3d' });
});

// Locate built Vite client dist folder (works both from dist-server/server/ and tsx)
const candidateDistDirs = [
  path.resolve(__dirname, '../../dist'),
  path.resolve(process.cwd(), 'dist'),
];
const distDir = candidateDistDirs.find((d) => fs.existsSync(path.join(d, 'index.html'))) ?? candidateDistDirs[0];

if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js') || filePath.endsWith('index.html') || filePath.endsWith('manifest.webmanifest')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: true,
    methods: ['GET', 'POST'],
  },
  pingInterval: 15_000,
  pingTimeout: 20_000,
  maxHttpBufferSize: 64 * 1024,
});

const rooms = new RoomManager({
  emitRoomUpdate: (roomCode, snapshot) => {
    io.to(roomCode).emit('room:update', snapshot);
  },
  emitRoundResolve: (roomCode, payload) => {
    io.to(roomCode).emit('round:resolve', payload);
  },
  emitRoomError: (socketId, message) => {
    io.to(socketId).emit('room:error', { message });
  },
  emitPlayerLeft: (roomCode, nickname) => {
    io.to(roomCode).emit('room:playerLeft', { nickname });
  },
});

io.on('connection', (socket) => {
  socket.on('room:create', (payload, ack) => {
    try {
      const res = rooms.createRoom(socket.id, payload ?? {});
      socket.join(res.code);
      if (typeof ack === 'function') ack(res);
    } catch {
      if (typeof ack === 'function') ack({ ok: false, error: 'Nie udało się utworzyć pokoju.' });
    }
  });

  socket.on('room:join', (payload, ack) => {
    try {
      const res = rooms.joinRoom(socket.id, payload ?? {});
      if (res.ok) {
        socket.join(res.code);
      }
      if (typeof ack === 'function') ack(res);
    } catch {
      if (typeof ack === 'function') ack({ ok: false, error: 'Nie udało się dołączyć do pokoju.' });
    }
  });

  socket.on('room:leave', () => {
    const info = rooms.getPlayerSocketRoom(socket.id);
    if (info) {
      socket.leave(info.code);
    }
    rooms.leaveRoom(socket.id);
  });

  socket.on('game:shot', (payload) => {
    rooms.submitShot(socket.id, payload);
  });

  socket.on('game:keeper', (payload) => {
    rooms.submitKeeperDive(socket.id, payload);
  });

  socket.on('game:rematch', () => {
    rooms.requestRematch(socket.id);
  });

  socket.on('disconnect', () => {
    rooms.handleDisconnect(socket.id);
  });
});

// SPA fallback for invite links or direct routes
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  const indexPath = path.join(distDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(503).send('Klient nie został jeszcze zbudowany. Uruchom: npm run build');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Rzuty Karne 3D serwer działa na http://${HOST}:${PORT}`);
  console.log(`Serwowanie klienta z: ${distDir}`);
});

const shutdown = () => {
  rooms.dispose();
  io.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref?.();
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
