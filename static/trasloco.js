/*
 * I file del trasloco da Microsoft To Do: dalle liste lette a Excel, calendario, testo,
 * zip, Promemoria di Apple e Spuntly.
 *
 * Qui non c'è rete né pagina: entrano le liste, escono i file. Le liste hanno la forma che
 * dà Microsoft Graph (`todoTaskList` con dentro `tasks`), la stessa di todo.json: chi un
 * giorno leggerà il file che Microsoft ha promesso di dare deve solo riportarlo a quella
 * forma, e tutte le uscite funzionano già.
 *
 * Chi legge le liste e disegna la pagina è static/todo-liste.js; chi parla con Google
 * Attività è static/trasloco-google.js. Prove in Node: apps/site/strumenti/prova-todo.mjs
 * e prova-trasloco.mjs. Che cosa accetta ogni programma, e perché i file sono fatti così:
 * docs/dev/trasloco-todo.md.
 */
(function (radice, fabbrica) {
  'use strict';
  var T = fabbrica();
  if (typeof module === 'object' && module.exports) module.exports = T;
  else if (radice) radice.SpuntlyTrasloco = T;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var FORMATO = 'spuntly-todo-export';
  var VERSIONE = 1;

  // --- Zip (solo «stored»: niente compressione, file sempre leggibili) -----------------

  var TABELLA_CRC = null;
  function crc32(b) {
    if (!TABELLA_CRC) {
      TABELLA_CRC = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        TABELLA_CRC[n] = c >>> 0;
      }
    }
    var crc = 0xffffffff;
    for (var i = 0; i < b.length; i++) crc = TABELLA_CRC[(crc ^ b[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function utf8(s) {
    return new TextEncoder().encode(s);
  }

  /** Zip da [{ nome, dati: Uint8Array }] (nomi UTF-8, data di adesso). */
  /** Con `aPezzi` restituisce i pezzi da dare a un Blob: niente copia unica di tutto (fino a 1 GB) in memoria. */
  function zip(files, adesso, aPezzi) {
    var d = adesso || new Date();
    var ora = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
    var giorno = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
    var parti = [];
    var centrale = [];
    var pos = 0;
    files.forEach(function (f) {
      var nome = utf8(f.nome);
      var crc = crc32(f.dati);
      var loc = new DataView(new ArrayBuffer(30));
      loc.setUint32(0, 0x04034b50, true);
      loc.setUint16(4, 20, true);
      loc.setUint16(6, 0x0800, true);
      loc.setUint16(8, 0, true);
      loc.setUint16(10, ora, true);
      loc.setUint16(12, giorno, true);
      loc.setUint32(14, crc, true);
      loc.setUint32(18, f.dati.length, true);
      loc.setUint32(22, f.dati.length, true);
      loc.setUint16(26, nome.length, true);
      loc.setUint16(28, 0, true);
      var cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, ora, true);
      cen.setUint16(14, giorno, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, f.dati.length, true);
      cen.setUint32(24, f.dati.length, true);
      cen.setUint16(28, nome.length, true);
      cen.setUint32(42, pos, true);
      parti.push(new Uint8Array(loc.buffer), nome, f.dati);
      centrale.push(new Uint8Array(cen.buffer), nome);
      pos += 30 + nome.length + f.dati.length;
    });
    var inizio = pos;
    var lung = centrale.reduce(function (a, b) {
      return a + b.length;
    }, 0);
    var fine = new DataView(new ArrayBuffer(22));
    fine.setUint32(0, 0x06054b50, true);
    fine.setUint16(8, files.length, true);
    fine.setUint16(10, files.length, true);
    fine.setUint32(12, lung, true);
    fine.setUint32(16, inizio, true);
    var tutto = parti.concat(centrale, [new Uint8Array(fine.buffer)]);
    if (aPezzi) return tutto;
    var out = new Uint8Array(inizio + lung + 22);
    var o = 0;
    tutto.forEach(function (p) {
      out.set(p, o);
      o += p.length;
    });
    return out;
  }

  // --- Testi da quello che dà Microsoft ----------------------------------------------------

  var ENTITA = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  /** Toglie i blocchi <script>, <style> e <head> con il loro contenuto, in un passo solo (niente regex che torna indietro). */
  function senzaBlocchi(s) {
    // Solo A-Z: `toLowerCase` allunga «İ» e gli indici non varrebbero più per `s`.
    var basso = s.replace(/[A-Z]+/g, function (m) {
      return m.toLowerCase();
    });
    var out = '';
    var da = 0;
    var cerca = 0;
    for (;;) {
      var i = basso.indexOf('<', cerca);
      if (i < 0) break;
      var nome = /^<(script|style|head)[\s>]/.exec(basso.slice(i, i + 8));
      if (!nome) {
        cerca = i + 1;
        continue;
      }
      var fine = basso.indexOf('</' + nome[1], i);
      out += s.slice(da, i);
      if (fine < 0) return out;
      var chiude = basso.indexOf('>', fine);
      da = cerca = chiude < 0 ? basso.length : chiude + 1;
    }
    return out + s.slice(da);
  }

  /** Spazi in fondo a ogni riga tolti, in un passo solo. */
  function senzaSpaziInFondo(s) {
    return s
      .split('\n')
      .map(function (r) {
        var n = r.length;
        while (n > 0 && (r.charCodeAt(n - 1) === 32 || r.charCodeAt(n - 1) === 9)) n--;
        return r.slice(0, n);
      })
      .join('\n');
  }

  /** `<a href="…">testo</a>` → «testo (indirizzo)»: tolti i tag, l'indirizzo sparirebbe. */
  function conIndirizzi(s) {
    var href = '';
    var da = 0;
    return s.replace(/<(\/?)a(?=[\s>])([^<>]*)>/gi, function (m, fine, attributi, dove) {
      if (!fine) {
        var h = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i.exec(attributi);
        href = h ? (h[1] || h[2] || h[3] || '').trim() : '';
        da = dove + m.length;
        return '';
      }
      var qui = href;
      href = '';
      if (!/^(https?:|mailto:)/i.test(qui)) return '';
      var testo = s.slice(da, dove).replace(/<[^<>]*>/g, '').trim();
      var nudo = qui.replace(/^mailto:/i, '');
      if (testo.replace(/\/$/, '') === nudo.replace(/\/$/, '')) return '';
      return testo ? ' (' + nudo + ')' : nudo;
    });
  }

  /** Testo semplice dal corpo di un'attività (HTML o testo), senza usare il DOM. Ogni passo è lineare: un testo preparato apposta non blocca la pagina. */
  function testoDi(body) {
    if (!body || typeof body.content !== 'string') return '';
    var s = body.content;
    if (String(body.contentType).toLowerCase() === 'html') {
      s = conIndirizzi(senzaBlocchi(s))
        .replace(/<br[^<>]*>/gi, '\n')
        .replace(/<\/(p|div|ul|ol|h[1-6]|tr)[^<>]*>/gi, '\n')
        .replace(/<\/t[dh]\s*>/gi, ' ')
        .replace(/<li[^<>]*>/gi, '\n- ')
        .replace(/<[^<>]*>/g, '')
        .replace(/&(#x?[0-9a-f]{1,8}|[a-z]{1,10});/gi, function (m, e) {
          if (e[0] === '#') {
            var n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
          }
          return Object.prototype.hasOwnProperty.call(ENTITA, e.toLowerCase()) ? ENTITA[e.toLowerCase()] : m;
        });
    }
    return senzaSpaziInFondo(s.replace(/\r\n?/g, '\n'))
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function due(n) {
    return (n < 10 ? '0' : '') + n;
  }

  /**
   * Giorno di una scadenza («AAAA-MM-GG»): mezzanotte nel fuso dichiarato = quel
   * giorno; altrimenti l'istante in UTC portato all'ora di questo computer (come il
   * programma, crates/ar-import/src/todo.rs `due_day`).
   */
  function giornoDi(dtz) {
    if (!dtz || typeof dtz.dateTime !== 'string') return '';
    var s = dtz.dateTime;
    if (!/^\d{4}-\d\d-\d\d/.test(s)) return '';
    if (/T00:00(:00(\.0+)?)?$/.test(s) || s.length === 10) return s.slice(0, 10);
    if (String(dtz.timeZone || 'UTC').toUpperCase() !== 'UTC') return s.slice(0, 10);
    var d = new Date(s.replace(/(\.\d{3})\d*$/, '$1') + 'Z');
    if (isNaN(d.getTime())) return s.slice(0, 10);
    return d.getFullYear() + '-' + due(d.getMonth() + 1) + '-' + due(d.getDate());
  }

  /** Data e ora di un promemoria, all'ora di questo computer se è in UTC. */
  function quandoDi(dtz) {
    if (!dtz || typeof dtz.dateTime !== 'string' || !/^\d{4}-\d\d-\d\d/.test(dtz.dateTime)) return '';
    var s = dtz.dateTime;
    if (String(dtz.timeZone || 'UTC').toUpperCase() === 'UTC') {
      var d = new Date(s.replace(/(\.\d{3})\d*$/, '$1') + 'Z');
      if (!isNaN(d.getTime())) return d.getFullYear() + '-' + due(d.getMonth() + 1) + '-' + due(d.getDate()) + ' ' + due(d.getHours()) + ':' + due(d.getMinutes());
    }
    return s.slice(0, 10) + ' ' + s.slice(11, 16);
  }

  /** La forma del plurale di `n` nella lingua dei testi: «few» da 2 a 4 in polacco e in ceco,
   *  «two» in arabo e in ebraico. */
  function forma(n, t) {
    return t.locale ? new Intl.PluralRules(t.locale).select(n) : n === 1 ? 'one' : 'other';
  }

  /** Il testo di `chiave` per `n`: «…Uno», «…Pochi» (da 2 a 4) dove la lingua ce l'ha, o quello
   *  di tutti gli altri. In ucraino «…Uno» vale anche per 21 e 31: lì ha il numero dentro. */
  function plurale(chiave, n, t) {
    var uno = t[chiave + 'Uno'];
    var quale = forma(n, t);
    if (n === 1 || (quale === 'one' && uno.indexOf('{n}') >= 0)) return uno;
    return (quale === 'few' && t[chiave + 'Pochi']) || t[chiave];
  }

  /** La virgola fra le parole di un elenco, nella scrittura della pagina. */
  function virgola(t) {
    return { ja: '、', zh: '、', ar: '، ' }[String(t.locale).slice(0, 2)] || ', ';
  }

  function ripetizioneDi(rec, t) {
    var p = rec && rec.pattern;
    if (!p || !p.type) return '';
    var n = p.interval > 1 ? p.interval : 1;
    var b = t.ripete && t.ripete[p.type];
    // Le forme di `ripete`: ogni, ogni {n}, e dove servono da 2 a 4 e proprio 2.
    var quale = n === 1 ? 0 : { few: 2, two: 3 }[forma(n, t)] || 1;
    var base = Array.isArray(b) ? b[quale] || b[1] : b || p.type;
    var s = String(base).replace('{n}', n);
    var relativa = p.type === 'relativeMonthly' || p.type === 'relativeYearly';
    if ((p.type === 'weekly' || relativa) && p.daysOfWeek && p.daysOfWeek.length) {
      // «ogni mese (ultimo ven)»: senza il posto la regola non si capirebbe.
      s += ' (' + (relativa && t.posti && t.posti[p.index] ? t.posti[p.index] + ' ' : '') + p.daysOfWeek.map(function (g) {
        return (t.giorni && t.giorni[g]) || g;
      }).join(virgola(t)) + ')';
    }
    return s;
  }

  function cella(v) {
    var s = v === undefined || v === null ? '' : String(v);
    // Una cella che comincia con = + - @ sarebbe una formula in Excel: si neutralizza.
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",;\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  /** CSV per Excel: una riga per attività (con BOM, così Excel legge gli accenti). */
  function comeCsv(liste, t) {
    var sep = t.separatore || ',';
    var righe = [t.colonne.map(cella).join(sep)];
    liste.forEach(function (l) {
      (l.tasks || []).forEach(function (a) {
        var passi = (a.checklistItems || []).map(function (c) {
          return (c.isChecked ? '[x] ' : '[ ] ') + (c.displayName || '');
        });
        righe.push(
          [
            l.displayName || '',
            a.title || '',
            (t.stati && t.stati[a.status]) || a.status || '',
            a.importance === 'high' ? t.si : '',
            giornoDi(a.dueDateTime),
            a.isReminderOn ? quandoDi(a.reminderDateTime) : '',
            ripetizioneDi(a.recurrence, t),
            passi.join('\n'),
            testoDi(a.body),
            (a.categories || []).join(', '),
            (a.createdDateTime || '').slice(0, 10),
            a.completedDateTime ? giornoDi(a.completedDateTime) : '',
            linkDi(a).map(function (x) {
              return x.url;
            }).join('\n'),
            allegatiDi(a, t).join('\n'),
          ]
            .map(cella)
            .join(sep),
        );
      });
    });
    return '\ufeff' + righe.join('\r\n') + '\r\n';
  }

  /** Markdown: una sezione per lista, le attività come caselle da spuntare. */
  function comeMarkdown(liste, t) {
    var out = [];
    liste.forEach(function (l) {
      out.push('# ' + (l.displayName || t.senzaNome).replace(/\n/g, ' '));
      out.push('');
      var tasks = l.tasks || [];
      if (!tasks.length) out.push('_' + t.vuota + '_', '');
      tasks.forEach(function (a) {
        var fatto = a.status === 'completed';
        var dati = [];
        var g = giornoDi(a.dueDateTime);
        if (g) dati.push(t.scadenza + ' ' + g);
        if (a.isReminderOn && a.reminderDateTime) dati.push(t.promemoria + ' ' + quandoDi(a.reminderDateTime));
        var r = ripetizioneDi(a.recurrence, t);
        if (r) dati.push(r);
        if (a.importance === 'high') dati.push(t.importante);
        out.push('- [' + (fatto ? 'x' : ' ') + '] ' + (a.title || '').replace(/\n/g, ' ') + (dati.length ? ' (' + dati.join(virgola(t)) + ')' : ''));
        (a.checklistItems || []).forEach(function (c) {
          out.push('  - [' + (c.isChecked ? 'x' : ' ') + '] ' + (c.displayName || '').replace(/\n/g, ' '));
        });
        var testo = testoDi(a.body);
        if (testo) testo.split('\n').forEach(function (riga) {
          out.push('  ' + riga);
        });
        (a.linkedResources || []).forEach(function (lr) {
          if (/^https?:\/\//i.test(lr.webUrl || '')) out.push('  ' + (lr.displayName ? lr.displayName + ': ' : '') + lr.webUrl);
        });
        (a.attachments || []).forEach(function (f) {
          out.push('  📎 ' + allegatoDi(f, t) + (f.file ? ' (' + f.file + ')' : ''));
        });
      });
      out.push('');
    });
    return out.join('\n');
  }
  // --- Le attività, in una forma sola ----------------------------------------------------

  /** Le liste scelte (`quali` = posizioni), con o senza le attività già fatte. */
  function scegli(liste, quali, conFatte) {
    return liste
      .filter(function (l, i) {
        return !quali || quali.indexOf(i) >= 0;
      })
      .map(function (l) {
        return Object.assign({}, l, {
          tasks: (l.tasks || []).filter(function (a) {
            return conFatte || a.status !== 'completed';
          }),
        });
      });
  }

  function linkDi(a) {
    return (a.linkedResources || [])
      .filter(function (lr) {
        return /^https?:\/\//i.test((lr && lr.webUrl) || '');
      })
      .map(function (lr) {
        return { nome: lr.displayName || '', url: lr.webUrl };
      });
  }

  /**
   * Un allegato, per nome; se non è arrivato si dice che è rimasto in To Do, e dove Microsoft non
   * ha dato nemmeno il nome si dice che c'era.
   */
  function allegatoDi(f, t) {
    if (f.file) return f.name || f.file.replace(/^.*\//, '');
    return f.name ? f.name + ' (' + t.rimasto + ')' : t.allegatoIgnoto;
  }

  /**
   * Le attività con allegati rimasti in To Do, anche già fatte: { lista, attivita, file }. Non
   * quelle di chi ha scelto di non portare gli allegati.
   */
  function rimastiDi(liste) {
    return liste.reduce(function (out, l) {
      (l.tasks || []).forEach(function (a) {
        var file = (a.attachments || []).filter(function (f) {
          return !f.file && f.skipped !== 'not_requested';
        });
        if (file.length) out.push({ lista: l, attivita: a, file: file });
      });
      return out;
    }, []);
  }

  function allegatiDi(a, t) {
    return (a.attachments || []).map(function (f) {
      return allegatoDi(f, t);
    });
  }

  /** Promemoria acceso → { giorno: 'AAAA-MM-GG', ora: 'HH:MM', ms } all'ora di questo computer. */
  function promemoriaDi(a) {
    var s = a.isReminderOn ? quandoDi(a.reminderDateTime) : '';
    if (!s) return null;
    var ora = /^\d\d:\d\d$/.test(s.slice(11)) ? s.slice(11) : '00:00';
    var ms = new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +ora.slice(0, 2), +ora.slice(3)).getTime();
    // L'istante vero, se Microsoft lo dà: nella notte d'ottobre le due e mezza ci sono due volte.
    var utc = String(a.reminderDateTime.timeZone || 'UTC').toUpperCase() === 'UTC' ? new Date(a.reminderDateTime.dateTime.slice(0, 16) + 'Z').getTime() : NaN;
    return { giorno: s.slice(0, 10), ora: ora, ms: isNaN(utc) ? ms : utc };
  }

  /**
   * Note, passaggi e collegamenti in un testo solo: per i posti che hanno un campo note e
   * basta. `coda` = altre righe da mettere in fondo (la data, la lista). Oltre `max` si
   * accorcia la nota, mai ciò che viene dopo; `conto.corte` conta quante volte succede.
   */
  function noteDi(a, t, conPassi, coda, max, conto) {
    var parti = [];
    var testo = testoDi(a.body);
    var passi = a.checklistItems || [];
    if (conPassi && passi.length) {
      parti.push(
        passi
          .map(function (c) {
            return (c.isChecked ? '☑ ' : '☐ ') + (c.displayName || '').replace(/\s*\n\s*/g, ' ');
          })
          .join('\n'),
      );
    }
    var link = linkDi(a).map(function (l) {
      return (l.nome ? l.nome + ': ' : '') + l.url;
    });
    if (link.length) parti.push(link.join('\n'));
    // Nella copia completa ci sono solo quelli arrivati: gli altri sono ancora in To Do.
    var file = { si: [], no: [] };
    (a.attachments || []).forEach(function (f) {
      file[f.file ? 'si' : 'no'].push(allegatoDi(f, t));
    });
    if (file.si.length) parti.push(t.allegatiRimasti + ' ' + file.si.join(virgola(t)));
    if (file.no.length) parti.push('📎 ' + file.no.join(virgola(t)));
    parti = parti.concat((coda || []).filter(Boolean));
    var resto = parti.join('\n\n');
    var intero = [testo, resto].filter(Boolean).join('\n\n');
    if (!max || intero.length <= max) return intero;
    if (conto) conto.corte++;
    var spazio = max - resto.length - 2;
    // Passaggi e collegamenti che da soli non ci stanno: la coda resta comunque.
    if (spazio < 1) {
      var fine = (coda || []).filter(Boolean).join('\n\n');
      return taglia(intero, Math.max(1, max - fine.length - 2)) + (fine ? '\n\n' + fine : '');
    }
    return taglia(testo, spazio) + (resto ? '\n\n' + resto : '');
  }

  function titoloDi(a, t) {
    return String(a.title || '').replace(/\s+/g, ' ').trim() || t.senzaTitolo;
  }

  /**
   * Una lista da incollare in Promemoria di Apple, che non apre nessun file: una riga per
   * attività e, sotto, una per ogni passaggio ancora da fare. Dove una riga diventa un
   * promemoria (macOS 27) la data resta scritta accanto al titolo: Promemoria non la riconosce.
   */
  function perPromemoria(l, t) {
    function scritta(giorno, ora) {
      var d = new Date(+giorno.slice(0, 4), +giorno.slice(5, 7) - 1, +giorno.slice(8, 10), ora ? +ora.slice(0, 2) : 0, ora ? +ora.slice(3) : 0);
      return new Intl.DateTimeFormat(t.locale, ora ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(d);
    }
    var righe = [];
    (l.tasks || []).forEach(function (a) {
      if (a.status === 'completed') return;
      var dati = [];
      var scade = giornoDi(a.dueDateTime);
      var p = promemoriaDi(a);
      if (scade) dati.push(t.scadenza + ' ' + scritta(scade, p && p.giorno === scade ? p.ora : ''));
      if (p && p.giorno !== scade) dati.push(t.promemoria + ' ' + scritta(p.giorno, p.ora));
      var r = ripetizioneDi(a.recurrence, t);
      if (r) dati.push(r);
      if (a.importance === 'high') dati.push(t.importante);
      righe.push(titoloDi(a, t) + (dati.length ? ' (' + dati.join(virgola(t)) + ')' : ''));
      (a.checklistItems || []).forEach(function (c) {
        var passo = String(c.displayName || '').replace(/\s+/g, ' ').trim();
        if (passo && !c.isChecked) righe.push('↳ ' + passo);
      });
    });
    return righe.join('\n');
  }

  /** Taglia senza spezzare un'emoji a metà. */
  function taglia(s, max) {
    if (s.length <= max) return s;
    var fine = max - 1;
    var c = s.charCodeAt(fine - 1);
    if (c >= 0xd800 && c < 0xdc00) fine--;
    return s.slice(0, fine) + '…';
  }

  // --- Excel (.xlsx) ----------------------------------------------------------------------

  /** Testo per l'XML di un foglio: senza i caratteri che l'XML vieta, `_x0041_` compreso. */
  function xml(v) {
    return String(v)
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
      .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/g, '$1')
      .replace(/_(x[0-9a-f]{4}_)/gi, '_x005F_$1')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function colonna(i) {
    return String.fromCharCode(65 + i);
  }

  /** Numero di Excel di un giorno (e di un'ora): i giorni dal 30/12/1899. */
  function serie(giorno, ora) {
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(giorno || '');
    if (!m || +m[1] < 1901) return null;
    var n = (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000;
    return ora ? n + (+ora.slice(0, 2) * 60 + +ora.slice(3)) / 1440 : n;
  }

  /** Excel tiene 32.767 caratteri per cella. */
  var MAX_CELLA = 32000;

  /** Quante attività hanno una nota che in una cella non ci sta intera. */
  function corteXlsx(liste) {
    return liste.reduce(function (n, l) {
      return n + (l.tasks || []).filter(function (a) {
        return a.body && String(a.body.content || '').length > MAX_CELLA && testoDi(a.body).length > MAX_CELLA;
      }).length;
    }, 0);
  }

  // Stili delle celle, nell'ordine di `cellXfs` qui sotto.
  var S = { testo: 0, titoli: 1, giorno: 2, ora: 3, fatta: 4 };
  var STILI =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><strike/><sz val="11"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F2937"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="5">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
    '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>' +
    '<xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  /** Nome di un foglio: al più 31 caratteri, senza quelli che Excel rifiuta. */
  function nomeFoglio(s) {
    return taglia(String(s).replace(/[\[\]:*?\/\\]/g, ' ').replace(/^'+|'+$/g, '').trim(), 31) || 'To Do';
  }

  /**
   * La cartella di Excel: un foglio con un'attività per riga (date vere, filtri accesi,
   * titoli fermi), uno con le liste e, se servono, uno con gli allegati rimasti in To Do. Questo
   * guarda `lette` (tutto ciò che si è letto) e non `liste` (ciò che si porta): chi non porta le
   * attività già fatte deve sapere lo stesso che lì c'era un file. Le stringhe stanno nella tabella condivisa e non
   * nelle celle, perché Numbers e qualche lettore vecchio leggono solo quella.
   */
  function comeXlsx(liste, t, adesso, lette) {
    var indice = new Map();
    var stringhe = [];
    var usi = 0;
    function testo(v, stile) {
      var s = taglia(String(v), MAX_CELLA);
      if (!s) return null;
      var n = indice.get(s);
      if (n === undefined) {
        n = stringhe.length;
        indice.set(s, n);
        stringhe.push('<si><t xml:space="preserve">' + xml(s) + '</t></si>');
      }
      usi++;
      return { t: ' t="s"', v: n, s: stile || S.testo };
    }
    function data(giorno, ora) {
      var n = serie(giorno, ora);
      return n === null ? testo(giorno || '') : { t: '', v: n, s: ora ? S.ora : S.giorno };
    }
    function numero(n) {
      return { t: '', v: n, s: S.testo };
    }
    function foglio(righe, larghezze) {
      var ultima = colonna(larghezze.length - 1) + righe.length;
      return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:' + ultima + '"/>' +
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
        '<sheetFormatPr defaultRowHeight="15"/><cols>' +
        larghezze.map(function (w, i) {
          return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
        }).join('') +
        '</cols><sheetData>' +
        righe.map(function (celle, r) {
          return (
            '<row r="' + (r + 1) + '">' +
            celle.map(function (c, i) {
              return c ? '<c r="' + colonna(i) + (r + 1) + '" s="' + c.s + '"' + c.t + '><v>' + c.v + '</v></c>' : '';
            }).join('') +
            '</row>'
          );
        }).join('') +
        '</sheetData><autoFilter ref="A1:' + ultima + '"/><pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>'
      );
    }
    function titoli(nomi) {
      return nomi.map(function (n) {
        return testo(n, S.titoli);
      });
    }

    var righe = [titoli(t.colonne)];
    liste.forEach(function (l) {
      (l.tasks || []).forEach(function (a) {
        var p = promemoriaDi(a);
        righe.push([
          testo(l.displayName || t.senzaNome),
          testo(titoloDi(a, t), a.status === 'completed' ? S.fatta : S.testo),
          testo((t.stati && t.stati[a.status]) || a.status || ''),
          testo(a.importance === 'high' ? t.si : ''),
          data(giornoDi(a.dueDateTime)),
          p ? data(p.giorno, p.ora) : null,
          testo(ripetizioneDi(a.recurrence, t)),
          testo((a.checklistItems || []).map(function (c) {
            return (c.isChecked ? '☑ ' : '☐ ') + (c.displayName || '');
          }).join('\n')),
          testo(testoDi(a.body)),
          testo((a.categories || []).join(', ')),
          data((a.createdDateTime || '').slice(0, 10)),
          data(a.completedDateTime ? giornoDi(a.completedDateTime) : ''),
          testo(linkDi(a).map(function (x) {
            return x.url;
          }).join('\n')),
          testo(allegatiDi(a, t).join('\n')),
        ]);
      });
    });
    var elenco = [titoli(t.colonneListe)].concat(
      liste.map(function (l) {
        var fatte = (l.tasks || []).filter(function (a) {
          return a.status === 'completed';
        }).length;
        return [testo(l.displayName || t.senzaNome), numero((l.tasks || []).length - fatte), numero(fatte), testo(l.isShared ? (l.isOwner === false ? t.condivisaDaAltri : t.condivisaDaTe) : '')];
      }),
    );
    var uno = foglio(righe, [22, 44, 13, 12, 13, 18, 22, 36, 48, 18, 13, 13, 32, 24]);
    var due_ = foglio(elenco, [34, 12, 12, 30]);
    var fogli = [{ nome: nomeFoglio(t.foglioAttivita), xml: uno }, { nome: nomeFoglio(t.foglioListe), xml: due_ }];
    var rimasti = rimastiDi(lette || liste);
    if (rimasti.length) {
      fogli.push({
        nome: nomeFoglio(t.foglioRimasti),
        xml: foglio(
          [titoli([t.colonne[0], t.colonne[1], t.colonne[2], t.colonne[13]])].concat(
            rimasti.map(function (r) {
              return [testo(r.lista.displayName || t.senzaNome), testo(titoloDi(r.attivita, t)), testo((t.stati && t.stati[r.attivita.status]) || r.attivita.status || ''), testo(allegatiDi({ attachments: r.file }, t).join('\n'))];
            }),
          ),
          [22, 44, 13, 60],
        ),
      });
    }
    // Excel non apre una cartella con due fogli dello stesso nome.
    fogli.forEach(function (f, i) {
      if (fogli.slice(0, i).some(function (g) { return g.nome.toLowerCase() === f.nome.toLowerCase(); })) f.nome = f.nome.slice(0, 29) + ' ' + (i + 1);
    });
    var P = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    var R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    var X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    function perFoglio(fn) {
      return fogli.map(function (f, i) {
        return fn(f, i + 1);
      }).join('');
    }
    return zip(
      [
        ['[Content_Types].xml', X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' + P + 'sheet.main+xml"/>' + perFoglio(function (f, n) { return '<Override PartName="/xl/worksheets/sheet' + n + '.xml" ContentType="' + P + 'worksheet+xml"/>'; }) + '<Override PartName="/xl/styles.xml" ContentType="' + P + 'styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="' + P + 'sharedStrings+xml"/></Types>'],
        ['_rels/.rels', X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
        ['xl/workbook.xml', X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + R + '"><sheets>' + perFoglio(function (f, n) { return '<sheet name="' + xml(f.nome) + '" sheetId="' + n + '" r:id="rId' + n + '"/>'; }) + '</sheets></workbook>'],
        ['xl/_rels/workbook.xml.rels', X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + perFoglio(function (f, n) { return '<Relationship Id="rId' + n + '" Type="' + R + '/worksheet" Target="worksheets/sheet' + n + '.xml"/>'; }) + '<Relationship Id="rId' + (fogli.length + 1) + '" Type="' + R + '/styles" Target="styles.xml"/><Relationship Id="rId' + (fogli.length + 2) + '" Type="' + R + '/sharedStrings" Target="sharedStrings.xml"/></Relationships>'],
        ['xl/styles.xml', STILI],
        ['xl/sharedStrings.xml', X + '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="' + usi + '" uniqueCount="' + stringhe.length + '">' + stringhe.join('') + '</sst>'],
      ].concat(
        fogli.map(function (f, i) {
          return ['xl/worksheets/sheet' + (i + 1) + '.xml', f.xml];
        }),
      ).map(function (f) {
        return { nome: f[0], dati: utf8(f[1]) };
      }),
      adesso,
    );
  }

  // --- Calendario (.ics) --------------------------------------------------------------------

  var GIORNI = { sunday: 'SU', monday: 'MO', tuesday: 'TU', wednesday: 'WE', thursday: 'TH', friday: 'FR', saturday: 'SA' };
  var SETTIMANA = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  var POSTI = { first: 1, second: 2, third: 3, fourth: 4, last: -1 };
  /** Google Calendar non importa file sopra 1 MB: più grande si divide. */
  var MAX_ICS = 900 * 1024;

  function icsTesto(s) {
    return String(s)
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\n/g, '\\n');
  }

  /** Una riga lunga si piega ogni 75 byte, senza tagliare un carattere a metà. */
  function piega(riga) {
    var out = '';
    var n = 0;
    for (var c of riga) {
      var p = c.codePointAt(0);
      var b = p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4;
      if (n + b > 74) {
        out += '\r\n ';
        n = 1;
      }
      out += c;
      n += b;
    }
    return out;
  }

  /** Impronta corta e sempre uguale di un codice: lo stesso promemoria importato due volte resta uno. */
  function impronta(s) {
    var a = 0x811c9dc5;
    var b = 0x01000193;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193);
      b = Math.imul(b ^ (c + i), 0x5bd1e995);
      b ^= b >>> 15;
    }
    return ('0000000' + (a >>> 0).toString(16)).slice(-8) + ('0000000' + (b >>> 0).toString(16)).slice(-8);
  }

  function icsGiorno(g) {
    return g.replace(/-/g, '');
  }
  function icsUtc(ms) {
    return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }
  function piuGiorni(g, n) {
    return new Date(Date.UTC(+g.slice(0, 4), +g.slice(5, 7) - 1, +g.slice(8, 10) + n)).toISOString().slice(0, 10);
  }
  function icsOra(ms) {
    var d = new Date(ms);
    return d.getFullYear() + due(d.getMonth() + 1) + due(d.getDate()) + 'T' + due(d.getHours()) + due(d.getMinutes()) + due(d.getSeconds());
  }

  /**
   * La regola di Microsoft in RRULE, o '' se non si riesce a dire.
   * `fine` scrive la data dell'ultima volta come la vuole l'inizio (giorno o istante).
   */
  function regolaDi(rec, fine) {
    var p = rec && rec.pattern;
    if (!p) return '';
    var n = p.interval > 1 ? ';INTERVAL=' + Math.min(999, Math.floor(p.interval)) : '';
    var giorni = (p.daysOfWeek || [])
      .map(function (g) {
        return GIORNI[g];
      })
      .filter(Boolean);
    var wkst = GIORNI[p.firstDayOfWeek] ? ';WKST=' + GIORNI[p.firstDayOfWeek] : '';
    var r;
    var posto = POSTI[p.index] || 1;
    // Nel mese che non ha quel giorno To Do usa l'ultimo: per il 31 lo dice -1.
    var nelMese = p.dayOfMonth >= 31 ? -1 : p.dayOfMonth;
    if (p.type === 'daily') r = 'FREQ=DAILY' + n;
    else if (p.type === 'weekly') r = 'FREQ=WEEKLY' + n + (giorni.length ? ';BYDAY=' + giorni.join(',') : '') + wkst;
    else if (p.type === 'absoluteMonthly') r = 'FREQ=MONTHLY' + n + (nelMese ? ';BYMONTHDAY=' + nelMese : '');
    else if (p.type === 'relativeMonthly' && giorni.length) r = 'FREQ=MONTHLY' + n + (giorni.length === 1 ? ';BYDAY=' + posto + giorni[0] : ';BYDAY=' + giorni.join(',') + ';BYSETPOS=' + posto);
    else if (p.type === 'absoluteYearly') r = 'FREQ=YEARLY' + n + (p.month && p.dayOfMonth ? ';BYMONTH=' + p.month + ';BYMONTHDAY=' + (p.month === 2 && p.dayOfMonth >= 29 ? -1 : p.dayOfMonth) : '');
    else if (p.type === 'relativeYearly' && giorni.length && p.month) r = 'FREQ=YEARLY' + n + ';BYMONTH=' + p.month + (giorni.length === 1 ? ';BYDAY=' + posto + giorni[0] : ';BYDAY=' + giorni.join(',') + ';BYSETPOS=' + posto);
    else return '';
    var g = rec.range || {};
    if (g.type === 'endDate' && /^\d{4}-\d\d-\d\d/.test(g.endDate || '') && g.endDate > '0002') r += ';UNTIL=' + fine(g.endDate.slice(0, 10));
    else if (g.type === 'numbered' && g.numberOfOccurrences > 0) r += ';COUNT=' + Math.floor(g.numberOfOccurrences);
    return r;
  }

  /**
   * «Il 30 di ogni mese»: a febbraio To Do usa l'ultimo giorno, la regola del calendario lo
   * salterebbe. Restituisce le volte di febbraio, per un evento a parte, o null se non serve:
   * { primo: giorno, anni: ogni quanti anni, salta: [giorni], volte, altre } (`volte` e
   * `altre`, a febbraio e negli altri mesi, solo quando le volte sono contate).
   */
  function febbraio(rec, parte) {
    var p = rec.pattern;
    var g = rec.range || {};
    var giorno = Math.floor(p.dayOfMonth);
    if (p.type !== 'absoluteMonthly' || (giorno !== 29 && giorno !== 30)) return null;
    var ogni = p.interval > 1 ? Math.min(999, Math.floor(p.interval)) : 1;
    var mese0 = +parte.slice(0, 4) * 12 + +parte.slice(5, 7) - 1;
    var contate = g.type === 'numbered' && g.numberOfOccurrences > 0 ? Math.floor(g.numberOfOccurrences) : 0;
    var ultima = g.type === 'endDate' && g.endDate > '0002' ? g.endDate.slice(0, 10) : '';
    // Senza un numero di volte, quarant'anni di febbrai bastano.
    var tocca = [];
    for (var k = 0; contate ? k < Math.min(contate, 5000) : k * ogni <= 480; k++) {
      var m = mese0 + k * ogni;
      if (m % 12 !== 1) continue;
      var fine = new Date(Date.UTC(Math.floor(m / 12), 2, 0)).toISOString().slice(0, 10);
      // La prima volta è l'inizio stesso, qualunque giorno sia: la dice già l'altro evento.
      if (!k && (contate || parte.slice(8) > '27')) continue;
      if (ultima && fine > ultima) break;
      tocca.push(fine);
    }
    // Negli anni bisestili il 29 c'è, e lo dice già la regola di ogni mese.
    var mancano = tocca.filter(function (f) {
      return giorno === 30 || f.slice(8) === '28';
    });
    if (!mancano.length) return null;
    var da = tocca.indexOf(mancano[0]);
    // Ogni quanti anni si torna a febbraio: ogni 3 mesi tutti gli anni, ogni 5 ogni cinque.
    var x = ogni;
    var y = 12;
    while (y) y = x % (x = y);
    var salta = tocca.slice(da).filter(function (f) {
      return mancano.indexOf(f) < 0;
    });
    return {
      primo: mancano[0],
      anni: ogni / x,
      salta: salta.map(function (f) {
        return f.slice(0, 8) + '28';
      }),
      // Le volte saltate contano anche loro, per chi legge la regola.
      volte: contate && tocca.length - da,
      altre: contate && contate - mancano.length,
    };
  }

  /** I cambi d'ora di questo computer fra due anni: [istante, minuti prima, minuti dopo]. */
  function cambiDora(da, a) {
    var scarto = function (ms) {
      return -new Date(ms).getTimezoneOffset();
    };
    var out = [];
    var t = Date.UTC(da, 0, 1);
    var fine = Date.UTC(a, 0, 1);
    var ora = scarto(t);
    while (t < fine) {
      var poi = t + 86400000;
      var dopo = scarto(poi);
      if (dopo !== ora) {
        var x = t;
        var y = poi;
        while (y - x > 60000) {
          var m = Math.floor((x + y) / 120000) * 60000;
          if (scarto(m) === ora) x = m;
          else y = m;
        }
        out.push([y, ora, dopo]);
        ora = dopo;
      }
      t = poi;
    }
    return { prima: scarto(Date.UTC(da, 0, 1)), cambi: out };
  }

  function icsScarto(min) {
    var m = Math.abs(min);
    return (min < 0 ? '-' : '+') + due(Math.floor(m / 60)) + due(m % 60);
  }

  /**
   * Il fuso di questo computer come lo vuole il formato, per gli orari che si ripetono: le
   * nove restano le nove anche dopo il cambio dell'ora. Dove il cambio segue una regola
   * («ultima domenica di marzo») si scrive la regola, se no le date una per una.
   */
  function fusoIcs(nome, anno) {
    var f = cambiDora(anno - 1, anno + 20);
    var righe = ['BEGIN:VTIMEZONE', 'TZID:' + nome];
    function blocco(tipo, inizio, da, a, extra) {
      righe.push('BEGIN:' + tipo, 'DTSTART:' + inizio, 'TZOFFSETFROM:' + icsScarto(da), 'TZOFFSETTO:' + icsScarto(a), 'TZNAME:GMT' + icsScarto(a));
      if (extra) righe.push(extra);
      righe.push('END:' + tipo);
    }
    blocco('STANDARD', '19700101T000000', f.prima, f.prima);
    var gruppi = {};
    f.cambi.forEach(function (c) {
      var k = c[1] + '>' + c[2];
      // L'ora che segna l'orologio subito prima del cambio, come chiede il formato.
      var d = new Date(c[0] + c[1] * 60000);
      (gruppi[k] = gruppi[k] || []).push({ da: c[1], a: c[2], d: d, testo: d.toISOString().replace(/[-:]/g, '').slice(0, 15) });
    });
    Object.keys(gruppi).forEach(function (k) {
      var g = gruppi[k];
      var u = g[0];
      var stesso = g.length > 1 && g.every(function (c, i) {
        return c.d.getUTCFullYear() === u.d.getUTCFullYear() + i && c.d.getUTCMonth() === u.d.getUTCMonth() && c.d.getUTCDay() === u.d.getUTCDay() && c.testo.slice(8) === u.testo.slice(8);
      });
      var posto = 0;
      if (stesso) {
        var ultimi = new Date(Date.UTC(u.d.getUTCFullYear(), u.d.getUTCMonth() + 1, 0)).getUTCDate();
        if (g.every(function (c) { return c.d.getUTCDate() > ultimi - 7; })) posto = -1;
        else if (g.every(function (c) { return Math.ceil(c.d.getUTCDate() / 7) === Math.ceil(u.d.getUTCDate() / 7); })) posto = Math.ceil(u.d.getUTCDate() / 7);
      }
      var regola = posto ? 'RRULE:FREQ=YEARLY;BYMONTH=' + (u.d.getUTCMonth() + 1) + ';BYDAY=' + posto + SETTIMANA[u.d.getUTCDay()] : '';
      var date = !posto && g.length > 1 ? 'RDATE:' + g.slice(1).map(function (c) { return c.testo; }).join(',') : '';
      blocco(u.a > u.da ? 'DAYLIGHT' : 'STANDARD', u.testo, u.da, u.a, regola || date);
    });
    righe.push('END:VTIMEZONE');
    return righe;
  }

  /**
   * Il calendario: un evento per ogni attività da fare che ha una scadenza o un promemoria.
   * Con un'ora (il promemoria del giorno della scadenza, o da solo) è un impegno di
   * mezz'ora; senza, tutto il giorno. Non segna «occupato».
   *
   * Restituisce { file: [testo, …], eventi, senzaData, regoleLasciate, corte }: più di un file solo
   * quando uno supererebbe il limite di Google Calendar.
   */
  function comeIcs(liste, t, opz) {
    opz = opz || {};
    var adesso = opz.adesso || new Date();
    var fuso = opz.fuso || (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '') || 'UTC';
    var blocchi = [];
    var conta = { eventi: 0, senzaData: 0, regoleLasciate: 0, corte: 0 };
    var visti = Object.create(null);

    liste.forEach(function (l) {
      (l.tasks || []).forEach(function (a) {
        if (a.status === 'completed') return;
        var scade = giornoDi(a.dueDateTime);
        var p = promemoriaDi(a);
        if (!scade && !p) {
          conta.senzaData++;
          return;
        }
        var conOra = !!p && (!scade || p.giorno === scade);
        var descr = [];
        if (a.importance === 'high') descr.push('★ ' + t.importante);
        if (p && !conOra) descr.push(t.promemoria + ': ' + p.giorno + ' ' + p.ora);
        // I calendari buttano le categorie: la lista si legge qui.
        if (l.displayName) descr.push(t.colonne[0] + ': ' + l.displayName);
        var id = impronta(String(l.id || '') + '|' + String(a.id || a.title || ''));
        while (visti[id]) id = impronta(id + 'x');
        visti[id] = true;

        var regola = regolaDi(a.recurrence, function (g) {
          return conOra ? icsUtc(new Date(+g.slice(0, 4), +g.slice(5, 7) - 1, +g.slice(8, 10), 23, 59, 59).getTime()) : icsGiorno(g);
        });
        if (a.recurrence && a.recurrence.pattern && !regola) {
          conta.regoleLasciate++;
          descr.push(ripetizioneDi(a.recurrence, t));
        }
        // Google Calendar taglia le descrizioni oltre 8.192 caratteri: si taglia prima, a misura.
        var testo = noteDi(a, t, true, descr, 8000, conta);
        function evento(uid, inizio, rrule, salta) {
          var r = ['BEGIN:VEVENT', 'UID:' + uid + '@spuntly.com', 'DTSTAMP:' + icsUtc(adesso.getTime())];
          if (conOra) {
            var da = inizio === (scade || p.giorno) ? p.ms : new Date(+inizio.slice(0, 4), +inizio.slice(5, 7) - 1, +inizio.slice(8, 10), +p.ora.slice(0, 2), +p.ora.slice(3)).getTime();
            var fine = da + 1800000;
            if (rrule) r.push('DTSTART;TZID=' + fuso + ':' + icsOra(da), 'DTEND;TZID=' + fuso + ':' + icsOra(fine));
            else r.push('DTSTART:' + icsUtc(da), 'DTEND:' + icsUtc(fine));
          } else {
            r.push('DTSTART;VALUE=DATE:' + icsGiorno(inizio), 'DTEND;VALUE=DATE:' + icsGiorno(piuGiorni(inizio, 1)));
          }
          if (rrule) r.push('RRULE:' + rrule);
          if (salta && salta.length) {
            r.push(conOra
              ? 'EXDATE;TZID=' + fuso + ':' + salta.map(function (g) { return icsGiorno(g) + 'T' + p.ora.replace(':', '') + '00'; }).join(',')
              : 'EXDATE;VALUE=DATE:' + salta.map(icsGiorno).join(','));
          }
          r.push('SUMMARY:' + icsTesto(taglia(titoloDi(a, t), 1000)));
          if (testo) r.push('DESCRIPTION:' + icsTesto(testo));
          var categorie = [l.displayName].concat(a.categories || []).filter(Boolean);
          if (categorie.length) r.push('CATEGORIES:' + categorie.map(icsTesto).join(','));
          if (a.importance === 'high') r.push('PRIORITY:1');
          r.push('TRANSP:TRANSPARENT');
          if (p) {
            var min = 0;
            if (!conOra) min = Math.round((p.ms - new Date(+scade.slice(0, 4), +scade.slice(5, 7) - 1, +scade.slice(8, 10)).getTime()) / 60000);
            r.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsTesto(taglia(titoloDi(a, t), 200)), 'TRIGGER:' + (min < 0 ? '-' : '') + 'PT' + Math.abs(min) + 'M', 'END:VALARM');
          }
          r.push('END:VEVENT');
          blocchi.push(r.map(piega).join('\r\n') + '\r\n');
        }
        var parte = scade || p.giorno;
        var feb = regola ? febbraio(a.recurrence, parte) : null;
        // Le volte contate comprendono quelle di febbraio, che stanno nell'evento a parte.
        if (feb && feb.volte) regola = regola.replace(/;COUNT=\d+/, ';COUNT=' + feb.altre);
        evento('todo-' + id, parte, regola);
        conta.eventi++;
        if (feb) {
          var chiude = feb.volte ? ';COUNT=' + feb.volte : (/;UNTIL=.*/.exec(regola) || [''])[0];
          evento('todo-' + id + '-feb', feb.primo, 'FREQ=YEARLY' + (feb.anni > 1 ? ';INTERVAL=' + feb.anni : '') + ';BYMONTH=2;BYMONTHDAY=' + (a.recurrence.pattern.dayOfMonth === 29 ? 28 : -1) + chiude, feb.salta);
        }
      });
    });

    var testa = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Spuntly//Trasloco da Microsoft To Do//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsTesto(t.nomeCalendario)]
      .concat(fuso === 'UTC' ? [] : ['X-WR-TIMEZONE:' + fuso], fusoIcs(fuso, adesso.getFullYear()))
      .map(piega)
      .join('\r\n') + '\r\n';
    var coda = 'END:VCALENDAR\r\n';
    var file = [];
    var ora = '';
    var peso = 0;
    blocchi.forEach(function (b) {
      var n = utf8(b).length;
      if (peso && peso + n > (opz.max || MAX_ICS)) {
        file.push(testa + ora + coda);
        ora = '';
        peso = 0;
      }
      ora += b;
      peso += n;
    });
    if (ora) file.push(testa + ora + coda);
    return { file: file, eventi: conta.eventi, senzaData: conta.senzaData, regoleLasciate: conta.regoleLasciate, corte: conta.corte };
  }

  // --- Spuntly ------------------------------------------------------------------------------

  function b64url(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function documento(liste, adesso) {
    return { format: FORMATO, version: VERSIONE, exportedAt: (adesso || new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z'), source: 'microsoft-graph', lists: liste };
  }

  /** Solo certe liste, con i loro allegati e basta: per lo zip che si porta in un'altra app. */
  function soloQueste(letto, liste) {
    var usati = Object.create(null);
    liste.forEach(function (l) {
      (l.tasks || []).forEach(function (a) {
        (a.attachments || []).forEach(function (f) {
          if (f.file) usati[f.file] = true;
        });
      });
    });
    return {
      liste: liste,
      files: letto.files.filter(function (f) {
        return usati[f.nome];
      }),
    };
  }

  /**
   * Le stesse liste come file, per la scheda di Spuntly in questo browser: il JSON, o lo zip se ci
   * sono allegati. Mai nell'indirizzo, che resta nella cronologia. Come quello che si sceglie a mano
   * in «Porta qui le tue note», senza le due copie da leggere (csv e md), che lì non servono.
   */
  function perArchivio(letto, liste) {
    var solo = soloQueste(letto, liste);
    if (!solo.files.length) return { nome: 'todo.json', parti: [utf8(JSON.stringify(documento(liste)))] };
    return { nome: 'todo.zip', parti: zip([{ nome: 'todo.json', dati: utf8(JSON.stringify(documento(liste))) }].concat(solo.files), null, true) };
  }

  /** Le liste senza i loro allegati: dove tutto insieme non ci sta, passano almeno loro. */
  function senzaAllegati(liste) {
    return liste.map(function (l) {
      return Object.assign({}, l, {
        tasks: (l.tasks || []).map(function (a) {
          return Object.assign({}, a, { attachments: [] });
        }),
      });
    });
  }

  /** Lo zip completo: todo.json, gli allegati, liste.csv e liste.md. */
  function pacchetto(letto, t, adesso, aPezzi) {
    return zip(
      [{ nome: 'todo.json', dati: utf8(JSON.stringify(documento(letto.liste, adesso))) }, { nome: t.nomeCsv, dati: utf8(comeCsv(letto.liste, t)) }, { nome: t.nomeMd, dati: utf8(comeMarkdown(letto.liste, t)) }].concat(letto.files),
      adesso,
      aPezzi,
    );
  }

  return {
    FORMATO: FORMATO,
    crc32: crc32,
    utf8: utf8,
    b64url: b64url,
    zip: zip,
    testoDi: testoDi,
    giornoDi: giornoDi,
    promemoriaDi: promemoriaDi,
    ripetizioneDi: ripetizioneDi,
    linkDi: linkDi,
    noteDi: noteDi,
    plurale: plurale,
    perPromemoria: perPromemoria,
    titoloDi: titoloDi,
    taglia: taglia,
    impronta: impronta,
    regolaDi: regolaDi,
    scegli: scegli,
    comeCsv: comeCsv,
    comeMarkdown: comeMarkdown,
    comeXlsx: comeXlsx,
    rimastiDi: rimastiDi,
    corteXlsx: corteXlsx,
    comeIcs: comeIcs,
    soloQueste: soloQueste,
    perArchivio: perArchivio,
    senzaAllegati: senzaAllegati,
    pacchetto: pacchetto,
  };
});
