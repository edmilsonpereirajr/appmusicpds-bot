'use strict';

(() => {
  // ---------------------------------------------------------------- token
  const params = new URLSearchParams(location.search);
  let token = params.get('token');
  try {
    if (token) sessionStorage.setItem('panelToken', token);
    else token = sessionStorage.getItem('panelToken');
  } catch {
    /* sem sessionStorage: segue só com o token da URL */
  }
  if (params.has('token')) history.replaceState(null, '', location.pathname); // tira o token da barra de endereço

  const $ = id => document.getElementById(id);
  const el = {
    conn: $('conn'), connText: $('connText'), where: $('where'), cover: $('cover'),
    title: $('title'), meta: $('meta'), elapsed: $('elapsed'), total: $('total'), fill: $('fill'),
    btnPause: $('btnPause'), btnSkip: $('btnSkip'), btnStop: $('btnStop'), btnLoop: $('btnLoop'),
    btnShuffle: $('btnShuffle'), loopLabel: $('loopLabel'), volume: $('volume'), volLabel: $('volLabel'),
    addForm: $('addForm'), query: $('query'), files: $('files'), drop: $('drop'), fileInput: $('fileInput'),
    upbar: $('upbar'), upfill: $('upfill'), queue: $('queue'), qCount: $('qCount'), btnClear: $('btnClear'),
    toasts: $('toasts'),
  };

  // ---------------------------------------------------------------- utilidades
  const fmt = s => {
    if (s == null || !Number.isFinite(s)) return '--:--';
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };

  const fmtSize = bytes => (bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

  // Monta elementos sem innerHTML: nomes de músicas vêm de fora e nunca viram HTML.
  function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children) if (c) node.append(c);
    return node;
  }

  function toast(message, kind = '') {
    const t = h('div', { class: `toast ${kind}`, text: message });
    el.toasts.append(t);
    setTimeout(() => t.remove(), kind === 'bad' ? 6000 : 3500);
  }

  // ---------------------------------------------------------------- conexão
  if (!token) {
    el.connText.textContent = 'Sem token';
    el.conn.classList.add('bad');
    el.title.textContent = 'Abra o painel pelo link que o bot manda (/painel)';
    return;
  }

  const socket = io({ auth: { token }, reconnectionDelayMax: 5000 });
  let state = { connected: false, queue: [], current: null, volume: 50, loop: 'off', playing: false, paused: false, elapsed: 0 };
  let stateAt = Date.now();
  let draggingVolume = false;

  socket.on('connect', () => {
    el.conn.className = 'conn ok';
    el.connText.textContent = 'Conectado';
  });
  socket.on('disconnect', () => {
    el.conn.className = 'conn bad';
    el.connText.textContent = 'Desconectado';
  });
  socket.on('connect_error', err => {
    el.conn.className = 'conn bad';
    el.connText.textContent = err.message === 'unauthorized' ? 'Link inválido' : 'Sem conexão';
    if (err.message === 'unauthorized') {
      try { sessionStorage.removeItem('panelToken'); } catch { /* ignora */ }
      el.title.textContent = 'Link expirado. Use /painel no Discord para pegar um novo.';
    }
  });

  socket.on('state', s => {
    state = s;
    stateAt = Date.now();
    render();
  });
  socket.on('files', renderFiles);
  socket.on('notice', msg => toast(msg, 'bad'));

  function send(payload) {
    socket.emit('cmd', payload, res => {
      if (!res) return;
      if (!res.ok) toast(res.error || 'Erro.', 'bad');
      else if (res.message) toast(res.message, 'ok');
    });
  }

  // ---------------------------------------------------------------- render
  function render() {
    const cur = state.current;

    el.where.textContent = state.connected
      ? `🔊 ${state.channelName || 'Call'} · ${state.guildName}`
      : 'Bot fora da call. Use /entrar no Discord.';
    el.title.textContent = cur ? cur.title : 'Nada tocando';
    el.meta.textContent = cur ? [cur.site, cur.requestedBy && `pedido por ${cur.requestedBy}`].filter(Boolean).join(' · ') : ' ';

    el.cover.replaceChildren();
    if (cur && cur.thumbnail) {
      const img = h('img', { alt: '', referrerpolicy: 'no-referrer' });
      img.src = cur.thumbnail;
      img.addEventListener('error', () => el.cover.replaceChildren(h('span', { text: '♪' })));
      el.cover.append(img);
    } else {
      el.cover.append(h('span', { text: '♪' }));
    }

    el.btnPause.textContent = state.playing ? '⏸' : '▶';
    el.btnLoop.classList.toggle('on', state.loop !== 'off');
    el.loopLabel.textContent = { off: 'Off', all: 'Fila', one: 'Faixa' }[state.loop] || 'Off';

    if (!draggingVolume) {
      el.volume.value = state.volume;
      el.volLabel.textContent = `${state.volume}%`;
    }

    renderQueue();
    tick();
  }

  function renderQueue() {
    el.qCount.textContent = state.queue.length ? `(${state.queue.length})` : '';
    el.queue.replaceChildren();
    if (!state.queue.length) {
      el.queue.append(h('li', { class: 'empty', text: 'A fila está vazia' }));
      return;
    }
    state.queue.forEach((t, i) => {
      el.queue.append(
        h('li', {},
          h('span', { class: 'idx', text: String(i + 1) }),
          h('div', { class: 'name' },
            h('div', { class: 'name', text: t.title, title: t.title }),
            h('div', { class: 'sub', text: [t.site, fmt(t.duration)].filter(Boolean).join(' · ') })),
          h('button', { title: 'Tocar agora', text: '▶', onclick: () => send({ type: 'playIndex', index: i }) }),
          h('button', { title: 'Remover', text: '✕', onclick: () => send({ type: 'remove', index: i }) })),
      );
    });
  }

  function renderFiles(files) {
    el.files.replaceChildren();
    if (!files.length) {
      el.files.append(h('li', { class: 'empty', text: 'Nenhum arquivo na pasta de músicas ainda' }));
      return;
    }
    files.forEach(f => {
      el.files.append(
        h('li', {},
          h('div', { class: 'name' },
            h('div', { class: 'name', text: f.name, title: f.name }),
            h('div', { class: 'sub', text: fmtSize(f.size) })),
          h('button', { text: '+ Fila', onclick: () => send({ type: 'addLocal', name: f.name }) })),
      );
    });
  }

  // Barra de progresso: o servidor manda o tempo, o navegador interpola entre as atualizações.
  function tick() {
    const cur = state.current;
    const elapsed = state.elapsed + (state.playing ? (Date.now() - stateAt) / 1000 : 0);
    const total = cur && cur.duration;
    el.elapsed.textContent = cur ? fmt(elapsed) : '0:00';
    el.total.textContent = cur ? fmt(total) : '0:00';
    el.fill.style.width = total ? `${Math.min(100, (elapsed / total) * 100)}%` : '0%';
  }
  setInterval(tick, 500);

  // ---------------------------------------------------------------- eventos
  el.btnPause.addEventListener('click', () => send({ type: 'pause' }));
  el.btnSkip.addEventListener('click', () => send({ type: 'skip' }));
  el.btnStop.addEventListener('click', () => send({ type: 'stop' }));
  el.btnShuffle.addEventListener('click', () => send({ type: 'shuffle' }));
  el.btnClear.addEventListener('click', () => send({ type: 'clear' }));
  el.btnLoop.addEventListener('click', () => {
    const next = { off: 'all', all: 'one', one: 'off' }[state.loop] || 'off';
    send({ type: 'loop', mode: next });
  });

  el.volume.addEventListener('pointerdown', () => { draggingVolume = true; });
  el.volume.addEventListener('input', () => {
    el.volLabel.textContent = `${el.volume.value}%`;
    send({ type: 'volume', value: Number(el.volume.value) });
  });
  const endDrag = () => { draggingVolume = false; };
  el.volume.addEventListener('pointerup', endDrag);
  el.volume.addEventListener('change', endDrag);

  el.addForm.addEventListener('submit', e => {
    e.preventDefault();
    const query = el.query.value.trim();
    if (!query) return;
    el.query.value = '';
    toast('Procurando…');
    send({ type: 'add', query });
  });

  // ---------------------------------------------------------------- upload
  function uploadOne(file) {
    return new Promise(resolve => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = e => {
        if (e.lengthComputable) el.upfill.style.width = `${(e.loaded / e.total) * 100}%`;
      };
      xhr.onload = () => {
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch { /* ignora */ }
        if (xhr.status === 200 && body.ok) {
          toast(`Enviado: ${body.name}`, 'ok');
          resolve(body.name);
        } else {
          toast(body.error || `Falha ao enviar ${file.name}`, 'bad');
          resolve(null);
        }
      };
      xhr.onerror = () => { toast(`Falha ao enviar ${file.name}`, 'bad'); resolve(null); };
      xhr.send(file);
    });
  }

  async function uploadFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    el.upbar.hidden = false;
    for (const file of files) {
      el.upfill.style.width = '0%';
      await uploadOne(file);
    }
    el.upbar.hidden = true;
  }

  el.fileInput.addEventListener('change', () => {
    uploadFiles(el.fileInput.files);
    el.fileInput.value = '';
  });
  for (const type of ['dragenter', 'dragover']) {
    el.drop.addEventListener(type, e => { e.preventDefault(); el.drop.classList.add('over'); });
  }
  for (const type of ['dragleave', 'drop']) {
    el.drop.addEventListener(type, e => { e.preventDefault(); el.drop.classList.remove('over'); });
  }
  el.drop.addEventListener('drop', e => uploadFiles(e.dataTransfer.files));

  render();
})();
