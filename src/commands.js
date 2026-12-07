'use strict';

const { SlashCommandBuilder, InteractionContextType } = require('discord.js');

const commands = [
  new SlashCommandBuilder()
    .setName('entrar')
    .setDescription('Chama o bot para a sua call e abre o painel de controle')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('sair')
    .setDescription('Tira o bot da call e limpa a fila')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('tocar')
    .setDescription('Adiciona uma música à fila (nome ou link do YouTube, SoundCloud...)')
    .setContexts(InteractionContextType.Guild)
    .addStringOption(option =>
      option.setName('busca').setDescription('Nome da música ou link').setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('painel')
    .setDescription('Mostra o link do painel de controle (só você vê)')
    .setContexts(InteractionContextType.Guild),
];

module.exports = { commands, commandsJSON: commands.map(c => c.toJSON()) };
