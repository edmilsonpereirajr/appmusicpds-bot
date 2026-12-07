'use strict';

require('dotenv').config({ quiet: true });
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const config = {
  root,

  // Discord
  discordToken: process.env.DISCORD_TOKEN || '',
  clientId: process.env.CLIENT_ID || '',
  guildId: process.env.GUILD_ID || '',
  allowedUserIds: (process.env.ALLOWED_USER_IDS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),

  // Painel
  panelPort: num(process.env.PANEL_PORT, 3000),
  panelHost: process.env.PANEL_HOST || '127.0.0.1',
  panelToken: process.env.PANEL_TOKEN || crypto.randomBytes(16).toString('hex'),
  panelPublicUrl: (process.env.PANEL_PUBLIC_URL || '').replace(/\/+$/, ''),
  autoOpenPanel: String(process.env.AUTO_OPEN_PANEL ?? 'true').toLowerCase() !== 'false',

  // Áudio
  musicDir: path.resolve(root, process.env.MUSIC_DIR || 'musicas'),
  ytdlpPath: process.env.YTDLP_PATH || 'yt-dlp',
  ytdlpJsRuntime: process.env.YTDLP_JS_RUNTIME ?? 'node',
  ytdlpExtraArgs: (process.env.YTDLP_EXTRA_ARGS || '').split(/\s+/).filter(Boolean),
  defaultVolume: Math.min(100, Math.max(0, num(process.env.DEFAULT_VOLUME, 50))),
};

/** Link completo do painel (com o token). */
config.panelUrl = () =>
  `${config.panelPublicUrl || `http://localhost:${config.panelPort}`}/?token=${config.panelToken}`;

module.exports = config;
