'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { randomUUID } = require('crypto');
const config = require('./config');

let ffmpegPath = 'ffmpeg';
try {
  ffmpegPath = require('ffmpeg-static') || 'ffmpeg';
} catch {
  /* sem ffmpeg-static: usa o ffmpeg que estiver no PATH */
}

const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.opus', '.webm']);
const URL_RE = /^https?:\/\/\S+$/i;
const MAX_PLAYLIST_ITEMS = 100;

fs.mkdirSync(config.musicDir, { recursive: true });

// ---------------------------------------------------------------- utilidades

function isAudioFile(name) {
  return AUDIO_EXT.has(path.extname(String(name)).toLowerCase());
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Descobre a duração (em segundos) lendo a saída do ffmpeg. Retorna null se não der. */
function probeDuration(input) {
  return new Promise(resolve => {
    execFile(
      ffmpegPath,
      ['-hide_banner', '-i', input],
      { timeout: 15000, windowsHide: true },
      (_err, _stdout, stderr) => {
        // O ffmpeg sai com erro (falta o arquivo de saída), mas a duração vem no stderr.
        const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(stderr || ''));
        resolve(m ? Math.round(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) : null);
      },
    );
  });
}

// ------------------------------------------------------------- arquivos do PC

function listLocalFiles() {
  return fs
    .readdirSync(config.musicDir, { withFileTypes: true })
    .filter(d => d.isFile() && isAudioFile(d.name))
    .map(d => ({ name: d.name, size: fs.statSync(path.join(config.musicDir, d.name)).size }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
}

/** Só aceita arquivos que estão direto dentro da pasta de músicas (sem ../ nem subpastas). */
function safeLocalPath(name) {
  const full = path.resolve(config.musicDir, String(name));
  if (path.dirname(full) !== config.musicDir) return null;
  if (!isAudioFile(full) || !fs.existsSync(full)) return null;
  return full;
}

async function localTrack(name, requestedBy) {
  const full = safeLocalPath(name);
  if (!full) throw new Error(`Arquivo não encontrado na pasta de músicas: ${name}`);
  return {
    id: randomUUID(),
    title: path.basename(full, path.extname(full)),
    source: 'local',
    site: 'Meu PC',
    input: full,
    duration: await probeDuration(full),
    thumbnail: null,
    requestedBy,
  };
}

// --------------------------------------------------------------------- yt-dlp

function ytdlpBaseArgs() {
  const args = ['--no-warnings'];
  if (config.ytdlpJsRuntime) args.push('--js-runtimes', config.ytdlpJsRuntime);
  args.push(...config.ytdlpExtraArgs);
  return args;
}

function explainYtdlpError(err, stderr = '') {
  if (err && err.code === 'ENOENT') {
    return 'yt-dlp não encontrado. Baixe o yt-dlp.exe oficial e coloque na pasta do bot (ou ajuste YTDLP_PATH no .env).';
  }
  if (err && err.killed) return 'O yt-dlp demorou demais para responder.';
  const lines = String(stderr)
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : (err && err.message) || 'erro desconhecido';
  return last.replace(/^ERROR:\s*/, '').slice(0, 300);
}

function ytdlpJson(args) {
  return new Promise((resolve, reject) => {
    execFile(
      config.ytdlpPath,
      [...ytdlpBaseArgs(), ...args],
      { maxBuffer: 64 * 1024 * 1024, timeout: 60000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(explainYtdlpError(err, stderr)));
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error('Resposta inesperada do yt-dlp.'));
        }
      },
    );
  });
}

function entryToTrack(e, requestedBy) {
  let url = e.webpage_url || e.url;
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) {
    if (e.id && String(e.ie_key || '').toLowerCase().startsWith('youtube')) {
      url = `https://www.youtube.com/watch?v=${e.id}`;
    } else {
      return null;
    }
  }
  const thumb =
    e.thumbnail ||
    (Array.isArray(e.thumbnails) && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : null);

  return {
    id: randomUUID(),
    title: e.title || url,
    source: 'web',
    site: hostOf(url),
    input: url,
    duration: Number.isFinite(e.duration) ? Math.round(e.duration) : null,
    thumbnail: thumb || null,
    requestedBy,
  };
}

// ------------------------------------------------------------------- resolver

/**
 * Transforma o que o usuário digitou (nome, link do YouTube/SoundCloud/etc.,
 * link direto de áudio) em uma lista de faixas.
 */
async function resolveQuery(query, requestedBy) {
  query = String(query || '').trim();
  if (!query) throw new Error('Digite o nome da música ou cole um link.');

  const isUrl = URL_RE.test(query);

  if (isUrl) {
    const url = new URL(query);
    const host = url.hostname.replace(/^www\./, '');

    if (host.endsWith('spotify.com') || host === 'spotify.link') {
      throw new Error(
        'Links do Spotify ainda não estão ativos nesta versão (é a próxima etapa). Por enquanto use o nome da música ou um link do YouTube.',
      );
    }

    // Link direto para um arquivo de áudio: o ffmpeg lê direto da URL.
    if (isAudioFile(url.pathname)) {
      let title = path.basename(url.pathname);
      try {
        title = decodeURIComponent(title);
      } catch {
        /* mantém o nome cru */
      }
      return [
        {
          id: randomUUID(),
          title,
          source: 'link',
          site: host,
          input: query,
          duration: await probeDuration(query),
          thumbnail: null,
          requestedBy,
        },
      ];
    }
  }

  // Link de playlist pura (tem list= mas não tem v=) → pega a playlist; senão, só o vídeo.
  const isPlaylist = isUrl && /[?&]list=/.test(query) && !/[?&]v=/.test(query);
  const target = isUrl ? query : `ytsearch1:${query}`;

  const data = await ytdlpJson([
    '--dump-single-json',
    '--flat-playlist',
    isPlaylist ? '--yes-playlist' : '--no-playlist',
    target,
  ]);

  const entries = data._type === 'playlist' ? data.entries || [] : [data];
  const tracks = entries
    .filter(Boolean)
    .slice(0, MAX_PLAYLIST_ITEMS)
    .map(e => entryToTrack(e, requestedBy))
    .filter(Boolean);

  if (!tracks.length) throw new Error('Não encontrei nada para essa busca.');
  return tracks;
}

// -------------------------------------------------------------- abrir o áudio

/**
 * Prepara a entrada de áudio de uma faixa.
 * Retorna { input, cleanup }: `input` é um caminho/URL (local e link direto)
 * ou um stream (yt-dlp), e `cleanup` encerra o que foi aberto.
 */
function openAudio(track, onError) {
  if (track.source !== 'web') {
    return { input: track.input, cleanup() {} };
  }

  const args = [...ytdlpBaseArgs(), '-f', 'bestaudio/best', '--no-playlist', '--quiet', '-o', '-', track.input];
  const proc = spawn(config.ytdlpPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  let stderr = '';
  let killed = false;

  proc.stderr.on('data', chunk => {
    stderr = (stderr + chunk).slice(-4000);
  });
  proc.on('error', err => {
    if (onError) onError(explainYtdlpError(err));
    if (proc.stdout) proc.stdout.destroy();
  });
  proc.on('close', code => {
    if (!killed && code && onError) onError(explainYtdlpError(null, stderr));
  });

  return {
    input: proc.stdout,
    cleanup() {
      killed = true;
      try {
        proc.kill();
      } catch {
        /* já encerrou */
      }
    },
  };
}

module.exports = {
  AUDIO_EXT,
  isAudioFile,
  listLocalFiles,
  safeLocalPath,
  localTrack,
  resolveQuery,
  openAudio,
};
