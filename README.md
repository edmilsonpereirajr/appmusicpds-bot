# Bot de música para Discord com painel web

Você chama o bot com `/entrar`, ele entra na sua call e **abre o painel no navegador** do PC onde ele está rodando. No painel você controla volume, pausa, pular, fila, repetir, embaralhar, adiciona músicas do YouTube/SoundCloud/links de áudio e envia arquivos do seu PC.

## O que funciona nesta versão (MVP)

- Entrar/sair da call, fila, pausar, pular, parar, volume, repetir (off / fila / faixa), embaralhar
- Músicas do PC: coloque arquivos na pasta `musicas/` **ou** envie pelo painel (arrastar e soltar)
- YouTube (vídeo, busca por nome e playlist), SoundCloud e outros sites suportados pelo yt-dlp
- Link direto de arquivo de áudio (`https://.../musica.mp3`)
- Painel em tempo real (Socket.IO) protegido por token no link
- Sai sozinho se ficar 2 minutos sem ninguém na call

**Spotify ainda não está ativo** (é a próxima etapa). O bot avisa se você colar um link do Spotify.

## Pré-requisitos

1. **Node.js 22.12 ou mais novo** (`node --version`)
2. **yt-dlp**: baixe o `yt-dlp.exe` oficial em https://github.com/yt-dlp/yt-dlp/releases e coloque na pasta do projeto (ou deixe no PATH). O executável oficial já traz o componente que o YouTube exige. Mantenha atualizado com `yt-dlp -U`, porque o YouTube muda com frequência.
3. **Um bot no Discord**: https://discord.com/developers/applications
   - *New Application* → aba **Bot** → *Reset Token* (copie o token)
   - Aba **General Information**: copie o *Application ID*
   - Aba **Installation / OAuth2 → URL Generator**: marque os escopos `bot` e `applications.commands`; permissões `View Channels`, `Connect`, `Speak`, `Send Messages`. Abra o link gerado para adicionar o bot ao seu servidor.
   - Os intents privilegiados **não** precisam ser ligados.

## Instalação

```bash
npm install
copy .env.example .env      # no Linux/Mac: cp .env.example .env
```

Edite o `.env` e preencha pelo menos `DISCORD_TOKEN`, `CLIENT_ID` e `GUILD_ID` (ID do seu servidor, para os comandos aparecerem na hora). Se o `yt-dlp.exe` estiver na pasta do projeto, use `YTDLP_PATH=./yt-dlp.exe`.

Registre os comandos (só precisa repetir se mudar `src/commands.js`) e inicie:

```bash
npm run deploy
npm start
```

## Como usar

1. Entre numa call do seu servidor.
2. Digite `/entrar`. O bot entra, abre o painel no navegador e te manda o link (só você vê).
3. No painel, adicione músicas e controle tudo. Também funciona `/tocar busca:...` no Discord.

| Comando | O que faz |
|---|---|
| `/entrar` | Entra na sua call e abre o painel |
| `/tocar busca` | Adiciona nome ou link à fila |
| `/painel` | Mostra de novo o link do painel (só você vê) |
| `/sair` | Sai da call e limpa a fila |

## Segurança

- O painel só abre em `localhost` por padrão e exige o **token** que vai no link. Não compartilhe esse link.
- Sem `PANEL_TOKEN` fixo, um novo token é gerado toda vez que o bot inicia (o link antigo para de funcionar).
- Use `ALLOWED_USER_IDS` no `.env` para limitar quem pode usar os comandos.
- Para abrir o painel pelo celular na mesma rede: `PANEL_HOST=0.0.0.0` e `PANEL_PUBLIC_URL=http://IP-DO-PC:3000`. Não exponha essa porta na internet sem HTTPS.

## Problemas comuns

- **Entra na call mas não toca / fica mudo:** confira se `@snazzah/davey` foi instalado (o Discord agora exige criptografia ponta a ponta nas calls) e rode `npm install` de novo. O console mostra erros de voz.
- **"yt-dlp não encontrado":** ajuste `YTDLP_PATH` no `.env`.
- **YouTube parou de funcionar:** atualize o yt-dlp (`yt-dlp -U`). Se pedir login/bot-check, use `YTDLP_EXTRA_ARGS=--cookies-from-browser firefox`.
- **Comandos não aparecem:** confira `GUILD_ID` e rode `npm run deploy` de novo.

## Estrutura

```
src/index.js            bot, comandos e abertura do painel
src/player.js           conexão de voz, fila e controles (um player por servidor)
src/sources.js          arquivos locais, yt-dlp, links diretos
src/server.js           Express + Socket.IO + upload
src/commands.js         definição dos comandos
src/deploy-commands.js  registra os comandos no Discord
public/                 painel (index.html, style.css, app.js)
musicas/                suas músicas do PC
```

## Próximas etapas

1. Spotify (ler faixa/playlist pela API e buscar a equivalente no YouTube)
2. Histórico, favoritos e playlists salvas
3. Migrar para Lavalink + VPS caso queira o bot 24h
