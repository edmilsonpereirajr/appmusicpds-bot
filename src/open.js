'use strict';

const { spawn } = require('child_process');

/** Abre uma URL no navegador padrão do computador onde o bot está rodando. */
function openInBrowser(url) {
  let cmd;
  let args;

  if (process.platform === 'win32') {
    cmd = 'rundll32';
    args = ['url.dll,FileProtocolHandler', url];
  } else if (process.platform === 'darwin') {
    cmd = 'open';
    args = [url];
  } else {
    cmd = 'xdg-open';
    args = [url];
  }

  const fallback = () => console.log(`Abra o painel manualmente: ${url}`);

  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', fallback);
    child.unref();
  } catch {
    fallback();
  }
}

module.exports = { openInBrowser };
