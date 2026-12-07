'use strict';

const { Client, GatewayIntentBits, MessageFlags, Events } = require('discord.js');
const config = require('./config');
const { manager } = require('./player');
const { startPanel } = require('./server');
const { openInBrowser } = require('./open');

if (!config.discordToken) {
  console.error('❌ Falta o DISCORD_TOKEN. Copie o .env.example para .env e preencha.');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

const EPHEMERAL = MessageFlags.Ephemeral;

function isAllowed(userId) {
  return config.allowedUserIds.length === 0 || config.allowedUserIds.includes(userId);
}

async function handleCommand(interaction) {
  if (!interaction.inGuild()) {
    return interaction.reply({ content: 'Esses comandos só funcionam dentro de um servidor.', flags: EPHEMERAL });
  }
  if (!isAllowed(interaction.user.id)) {
    return interaction.reply({ content: '🚫 Você não tem permissão para controlar este bot.', flags: EPHEMERAL });
  }

  switch (interaction.commandName) {
    case 'entrar': {
      const channel = interaction.member?.voice?.channel;
      if (!channel) {
        return interaction.reply({ content: '🎧 Entre em uma call primeiro e chame o bot de novo.', flags: EPHEMERAL });
      }
      await interaction.deferReply();
      const player = manager.getOrCreate(interaction.guild);
      await player.join(channel);

      const url = config.panelUrl();
      if (config.autoOpenPanel) openInBrowser(url);

      await interaction.editReply(`🎶 Entrei em **${channel.name}**! Painel aberto no navegador do dono do bot.`);
      return interaction.followUp({ content: `🎛️ Painel de controle: <${url}>`, flags: EPHEMERAL });
    }

    case 'sair': {
      const player = manager.players.get(interaction.guildId);
      if (!player) return interaction.reply({ content: 'Não estou em nenhuma call aqui.', flags: EPHEMERAL });
      player.destroy();
      return interaction.reply('👋 Saí da call e limpei a fila.');
    }

    case 'tocar': {
      const query = interaction.options.getString('busca', true);
      const player = manager.players.get(interaction.guildId);
      if (!player || !player.connection) {
        return interaction.reply({ content: 'Chame o bot primeiro com `/entrar`.', flags: EPHEMERAL });
      }
      manager.activeId = interaction.guildId;
      await interaction.deferReply();
      const tracks = await player.add(query, interaction.member.displayName);
      return interaction.editReply(
        tracks.length === 1 ? `➕ Adicionada à fila: **${tracks[0].title}**` : `➕ **${tracks.length}** músicas adicionadas à fila.`,
      );
    }

    case 'painel': {
      return interaction.reply({ content: `🎛️ Painel de controle: <${config.panelUrl()}>`, flags: EPHEMERAL });
    }
  }
}

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  try {
    await handleCommand(interaction);
  } catch (err) {
    console.error(`Erro no comando /${interaction.commandName}:`, err);
    const content = `❌ ${err.message || 'Algo deu errado.'}`;
    try {
      if (interaction.deferred || interaction.replied) await interaction.editReply({ content });
      else await interaction.reply({ content, flags: EPHEMERAL });
    } catch {
      /* a interação já expirou */
    }
  }
});

// Se o bot ficar sozinho na call, sai depois de 2 minutos (evita ficar tocando para ninguém).
const aloneTimers = new Map();
client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  const guild = newState.guild || oldState.guild;
  const player = manager.players.get(guild.id);
  if (!player || !player.connection) return;

  const channel = player.voiceChannel;
  const onlyBot = channel && channel.members.filter(m => !m.user.bot).size === 0;

  if (onlyBot && !aloneTimers.has(guild.id)) {
    aloneTimers.set(
      guild.id,
      setTimeout(() => {
        aloneTimers.delete(guild.id);
        const p = manager.players.get(guild.id);
        const c = p && p.voiceChannel;
        if (p && c && c.members.filter(m => !m.user.bot).size === 0) p.destroy();
      }, 120_000),
    );
  } else if (!onlyBot && aloneTimers.has(guild.id)) {
    clearTimeout(aloneTimers.get(guild.id));
    aloneTimers.delete(guild.id);
  }
});

client.once(Events.ClientReady, c => {
  console.log(`✅ Bot online como ${c.user.tag}`);
  console.log(`🎛️  Painel: ${config.panelUrl()}`);
});

process.on('unhandledRejection', err => console.error('Erro não tratado:', err));

(async () => {
  try {
    await startPanel();
    console.log(`🌐 Servidor do painel em http://${config.panelHost}:${config.panelPort}`);
  } catch (err) {
    console.error(
      err.code === 'EADDRINUSE'
        ? `❌ A porta ${config.panelPort} já está em uso. Troque PANEL_PORT no .env ou feche o outro programa.`
        : `❌ Não consegui iniciar o painel: ${err.message}`,
    );
    process.exit(1);
  }
  await client.login(config.discordToken);
})();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const player of [...manager.players.values()]) player.destroy();
    client.destroy();
    process.exit(0);
  });
}
