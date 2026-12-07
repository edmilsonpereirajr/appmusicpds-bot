'use strict';

const { EventEmitter } = require('events');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  entersState,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  StreamType,
  NoSubscriberBehavior,
} = require('@discordjs/voice');
const config = require('./config');
const sources = require('./sources');

const LOOP_MODES = ['off', 'all', 'one'];
// Se uma faixa "termina" antes disso sem ninguém ter pulado, tratamos como falha
// (evita ficar repetindo para sempre uma faixa quebrada no modo repetir).
const MIN_PLAY_MS = 1500;

function publicTrack(t) {
  return {
    id: t.id,
    title: t.title,
    source: t.source,
    site: t.site,
    duration: t.duration,
    thumbnail: t.thumbnail,
    requestedBy: t.requestedBy,
  };
}

/** Player de um servidor: conexão de voz, fila e controles. */
class GuildPlayer extends EventEmitter {
  constructor(guild) {
    super();
    this.guild = guild;
    this.connection = null;
    this.queue = [];
    this.current = null;
    this.resource = null;
    this.volume = config.defaultVolume / 100;
    this.loop = 'off';

    this._cleanupAudio = null;
    this._skipping = false;
    this._stopping = false;
    this._destroyed = false;

    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.player.on('stateChange', (oldState, newState) => {
      if (oldState.status !== newState.status) this._emit();
    });
    this.player.on(AudioPlayerStatus.Idle, () => this._onIdle());
    this.player.on('error', err => this._notice(`Erro de áudio: ${err.message}`));
  }

  // ------------------------------------------------------------------ estado

  get voiceChannel() {
    if (!this.connection) return null;
    return this.guild.channels.cache.get(this.connection.joinConfig.channelId) ?? null;
  }

  get state() {
    const status = this.player.state.status;
    return {
      connected: Boolean(this.connection),
      guildId: this.guild.id,
      guildName: this.guild.name,
      channelName: this.voiceChannel ? this.voiceChannel.name : null,
      playing: status === AudioPlayerStatus.Playing || status === AudioPlayerStatus.Buffering,
      paused: status === AudioPlayerStatus.Paused || status === AudioPlayerStatus.AutoPaused,
      elapsed: this.resource ? Math.floor(this.resource.playbackDuration / 1000) : 0,
      volume: Math.round(this.volume * 100),
      loop: this.loop,
      current: this.current ? publicTrack(this.current) : null,
      queue: this.queue.map(publicTrack),
    };
  }

  _emit() {
    this.emit('update');
  }

  _notice(message) {
    console.warn(`[${this.guild.name}] ${message}`);
    this.emit('notice', message);
  }

  _assertConnected() {
    if (!this.connection) throw new Error('O bot não está em nenhuma call.');
  }

  // ---------------------------------------------------------------- conexão

  async join(voiceChannel) {
    if (this.connection && this.connection.joinConfig.channelId === voiceChannel.id) return;

    this._dropConnection();
    const connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: voiceChannel.guild.id,
      adapterCreator: voiceChannel.guild.voiceAdapterCreator,
      selfDeaf: true,
    });
    this.connection = connection;

    connection.on('error', err => this._notice(`Erro na conexão de voz: ${err.message}`));
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        // Se o bot foi só movido de canal, ele reconecta sozinho em poucos segundos.
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        // Foi desconectado de vez (expulso ou canal apagado).
        if (this.connection === connection) this.destroy();
      }
    });

    connection.subscribe(this.player);

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch {
      if (this.connection === connection) this.destroy();
      throw new Error(
        'Não consegui conectar na call (tempo esgotado). Confira se o bot tem permissão de Ver canal, Conectar e Falar.',
      );
    }
    this._emit();
  }

  _dropConnection() {
    const connection = this.connection;
    this.connection = null;
    if (connection) {
      try {
        connection.destroy();
      } catch {
        /* já estava destruída */
      }
    }
  }

  /** Sai da call, limpa a fila e libera tudo. */
  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;

    this.queue = [];
    this.current = null;
    this._stopping = true;
    try {
      this.player.stop(true);
    } finally {
      this._stopping = false;
    }
    this._releaseAudio();
    this.resource = null;
    this._dropConnection();
    this.emit('destroyed');
  }

  // ------------------------------------------------------------------- fila

  async add(query, requestedBy) {
    this._assertConnected();
    const tracks = await sources.resolveQuery(query, requestedBy);
    this._assertConnected();
    this._enqueue(tracks);
    return tracks;
  }

  async addLocal(name, requestedBy) {
    this._assertConnected();
    const track = await sources.localTrack(name, requestedBy);
    this._assertConnected();
    this._enqueue([track]);
    return track;
  }

  _enqueue(tracks) {
    this.queue.push(...tracks);
    if (!this.current) this._playNext();
    else this._emit();
  }

  remove(index) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= this.queue.length) return;
    this.queue.splice(i, 1);
    this._emit();
  }

  clearQueue() {
    this.queue = [];
    this._emit();
  }

  shuffle() {
    for (let i = this.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.queue[i], this.queue[j]] = [this.queue[j], this.queue[i]];
    }
    this._emit();
  }

  /** Toca agora uma faixa que está na fila. */
  playIndex(index) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= this.queue.length) return;
    const [track] = this.queue.splice(i, 1);
    this.queue.unshift(track);
    if (this.current) this.skip();
    else this._playNext();
  }

  // ------------------------------------------------------------- reprodução

  _onIdle() {
    if (this._stopping || !this.current) return;
    const playedMs = this.resource ? this.resource.playbackDuration : 0;
    const failed = !this._skipping && playedMs < MIN_PLAY_MS;
    this._playNext({ failed });
  }

  _playNext({ failed = false } = {}) {
    this._releaseAudio();

    let next;
    if (this.current && this.loop === 'one' && !failed && !this._skipping) {
      next = this.current;
    } else {
      if (this.current && this.loop === 'all' && !failed) this.queue.push(this.current);
      next = this.queue.shift();
    }

    if (!next) {
      this.current = null;
      this.resource = null;
      this._emit();
      return;
    }

    this.current = next;
    try {
      const audio = sources.openAudio(next, message =>
        this._notice(`Falha ao tocar "${next.title}": ${message}`),
      );
      this._cleanupAudio = audio.cleanup;
      this.resource = createAudioResource(audio.input, {
        inputType: StreamType.Arbitrary,
        inlineVolume: true,
      });
      this._applyVolume();
      this.player.play(this.resource);
    } catch (err) {
      this._notice(`Não consegui tocar "${next.title}": ${err.message}`);
      this._playNext({ failed: true });
      return;
    }
    this._emit();
  }

  _releaseAudio() {
    if (this._cleanupAudio) {
      try {
        this._cleanupAudio();
      } catch {
        /* ignora */
      }
      this._cleanupAudio = null;
    }
  }

  skip() {
    if (!this.current) return;
    this._skipping = true;
    try {
      if (this.player.state.status === AudioPlayerStatus.Idle) this._playNext();
      else this.player.stop(true); // dispara _onIdle, que toca a próxima
    } finally {
      this._skipping = false;
    }
  }

  /** Para tudo e limpa a fila (o bot continua na call). */
  stop() {
    this.queue = [];
    this.current = null;
    this._stopping = true;
    try {
      this.player.stop(true);
    } finally {
      this._stopping = false;
    }
    this._releaseAudio();
    this.resource = null;
    this._emit();
  }

  get isPaused() {
    const status = this.player.state.status;
    return status === AudioPlayerStatus.Paused || status === AudioPlayerStatus.AutoPaused;
  }

  togglePause() {
    if (!this.current) return;
    if (this.isPaused) this.player.unpause();
    else this.player.pause(true);
    this._emit();
  }

  setVolume(percent) {
    const p = Math.min(100, Math.max(0, Math.round(Number(percent))));
    if (Number.isNaN(p)) throw new Error('Volume inválido.');
    this.volume = p / 100;
    this._applyVolume();
    this._emit();
  }

  _applyVolume() {
    if (this.resource && this.resource.volume) this.resource.volume.setVolumeLogarithmic(this.volume);
  }

  setLoop(mode) {
    if (!LOOP_MODES.includes(mode)) throw new Error('Modo de repetição inválido.');
    this.loop = mode;
    this._emit();
  }
}

/** Guarda um player por servidor e lembra qual é o "ativo" (o que o painel controla). */
class PlayerManager extends EventEmitter {
  constructor() {
    super();
    this.players = new Map();
    this.activeId = null;
  }

  getOrCreate(guild) {
    let player = this.players.get(guild.id);
    if (!player) {
      player = new GuildPlayer(guild);
      player.on('update', () => this.emit('update'));
      player.on('notice', message => this.emit('notice', message));
      player.on('destroyed', () => {
        this.players.delete(guild.id);
        if (this.activeId === guild.id) {
          this.activeId = [...this.players.keys()].pop() ?? null;
        }
        this.emit('update');
      });
      this.players.set(guild.id, player);
    }
    this.activeId = guild.id;
    return player;
  }

  get active() {
    return this.players.get(this.activeId) ?? null;
  }
}

module.exports = { GuildPlayer, PlayerManager, manager: new PlayerManager() };
