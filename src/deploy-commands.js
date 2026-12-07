'use strict';

// Registra os comandos de barra no Discord. Rode com: npm run deploy
const { REST, Routes } = require('discord.js');
const config = require('./config');
const { commandsJSON } = require('./commands');

(async () => {
  if (!config.discordToken || !config.clientId) {
    console.error('❌ Preencha DISCORD_TOKEN e CLIENT_ID no arquivo .env primeiro.');
    process.exit(1);
  }

  const rest = new REST().setToken(config.discordToken);
  const route = config.guildId
    ? Routes.applicationGuildCommands(config.clientId, config.guildId)
    : Routes.applicationCommands(config.clientId);

  await rest.put(route, { body: commandsJSON });
  console.log(
    `✅ ${commandsJSON.length} comandos registrados ${config.guildId ? 'no seu servidor (aparecem na hora)' : 'globalmente (podem levar até 1 hora)'}.`,
  );
})().catch(err => {
  console.error('❌ Não consegui registrar os comandos:', err.message || err);
  process.exit(1);
});
