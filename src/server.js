'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const config = require('./config');
const sources = require('./sources');
const { manager } = require('./player');

const MAX_UPLOAD_BYTES = 300 * 1024 * 1024; // 300 MB por arquivo

function tokenOk(candidate) {
  const a = Buffer.from(String(candidate || ''));
  const b = Buffer.from(config.panelToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Evita sobrescrever um arquivo existente: "musica.mp3" -> "musica (2).mp3". */
function uniqueName(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  let candidate = name;
  let n = 2;
  while (fs.existsSync(path.join(dir, candidate))) candidate = `${base} (${n++})${ext}`;
  return candidate;
}

function startPanel() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1e6 });

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // A página em si é estática; o que é protegido é a API e o WebSocket.
  app.use(express.static(path.join(config.root, 'public')));

  const requireToken = (req, res, next) => {
    const header = req.get('authorization') || '';
    const given = header.startsWith('Bearer ') ? header.slice(7) : req.query.token;
    if (!tokenOk(given)) return res.status(401).json({ error: 'Não autorizado. Abra o painel pelo link do bot.' });
    next();
  };

  app.get('/api/files', requireToken, (_req, res) => {
    res.json({ files: sources.listLocalFiles() });
  });

  // Upload de música do PC: o corpo da requisição é o próprio arquivo (sem multipart).
  app.post('/api/upload', requireToken, (req, res) => {
    let name = path.basename(String(req.query.name || '').replace(/[\\/]+/g, '/'));
    name = name.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim();
    if (!name || !sources.isAudioFile(name)) {
      return res.status(400).json({ error: 'Formato não suportado. Use mp3, wav, ogg, flac, m4a, aac, opus ou webm.' });
    }

    const declared = Number(req.get('content-length'));
    if (declared > MAX_UPLOAD_BYTES) return res.status(413).json({ error: 'Arquivo grande demais (máx. 300 MB).' });

    const finalName = uniqueName(config.musicDir, name);
    const tmpPath = path.join(config.musicDir, `.${crypto.randomBytes(6).toString('hex')}.part`);
    const out = fs.createWriteStream(tmpPath);
    let received = 0;
    let failed = false;

    const fail = (status, message) => {
      if (failed) return;
      failed = true;
      out.destroy();
      fs.rm(tmpPath, { force: true }, () => {});
      if (!res.headersSent) res.status(status).json({ error: message });
    };

    req.on('data', chunk => {
      received += chunk.length;
      if (received > MAX_UPLOAD_BYTES) {
        fail(413, 'Arquivo grande demais (máx. 300 MB).');
        req.destroy();
      }
    });
    req.on('error', () => fail(400, 'Upload interrompido.'));
    req.on('aborted', () => fail(400, 'Upload cancelado.'));
    out.on('error', () => fail(500, 'Não consegui salvar o arquivo.'));
    out.on('finish', () => {
      if (failed) return;
      fs.rename(tmpPath, path.join(config.musicDir, finalName), err => {
        if (err) return fail(500, 'Não consegui salvar o arquivo.');
        io.emit('files', sources.listLocalFiles());
        res.json({ ok: true, name: finalName });
      });
    });
    req.pipe(out);
  });

  // ------------------------------------------------------------ WebSocket

  io.use((socket, next) => {
    if (tokenOk(socket.handshake.auth && socket.handshake.auth.token)) return next();
    next(new Error('unauthorized'));
  });

  const snapshot = () => {
    const player = manager.active;
    return player ? player.state : { connected: false, queue: [], current: null, volume: config.defaultVolume, loop: 'off' };
  };

  const broadcast = () => io.emit('state', snapshot());
  manager.on('update', broadcast);
  manager.on('notice', message => io.emit('notice', message));
  setInterval(() => {
    if (io.engine.clientsCount > 0 && manager.active) broadcast(); // ressincroniza o tempo
  }, 5000).unref();

  const handlers = {
    pause: p => p.togglePause(),
    skip: p => p.skip(),
    stop: p => p.stop(),
    leave: p => p.destroy(),
    volume: (p, d) => p.setVolume(d.value),
    loop: (p, d) => p.setLoop(d.mode),
    shuffle: p => p.shuffle(),
    clear: p => p.clearQueue(),
    remove: (p, d) => p.remove(d.index),
    playIndex: (p, d) => p.playIndex(d.index),
    add: async (p, d) => {
      const tracks = await p.add(String(d.query || ''), 'Painel');
      return tracks.length === 1 ? `Adicionada: ${tracks[0].title}` : `${tracks.length} músicas adicionadas`;
    },
    addLocal: async (p, d) => {
      const track = await p.addLocal(String(d.name || ''), 'Painel');
      return `Adicionada: ${track.title}`;
    },
  };

  io.on('connection', socket => {
    socket.emit('state', snapshot());
    socket.emit('files', sources.listLocalFiles());

    socket.on('cmd', async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const data = payload && typeof payload === 'object' ? payload : {};
        const handler = handlers[data.type];
        if (!handler) throw new Error('Comando desconhecido.');
        const player = manager.active;
        if (!player) throw new Error('O bot não está em nenhuma call. Use /entrar no Discord.');
        const message = await handler(player, data);
        reply({ ok: true, message: message || null });
      } catch (err) {
        reply({ ok: false, error: err.message || 'Erro desconhecido.' });
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.panelPort, config.panelHost, () => resolve(server));
  });
}

module.exports = { startPanel };
