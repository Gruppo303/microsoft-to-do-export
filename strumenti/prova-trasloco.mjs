// Prove dei file del trasloco da Microsoft To Do (apps/site/static/trasloco.js) e del
// dialogo con Google Attività (static/trasloco-google.js), senza browser e senza rete:
// Excel, calendario con le ripetizioni e i cambi d'ora, indirizzo per Spuntly, Google finto
// che perde richieste, rallenta e finisce la quota.
//
//   node apps/site/strumenti/prova-trasloco.mjs
//
// Con LibreOffice sul PC apre anche il file di Excel con un programma vero. Che cosa ne fanno
// Calendario e Promemoria di Apple, su Mac veri: docs/dev/trasloco-todo.md.
process.env.TZ = 'Europe/Rome';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const qui = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const T = require(join(qui, '../static/trasloco.js'));
const G = require(join(qui, '../static/trasloco-google.js'));
const V = require(join(qui, '../static/trasloco-vista.js'));
const pagina = readFileSync(join(qui, '../pagine/scarica-liste-microsoft-to-do.html'), 'utf8');
const da = pagina.indexOf('id="testi-todo">') + 16;
const t = JSON.parse(pagina.slice(da, pagina.indexOf('</script>', da)));

const dir = mkdtempSync(join(tmpdir(), 'trasloco-'));
let fallite = 0;
async function prova(nome, fn) {
  try {
    const r = await fn();
    console.log('OK ', nome, r === undefined ? '' : r);
  } catch (e) {
    fallite++;
    console.log('ERR', nome, e.stack);
  }
}
function att(c, m) {
  if (!c) throw new Error('atteso: ' + m);
}
/** Da dove i due testi cominciano a essere diversi (le liste intere sono lunghe pagine). */
const primaDiversa = (a, b) => {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `…${a.slice(Math.max(0, i - 60), i + 80)}\n   voluto …${b.slice(Math.max(0, i - 60), i + 80)}`;
};
const uguali = (a, b, m) => att(JSON.stringify(a) === JSON.stringify(b), `${m}\n   visto  ${primaDiversa(JSON.stringify(a), JSON.stringify(b))}`);

const utc = (s) => ({ dateTime: s + '.0000000', timeZone: 'UTC' });
const giorno = (g) => utc(g + 'T00:00:00');
const ogni = (pattern, range = { type: 'noEnd' }) => ({ pattern: { interval: 1, ...pattern }, range });

// Liste finte, con le cose strane che la gente ci mette.
const LISTE = [
  {
    id: 'L1', displayName: 'Casa & co <prova>', isShared: true, isOwner: true,
    tasks: [
      { id: 'a', title: '=1+1 😀 _x0041_ \u0007', status: 'notStarted', importance: 'high', createdDateTime: '2026-11-02T10:00:00Z', dueDateTime: giorno('2026-12-24'), isReminderOn: true, reminderDateTime: utc('2026-12-24T08:00:00'), body: { contentType: 'text', content: 'riga\n; , \\ fine' + ' à'.repeat(60) }, checklistItems: [{ displayName: 'uno', isChecked: true }, { displayName: 'due' }], linkedResources: [{ webUrl: 'https://example.com/a?b=1&c=2', displayName: 'Sito' }], recurrence: ogni({ type: 'weekly', interval: 2, daysOfWeek: ['thursday', 'friday'], firstDayOfWeek: 'monday' }), attachments: [{ name: 'x.pdf' }], categories: ['Spesa'] },
      { id: 'b', title: 'Affitto', status: 'notStarted', dueDateTime: giorno('2026-12-30'), recurrence: ogni({ type: 'absoluteMonthly', dayOfMonth: 30 }) },
      { id: 'c', title: 'Fine mese', status: 'inProgress', dueDateTime: giorno('2026-12-31'), isReminderOn: true, reminderDateTime: utc('2026-12-29T17:30:00'), recurrence: ogni({ type: 'absoluteMonthly', dayOfMonth: 31 }, { type: 'endDate', endDate: '2027-05-31' }) },
      { id: 'e', title: 'Solo promemoria', status: 'notStarted', isReminderOn: true, reminderDateTime: utc('2027-07-01T07:00:00') },
      { id: 'f', title: '', status: 'notStarted' },
      { id: 'g', title: 'Fatta', status: 'completed', dueDateTime: giorno('2026-10-01'), completedDateTime: giorno('2026-10-02') },
    ],
  },
  { id: 'L2', displayName: 'Vuota', isShared: true, isOwner: false, tasks: [] },
];

await prova('scelta: solo certe liste, senza le fatte, senza toccare le liste lette', () => {
  const s = T.scegli(LISTE, [0], false);
  uguali([s.length, s[0].tasks.length, LISTE[0].tasks.length], [1, 5, 6], 'conti');
  uguali(T.scegli(LISTE, null, true).length, 2, 'tutte');
});

const xlsx = join(dir, 'liste.xlsx');
await prova('excel: zip buono, XML pulito, date vere', () => {
  writeFileSync(xlsx, T.comeXlsx(LISTE, t, new Date(2026, 11, 22)));
  att(/No errors detected/.test(execFileSync('unzip', ['-t', xlsx], { encoding: 'utf8' })), 'zip');
  const leggi = (n) => execFileSync('unzip', ['-p', xlsx, n.replace(/[[\]]/g, '\\$&')], { encoding: 'utf8' });
  const st = leggi('xl/sharedStrings.xml');
  att(!/[\u0000-\u0008]/.test(st), 'caratteri vietati');
  att(st.includes('>=1+1 😀 _x005F_x0041_ <'), 'titolo com’è, senza diventare formula: ' + st.slice(0, 900));
  att(st.includes('Casa &amp; co &lt;prova&gt;'), 'caratteri da proteggere');
  att(st.includes('☑ uno\n☐ due'), 'passaggi');
  const f = leggi('xl/worksheets/sheet1.xml');
  // 24/12/2026 è il giorno 46380 di Excel; le nove di mattina (le otto in UTC) sono 0,375.
  att(f.includes('<c r="E2" s="2"><v>46380</v></c>') && f.includes('<c r="F2" s="3"><v>46380.375</v></c>'), 'date: ' + f.slice(900, 1800));
  att(f.includes('<autoFilter ref="A1:N7"/>') && f.includes('state="frozen"'), 'filtri e titoli fermi');
  att(!f.includes('<f>'), 'niente formule');
});
await prova('excel: lo apre un programma vero (LibreOffice)', () => {
  if (spawnSync('soffice', ['--version']).status !== 0) return 'saltata: LibreOffice non c’è';
  execFileSync('soffice', ['--headless', `-env:UserInstallation=file://${dir}/lo`, '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1', '--outdir', dir, xlsx], { stdio: 'ignore', env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  const uno = readFileSync(join(dir, `liste-${t.foglioAttivita}.csv`), 'utf8');
  const due = readFileSync(join(dir, `liste-${t.foglioListe}.csv`), 'utf8');
  att(uno.startsWith('Lista,Attività,') && uno.includes('=1+1 😀 _x0041_') && uno.includes('uno\n'), uno.slice(0, 300));
  att(due.includes('Casa & co <prova>,5,1,Condivisa da te') && due.includes('Vuota,0,0,'), due);
});
await prova('excel: diecimila attività con note lunghe, in fretta', () => {
  const l = [{ displayName: 'Grande', tasks: Array.from({ length: 10000 }, (_, i) => ({ id: 'x' + i, title: 'Attività ' + i, status: 'notStarted', body: { contentType: 'text', content: 'nota '.repeat(i === 7 ? 20000 : 40) + i }, dueDateTime: giorno('2027-01-' + String((i % 28) + 1).padStart(2, '0')) })) }];
  const da = Date.now();
  const z = T.comeXlsx(l, t);
  const ms = Date.now() - da;
  att(ms < 5000, ms + ' ms');
  writeFileSync(join(dir, 'g.xlsx'), z);
  const lunga = Math.max(...execFileSync('unzip', ['-p', join(dir, 'g.xlsx'), 'xl/sharedStrings.xml'], { encoding: 'utf8', maxBuffer: 1e9 }).split('<si>').map((s) => s.length));
  att(lunga < 32767 + 60, 'cella più lunga di quanto Excel accetta: ' + lunga);
  return `${ms} ms, ${(z.length / 1e6).toFixed(1)} MB`;
});

const svolgi = (s) => s.replace(/\r\n[ \t]/g, '');
const eventi = (s) => svolgi(s).split('BEGIN:VEVENT\r\n').slice(1).map((b) => Object.fromEntries(b.split('END:VEVENT')[0].split('\r\n').filter(Boolean).reverse().map((r) => [r.slice(0, r.indexOf(':')).split(';')[0], r])));
const opz = { adesso: new Date(2026, 11, 22), fuso: 'Europe/Rome' };
await prova('calendario: righe, ore, ripetizioni, descrizioni', () => {
  const r = T.comeIcs(LISTE, t, opz);
  uguali([r.file.length, r.eventi, r.senzaData, r.regoleLasciate], [1, 4, 1, 0], 'conti');
  const s = r.file[0];
  att(s.split('\r\n').every((x) => Buffer.byteLength(x) <= 75) && !/[^\r]\n/.test(s), 'righe di 75 byte con CRLF');
  const e = eventi(s);
  att(e[0].DTSTART === 'DTSTART;TZID=Europe/Rome:20261224T090000' && e[0].RRULE === 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TH,FR;WKST=MO', JSON.stringify(e[0]));
  att(e[0].SUMMARY === 'SUMMARY:=1+1 😀 _x0041_ ' || e[0].SUMMARY === 'SUMMARY:=1+1 😀 _x0041_', e[0].SUMMARY);
  att(e[0].DESCRIPTION.startsWith('DESCRIPTION:riga\\n\\; \\, \\\\ fine à') && e[0].DESCRIPTION.includes('\\n\\n☑ uno\\n☐ due\\n\\nSito: https://example.com/a?b=1&c=2') && e[0].DESCRIPTION.endsWith('\\n\\nLista: Casa & co <prova>'), e[0].DESCRIPTION);
  // Il 30 di ogni mese: a febbraio c'è l'ultimo giorno, con un evento suo.
  att(e[1].DTSTART === 'DTSTART;VALUE=DATE:20261230' && e[1].RRULE === 'RRULE:FREQ=MONTHLY;BYMONTHDAY=30', 'affitto');
  att(e[2].DTSTART === 'DTSTART;VALUE=DATE:20270228' && e[2].RRULE === 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1', 'affitto a febbraio');
  // Promemoria due giorni prima: resta il giorno della scadenza, l'avviso suona all'ora sua.
  att(e[3].RRULE === 'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20270531' && e[3].TRIGGER === 'TRIGGER:-PT1770M' && e[3].DESCRIPTION.includes('2026-12-29 18:30'), JSON.stringify(e[3]));
  // Un promemoria da solo, d'estate: le nove di Roma sono le sette in UTC.
  att(e[4].DTSTART === 'DTSTART:20270701T070000Z' && !e[4].RRULE, 'solo promemoria');
  const due = T.comeIcs(LISTE, t, opz);
  uguali(eventi(due.file[0]).map((x) => x.UID), e.map((x) => x.UID), 'stessi codici a ogni giro: importare due volte non raddoppia');
});
await prova('calendario: ogni regola di Microsoft', () => {
  const r = (p, range) => T.regolaDi(ogni(p, range), (g) => g);
  uguali(r({ type: 'daily', interval: 3 }), 'FREQ=DAILY;INTERVAL=3', 'giorni');
  uguali(r({ type: 'weekly', daysOfWeek: ['monday'] }, { type: 'numbered', numberOfOccurrences: 5 }), 'FREQ=WEEKLY;BYDAY=MO;COUNT=5', 'settimane');
  uguali(r({ type: 'relativeMonthly', index: 'last', daysOfWeek: ['friday'] }), 'FREQ=MONTHLY;BYDAY=-1FR', 'ultimo venerdì');
  uguali(r({ type: 'relativeMonthly', index: 'first', daysOfWeek: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] }), 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1', 'primo feriale');
  uguali(r({ type: 'absoluteYearly', month: 2, dayOfMonth: 29 }), 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1', '29 febbraio');
  uguali(r({ type: 'relativeYearly', month: 11, index: 'fourth', daysOfWeek: ['thursday'] }), 'FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 'quarto giovedì di novembre');
  uguali(r({ type: 'boh' }), '', 'regola sconosciuta');
  const x = T.comeIcs([{ displayName: 'L', tasks: [{ id: '1', title: 'x', status: 'notStarted', dueDateTime: giorno('2027-01-01'), recurrence: ogni({ type: 'boh' }) }] }], t, opz);
  uguali([x.eventi, x.regoleLasciate], [1, 1], 'una regola che non si sa dire si conta e resta scritta');
});
await prova('calendario: il 29 e il 30 di ogni mese, a febbraio una volta sola e mai dopo la fine', () => {
  const fai = (g, d, extra, range) => T.comeIcs([{ id: 'L', displayName: 'Casa', tasks: [{ id: 'q', title: 'Affitto', status: 'notStarted', dueDateTime: giorno(d), recurrence: ogni({ type: 'absoluteMonthly', dayOfMonth: g }, range), ...extra }] }], t, { adesso: new Date('2026-12-01T10:00:00Z') }).file[0].replace(/\r\n /g, '');
  const conOra = { isReminderOn: true, reminderDateTime: utc('2026-12-30T08:00:00') };
  writeFileSync(join(dir, 'a29.ics'), fai(29, '2026-12-29'));
  writeFileSync(join(dir, 'b30.ics'), fai(30, '2026-12-30'));
  writeFileSync(join(dir, 'c30ora.ics'), fai(30, '2026-12-30', conOra));
  writeFileSync(join(dir, 'd30fine.ics'), fai(30, '2026-12-30', {}, { type: 'endDate', endDate: '2027-01-31' }));
  writeFileSync(join(dir, 'e29ora.ics'), fai(29, '2026-12-29', { isReminderOn: true, reminderDateTime: utc('2026-12-29T08:00:00') }));
  const py = `import re,sys
from datetime import datetime
from dateutil.rrule import rrulestr
for f in sys.argv[1:]:
    g=[]
    for ev in re.findall(r'BEGIN:VEVENT.*?END:VEVENT',open(f,newline='').read(),re.S):
        st=re.search(r'DTSTART[^:]*:(\\d{8})(?:T(\\d{6}))?',ev)
        r=re.sub(r';UNTIL=(\\d{8})(T\\d{6}Z)?',lambda m:';UNTIL='+m.group(1)+'T235959',re.search(r'RRULE:(.*)\\r',ev).group(1))
        d=datetime.strptime(st.group(1)+(st.group(2) or '000000'),'%Y%m%d%H%M%S')
        via=set(re.sub('T.*','',x) for x in (re.search(r'EXDATE[^:]*:(.*)\\r',ev) or [0,''])[1].split(','))
        g+=[x for x in rrulestr(r,dtstart=d).between(datetime(2026,12,1),datetime(2029,4,1),inc=True) if x.strftime('%Y%m%d') not in via]
    print(' '.join(sorted(x.strftime('%y%m%d') for x in g if x.month in (1,2,3)) ), '|', ' '.join(sorted(set(x.strftime('%H%M') for x in g))))`;
  const v = execFileSync('python3', ['-I', '-c', py, ...['a29', 'b30', 'c30ora', 'd30fine', 'e29ora'].map((f) => join(dir, f + '.ics'))], { encoding: 'utf8' }).trim().split('\n');
  uguali(v, [
    '270129 270228 270329 280129 280229 280329 290129 290228 290329 | 0000',
    '270130 270228 270330 280130 280229 280330 290130 290228 290330 | 0000',
    '270130 270228 270330 280130 280229 280330 290130 290228 290330 | 0900',
    '270130 | 0000',
    '270129 270228 270329 280129 280229 280329 290129 290228 290329 | 0900',
  ], 'le volte vere, contate con dateutil');
});
await prova('calendario: il 29 e il 30 con intervallo, numero di volte e fine: le volte vere, febbraio compreso', () => {
  const ultimo = (a, m) => new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
  /** Le volte come le conta To Do: ogni `n` mesi, l'ultimo giorno dove quel giorno non c'è. */
  const vere = (da, g, n, volte, fine) => {
    const out = [];
    for (let k = 0; k < (volte || 1000); k++) {
      const m = +da.slice(5, 7) - 1 + k * n;
      const a = +da.slice(0, 4) + Math.floor(m / 12);
      const d = k ? `${a}-${String((m % 12) + 1).padStart(2, '0')}-${String(Math.min(g, ultimo(a, m % 12))).padStart(2, '0')}` : da;
      if (d > (fine || '2036-01-01')) break;
      out.push(d.replaceAll('-', '').slice(2));
    }
    return out.join(' ');
  };
  const casi = [];
  for (const [g, da] of [[30, '2026-11-30'], [30, '2026-12-30'], [29, '2026-08-29'], [29, '2027-02-28'], [30, '2027-01-30'], [30, '2028-02-29'], [29, '2028-02-29'], [30, '2027-02-28']])
    for (const n of [1, 2, 3, 5, 6, 7, 12, 24])
      for (const [volte, fine] of [[0, ''], [1, ''], [4, ''], [30, ''], [0, '2027-02-27'], [0, '2030-02-28'], [0, '2032-03-01']]) if (!fine || fine >= da) casi.push([g, da, n, volte, fine]);
  casi.forEach(([g, da, n, volte, fine], i) => {
    const range = volte ? { type: 'numbered', numberOfOccurrences: volte } : fine ? { type: 'endDate', endDate: fine } : { type: 'noEnd' };
    const r = T.comeIcs([{ id: 'L', tasks: [{ id: 'q', title: 'x', status: 'notStarted', dueDateTime: giorno(da), recurrence: ogni({ type: 'absoluteMonthly', interval: n, dayOfMonth: g }, range) }] }], t, opz);
    writeFileSync(join(dir, `m${i}.ics`), r.file[0].replace(/\r\n /g, ''));
  });
  const py = `import re,sys
from datetime import datetime
from dateutil.rrule import rrulestr
for i in range(int(sys.argv[2])):
    g=[]
    for ev in re.findall(r'BEGIN:VEVENT.*?END:VEVENT',open(sys.argv[1]+'/m%d.ics'%i,newline='').read(),re.S):
        d=datetime.strptime(re.search(r'DTSTART[^:]*:(\\d{8})',ev).group(1),'%Y%m%d')
        r=re.search(r'RRULE:(.*)\\r',ev).group(1)
        # L'inizio conta come prima volta anche quando la regola non lo tocca (RFC 5545).
        c=re.search(r';COUNT=(\\d+)',r)
        q=list(x for x in rrulestr(re.sub(';COUNT=.*','',r),dtstart=d).between(d,datetime(2036,1,1),inc=True))
        if d not in q: q=[d]+q
        if c: q=q[:int(c.group(1))]
        via=(re.search(r'EXDATE[^:]*:(.*)\\r',ev) or [0,''])[1].split(',')
        g+=[x for x in q if x.year<2036 and x.strftime('%Y%m%d') not in via]
    print(' '.join(sorted(x.strftime('%y%m%d') for x in g)))`;
  const v = execFileSync('python3', ['-I', '-c', py, dir, String(casi.length)], { encoding: 'utf8' }).split('\n');
  casi.forEach(([g, da, n, volte, fine], i) => uguali(v[i], vere(da, g, n, volte, fine), `il ${g} ogni ${n} mesi da ${da}, volte ${volte}, fine ${fine}`));
  return casi.length + ' casi';
});
await prova('tabella: ogni colonna ha la sua cella, collegamenti e allegati compresi', () => {
  const righe = T.comeCsv([{ displayName: 'L', tasks: [{ title: 'x', status: 'notStarted', linkedResources: [{ webUrl: 'https://a.example/b' }], attachments: [{ name: 'foto.jpg', file: 'attachments/1.bin' }, { name: 'video.mov', skipped: 'too_big' }, { name: null }] }] }], t).split('\r\n');
  uguali(righe[1].split(t.separatore).slice(11), ['', 'https://a.example/b', `"foto.jpg\nvideo.mov (${t.rimasto})\n${t.allegatoIgnoto}"`], 'in fondo');
  uguali(righe[1].split(t.separatore).length, righe[0].split(t.separatore).length, 'colonne');
});
await prova('elenchi: la virgola è quella della scrittura', () => {
  const l = { displayName: 'L', tasks: [{ title: 'x', status: 'notStarted', recurrence: { pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday', 'friday'] } } }] };
  for (const [lingua, virgola] of [['it', ', '], ['ja', '、'], ['zh', '、'], ['tw', '、'], ['ar', '، ']]) {
    const f = lingua === 'it' ? pagina : readFileSync(join(qui, `../lingue/${lingua}/scarica-liste-microsoft-to-do.html`), 'utf8');
    const da = f.indexOf('id="testi-todo">') + 16;
    const suoi = JSON.parse(f.slice(da, f.indexOf('</script>', da)));
    const testo = T.comeMarkdown([l], suoi);
    att(testo.includes(suoi.giorni.monday + virgola + suoi.giorni.friday), `${lingua}: ${testo}`);
  }
});
await prova('excel: gli allegati rimasti in To Do hanno un foglio loro, anche di ciò che non si porta', () => {
  const negato = [{ name: null, file: null, skipped: 'unreadable' }];
  const lette = [{ displayName: 'Casa', tasks: [
    { title: 'Aperta', status: 'notStarted', attachments: negato },
    { title: 'Già fatta', status: 'completed', attachments: [{ name: 'fattura.pdf', skipped: 'too_big' }, { name: 'arrivato.txt', file: 'attachments/1.bin' }] },
    { title: 'Senza sceglierli', status: 'notStarted', attachments: [{ name: 'x.txt', skipped: 'not_requested' }] },
  ] }];
  uguali(T.rimastiDi(lette).map((r) => r.attivita.title + ' ' + r.file.length), ['Aperta 1', 'Già fatta 1'], 'quali');
  const f = join(dir, 'rimasti.xlsx');
  writeFileSync(f, T.comeXlsx(T.scegli(lette, null, false), t, null, lette));
  att(/No errors detected/.test(execFileSync('unzip', ['-t', f], { encoding: 'utf8' })), 'zip');
  const leggi = (n) => execFileSync('unzip', ['-p', f, n], { encoding: 'utf8' });
  att(leggi('xl/worksheets/sheet3.xml').includes('<autoFilter ref="A1:D3"/>'), 'due righe e i titoli');
  att(leggi('xl/sharedStrings.xml').includes(`fattura.pdf (${t.rimasto})`), 'quella già fatta, col nome');
  att(!execFileSync('unzip', ['-l', xlsx], { encoding: 'utf8' }).includes('sheet3') || T.rimastiDi(LISTE).length, 'senza allegati rimasti niente foglio');
  uguali(T.comeCsv([{ displayName: 'L', tasks: [{ title: 'x', status: 'notStarted', attachments: [{ name: null, file: 'attachments/7.bin' }] }] }], t).split('\r\n')[1].split(t.separatore).pop(), '7.bin', 'arrivato senza nome: non è rimasto');
  if (spawnSync('soffice', ['--version']).status !== 0) return 'LibreOffice non c’è';
  execFileSync('soffice', ['--headless', `-env:UserInstallation=file://${dir}/lo`, '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1', '--outdir', dir, f], { stdio: 'ignore', env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  att(readFileSync(join(dir, `rimasti-${t.foglioRimasti}.csv`), 'utf8').includes('Casa,Già fatta,'), 'LibreOffice lo apre');
});
await prova('excel: una nota che in una cella non ci sta si conta', () => {
  const l = [{ tasks: [40000, 100].map((n) => ({ title: 'x', body: { contentType: 'text', content: 'n'.repeat(n) } })) }];
  uguali(T.corteXlsx(l), 1, 'una su due');
});
await prova('calendario: nota lunghissima, restano passaggi, promemoria e lista', () => {
  const r = T.comeIcs([{ id: 'L', displayName: 'Casa', tasks: [{ id: 'q', title: 'x', status: 'notStarted', dueDateTime: giorno('2026-12-30'), body: { contentType: 'text', content: 'z'.repeat(9800) }, checklistItems: [{ displayName: 'ultimo passo' }] }] }], t);
  const d = /DESCRIPTION:(z.*)/.exec(r.file[0].replace(/\r\n /g, ''))[1];
  att(r.corte === 1 && d.includes('ultimo passo') && d.includes('Lista: Casa') && d.length < 8100, d.slice(-80));
});
await prova('calendario: «nella copia completa» solo per gli allegati che ci sono davvero', () => {
  const con = (attachments) => T.comeIcs([{ id: 'L', displayName: 'Casa', tasks: [{ id: 'q', title: 'x', status: 'notStarted', dueDateTime: giorno('2026-12-30'), attachments }] }], t).file[0].replace(/\r\n /g, '').replace(/\\,/g, ',');
  const uno = con([{ name: 'a.jpg', file: 'attachments/1.bin' }, { name: null, skipped: 'unreadable' }]);
  att(uno.includes(t.allegatiRimasti + ' a.jpg\\n') && uno.includes(t.allegatoIgnoto), uno);
  const niente = con([{ name: null, skipped: 'unreadable' }]);
  att(!niente.includes(t.allegatiRimasti) && niente.includes(t.allegatoIgnoto), niente);
});
await prova('testo: una «İ» non sposta il taglio dei blocchi di stile', () => {
  uguali(T.testoDi({ contentType: 'html', content: '<p>İİİİİİİİ İzmir</p><STYLE>p{color:red}</STYLE><p>fine</p>' }), 'İİİİİİİİ İzmir\nfine', 'turco');
  // Gli indirizzi dei collegamenti restano, senza ripeterli; le celle non si incollano.
  uguali(T.testoDi({ contentType: 'html', content: '<div>Vedi <a class="x" href="https://example.com/doc?x=1&amp;y=2"><b>il documento</b></a> e <a href=\'https://example.com/\'>https://example.com</a>, <a href="mailto:a@example.com">scrivi</a>, <a href="javascript:alert(1)">no</a> <a>niente</a></div><table><tr><td>Latte</td><td>2</td></tr></table>' }), 'Vedi il documento (https://example.com/doc?x=1&y=2) e https://example.com, scrivi (a@example.com), no niente\nLatte 2', 'collegamenti');
});
await prova('promemoria nell’ora che c’è due volte: l’istante è quello di Microsoft', () => {
  const p = T.promemoriaDi({ isReminderOn: true, reminderDateTime: utc('2027-10-31T01:30:00') });
  uguali([p.ms, p.ora], [Date.UTC(2027, 9, 31, 1, 30), '02:30'], 'ottobre a Roma');
});
await prova('zip per spuntly: solo le liste scelte e i loro allegati', () => {
  const letto = { liste: [{ id: '1', displayName: 'Casa', tasks: [{ id: 'a', title: 'x', status: 'notStarted', attachments: [{ name: 'a.jpg', file: 'attachments/1.bin' }] }, { id: 'c', title: 'fatta', status: 'completed', attachments: [{ name: 'c.jpg', file: 'attachments/3.bin' }] }] }, { id: '2', displayName: 'Avvocato', tasks: [{ id: 'b', title: 'segreta', status: 'notStarted', attachments: [{ name: 'b.jpg', file: 'attachments/2.bin' }] }] }], files: [1, 2, 3].map((n) => ({ nome: `attachments/${n}.bin`, dati: new Uint8Array([n]) })) };
  const s = T.soloQueste(letto, T.scegli(letto.liste, [0], false));
  uguali([s.liste.map((l) => l.displayName), s.files.map((f) => f.nome)], [['Casa'], ['attachments/1.bin']], 'niente di ciò che si è tolto');
  att(!Buffer.from(T.pacchetto(s, t)).toString('latin1').includes('segreta'), 'neanche nella tabella');
});
await prova('calendario: il cambio dell’ora in fusi diversi', () => {
  const prog = `process.env.TZ=process.argv[1];const T=require(${JSON.stringify(join(qui, '../static/trasloco.js'))});
    const r=T.comeIcs([{tasks:[{id:'1',title:'x',status:'notStarted',isReminderOn:true,reminderDateTime:{dateTime:'2027-01-10T15:00:00',timeZone:'UTC'}}]}],{promemoria:'p',senzaTitolo:'x',nomeCalendario:'n',colonne:['l']},{adesso:new Date(Date.UTC(2026,11,22)),fuso:process.argv[1]});
    console.log(r.file[0].split('\\r\\n').filter(x=>/^(RRULE|RDATE|TZOFFSETTO|DTSTART:2)/.test(x)).join('|'));`;
  const di = (tz) => execFileSync(process.execPath, ['-e', prog, tz], { encoding: 'utf8', env: { ...process.env, TZ: tz } }).trim();
  uguali(di('Europe/Rome'), 'TZOFFSETTO:+0100|DTSTART:20250330T020000|TZOFFSETTO:+0200|RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU|DTSTART:20251026T030000|TZOFFSETTO:+0100|RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU|DTSTART:20270110T150000Z', 'Roma');
  uguali(di('America/New_York'), 'TZOFFSETTO:-0500|DTSTART:20250309T020000|TZOFFSETTO:-0400|RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU|DTSTART:20251102T020000|TZOFFSETTO:-0500|RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU|DTSTART:20270110T150000Z', 'New York');
  uguali(di('Asia/Tokyo'), 'TZOFFSETTO:+0900|DTSTART:20270110T150000Z', 'Tokyo');
  att(di('Asia/Kolkata').startsWith('TZOFFSETTO:+0530'), 'India');
  const m = di('Africa/Casablanca');
  att(m.includes('RDATE:'), 'Marocco, dove il cambio segue la luna: date una per una');
});
await prova('calendario: più file quando uno sarebbe troppo grande per Google', () => {
  const l = [{ displayName: 'L', tasks: Array.from({ length: 3000 }, (_, i) => ({ id: 'k' + i, title: 'x' + i, status: 'notStarted', dueDateTime: giorno('2027-03-01'), body: { contentType: 'text', content: 'n'.repeat(700) } })) }];
  const r = T.comeIcs(l, t, opz);
  att(r.file.length === 4 || r.file.length === 3, r.file.length + ' file');
  att(r.file.every((f) => Buffer.byteLength(f) < 1e6 && f.startsWith('BEGIN:VCALENDAR') && f.endsWith('END:VCALENDAR\r\n')), 'ognuno intero e sotto 1 MB');
  uguali(r.file.reduce((n, f) => n + eventi(f).length, 0), 3000, 'nessuno perso');
  uguali(new Set(r.file.flatMap((f) => eventi(f).map((e) => e.UID))).size, 3000, 'codici tutti diversi');
});

await prova('promemoria di apple: una riga per attività da fare, date scritte, passaggi aperti sotto', () => {
  const r = T.perPromemoria(LISTE[0], t).split('\n');
  uguali(r, [
    '=1+1 😀 _x0041_ \u0007 (scade il 24 dic 2026, 09:00, ogni 2 settimane (gio, ven), importante)',
    '↳ due',
    'Affitto (scade il 30 dic 2026, ogni mese)',
    'Fine mese (scade il 31 dic 2026, promemoria 29 dic 2026, 18:30, ogni mese)',
    'Solo promemoria (promemoria 1 lug 2027, 09:00)',
    'Attività senza titolo',
  ], 'righe');
  uguali(T.perPromemoria({ tasks: [{ title: 'su\ndue righe', status: 'notStarted' }] }, t), 'su due righe', 'un titolo non diventa due promemoria');
  uguali(T.perPromemoria(LISTE[1], t), '', 'vuota');
});

await prova('spuntly: le liste vanno come file, lo zip solo se ci sono allegati', () => {
  const scelte = T.scegli(LISTE, null, false).map((l) => ({ ...l, tasks: l.tasks.map((a) => ({ ...a, attachments: [] })) }));
  const solo = T.perArchivio({ liste: scelte, files: [{ nome: 'attachments/1.bin', dati: T.utf8('di un’altra lista') }] }, scelte);
  uguali([solo.nome, solo.parti.length], ['todo.json', 1], 'senza allegati suoi: il JSON');
  const doc = JSON.parse(Buffer.from(solo.parti[0]).toString('utf8'));
  att(doc.format === 'spuntly-todo-export' && doc.version === 1 && doc.lists[0].tasks[0].title.startsWith('=1+1 😀'), 'documento');
  scelte[0].tasks[0].attachments = [{ name: 'a.txt', file: 'attachments/1.bin' }];
  uguali(T.perArchivio({ liste: scelte, files: [{ nome: 'attachments/1.bin', dati: T.utf8('suo') }] }, scelte).nome, 'todo.zip', 'con un allegato');
  uguali(T.senzaAllegati(scelte)[0].tasks[0].attachments, [], 'senza');
  uguali(scelte[0].tasks[0].attachments.length, 1, 'le liste di partenza restano intere');
});

// --- Google Attività finto --------------------------------------------------------------

/** `guasti(n, metodo, percorso)` → 'rete' | 'rete-dopo' | numero di stato | [stato, testo] | null. */
function google(guasti = () => null, conto = 'l') {
  const g = { liste: [], n: 0, insieme: 0, massimo: 0, chiavi: new Set() };
  const nuovo = (l, corpo, parent) => {
    const x = { id: 't' + ++g.id_, ...corpo, parent: parent || undefined };
    l.items.unshift(x);
    return x;
  };
  g.id_ = 0;
  g.chiama = async (url, o) => {
    const n = ++g.n;
    g.insieme++;
    g.massimo = Math.max(g.massimo, g.insieme);
    await new Promise((r) => setTimeout(r, Math.random() * 2));
    g.insieme--;
    g.chiavi.add(o.headers.Authorization);
    const u = new URL(url);
    att(u.origin === 'https://tasks.googleapis.com' && o.credentials === 'omit', 'solo Google, senza cookie');
    const p = u.pathname.replace('/tasks/v1', '');
    const guasto = guasti(n, o.method, p);
    if (guasto === 'rete') throw new TypeError('Failed to fetch');
    if (Array.isArray(guasto)) return { ok: false, status: guasto[0], text: async () => guasto[1] };
    if (typeof guasto === 'number' && guasto < 500) return { ok: false, status: guasto, text: async () => '{}' };
    let j;
    if (p === '/users/@me/lists') {
      if (o.method === 'GET') j = { items: g.liste.map(({ id, title }) => ({ id, title })) };
      else {
        const l = { id: conto + '/' + ++g.id_, title: JSON.parse(o.body).title, items: [] };
        g.liste.push(l);
        j = { id: l.id, title: l.title };
      }
    } else if (p.startsWith('/users/@me/lists/')) {
      j = g.liste.find((x) => x.id === decodeURIComponent(p.slice(17)));
      if (!j) return { ok: false, status: 404, text: async () => '{"error":{"code":404,"message":"Task list not found."}}' };
    } else {
      const m = /^\/lists\/([^/]+)\/tasks$/.exec(p);
      const l = g.liste.find((x) => x.id === decodeURIComponent(m[1]));
      if (!l) return { ok: false, status: 404, text: async () => '{"error":{"code":404,"message":"Task list not found."}}' };
      if (o.method === 'GET') {
        const da = Number(u.searchParams.get('pageToken') || 0);
        j = { items: l.items.slice(da, da + 100), nextPageToken: da + 100 < l.items.length ? String(da + 100) : undefined };
      } else {
        const c = JSON.parse(o.body);
        const padre = u.searchParams.get('parent');
        att(!padre || l.items.some((x) => x.id === padre), 'il padre esiste');
        att(c.title.length <= 1024 && (c.notes || '').length <= 8192 && (!c.due || /^\d{4}-\d\d-\d\dT00:00:00\.000Z$/.test(c.due)), 'misure di Google');
        j = nuovo(l, c, padre);
      }
    }
    // L'attività è arrivata, ma la risposta si è persa.
    if (guasto === 'rete-dopo') throw new TypeError('Failed to fetch');
    if (typeof guasto === 'number') return { ok: false, status: guasto, text: async () => '{}' };
    return { ok: true, status: 200, text: async () => JSON.stringify(j) };
  };
  // Come le mostra Google: prima i padri nell'ordine, sotto ognuno i suoi passaggi.
  g.vista = () => g.liste.map((l) => [l.title, l.items.filter((x) => !x.parent).map((x) => [x.title, l.items.filter((y) => y.parent === x.id).map((y) => (y.status === 'completed' ? '✓' : '') + y.title)])]);
  return g;
}
const TANTE = Array.from({ length: 6 }, (_, i) => ({ id: 'l' + i, displayName: i === 3 ? 'Casa' : 'Lista ' + i, tasks: Array.from({ length: 30 }, (_, k) => ({ id: `${i}-${k}`, title: `Attività ${i}.${k}`, status: k % 7 ? 'notStarted' : 'completed', checklistItems: k % 5 ? [] : [{ displayName: 'uno', isChecked: true }, { displayName: 'due' }, { displayName: 'tre' }] })) }));
const VOLUTA = (nomi) => TANTE.map((l, i) => [nomi ? nomi[i] : l.displayName, l.tasks.map((a) => [a.title, a.checklistItems.map((c) => (c.isChecked ? '✓' : '') + c.displayName)])]).sort();
const subito = () => Promise.resolve();

await prova('google: «Ferma» chiude anche una richiesta che non risponde, e la chiave torna a Google', async () => {
  const g = google();
  let appesa = 0;
  const chiama = (url, o) =>
    o.method === 'POST' && /tasks$/.test(new URL(url).pathname)
      ? new Promise((_, no) => {
          appesa++;
          o.signal.addEventListener('abort', () => no(new DOMException('stop', 'AbortError')));
        })
      : g.chiama(url, o);
  const x = G.trasloco(TANTE.slice(0, 1), t, chiama, subito);
  const giro = x.vai('CHIAVE', () => {}).then(() => 'finito', (e) => e.codice);
  while (!appesa) await new Promise((r) => setTimeout(r, 5));
  x.ferma();
  uguali(await Promise.race([giro, new Promise((r) => setTimeout(() => r('appeso'), 2000))]), 'annullato', 'si ferma');
  let visto = null;
  await G.restituisci('CHIAVE', async (url, o) => {
    visto = [url, o.method, String(o.body)];
    throw new TypeError('Failed to fetch');
  });
  uguali(visto, ['https://oauth2.googleapis.com/revoke', 'POST', 'token=CHIAVE'], 'la chiave si restituisce, e se la rete manca non succede niente');
});
// Tagliata da «Ferma» dopo che Google l'aveva creata: chi riprende la cerca prima di rifarla.
await prova('google: fermato a metà di una creazione e ripreso, niente doppioni', async () => {
  const g = google();
  let n = 0;
  let x = null;
  const chiama = async (url, o) => {
    const r = await g.chiama(url, o);
    if (o.method === 'POST' && ++n === 9) {
      x.ferma();
      throw new DOMException('stop', 'AbortError');
    }
    return r;
  };
  x = G.trasloco(TANTE, t, chiama, subito);
  uguali(await x.vai('A', () => {}).catch((e) => e.codice), 'annullato', 'fermato');
  await x.vai('B', () => {});
  uguali(g.vista().sort(), VOLUTA(), 'una volta sola');
});
await prova('google: titolo, note, giorno, fatto', () => {
  const c = G.corpoDi(LISTE[0].tasks[0], t);
  att(c.due === '2026-12-24T00:00:00.000Z' && c.title.startsWith('=1+1 😀'), JSON.stringify(c));
  att(c.notes.includes('Sito: https://example.com/a?b=1&c=2') && c.notes.includes('2026-12-24 09:00') && c.notes.includes('ogni 2 settimane') && !c.notes.includes('☐'), c.notes);
  att(G.corpoDi(LISTE[0].tasks[4], t).title === t.senzaTitolo, 'senza titolo');
  att(G.corpoDi({ title: '😀'.repeat(900), body: { contentType: 'text', content: '😀'.repeat(9000) } }, t).notes.length <= 8192, 'lunghezze');
});
await prova('google: ordine, passaggi, al più quattro richieste insieme', async () => {
  const g = google();
  g.liste.push({ id: 'vecchia', title: 'casa', items: [] });
  const s = await G.trasloco(TANTE, t, g.chiama, subito).vai('CHIAVE', () => {});
  uguali([s.fatte, s.totale], [288, 288], 'conti');
  uguali(g.vista().filter((l) => l[0] !== 'casa').sort(), VOLUTA(TANTE.map((l) => (l.displayName === 'Casa' ? 'Casa (To Do)' : l.displayName))), 'tutto al suo posto, la lista che c’era non si tocca');
  att(g.massimo <= 4, 'insieme: ' + g.massimo);
});
await prova('google: rete che cade e risposte perse, mai un doppione', async () => {
  for (const passo of [7, 11, 13, 29]) {
    const g = google((n, m) => (m === 'POST' && n % passo === 0 ? ['rete', 'rete-dopo', 503][Math.floor(n / passo) % 3] : null));
    await G.trasloco(TANTE, t, g.chiama, subito).vai('CHIAVE', () => {});
    uguali(g.vista().sort(), VOLUTA(), 'una su ' + passo);
  }
});
await prova('google: la rete resta giù, chi riprende dopo non trova doppioni', async () => {
  // Giù dalla richiesta `da`, che però a Google era arrivata; torna su solo quando si riprende.
  for (const da of [2, 3, 6, 10, 40, 120, 250]) {
    let giu = true;
    const g = google((n, m) => (!giu || n < da ? null : n === da && m === 'POST' ? 'rete-dopo' : 'rete'));
    const tr = G.trasloco(TANTE, t, g.chiama, subito);
    let e = null;
    await tr.vai('UNA', () => {}).catch((x) => (e = x));
    att(e && e.codice === 'rete', 'si ferma e lo dice: ' + (e && e.codice));
    giu = false;
    const s = await tr.vai('DUE', () => {});
    uguali([s.fatte, g.vista().sort()], [288, VOLUTA()], 'giù dalla richiesta ' + da);
  }
  // «Ferma» proprio mentre una risposta si perde.
  let tr;
  const g = google((n, m) => (n === 30 && m === 'POST' ? (tr.ferma(), 'rete-dopo') : null));
  tr = G.trasloco(TANTE, t, g.chiama, subito);
  await tr.vai('UNA', () => {}).catch(() => {});
  await tr.vai('DUE', () => {});
  uguali(g.vista().sort(), VOLUTA(), 'fermata mentre una si perdeva');
});
await prova('google: note troppo lunghe, si accorcia la nota e mai la data; lo si conta', async () => {
  const g = google();
  const a = { id: 'x', title: 'Lunga', status: 'notStarted', isReminderOn: true, reminderDateTime: utc('2027-01-10T08:00:00'), recurrence: ogni({ type: 'daily' }), body: { contentType: 'text', content: 'parola '.repeat(1400) } };
  const s = await G.trasloco([{ id: 'L', displayName: 'Casa', tasks: [a, { id: 'y', title: 'Corta', status: 'notStarted' }] }], t, g.chiama, subito).vai('C', () => {});
  const n = g.liste[0].items.find((x) => x.title === 'Lunga').notes;
  att(n.length <= 8192 && n.includes('parola…') === false && n.includes('promemoria: 2027-01-10 09:00') && n.endsWith('si ripete: ogni giorno') && n.includes('…'), n.slice(-120));
  uguali(s.corte, 1, 'contate');
});
await prova('google: accesso scaduto a metà, si riprende da lì con la chiave nuova', async () => {
  let scaduta = true;
  const g = google((n) => (scaduta && n > 150 ? 401 : null));
  const tr = G.trasloco(TANTE, t, g.chiama, subito);
  let e = null;
  await tr.vai('UNA', () => {}).catch((x) => (e = x));
  att(e && e.codice === 'accessoGoogle', 'si ferma con le sue parole');
  scaduta = false;
  const s = await tr.vai('DUE', () => {});
  uguali([s.fatte, g.vista().sort()], [288, VOLUTA()], 'finita, senza doppioni');
});
await prova('google: ferma e riprendi', async () => {
  const g = google();
  const tr = G.trasloco(TANTE, t, g.chiama, subito);
  let e = null;
  await tr.vai('UNA', (s) => s.fatte === 60 && tr.ferma()).catch((x) => (e = x));
  att(e && e.codice === 'annullato', 'fermato');
  await tr.vai('UNA', () => {});
  uguali(g.vista().sort(), VOLUTA(), 'finita, senza doppioni');
});
await prova('google: rallenta e poi va; la quota del giorno si dice subito', async () => {
  let g = google((n) => (n % 9 === 0 ? [429, '{"error":{"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded for quota metric \'Queries\' and limit \'Queries per minute per user\'"}}'] : null));
  await G.trasloco(TANTE, t, g.chiama, subito).vai('C', () => {});
  uguali(g.vista().sort(), VOLUTA(), 'rallentato');
  g = google((n) => (n > 20 ? [429, '{"error":{"message":"Quota exceeded for quota metric \'Queries\' and limit \'Queries per day\' of service"}}'] : null));
  let e = null;
  await G.trasloco(TANTE, t, g.chiama, subito).vai('C', () => {}).catch((x) => (e = x));
  att(e.codice === 'quotaGoogle' && g.n < 40, e.codice + ' ' + g.n);
  g = google(() => [403, '{"error":{"status":"PERMISSION_DENIED","message":"Request had insufficient authentication scopes."}}']);
  await G.trasloco(TANTE, t, g.chiama, subito).vai('C', () => {}).catch((x) => (e = x));
  uguali(e.codice, 'permessoGoogle', 'permesso');
});

await prova('google: un secondo clic mentre porta non fa partire un altro giro', async () => {
  const g = google();
  const tr = G.trasloco(TANTE, t, g.chiama, subito);
  let secondo;
  await tr.vai('UNO', (s) => s.fatte === 40 && !secondo && (secondo = tr.vai('DUE', () => {}).catch((e) => e.codice)));
  uguali([await secondo, g.vista().sort()], ['corre', VOLUTA()], 'uno solo');
});
await prova('google: chi riprende con altre liste scelte porta solo quello che manca', async () => {
  const g = google();
  const tr = G.trasloco(TANTE.slice(0, 5), t, g.chiama, subito);
  await tr.vai('X', (s) => s.fatte === 100 && tr.ferma()).catch(() => {});
  tr.scegli(TANTE.slice(1, 6));
  att(tr.stato.totale === 240 && tr.stato.fatte < 100 && tr.stato.fatte > 0, 'conti delle liste di adesso: ' + JSON.stringify(tr.stato));
  let s = await tr.vai('X', () => {});
  uguali([s.fatte, s.totale], [240, 240], 'arrivate');
  tr.scegli(TANTE);
  s = await tr.vai('X', () => {});
  uguali([s.fatte, g.vista().sort()], [288, VOLUTA()], 'ogni lista una volta sola, nessuna «(To Do)»');
  const prima = g.n;
  await tr.vai('X', () => {});
  uguali([g.n - prima, g.vista().sort()], [1, VOLUTA()], 'rifatto subito dopo «Fatto»: niente di nuovo');
  // Prima senza le fatte, poi con: arrivano solo quelle.
  const g2 = google();
  const tr2 = G.trasloco(T.scegli(TANTE, null, false), t, g2.chiama, subito);
  await tr2.vai('X', () => {});
  tr2.scegli(T.scegli(TANTE, null, true));
  await tr2.vai('X', () => {});
  uguali(g2.liste.map((l) => [l.title, l.items.map((x) => (x.parent || '') + x.title).sort().length, new Set(l.items.filter((x) => !x.parent).map((x) => x.title)).size]).sort(), TANTE.map((l) => [l.displayName, 48, 30]).sort(), 'nessun doppione');
});
await prova('google: un 5xx dopo tanti «rallenta» è sempre in dubbio, mai rifatto alla cieca', async () => {
  for (const [dove, elenco] of [['/tasks', false], ['/users/@me/lists', true]]) {
    let k = 0;
    let giu = true;
    // Sei volte «rallenta», poi un errore a creazione avvenuta, poi giù del tutto.
    const g = google((n, m, p) => (!giu ? null : m === 'POST' && p.endsWith(dove) && p.startsWith('/users') === elenco ? (++k <= 6 ? 429 : k === 7 ? 500 : 503) : k > 6 ? 401 : null));
    const tr = G.trasloco([{ id: 'L', displayName: 'Casa', tasks: [{ id: 'a', title: 'Una' }] }], t, g.chiama, subito);
    let e;
    await tr.vai('X', () => {}).catch((x) => (e = x));
    att(e, 'si ferma');
    giu = false;
    await tr.vai('X', () => {});
    uguali(g.vista(), [['Casa', [['Una', []]]]], 'una sola: ' + dove);
  }
});
await prova('google: chi riprende con un altro account comincia lì, e tornando al primo riprende', async () => {
  const A = google(undefined, 'A');
  const B = google(undefined, 'B');
  A.liste.push({ id: 'A0', title: 'Le mie attività', items: [] });
  B.liste.push({ id: 'B0', title: 'Le mie attività', items: [] });
  const tr = G.trasloco(TANTE, t, (u, o) => (o.headers.Authorization === 'Bearer A' ? A : B).chiama(u, o), subito);
  const senzaSua = (g) => g.vista().filter((l) => l[0] !== 'Le mie attività').sort();
  await tr.vai('A', (s) => s.fatte === 100 && tr.ferma()).catch(() => {});
  let s = await tr.vai('B', () => {});
  uguali([s.fatte, senzaSua(B)], [288, VOLUTA()], 'tutto nel secondo');
  s = await tr.vai('A', () => {});
  uguali([s.fatte, senzaSua(A)], [288, VOLUTA()], 'e il primo si finisce senza doppioni');
});
await prova('google: una lista tolta da Google nel frattempo si rifà', async () => {
  const g = google();
  g.liste.push({ id: 'mia', title: 'Le mie attività', items: [] });
  const tr = G.trasloco(TANTE, t, g.chiama, subito);
  await tr.vai('X', (s) => s.fatte === 100 && tr.ferma()).catch(() => {});
  g.liste.splice(1, 1);
  await tr.vai('X', () => {});
  uguali(g.vista().filter((l) => l[0] !== 'Le mie attività').sort(), VOLUTA(), 'intera, con il suo nome');
});
await prova('google: «User Rate Limit Exceeded» fa aspettare, non ferma', async () => {
  const g = google((n) => (n % 30 === 0 ? [403, '{"error":{"code":403,"message":"User Rate Limit Exceeded","errors":[{"domain":"usageLimits","reason":"userRateLimitExceeded"}]}}'] : null));
  await G.trasloco(TANTE, t, g.chiama, subito).vai('X', () => {});
  uguali(g.vista().sort(), VOLUTA(), 'arriva tutto');
});
await prova('google: cento traslochi con titoli uguali, perdite a caso e riprese con scelte diverse', async () => {
  for (let seme = 1; seme <= 100; seme++) {
    let x = (seme * 7919) % 2147483647;
    const r = () => (x = (x * 48271) % 2147483647) / 2147483647;
    const L = [0, 1, 2].map((i) => ({ id: 'l' + i, displayName: 'Casa', tasks: Array.from({ length: 12 }, (_, k) => ({ id: i + '-' + k, title: 'Uguale' + (k % 2), checklistItems: Array.from({ length: k % 4 }, () => ({ displayName: 'passo' })) })) }));
    const g = google((n, m) => {
      const v = r();
      return m === 'POST' ? (v < 0.08 ? 'rete-dopo' : v < 0.12 ? 'rete' : v < 0.2 ? 503 : v < 0.23 ? 401 : v < 0.26 ? 429 : null) : v < 0.05 ? 'rete' : v < 0.08 ? 401 : null;
    });
    const tr = G.trasloco(L, t, g.chiama, subito);
    let ok = false;
    for (let i = 0; i < 80 && !ok; i++) {
      tr.scegli(i % 3 === 2 ? L.slice(i % 2) : L);
      ok = await tr.vai('X', () => {}).then(() => tr.stato.totale === 90, () => false);
    }
    uguali([ok, g.liste.length, g.liste.reduce((n, l) => n + l.items.length, 0)], [true, 3, 90], 'seme ' + seme);
  }
});

await prova('«Così le vedi in Spuntly»: le sezioni di «Da fare», coi giorni di questo computer', () => {
  const utc = (x) => ({ dateTime: x + '.0000000', timeZone: 'UTC' });
  const a = (title, x = {}) => ({ id: title, title, status: 'notStarted', importance: 'normal', ...x });
  const adesso = new Date(2027, 0, 12, 9, 0);
  const liste = [
    { id: 'A', displayName: 'Casa', tasks: [
      a('senza'),
      a('fatta', { status: 'completed', dueDateTime: utc('2027-01-12T00:00:00') }),
      a('oggi', { dueDateTime: utc('2027-01-12T00:00:00') }),
      a('oggi importante', { dueDateTime: utc('2027-01-12T00:00:00'), importance: 'high' }),
      a('oggi alle sei', { dueDateTime: utc('2027-01-12T00:00:00'), isReminderOn: true, reminderDateTime: utc('2027-01-12T17:00:00') }),
      a('fra sette', { dueDateTime: utc('2027-01-19T00:00:00') }),
    ] },
    { id: 'B', displayName: 'Lavoro', tasks: [
      a('ieri', { dueDateTime: utc('2027-01-11T00:00:00') }),
      a('fra otto', { dueDateTime: utc('2027-01-20T00:00:00') }),
      // Senza scadenza vale il promemoria; alle 23:30 UTC a Roma è già domani.
      a('promemoria', { isReminderOn: true, reminderDateTime: utc('2027-01-12T23:30:00') }),
      // Il promemoria di un altro giorno non dà l'ora alla scadenza.
      a('avviso prima', { dueDateTime: utc('2027-02-01T00:00:00'), isReminderOn: true, reminderDateTime: utc('2027-01-30T08:00:00') }),
    ] },
  ];
  const p = V.parti(liste, adesso);
  const titoli = Object.fromEntries(Object.entries(p).map(([k, r]) => [k, r.map((x) => x.a.title + (x.ora ? ' ' + x.ora : ''))]));
  uguali(titoli, {
    ritardo: ['ieri'],
    oggi: ['oggi alle sei 18:00', 'oggi importante', 'oggi'],
    prossimi: ['promemoria 00:30', 'fra sette'],
    dopo: ['fra otto', 'avviso prima'],
    senza: ['senza'],
  }, 'sezioni');
  // Come arrivano davvero: chi si ripete segue il promemoria (o le 9 della scadenza), una volta
  // passata va a più tardi oggi; un promemoria passato di chi non si ripete non arriva.
  const ogni = (type) => ({ recurrence: { pattern: { type, interval: 1 }, range: { type: 'noEnd', startDate: '2026-01-01' } } });
  const suona = (x) => ({ isReminderOn: true, reminderDateTime: utc(x) });
  const arrivo = V.parti([
    { id: 'E', displayName: 'Email', wellknownListName: 'flaggedEmails', tasks: [a('posta', { dueDateTime: utc('2027-01-12T00:00:00') })] },
    { id: 'R', displayName: 'Ripetute', tasks: [
      a('scaduta', { ...ogni('daily'), dueDateTime: utc('2027-01-08T00:00:00') }),
      a('ripete senza ora', { ...ogni('weekly'), dueDateTime: utc('2027-01-15T00:00:00') }),
      a('suona prima', { ...ogni('absoluteMonthly'), dueDateTime: utc('2027-01-31T00:00:00'), ...suona('2027-01-14T07:00:00') }),
      a('ripete e basta', ogni('daily')),
      a('mai vista', { ...ogni('hourly'), dueDateTime: utc('2027-01-11T00:00:00') }),
      a('suonata', suona('2027-01-02T07:00:00')),
      a('in corso', { status: 'inProgress' }),
    ] },
  ], adesso);
  uguali(Object.fromEntries(Object.entries(arrivo).map(([k, r]) => [k, r.map((x) => x.a.title + (x.ora ? ' ' + x.ora : ''))])), {
    ritardo: ['mai vista'],
    oggi: ['scaduta 10:00'],
    prossimi: ['suona prima 08:00', 'ripete senza ora 09:00'],
    dopo: [],
    senza: ['in corso', 'ripete e basta', 'suonata'],
  }, 'come arrivano');
  // Cento in ritardo non nascondono il resto: tre per sezione, sette in tutto.
  const tante = V.inVista(V.parti([{ id: 'C', tasks: [...Array.from({ length: 100 }, (_, i) => a('r' + i, { dueDateTime: utc('2027-01-01T00:00:00') })), ...liste[0].tasks, ...liste[1].tasks] }], adesso));
  uguali(tante.map((x) => [x.parte, x.tutte, x.righe.length]), [['ritardo', 101, 3], ['oggi', 3, 3], ['prossimi', 2, 1]], 'quante se ne vedono');
  uguali(V.inVista(V.parti([{ id: 'C', tasks: Array.from({ length: 100 }, (_, i) => a('r' + i)) }], adesso)).map((x) => x.righe.length), [7], 'una sezione sola si prende tutto il posto');
  const molte = [...Array.from({ length: 130 }, (_, i) => a('r' + i, { dueDateTime: utc('2027-01-01T00:00:00') })), ...liste[0].tasks];
  uguali(V.inVista(V.parti([{ id: 'C', tasks: molte }], adesso), 50).map((x) => [x.parte, x.righe.length]), [['ritardo', 53], ['oggi', 3], ['prossimi', 1]], 'chi chiede altre righe non perde quelle che vedeva');
  uguali(V.inVista(V.parti([{ id: 'C', tasks: Array.from({ length: 100 }, (_, i) => a('r' + i)) }], adesso), 50).map((x) => x.righe.length), [57], 'cinquanta in più');
  uguali(V.inVista(V.parti([], adesso)), [], 'niente liste, niente righe');
});

rmSync(dir, { recursive: true, force: true });
if (fallite) {
  console.log('PROVE FALLITE: ' + fallite);
  process.exitCode = 1;
} else console.log('Tutte le prove passate.');
