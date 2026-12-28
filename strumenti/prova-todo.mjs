// Prove senza browser del trasloco da Microsoft To Do: la copia completa (zip, CSV,
// Markdown, testo dal corpo HTML: apps/site/static/trasloco.js), gli errori dell'accesso e
// la lettura da un Microsoft finto che rallenta, nega e cade (static/todo-liste.js). Excel,
// calendario e Google Attività hanno le loro in prova-trasloco.mjs. Scrive anche lo zip di prova che il
// programma legge in crates/ar-core/src/tests/todo_import_tests.rs (stesso
// formato del programma): se cambia, la prova lo dice.
//
//   node apps/site/strumenti/prova-todo.mjs            (controlla)
//   node apps/site/strumenti/prova-todo.mjs --scrivi   (rifà lo zip di prova)
process.env.TZ = 'Europe/Rome'; // lo zip di prova ha date: stesse in ogni macchina
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const qui = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const T = require(join(qui, '../static/trasloco.js'));
const L = require(join(qui, '../static/todo-liste.js'));
const testi = (f) => {
  const s = readFileSync(join(qui, f), 'utf8');
  const a = s.indexOf('id="testi-todo">') + 16;
  return JSON.parse(s.slice(a, s.indexOf('</script>', a)));
};
const it = testi('../pagine/scarica-liste-microsoft-to-do.html');
const en = testi('../lingue/en/scarica-liste-microsoft-to-do.html');
async function prova(nome, fn) {
  try { const r = await fn(); console.log('OK ', nome, r === undefined ? '' : r); }
  catch (e) { console.log('ERR', nome, e.stack); process.exitCode = 1; }
}
function att(c, m) { if (!c) throw new Error('atteso: ' + m); }

// L'immagine più piccola che c'è (un punto): vera, perché chi importa guarda i byte.
const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64'));
// Liste finte (dichiarate tali), con le forme che dà Graph.
const LISTE = [
  { id: 'L1', displayName: 'Casa (prova)', wellknownListName: 'defaultList', isShared: false, isOwner: true, tasks: [
    { id: 'T1', title: '=SOMMA(A1) formula finta', status: 'notStarted', importance: 'high', createdDateTime: '2026-11-02T10:00:00Z',
      dueDateTime: { dateTime: '2026-12-24T00:00:00.0000000', timeZone: 'UTC' }, isReminderOn: true, reminderDateTime: { dateTime: '2026-12-24T08:00:00.0000000', timeZone: 'UTC' },
      body: { contentType: 'html', content: '<html><head><style>p{}</style></head><body><p>Riga uno &amp; due</p><p>Riga&nbsp;tre &#8364;</p><script>x()</script></body></html>' },
      checklistItems: [{ displayName: 'pane', isChecked: true }, { displayName: 'latte; "intero"', isChecked: false }], categories: ['Spesa'],
      linkedResources: [{ webUrl: 'https://example.com/a', displayName: 'Sito' }, { webUrl: 'javascript:alert(1)', displayName: 'no' }],
      recurrence: { pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday', 'friday'] }, range: { type: 'noEnd' } }, hasAttachments: true,
      attachments: [{ name: 'foto.png', contentType: 'image/png', size: PNG.length, file: 'attachments/1.bin' }] },
    { id: 'T2', title: 'Già fatta (prova)', status: 'completed', importance: 'normal', createdDateTime: '2026-10-01T10:00:00Z', completedDateTime: { dateTime: '2026-10-05T00:00:00.0000000', timeZone: 'UTC' }, body: { contentType: 'text', content: '' } },
  ] },
  { id: 'L2', displayName: 'Vuota', isShared: true, isOwner: false, tasks: [] },
];
const FILES = [{ nome: 'attachments/1.bin', dati: PNG }];
const ADESSO = new Date(2026, 11, 21, 12, 0, 0);

await prova('crc32 noto', () => { att(T.crc32(new TextEncoder().encode('123456789')) === 0xcbf43926, 'crc'); });
await prova('testo da html', () => {
  const t = T.testoDi(LISTE[0].tasks[0].body);
  att(t === 'Riga uno & due\nRiga tre €', JSON.stringify(t));
  att(T.testoDi({ contentType: 'text', content: '  a\r\nb  ' }) === 'a\nb', 'testo');
});
await prova('giorno della scadenza', () => {
  att(T.giornoDi({ dateTime: '2026-12-24T00:00:00.0000000', timeZone: 'UTC' }) === '2026-12-24', 'mezzanotte');
  att(T.giornoDi({ dateTime: '2026-12-24T00:00:00', timeZone: 'W. Europe Standard Time' }) === '2026-12-24', 'fuso');
  att(T.giornoDi({ dateTime: 'boh' }) === '', 'rotta');
});
await prova('csv per excel (formule neutralizzate, BOM, virgolette)', () => {
  const c = T.comeCsv(LISTE, it);
  att(c.startsWith('\ufeffLista;Attività;'), c.slice(0, 30));
  att(c.includes(";'=SOMMA(A1) formula finta;"), 'formula');
  att(c.includes('"[x] pane\n[ ] latte; ""intero"""'), 'passaggi');
  att(c.includes('ogni settimana (lun, ven)'), 'ripete');
  att(c.includes(';Sì;2026-12-24;'), 'importante e scadenza');
  att(c.split('\r\n').length === 4, 'righe ' + c.split('\r\n').length);
  att(T.comeCsv(LISTE, en).includes(',"Riga uno & due\nRiga tre €",'), 'en');
});
await prova('plurali: 1, 2, 5, 11, 21 nelle lingue con più forme', () => {
  const quante = (l) => [1, 2, 5, 11, 21].map((n) => T.plurale('liste', n, testi(`../lingue/${l}/scarica-liste-microsoft-to-do.html`)).replace('{n}', n)).join('|');
  const ogni = (l, interval) => T.ripetizioneDi({ pattern: { type: 'daily', interval } }, testi(`../lingue/${l}/scarica-liste-microsoft-to-do.html`));
  const attesi = {
    uk: '1 список|2 списки|5 списків|11 списків|21 список', ru: 'списков: 1|списков: 2|списков: 5|списков: 11|списков: 21',
    pl: '1 lista|2 listy|5 list|11 list|21 list', en: '1 list|2 lists|5 lists|11 lists|21 lists',
  };
  for (const [l, a] of Object.entries(attesi)) att(quante(l) === a, l + ' ' + quante(l));
  att([1, 2, 5, 11].map((n) => ogni('ar', n)).join('|') === 'كل يوم|كل يومين|كل 5 أيام|كل 11 يومًا', 'arabo');
  att([2, 5].map((n) => ogni('he', n)).join('|') === 'כל יומיים|כל 5 ימים', 'ebraico');
  att([2, 5].map((n) => ogni('pl', n)).join('|') === 'co 2 dni|co 5 dni' && ogni('uk', 21) === 'раз на 21 дн.', 'polacco e ucraino');
});
await prova('markdown', () => {
  const m = T.comeMarkdown(LISTE, it);
  att(m.startsWith('# Casa (prova)\n\n- [ ] =SOMMA(A1) formula finta (scade il 2026-12-24'), m.slice(0, 80));
  att(m.includes('  - [x] pane'), 'passo');
  att(m.includes('  Sito: https://example.com/a') && !m.includes('javascript:'), 'link');
  att(m.includes('- [x] Già fatta (prova)'), 'fatta');
  att(m.includes('# Vuota\n\n_Lista vuota_'), 'vuota');
});
await prova('errori dell accesso', () => {
  att(L.codiceAccesso('access_denied', 'AADSTS65004: User declined') === 'rifiutato', '65004');
  att(L.codiceAccesso('access_denied', 'The user has cancelled') === 'rifiutato', 'annullato');
  att(L.codiceAccesso('access_denied', 'AADSTS900941: Administrator consent is required') === 'amministratore', 'admin');
  att(L.codiceAccesso('invalid_grant', 'AADSTS70008: expired') === 'accesso', 'scaduto');
});
const ZIP = join(qui, '../../../crates/ar-core/tests/fixtures/import-apps/todo-dal-sito.zip');
await prova('zip leggibile (unzip -t) e uguale a quello di prova', () => {
  const z = T.pacchetto({ liste: LISTE, files: FILES }, it, ADESSO);
  const tmp = join(qui, '.prova-todo.zip');
  writeFileSync(tmp, z);
  const out = execFileSync('unzip', ['-t', tmp], { encoding: 'utf8' });
  att(/No errors detected/.test(out), out);
  const l = execFileSync('unzip', ['-Z1', tmp], { encoding: 'utf8' }).trim().split('\n');
  att(l.join(',') === 'todo.json,liste.csv,liste.md,attachments/1.bin', l.join(','));
  const json = JSON.parse(execFileSync('unzip', ['-p', tmp, 'todo.json'], { encoding: 'utf8' }));
  att(json.format === 'spuntly-todo-export' && json.version === 1 && json.lists.length === 2, 'formato');
  execFileSync('rm', ['-f', tmp]);
  if (process.argv.includes('--scrivi')) writeFileSync(ZIP, z);
  // Nel repository pubblico (pubblica-trasloco.mjs) il programma non c'è, e nemmeno il suo zip.
  else if (existsSync(dirname(ZIP))) att(existsSync(ZIP) && Buffer.compare(readFileSync(ZIP), Buffer.from(z)) === 0, 'lo zip di prova è cambiato: rifallo con --scrivi');
  return z.length + ' byte';
});

// --- La lettura, con Microsoft finto -----------------------------------------------------

const G = 'https://graph.microsoft.com/v1.0';
/** `guasto(n, percorso)` → null | [stato, intestazioni, testo] | 'rete'. */
function microsoft(liste, { espande = true, guasto = () => null, allegati = 200 } = {}) {
  const m = { n: 0, insieme: 0, massimo: 0 };
  globalThis.fetch = async (url, o) => {
    const n = ++m.n;
    m.insieme++;
    m.massimo = Math.max(m.massimo, m.insieme);
    await new Promise((r) => setTimeout(r, Math.random() * 2));
    const fatto = (stato, corpo, h = {}) => {
      const testo = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
      const fine = (v) => async () => (m.insieme--, v);
      return { ok: stato < 400, status: stato, headers: new Headers(h), json: fine(testo && testo[0] === '{' ? JSON.parse(testo) : {}), text: fine(testo), arrayBuffer: fine(new TextEncoder().encode(testo).buffer) };
    };
    const u = new URL(url);
    att(u.origin === 'https://graph.microsoft.com' && o.headers.Authorization === 'Bearer CHIAVE' && o.credentials === 'omit', 'richiesta');
    const p = decodeURIComponent(u.pathname.replace('/v1.0/me/todo/lists', ''));
    const g = guasto(n, p);
    if (g === 'rete') { m.insieme--; throw new TypeError('Failed to fetch'); }
    if (g) return fatto(g[0], g[2] || '{}', g[1]);
    const pagine = (v) => {
      const da = Number(u.searchParams.get('$skip') || 0);
      const poi = da + 100 < v.length;
      const q = new URL(u);
      q.searchParams.set('$skip', da + 100);
      return fatto(200, { value: v.slice(da, da + 100), ...(poi ? { '@odata.nextLink': q.href } : {}) });
    };
    if (!p) return pagine(liste.map(({ tasks, ...l }) => l));
    const [, l, , a, cosa, , valore] = p.split('/');
    const lista = liste.find((x) => x.id === l);
    if (!a) {
      if (u.searchParams.get('$expand') && !espande) return fatto(400, { error: { code: 'BadRequest' } });
      return pagine(lista.tasks.map(({ checklistItems, ...x }) => (u.searchParams.get('$expand') ? { ...x, checklistItems } : x)));
    }
    const una = lista.tasks.find((x) => x.id === a);
    if (cosa === 'checklistItems') return pagine(una.checklistItems || []);
    if (cosa === 'linkedResources') return pagine([]);
    if (valore || p.endsWith('$value')) return fatto(200, 'file di ' + a);
    return allegati === 200 ? pagine([{ id: 'A1', name: 'x.txt', size: 9 }]) : fatto(allegati, { error: { code: 'ErrorAccessDenied' } });
  };
  return m;
}
const TANTE = Array.from({ length: 23 }, (_, i) => ({ id: 'L' + i, displayName: 'Lista ' + i, isOwner: true, isShared: i === 3, tasks: Array.from({ length: i * 17 }, (_, k) => ({ id: `T${i}.${k}`, title: `t${i}.${k}`, status: 'notStarted', hasAttachments: i === 5 && k < 3, checklistItems: [{ displayName: 'p' + k }] })) }));
const QUANTE = TANTE.reduce((n, l) => n + l.tasks.length, 0);
const intere = (r) => {
  att(r.liste.map((l) => l.id).join() === TANTE.map((l) => l.id).join(), 'liste nel loro ordine');
  att(r.liste.every((l, i) => l.tasks.map((x) => x.id).join() === TANTE[i].tasks.map((x) => x.id).join()), 'attività nel loro ordine');
  att(r.liste.every((l) => l.tasks.every((x, k) => x.checklistItems[0].displayName === 'p' + k)), 'passaggi');
};
/** Le attese lunghe diventano di un millesimo: si guarda che cosa succede, non quanto dura. */
async function inFretta(fn) {
  const vero = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms) => vero(f, ms >= 60000 ? ms : ms >= 1000 ? 1 : ms);
  try { return await fn(); } finally { globalThis.setTimeout = vero; }
}
await prova('lettura: molte liste e pagine, al più quattro richieste insieme', async () => {
  for (const espande of [true, false]) {
    const m = microsoft(TANTE, { espande });
    let ultimo;
    const r = await L.leggiTutto('CHIAVE', true, (s) => (ultimo = { ...s }), { si: false });
    intere(r);
    att(m.massimo <= 4 && m.insieme === 0, 'insieme ' + m.massimo);
    att(ultimo.fatte === 23 && ultimo.attivita === QUANTE && ultimo.allegati === 3 && r.files.length === 3, JSON.stringify(ultimo));
    att(r.liste[3].isShared && r.liste[5].tasks[0].attachments[0].file, 'condivisa e allegato');
  }
  return QUANTE + ' attività';
});
await prova('lettura: Microsoft che dice di aspettare si ascolta', async () => {
  let detto = 0;
  microsoft(TANTE, { guasto: (n) => (n % 11 === 0 ? [429, { 'Retry-After': n === 11 ? '5' : '1' }] : null) });
  const vero = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => vero(fn, ms >= 1000 ? 1 : ms);
  try {
    intere(await L.leggiTutto('CHIAVE', false, (s) => (detto = Math.max(detto, s.attesa)), { si: false }));
  } finally { globalThis.setTimeout = vero; }
  att(detto === 5, 'la pagina dice quanto si aspetta');
});
await prova('lettura: allegati negati, il resto c’è tutto e si dice', async () => {
  // 401 è quello che risponde agli account personali (27/12/2026), con tutto il resto che si legge.
  for (const allegati of [401, 403, 404, 400]) {
    microsoft(TANTE, { allegati });
    const r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
    intere(r);
    att(r.stato.negati === 3 && r.stato.saltati === 0 && r.files.length === 0 && r.liste[5].tasks[0].attachments[0].skipped === 'unreadable', allegati + ' ' + JSON.stringify(r.stato));
  }
});
await prova('lettura: accesso scaduto, rete giù, fermata', async () => {
  const codice = (opz, fermo = { si: false }) => { microsoft(TANTE, opz); return inFretta(() => L.leggiTutto('CHIAVE', true, (s) => s.fatte === 9 && opz.ferma && (fermo.si = true), fermo).then(() => 'finita', (e) => e.codice)); };
  att((await codice({ guasto: (n) => (n > 9 ? [401] : null) })) === 'accesso', '401');
  att((await codice({ guasto: (n) => (n > 9 ? 'rete' : null) })) === 'rete', 'rete');
  att((await codice({ ferma: true })) === 'annullato', 'ferma');
  att((await codice({ guasto: () => [403, {}, '{"error":{"code":"MailboxNotEnabledForRESTAPI"}}'] })) === 'casella', 'casella');
});
await prova('lettura: un singhiozzo della rete o di Microsoft non ferma niente', () => inFretta(async () => {
  for (const guai of ['rete', [500], [502]]) {
    const m = microsoft(TANTE, { guasto: (n) => (n % 6 === 0 ? guai : null) });
    const r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
    intere(r);
    att(r.files.length === 3 && !r.stato.mancate.length && m.massimo <= 4, String(guai));
  }
}));
await prova('lettura: una lista che non si lascia leggere manca lei sola, e si dice quale', async () => {
  microsoft(TANTE, { guasto: (n, p) => (p.startsWith('/L3/') ? [404, {}, '{"error":{"code":"ErrorItemNotFound"}}'] : null) });
  const r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
  att(r.liste.length === 22 && r.stato.mancate.join() === 'Lista 3' && r.stato.fatte === 23, JSON.stringify(r.stato));
});
await prova('lettura: una lista rotta in qualunque modo manca lei sola; se lo sono quasi tutte è Microsoft', () => inFretta(async () => {
  for (const stato of [400, 410, 500, 503]) {
    const m = microsoft(TANTE, { guasto: (n, p) => (p.startsWith('/L3/') ? [stato] : null) });
    const r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
    att(r.liste.length === 22 && r.stato.mancate.join() === 'Lista 3' && r.files.length === 3, stato + ' ' + JSON.stringify(r.stato));
    att(m.n < 120, 'una lista rotta non rallenta le altre: ' + m.n);
  }
  microsoft(TANTE, { guasto: (n, p) => (p && +p.split('/')[1].slice(1) > 8 ? [500] : null) });
  att((await L.leggiTutto('CHIAVE', true, () => {}, { si: false }).catch((e) => e.codice)) === 'server', 'quattordici su ventitré');
}));
await prova('lettura: elenco vuoto, più di cento allegati, file vuoto o rovinato: mai in silenzio', async () => {
  const elenco = (v) => microsoft(TANTE, { guasto: (n, p) => (p.endsWith('/T5.0/attachments') ? [200, {}, JSON.stringify({ value: v })] : null) });
  const letta = async (conFile) => {
    const r = await L.leggiTutto('CHIAVE', conFile, () => {}, { si: false });
    intere(r);
    return [r, r.liste[5].tasks[0].attachments];
  };
  elenco([]);
  let [r, a] = await letta(true);
  att(r.stato.negati === 1 && a[0].skipped === 'unreadable', 'vuoto: ' + JSON.stringify(r.stato));
  elenco(Array.from({ length: 130 }, (_, i) => ({ id: 'A' + i, name: `f${i}.txt`, size: 9 })));
  [r, a] = await letta(true);
  // Il lettore di Spuntly guarda i primi cento: devono essere quelli arrivati.
  att(a.length === 130 && a.slice(0, 100).every((x) => x.file) && a.slice(100).every((x) => x.skipped === 'too_many') && r.stato.saltati === 30, 'centotrenta: ' + JSON.stringify(r.stato));
  [r, a] = await letta(false);
  att(a.length === 130 && a.every((x) => x.skipped === 'not_requested') && r.stato.saltati === 0, 'non chiesti');
  elenco([{ id: 'A1', name: 'vuoto.txt', size: 9, contentBytes: '' }, { id: 'A2', name: 'rovinato.txt', size: 9, contentBytes: '%%%' }, { id: 'A3', name: 'zero.txt', size: 0, contentBytes: '' }]);
  [r, a] = await letta(true);
  att(a[0].skipped === 'unreadable' && a[1].skipped === 'unreadable' && a[2].file && r.stato.saltati === 2, 'vuoto e rovinato: ' + JSON.stringify(a));
});
await prova('lettura: un allegato rotto resta là e si conta; cinque di fila e non si chiedono più', () => inFretta(async () => {
  microsoft(TANTE, { guasto: (n, p) => (p.includes('T5.1/') && p.endsWith('$value') ? [500] : null) });
  let r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
  intere(r);
  att(r.stato.saltati === 1 && r.files.length === 2, JSON.stringify(r.stato));
  const pieni = TANTE.map((l) => ({ ...l, tasks: l.tasks.map((x) => ({ ...x, hasAttachments: true })) }));
  const m = microsoft(pieni, { guasto: (n, p) => (p.includes('/attachments') ? [500] : null) });
  r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
  att(r.stato.negati === QUANTE && r.files.length === 0 && m.n < 200, r.stato.negati + ' ' + m.n);
  // Dove Microsoft dà gli elenchi e nega i file, i nomi arrivano tutti; e un elenco buono azzera il conto.
  const n = microsoft(pieni, { guasto: (i, p) => (p.endsWith('$value') ? [401] : null) });
  r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
  att(r.stato.negati === 0 && r.stato.saltati === QUANTE && n.n < QUANTE + 200, 'solo i file: ' + JSON.stringify(r.stato) + ' ' + n.n);
  let giro = 0;
  let negate = 0;
  microsoft(pieni, { guasto: (i, p) => (p.endsWith('/attachments') && ++giro % 4 === 0 && ++negate ? [401] : null) });
  r = await L.leggiTutto('CHIAVE', false, () => {}, { si: false });
  att(negate > 5 && r.stato.negati === negate, 'uno su quattro: ' + r.stato.negati + ' su ' + negate);
  // Un'attività sola che dice 401 non fa perdere gli allegati delle altre.
  microsoft(TANTE, { guasto: (n, p) => (p.endsWith('/T5.1/attachments') ? [401] : null) });
  r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
  att(r.stato.negati === 1 && r.files.length === 2, JSON.stringify(r.stato));
}));
await prova('lettura: accesso scaduto mentre arrivano gli allegati, le attività ci sono tutte', async () => {
  microsoft(TANTE, { guasto: (n, p) => (p.endsWith('$value') ? [401] : null) });
  const r = await L.leggiTutto('CHIAVE', true, () => {}, { si: false });
  intere(r);
  att(r.stato.saltati === 3 && r.files.length === 0, JSON.stringify(r.stato));
});
await prova('lettura: tanti passaggi divisi in pagine, e pagine dopo che non sono di Microsoft', async () => {
  const una = (dopo, passi) => async (url) => {
    const u = new URL(url);
    const si = (v) => ({ ok: true, status: 200, headers: new Headers(), json: async () => v });
    if (u.pathname.endsWith('/lists')) return si({ value: [{ id: 'L', displayName: 'Casa' }] });
    if (u.pathname.includes('altri')) return si({ value: [{ displayName: 'p3' }] });
    if (u.searchParams.get('$skip')) return si({ value: [{ id: 'b', title: 'b' }] });
    return si({ value: [{ id: 'a', title: 'a', checklistItems: [{ displayName: 'p1' }, { displayName: 'p2' }], ...(passi ? { 'checklistItems@odata.nextLink': passi } : {}) }], ...(dopo ? { '@odata.nextLink': dopo } : {}) });
  };
  // Un indirizzo scritto un po' diverso è sempre Microsoft.
  globalThis.fetch = una('https://graph.microsoft.com/V1.0/me/todo/lists/L/tasks?$skip=1', 'https://graph.microsoft.com/v1.0/altri');
  const r = await L.leggiTutto('CHIAVE', false, () => {}, { si: false });
  att(r.liste[0].tasks.length === 2 && r.liste[0].tasks[0].checklistItems.map((c) => c.displayName).join() === 'p1,p2,p3' && !JSON.stringify(r.liste).includes('nextLink'), JSON.stringify(r.liste));
  globalThis.fetch = una('https://graph.microsoft.com.altrove.example/x');
  att((await L.leggiTutto('CHIAVE', false, () => {}, { si: false }).catch((e) => e.codice)) === 'server', 'mai una lista più corta in silenzio');
});
await prova('lettura: «Ferma» chiude anche una richiesta che non risponde', async () => {
  globalThis.fetch = (url, o) => new Promise((ok, ko) => o.signal.addEventListener('abort', () => ko(new DOMException('x', 'AbortError'))));
  const fermo = { si: false };
  const giro = L.leggiTutto('CHIAVE', false, () => {}, fermo).then(() => 'finita', (e) => e.codice);
  await new Promise((r) => setTimeout(r, 5));
  L.fermaTutto(fermo);
  att((await Promise.race([giro, new Promise((r) => setTimeout(() => r('appesa'), 500))])) === 'annullato', 'si ferma subito');
});
await prova('liste di esempio: forma di Microsoft, date vere', () => {
  const l = L.esempio(it, new Date(2026, 11, 22, 10));
  att(l.length === it.esempio.length && l[0].tasks[0].isReminderOn, 'esempio');
  att(T.promemoriaDi(l[0].tasks[0]).giorno === '2026-12-23' && T.promemoriaDi(l[0].tasks[0]).ora === '18:00' && T.giornoDi(l[0].tasks[0].dueDateTime) === '2026-12-23', 'date');
  att(T.comeIcs(l, it, { adesso: new Date(2026, 11, 22, 10), fuso: 'Europe/Rome' }).regoleLasciate === 0, 'regole');
});
await prova('ritorno: solo pagine di questo sito', () => {
  for (const p of ['/scarica-liste-microsoft-to-do', '/en/export-microsoft-to-do', '/scarica-liste-microsoft-to-do?lang=it']) att(L.nostra(p), p);
  for (const p of ['//altrove.it', 'https://altrove.it', '/\\altrove.it', '/a//b', '/a?b', '/a?lang=it&x', '/a?lang=en', 'javascript:x', null, 3]) att(!L.nostra(p), String(p));
  att(L.daRitrovare({ pathname: '/a', search: '?ref=x&lang=it' }) === '/a?lang=it' && L.daRitrovare({ pathname: '/a', search: '?ref=x' }) === '/a', 'lang=it si tiene');
});
if (process.exitCode) console.log('PROVE FALLITE'); else console.log('Tutte le prove passate.');
