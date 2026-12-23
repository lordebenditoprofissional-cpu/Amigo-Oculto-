import { URL_, ANON } from './config.js';
import { createKeys, openResult } from './cripto.js';
const db = supabase.createClient(URL_, ANON), app = document.querySelector('#app');
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(x => x != null && x !== false)); return e; };
const card = (...k) => h('section', {}, ...k);
const input = (placeholder, type='text') => h('input', { placeholder, type, ariaLabel: placeholder });
const msg = (t, bad) => { const m = document.querySelector('#msg'); m.textContent = t; m.className = bad ? 'bad' : ''; };
const ok = r => { if (r.error) throw r.error; return r.data; };
const button = (text, fn, cls='') => h('button', { textContent: text, className: cls, onclick: async e => {
  e.target.disabled = true; msg('');
  try { await fn(); } catch (x) { msg(x.message, true); }
  e.target.disabled = false; } });

async function result(t) {
  const d = ok(await db.rpc('open_link', { t }));
  if (!d) return app.replaceChildren(card(h('p', { textContent: 'Este link não é válido. Peça um novo ao organizador.' })));
  const c = card(h('h2', { textContent: `${d.name}, grupo ${d.grp}` }));
  app.replaceChildren(c);
  if (!d.activated) {
    if (d.drawn) return c.append(h('p', { textContent: 'O grupo já foi sorteado.' }));
    const a = input('Palavra secreta (mínimo 8 caracteres)', 'password'), b = input('Repita a palavra secreta', 'password');
    c.append(h('p', { textContent: 'Crie a sua palavra secreta. Só com ela poderá ver o resultado e ninguém a pode recuperar.' }), a, b,
      button('Activar o meu convite', async () => {
        if (a.value.length < 8 || a.value !== b.value) throw new Error('As palavras devem ser iguais e ter pelo menos 8 caracteres.');
        ok(await db.rpc('activate', { t, ...await createKeys(a.value) })); await result(t); }));
  } else if (!d.drawn) {
    c.append(h('p', { textContent: 'Convite activado. Volte a abrir este link depois do sorteio. Se não foi você que o activou, avise já o organizador.' }));
  } else {
    const a = input('A sua palavra secreta', 'password'), out = h('p', { className: 'reveal' });
    c.append(h('p', { textContent: 'Chegou o momento de descobrir o teu amigo secreto!' }), a,
      button('Descobrir', async () => {
        let name; try { name = await openResult(a.value, d); } catch { throw new Error('Palavra secreta incorrecta.'); }
        out.textContent = `🎁 ${name}`; a.value = ''; await db.rpc('mark_viewed', { t });
      }), out, button('Esconder', () => { out.textContent = ''; }, 'alt'));
  }
}

const openGroups = new Set();
async function admin() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) {
    const e = input('Email', 'email'), p = input('Palavra-passe', 'password');
    return app.replaceChildren(card(h('h2', { textContent: 'Organizador' }), e, p,
      button('Entrar', async () => { ok(await db.auth.signInWithPassword({ email: e.value, password: p.value })); await admin(); })));
  }
  const [events, groups, people, draws] = await Promise.all(['events','groups','participants','draws'].map(async t =>
    ok(await db.from(t).select().order(t === 'draws' ? 'drawn_at' : t === 'participants' ? 'name' : 'id'))));
  const adder = (label, fn) => { const i = input(label); return h('div', { className: 'row' }, i, button('Criar', async () => { await fn(i.value.trim()); await admin(); })); };
  app.replaceChildren(card(h('h2', { textContent: 'Eventos' }), adder('Nome do novo evento', async name => {
    if (events.some(e => e.name.trim().toLowerCase() === name.toLowerCase())) throw new Error('Já existe um evento com esse nome (pode estar escondido).');
    ok(await db.from('events').insert({ name })); })));
  let hidden = []; try { hidden = JSON.parse(localStorage.getItem('hidden')) || []; } catch {}
  let all = false; try { all = sessionStorage.getItem('all') === '1'; } catch {}
  if (hidden.length) app.append(button(all ? 'Ocultar escondidos' : 'Mostrar escondidos', async () => { try { sessionStorage.setItem('all', all ? '' : '1'); } catch {} await admin(); }, 'alt'));
  for (const ev of events) {
    const off = hidden.includes(ev.id);
    if (off && !all) continue;
    const box = card(h('h2', { textContent: ev.name }), adder('Novo grupo (Crianças, Jovens, Papás…)', async name => ok(await db.from('groups').insert({ event_id: ev.id, name }))),
      button(off ? 'Voltar a mostrar' : 'Esconder evento', async () => {
        try { localStorage.setItem('hidden', JSON.stringify(off ? hidden.filter(x => x !== ev.id) : [...hidden, ev.id])); } catch {}
        await admin(); }, 'alt'),
      button('Apagar evento', async () => {
        if (prompt(`Apaga grupos, participantes, links e resultados, sem recuperação. Escreva o nome do evento para confirmar: ${ev.name}`) !== ev.name) return;
        ok(await db.rpc('delete_event', { eid: ev.id })); await admin(); }));
    app.append(box);
    for (const g of groups.filter(x => x.event_id === ev.id)) box.append(groupCard(g, people.filter(p => p.group_id === g.id), draws.some(d => d.group_id === g.id)));
  }
  app.append(button('Actualizar', admin, 'alt'), button('Sair', async () => { await db.auth.signOut(); await admin(); }, 'alt'));
}

function groupCard(g, list, drawn) {
  const ready = list.length >= 2 && list.every(p => p.activated_at);
  const c = h('details', { open: openGroups.has(g.id), ontoggle: () => openGroups[c.open ? 'add' : 'delete'](g.id) },
    h('summary', { textContent: `${g.name}: ${list.length} participante(s)${drawn ? ', sorteado' : ''}` }));
  const phone = w => { let n = (w || '').replace(/\D/g, '').replace(/^00/, ''); if (/^8\d{8}$/.test(n)) n = '258' + n; return n.length >= 10 ? n : null; };
  const sendWa = async (p, makeLink) => {
    const n = phone(p.whatsapp);
    if (!n) throw new Error('Número em falta ou inválido. Use Editar.');
    if (p.activated_at && !drawn && !confirm('Isto anula a activação. Continuar?')) return;
    const win = window.open('', '_blank');
    let url; try { url = await makeLink(); } catch (e) { win?.close(); throw e; }
    const text = `Olá! Este é o convite de ${p.name} para o Amigo Oculto 2026. Abre o link e cria a tua palavra secreta. Guarda o link para veres o resultado depois do sorteio. Não o partilhes: ${url}`;
    const wa = `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
    if (win) win.location = wa; else location.href = wa;
  };
  const makers = new Map();
  for (const p of list) {
    const link = h('input', { readOnly: true, hidden: true, ariaLabel: 'Link' });
    const makeLink = async () => {
      link.value = `${location.origin}${location.pathname}#r=${ok(await db.rpc('new_link', { pid: p.id }))}`;
      link.hidden = false; link.select();
      ok(await db.from('participants').update({ sent_at: new Date().toISOString() }).eq('id', p.id));
      msg('Link criado. O link anterior deixou de funcionar.');
      return link.value;
    };
    makers.set(p.id, makeLink);
    c.append(h('div', { className: 'person' },
      h('b', { textContent: p.name + (p.via_guardian ? ' (via encarregado)' : '') }),
      h('small', { textContent: `${p.whatsapp || 'sem contacto'}. ${p.viewed_at ? 'Consultou' : p.activated_at ? 'Activado' : p.sent_at ? 'Enviado' : 'Por enviar'}` }),
      button('Enviar por WhatsApp', () => sendWa(p, makeLink)),
      button('Copiar novo link', async () => {
        if (p.activated_at && !drawn && !confirm('Isto anula a activação. Continuar?')) return;
        await navigator.clipboard?.writeText(await makeLink()).catch(() => {});
      }, 'alt'),
      !drawn && button('Editar', async () => {
        const name = prompt('Nome', p.name); if (!name) return;
        const whatsapp = prompt('WhatsApp', p.whatsapp || ''); if (whatsapp === null) return;
        ok(await db.from('participants').update({ name: name.trim(), whatsapp }).eq('id', p.id)); await admin(); }, 'alt'),
      !drawn && button('Remover', async () => { if (confirm(`Remover ${p.name}?`)) { ok(await db.from('participants').delete().eq('id', p.id)); await admin(); } }, 'alt'),
      link));
  }
  const queue = list.filter(p => !p.sent_at && !p.activated_at && phone(p.whatsapp));
  if (!drawn && queue.length) c.append(button(`Enviar próximo: ${queue[0].name} (faltam ${queue.length})`, async () => {
    await sendWa(queue[0], makers.get(queue[0].id)); await admin(); }));
  if (!drawn) {
    const bulk = h('textarea', { rows: 5, placeholder: 'Uma pessoa por linha:\nAna, 841234567\nBeto, 861234567\nCarla, 821234567, enc', ariaLabel: 'Lista de participantes' });
    c.append(h('p', { textContent: 'Adicionar vários (escreva enc no fim se o número for do encarregado):' }), bulk,
      button('Adicionar lista', async () => {
        const rows = bulk.value.split('\n').map(l => l.split(/[,;\t]/).map(x => x.trim())).filter(x => x[0])
          .map(([name, whatsapp = '', enc = '']) => ({ group_id: g.id, name, whatsapp, via_guardian: /^enc/i.test(enc) }));
        if (!rows.length) throw new Error('A lista está vazia.');
        const r = await db.from('participants').insert(rows);
        if (r.error) throw new Error(r.error.code === '23505' ? 'Há um nome repetido no grupo. Nada foi adicionado.' : r.error.message);
        await admin(); }));
    const n = input('Nome'), w = input('WhatsApp', 'tel'), k = h('input', { type: 'checkbox' });
    c.append(n, w, h('label', {}, k, ' Contacto do encarregado'),
      button('Adicionar', async () => { ok(await db.from('participants').insert({ group_id: g.id, name: n.value.trim(), whatsapp: w.value.trim(), via_guardian: k.checked })); await admin(); }),
      h('p', { textContent: ready ? (list.length === 2 ? 'Com 2 pessoas o resultado é óbvio.' : 'Pronto para sortear.') : 'Precisa de pelo menos 2 participantes, todos activados.' }),
      ready && button('Sortear este grupo', async () => {
        if (!confirm('O sorteio é definitivo. Continuar?')) return;
        const r = await db.functions.invoke('hyper-service', { body: { group_id: g.id } });
        if (r.error) throw new Error((await r.error.context?.json?.().catch(() => null))?.error || r.error.message);
        await admin(); }));
  }
  return c;
}

const route = () => { msg(''); const t = location.hash.match(/^#r=([0-9a-f]{64})$/)?.[1];
  (t ? result(t) : location.hash === '#admin' ? admin() : Promise.resolve(app.replaceChildren(card(
    h('p', { textContent: 'Abra o seu link individual para participar.' }), h('a', { href: '#admin', textContent: 'Sou o organizador' })))))
  .catch(x => msg(x.message, true)); };
addEventListener('hashchange', route); route();
