/*
 * Il trasloco da Microsoft To Do: l'accesso, la lettura delle liste e la pagina dove si
 * sceglie che cosa portare e dove (Excel, calendario, Google Attività, Promemoria di Apple,
 * Spuntly).
 *
 * Tutto succede nel browser: la pagina chiede a Microsoft solo il permesso di leggere le
 * attività (Tasks.Read, accesso con PKCE come le app di una pagina), legge le liste da
 * graph.microsoft.com e prepara i file da scaricare (static/trasloco.js). Le liste non
 * passano dal server del sito: la CSP di queste pagine lascia agli script solo
 * login.microsoftonline.com e graph.microsoft.com, più tasks.googleapis.com quando c'è la
 * strada verso Google Attività (static/trasloco-google.js; vedi
 * apps/server/src/sito_strumenti.rs). Verso Spuntly le liste passano
 * dall'archivio di questo browser (IndexedDB, stesso sito), scritte solo al clic: nell'indirizzo
 * va un codice e basta, così non restano nella cronologia. La chiave d'accesso resta in una variabile
 * di questa scheda e si butta a lettura finita; fra l'andata da Microsoft e il
 * ritorno restano in sessionStorage solo lo `state` e il verificatore PKCE, tolti
 * appena tornati.
 *
 * Ritorno da Microsoft: una sola pagina neutra, /accesso-microsoft, con il codice
 * nel frammento (`response_mode=fragment`, non arriva mai al server). Lì lo script
 * mette il frammento in sessionStorage e torna alla pagina dello strumento da cui
 * si era partiti (solo una di quelle note: niente reindirizzamenti aperti).
 *
 * Lo zip («spuntly-todo-export», versione 1) è lo stesso che scrive il programma
 * (crates/ar-core/src/todo_ms.rs) e che legge crates/ar-import/src/todo.rs.
 *
 * Prove: apps/site/strumenti/prova-todo.mjs (senza browser) e prova-todo-browser.mjs (il
 * percorso intero con Microsoft e Google finti). Com'è fatto e perché: docs/dev/trasloco-todo.md.
 */
(function (radice, fabbrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabbrica(require('./trasloco.js'));
  else if (radice && radice.document) fabbrica(radice.SpuntlyTrasloco).avvia(radice);
})(typeof window !== 'undefined' ? window : this, function (F) {
  'use strict';

  var LOGIN = 'https://login.microsoftonline.com/common/oauth2/v2.0';
  var MICROSOFT = 'https://graph.microsoft.com';
  var GRAPH = MICROSOFT + '/v1.0';
  var SCOPE = 'Tasks.Read';
  var RITORNO = '/accesso-microsoft';
  /** Lo stesso strumento, nella lingua di chi lo apre. */
  var CORTO = '/trasloco-todo';
  var MAX_ALLEGATO = 25 * 1024 * 1024;
  var MAX_ALLEGATI = 1024 * 1024 * 1024;
  /** Microsoft accetta quattro richieste insieme per ogni casella. */
  var PARALLELE = 4;
  /** Una richiesta che non finisce entro tanto (millisecondi) si dà per persa: le liste, un allegato. */
  var PAZIENZA = 90000;
  var PAZIENZA_FILE = 600000;
  var ANDATA = 'todo.andata';
  var TORNATO = 'todo.ritorno';

  // --- Accesso a Microsoft (PKCE) --------------------------------------------------------

  function casuale(n) {
    var b = new Uint8Array(n);
    crypto.getRandomValues(b);
    return F.b64url(b);
  }

  function errore(codice) {
    var e = new Error(codice);
    e.codice = codice;
    return e;
  }

  /** Errore dell'accesso → codice della pagina (come `auth_error` del programma). */
  function codiceAccesso(err, descr) {
    var d = String(descr || '');
    if (/AADSTS65004/.test(d)) return 'rifiutato';
    if (/AADSTS(65001|90094|900941|90095|50105|53003)/.test(d) || err === 'consent_required' || err === 'interaction_required') return 'amministratore';
    if (err === 'access_denied') return /AADSTS/.test(d) ? 'amministratore' : 'rifiutato';
    return 'accesso';
  }

  // --- Lettura delle liste ------------------------------------------------------------

  function attesa(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  /** «Ferma»: niente richieste nuove, e quelle aperte si chiudono. */
  function fermaTutto(fermo) {
    fermo.si = true;
    (fermo.aperte || []).slice().forEach(function (c) {
      c.abort();
    });
  }

  /**
   * Chi parla con Graph. Al più quattro richieste insieme, qualunque cosa le chieda; quando
   * Microsoft dice di aspettare si aspetta quanto dice (`aspetta(secondi)` lo racconta). Un
   * singhiozzo (rete, errore 5xx) si riprova: sono tutte letture, rifarle non cambia niente.
   */
  function lettore(token, fermo, aspetta) {
    var inCorso = 0;
    var coda = [];
    fermo.aperte = [];
    function posto() {
      if (inCorso < PARALLELE) {
        inCorso++;
        return Promise.resolve();
      }
      return new Promise(function (r) {
        coda.push(r);
      });
    }
    function libera() {
      var p = coda.shift();
      if (p) p();
      else inCorso--;
    }

    function chiedi(url, bytes) {
      var chiude = new AbortController();
      var sveglia;
      function fine() {
        clearTimeout(sveglia);
        var i = fermo.aperte.indexOf(chiude);
        if (i >= 0) fermo.aperte.splice(i, 1);
        libera();
      }
      return posto()
        .then(function () {
          if (fermo.si) throw errore('annullato');
          fermo.aperte.push(chiude);
          sveglia = setTimeout(function () {
            chiude.abort();
          }, bytes ? PAZIENZA_FILE : PAZIENZA);
          return fetch(url, { headers: { Authorization: 'Bearer ' + token }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: chiude.signal }).then(function (r) {
            // Il corpo si legge qui: finché arriva, per Microsoft la richiesta è ancora aperta.
            if (!r.ok) return r.text().then(function (testo) { return { r: r, testo: testo }; });
            return (bytes ? r.arrayBuffer().then(function (b) { return new Uint8Array(b); }) : r.json()).then(function (dati) { return { r: r, dati: dati }; });
          });
        })
        .then(
          function (x) {
            fine();
            return x;
          },
          function (e) {
            fine();
            throw e && e.codice ? e : errore(fermo.si ? 'annullato' : 'rete');
          },
        );
    }

    /** Un indirizzo di Graph, anche quelli che Microsoft dà per la pagina dopo. */
    function diMicrosoft(url) {
      try {
        return new URL(url).origin === MICROSOFT;
      } catch (e) {
        return false;
      }
    }

    function get(url, bytes, giro) {
      giro = giro || 0;
      if (!diMicrosoft(url)) return Promise.reject(errore('server'));
      function ancora(dopo) {
        if (aspetta && dopo >= 5) aspetta(dopo);
        return dormi(dopo, fermo).then(function () {
          if (aspetta) aspetta(0);
          return get(url, bytes, giro + 1);
        });
      }
      return chiedi(url, bytes).then(function (x) {
        var r = x.r;
        if (r.ok) return x.dati;
        if ((r.status === 429 || r.status === 503 || r.status === 504) && giro < 6) return ancora(Math.min(120, parseInt(r.headers.get('Retry-After') || '', 10) || 2 * (giro + 1)));
        if (r.status >= 500 && giro < 4) return ancora(giro + 1);
        if (r.status === 401) throw errore('accesso');
        if (r.status === 400) throw errore('richiesta');
        if (/MailboxNotEnabled|MailboxNotFound/.test(x.testo) || r.status === 404 || r.status === 403) throw errore('casella');
        throw errore('server');
      }, function (e) {
        if (e.codice === 'rete' && giro < 4) return ancora(giro + 1);
        throw e;
      });
    }

    function tutti(url) {
      var out = [];
      function pagina(u) {
        return get(u).then(function (j) {
          (j.value || []).forEach(function (v) {
            out.push(v);
          });
          var dopo = j['@odata.nextLink'];
          // Un indirizzo che non è di Microsoft è un errore (`get` lo dice), mai una lista più corta.
          return dopo ? pagina(String(dopo)) : out;
        });
      }
      return pagina(url);
    }
    return { get: get, tutti: tutti };
  }

  /** Aspetta dei secondi, ma smette appena la persona preme «Ferma». */
  function dormi(secondi, fermo) {
    if (fermo.si) return Promise.reject(errore('annullato'));
    if (secondi <= 0) return Promise.resolve();
    return attesa(Math.min(1, secondi) * 1000).then(function () {
      return dormi(secondi - 1, fermo);
    });
  }

  function aPezzi(elementi, n, fn) {
    var i = 0;
    function giro() {
      if (i >= elementi.length) return Promise.resolve();
      var pezzo = elementi.slice(i, i + n);
      i += n;
      return Promise.all(pezzo.map(fn)).then(giro);
    }
    return giro();
  }

  function base64InByte(s) {
    var bin = atob(s);
    var b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }

  /**
   * Legge tutte le liste, quattro alla volta, e poi gli allegati: se l'accesso scade mentre
   * arrivano i file, le attività ci sono già tutte. `avanti(stato)` riceve { liste, fatte,
   * attivita, allegati, saltati, negati, mancate, attesa }. Restituisce { liste, files, stato },
   * le liste nell'ordine di Microsoft (files = allegati già numerati per lo zip; `mancate` = i
   * nomi delle liste che Microsoft non ha lasciato leggere; `negati` = le attività di cui non ha
   * dato gli allegati, nemmeno i nomi).
   */
  function leggiTutto(token, conAllegati, avanti, fermo) {
    var stato = { liste: 0, fatte: 0, attivita: 0, allegati: 0, saltati: 0, negati: 0, mancate: [], attesa: 0 };
    /**
     * Quante volte di fila Microsoft non ha dato gli elenchi degli allegati, o i file; `basta` = perché
     * non si chiedono più (accesso negato o scaduto, o Microsoft che non ce la fa). Contati a parte:
     * dove nega i file può dare l'elenco, e il nome serve lo stesso.
     */
    var elenchi = { rotti: 0, basta: '' };
    var scarichi = { rotti: 0, basta: '' };
    var g = lettore(token, fermo, function (secondi) {
      stato.attesa = secondi;
      avanti(stato);
    });
    var files = [];
    var totale = 0;
    var espandi = true;
    /** I codici delle liste mancate. */
    var perche = [];

    /**
     * Un allegato (o tutti quelli di un'attività) che Microsoft non dà resta là, e si dice. Se
     * cinque di fila si rompono dalla parte sua, gli altri non si chiedono più: aspettare ogni
     * volta i tentativi di uno per uno terrebbe ferma la pagina per ore. Un 401 qui di solito non è
     * l'accesso scaduto: agli account personali Microsoft nega così gli allegati, mentre tutto il
     * resto si legge (docs/dev/trasloco-todo.md).
     */
    function resta(e, conto) {
      if ((e.codice === 'accesso' || e.codice === 'server') && ++conto.rotti >= 5) conto.basta = conto.basta || e.codice;
      return e.codice === 'accesso' || e.codice === 'richiesta' || e.codice === 'casella' || e.codice === 'server';
    }

    function allegatiDi(u, t) {
      return (elenchi.basta ? Promise.reject(errore(elenchi.basta)) : g.tutti(u)).then(
        function (metas) {
          elenchi.rotti = 0;
          // Dice che ci sono allegati e ne dà zero: come se li avesse negati.
          if (!metas.length) return negato(t);
          t.attachments = [];
          return metas.slice(0, 100).reduce(function (p, m) {
            return p.then(function () {
              return allegato(u, t, m);
            });
          }, Promise.resolve()).then(function () {
            // Oltre cento non si scaricano, ma si dicono. In fondo: chi importa in Spuntly guarda i
            // primi cento (crates/ar-import/src/todo.rs), e devono essere quelli arrivati.
            metas.slice(100).forEach(function (m) {
              t.attachments.push({ name: m.name || null, contentType: m.contentType || null, size: m.size || 0, file: null, skipped: conAllegati ? 'too_many' : 'not_requested' });
              if (conAllegati) stato.saltati++;
            });
          });
        },
        function (e) {
          // Microsoft può dare le attività e negare gli allegati: restano là, e si dice. Non si
          // perde tutto il resto per un permesso in meno.
          if (!resta(e, elenchi)) throw e;
          negato(t);
        },
      );
    }

    function negato(t) {
      t.attachments = [{ name: null, contentType: null, size: 0, file: null, skipped: 'unreadable' }];
      stato.negati++;
    }

    /** I byte scritti nell'elenco; se sono rovinati è un allegato che non si legge, non una lettura che cade. */
    function daBase64(s) {
      try {
        return Promise.resolve(base64InByte(s));
      } catch (e) {
        return Promise.reject(errore('richiesta'));
      }
    }

    function allegato(u, t, m) {
      var voce = { name: m.name || null, contentType: m.contentType || null, size: m.size || 0, file: null };
      t.attachments.push(voce);
      if (!conAllegati) {
        voce.skipped = 'not_requested';
        return;
      }
      if (voce.size > MAX_ALLEGATO || totale + voce.size > MAX_ALLEGATI) {
        voce.skipped = 'too_big';
        stato.saltati++;
        return;
      }
      // Contati prima di chiederli: se ne leggono più di uno insieme.
      totale += voce.size;
      var dati = typeof m.contentBytes === 'string' ? daBase64(m.contentBytes) : scarichi.basta ? Promise.reject(errore(scarichi.basta)) : g.get(u + '/' + encodeURIComponent(m.id) + '/$value', true);
      return dati.then(
        function (b) {
          scarichi.rotti = 0;
          // Un file arrivato vuoto, che di là non lo è, non è un file salvato.
          if (!b.length && voce.size > 0) {
            voce.skipped = 'unreadable';
            stato.saltati++;
            return;
          }
          if (b.length > MAX_ALLEGATO) {
            voce.skipped = 'too_big';
            stato.saltati++;
            return;
          }
          var nome = 'attachments/' + (files.length + 1) + '.bin';
          files.push({ nome: nome, dati: b });
          voce.file = nome;
          stato.allegati++;
          avanti(stato);
        },
        function (e) {
          // La rete giù ferma tutto (mai «pronto» con allegati persi in silenzio); un allegato che
          // Microsoft non dà, o l'accesso scaduto, si salta e si conta.
          if (!resta(e, scarichi)) throw e;
          voce.skipped = 'unreadable';
          stato.saltati++;
        },
      );
    }

    /** Le attività di una lista, con passaggi e collegamenti: insieme, o una alla volta se Microsoft non sa darli insieme. */
    function attivitaDi(base, flagged) {
      if (espandi) {
        return g.tutti(base + '?$top=100&$expand=checklistItems,linkedResources').then(function (tasks) {
          // Con tanti passaggi Microsoft può darne solo i primi, e dire dove sono gli altri.
          return aPezzi(tasks.filter(function (t) {
            return t['checklistItems' + '@odata.nextLink'] || t['linkedResources' + '@odata.nextLink'];
          }), PARALLELE, function (t) {
            return Promise.all(['checklistItems', 'linkedResources'].map(function (k) {
              var dopo = t[k + '@odata.nextLink'];
              delete t[k + '@odata.nextLink'];
              return dopo && g.tutti(String(dopo)).then(function (altri) {
                t[k] = (t[k] || []).concat(altri);
              });
            }));
          }).then(function () {
            return tasks;
          });
        }, function (e) {
          if (e.codice !== 'richiesta') throw e;
          return unaPerVolta(base, flagged).then(function (tasks) {
            // Così si leggono: anche le prossime. Se no era rotta solo questa lista.
            espandi = false;
            return tasks;
          });
        });
      }
      return unaPerVolta(base, flagged);
    }

    function unaPerVolta(base, flagged) {
      return g.tutti(base + '?$top=100').then(function (tasks) {
        if (flagged) return tasks;
        return aPezzi(tasks, PARALLELE, function (t) {
          var u = base + '/' + encodeURIComponent(t.id);
          return Promise.all([g.tutti(u + '/checklistItems'), g.tutti(u + '/linkedResources')]).then(function (r) {
            t.checklistItems = r[0];
            t.linkedResources = r[1];
          });
        }).then(function () {
          return tasks;
        });
      });
    }

    function una(l) {
      var flagged = l.wellknownListName === 'flaggedEmails';
      return attivitaDi(GRAPH + '/me/todo/lists/' + encodeURIComponent(l.id) + '/tasks', flagged).then(
        function (tasks) {
          stato.attivita += tasks.length;
          return {
            id: l.id,
            displayName: l.displayName || null,
            wellknownListName: l.wellknownListName || null,
            isShared: !!l.isShared,
            isOwner: l.isOwner !== false,
            tasks: tasks,
          };
        },
        function (e) {
          // Una lista condivisa che intanto hanno tolto, o che Microsoft non riesce a dare: le
          // altre arrivano, e di questa si dice il nome.
          if (e.codice !== 'casella' && e.codice !== 'richiesta' && e.codice !== 'server') throw e;
          perche.push(e.codice);
          stato.mancate.push(l.displayName || '');
          return null;
        },
      ).then(function (lista) {
        stato.fatte++;
        avanti(stato);
        return lista;
      });
    }

    /** `fn` su tutti, quattro alla volta; la prima che si ferma ferma le altre. */
    function insieme(cose, fn) {
      var i = 0;
      function corsia() {
        return i >= cose.length ? Promise.resolve() : Promise.resolve(fn(cose[i], i++)).then(corsia);
      }
      return Promise.all([corsia(), corsia(), corsia(), corsia()].map(function (c) {
        return c.catch(function (e) {
          fermaTutto(fermo);
          throw e;
        });
      }));
    }

    return g.tutti(GRAPH + '/me/todo/lists?$top=100').then(function (tutte) {
      var liste = tutte.filter(function (l) {
        return l && typeof l.id === 'string' && l.id;
      });
      stato.liste = liste.length;
      avanti(stato);
      var out = new Array(liste.length);
      return insieme(liste, function (l, i) {
        return una(l).then(function (x) {
          out[i] = x;
        });
      }).then(function () {
        out = out.filter(Boolean);
        // Nessuna si è lasciata leggere: è l'account, non una lista. Se Microsoft si è rotta su
        // più liste di quelle che ha dato, è un suo guasto: meglio riprovare che averne metà.
        var guaste = perche.filter(function (c) { return c === 'server'; }).length;
        if (guaste > out.length) throw errore('server');
        if (liste.length && !out.length) throw errore(perche[0]);
        var conFile = [];
        out.forEach(function (l) {
          if (l.wellknownListName !== 'flaggedEmails') l.tasks.forEach(function (t) {
            if (t.hasAttachments === true) conFile.push([l, t]);
          });
        });
        return insieme(conFile, function (x) {
          return allegatiDi(GRAPH + '/me/todo/lists/' + encodeURIComponent(x[0].id) + '/tasks/' + encodeURIComponent(x[1].id) + '/attachments', x[1]);
        });
      }).then(function () {
        return { liste: out, files: files, stato: stato };
      });
    });
  }

  // --- La pagina -------------------------------------------------------------------------

  function avvia(w) {
    var doc = w.document;
    if (w.location.pathname === RITORNO) return ritorno(w);
    var radice = doc.querySelector('[data-todo]');
    if (radice) pagina(w, radice);
  }

  /** Un indirizzo di questo sito e basta: niente «//altrove» né «https:»; dopo il `?` solo `lang=it`. */
  function nostra(p) {
    return typeof p === 'string' && /^\/[a-z0-9][a-z0-9\/-]*(\?lang=it)?$/.test(p) && p.indexOf('//') < 0;
  }

  /** Dove tornare dopo l'accesso: `lang=it` resta, se no chi ha il browser in inglese torna sulla pagina inglese. */
  function daRitrovare(l) {
    return l.pathname + (new URLSearchParams(l.search).get('lang') === 'it' ? '?lang=it' : '');
  }

  /** L'archivio da cui le prende lo spazio delle note (apps/web/src/trasloco.ts): stessi nomi. */
  var ARCHIVIO = 'spuntly-trasloco';
  var TABELLA = 'liste';
  /** Oltre, con gli allegati, si passa per lo zip scaricato: tenerli due volte riempirebbe un telefono. */
  var MAX_CONSEGNA = 300 * 1024 * 1024;

  /** Dopo il clic, quando chiedere se le note le hanno trovate: la scheda si carica, poi aspetta 15 secondi. */
  var ATTESA = 30000;
  /** Oltre, il riquadro non risponde più. Trecento mega su un telefono lento possono volere del tempo. */
  var ATTESA_SCRITTURA = 30000;

  /**
   * Dove lasciare le liste per la scheda di Spuntly che si apre: `{ max, scrivi(codice, cosa) }`, con
   * `scrivi` che promette `{ ok }` (`grande`: era troppo; `muto`: nessuno risponde). Dal riquadro ci sono anche `chiudi()` e,
   * se le ha potute solo lasciare nel suo magazzino piccolo, `presa(codice)`: vero se le note le hanno poi trovate
   * (una finestra privata può tenere separate anche le schede dello stesso sito). Null se questo
   * browser non lo lascia fare (dati bloccati): si va con lo zip, mai con le liste nell'indirizzo,
   * che resta nella cronologia.
   */
  function deposito(w, dove) {
    try {
      var note = new URL(dove, w.location.href).origin;
      if (note !== w.location.origin) return passaggio(w, note);
      return archivio(w).then(function (qui) {
        return qui || passaggio(w, note);
      });
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  /** Le note stanno su questo nome: l'archivio è lo stesso. La prova non lascia niente. */
  function archivio(w) {
    return new Promise(function (ok) {
      var r = w.indexedDB.open(ARCHIVIO, 1);
      r.onupgradeneeded = function () {
        r.result.createObjectStore(TABELLA);
      };
      r.onerror = r.onblocked = function () {
        ok(null);
      };
      r.onsuccess = function () {
        var db = r.result;
        var x = db.transaction(TABELLA, 'readwrite');
        x.objectStore(TABELLA).put(new Blob(['x']), 'prova');
        x.objectStore(TABELLA).delete('prova');
        x.oncomplete = function () {
          ok({
            max: MAX_CONSEGNA,
            scrivi: function (codice, cosa) {
              return nellArchivio(db, codice, cosa);
            },
          });
        };
        x.onerror = x.onabort = function () {
          db.close();
          ok(null);
        };
      };
    }).catch(function () {
      return null;
    });
  }

  function nellArchivio(db, codice, cosa) {
    return new Promise(function (ok, no) {
      var x = db.transaction(TABELLA, 'readwrite');
      var tabella = x.objectStore(TABELLA);
      var prima = tabella.get(codice);
      prima.onsuccess = function () {
        var nuovo = { file: cosa.file, nome: cosa.nome, quando: Date.now(), aperte: false };
        // Già aperte da un account: restano sue.
        if (prima.result && prima.result.di) nuovo.di = prima.result.di;
        try {
          tabella.put(nuovo, codice);
        } catch (e) {
          no(e);
        }
      };
      x.oncomplete = function () {
        ok({ ok: true });
      };
      x.onerror = x.onabort = no;
    });
  }

  /**
   * Le note stanno su un nome loro, con un archivio loro, o l'archivio non tiene i file (Safari in
   * una finestra privata): ci pensa `/note-passaggio` (apps/server/src/passaggio_note.rs), aperta
   * qui in un riquadro nascosto. Le liste le arrivano con `postMessage` e non lasciano il browser.
   */
  function passaggio(w, note) {
    var cornice = w.document.createElement('iframe');
    /** Manda e aspetta la risposta con lo stesso codice; null se non arriva. */
    function chiedi(m, tempo) {
      return new Promise(function (ok) {
        if (!cornice.contentWindow) return ok(null);
        var attesa = w.setTimeout(fine, tempo);
        function senti(e) {
          if (e.source === cornice.contentWindow && e.origin === note && e.data && e.data.spuntly === 'preso' && e.data.c === m.c) fine(e.data);
        }
        function fine(r) {
          w.clearTimeout(attesa);
          w.removeEventListener('message', senti);
          ok(r || null);
        }
        w.addEventListener('message', senti);
        cornice.contentWindow.postMessage(m, note);
      });
    }
    return new Promise(function (ok) {
      // Firefox e Safari non sempre dicono che non si è caricato: allora si aspetta tutto il tempo.
      var attesa = w.setTimeout(fine, 12000);
      function senti(e) {
        if (e.source === cornice.contentWindow && e.origin === note && e.data && e.data.spuntly === 'pronto') fine(true);
      }
      function fine(viva) {
        w.clearTimeout(attesa);
        cornice.onload = null;
        w.removeEventListener('message', senti);
        ok(viva === true);
      }
      cornice.onload = function () {
        w.clearTimeout(attesa);
        attesa = w.setTimeout(fine, 2000);
      };
      w.addEventListener('message', senti);
      cornice.hidden = true;
      cornice.src = note + '/note-passaggio';
      w.document.body.append(cornice);
    })
      .then(function (viva) {
        // Senza niente da scrivere dice se quel nome può tenere le liste, e quante.
        return viva && chiedi({ k: 'liste', c: casuale(24) }, 4000);
      })
      .then(function (r) {
        if (!r || r.ok !== true) {
          cornice.remove();
          return null;
        }
        return {
          max: Math.min(MAX_CONSEGNA, r.max),
          scrivi: function (codice, cosa) {
            return chiedi({ k: 'liste', c: codice, n: cosa.nome, v: cosa.file }, ATTESA_SCRITTURA).then(function (r) {
              return r || { ok: false, muto: true };
            });
          },
          presa: function (codice) {
            return chiedi({ k: 'liste', c: codice, n: 'presa' }, 4000).then(function (r) {
              return !!r && r.ok === true;
            });
          },
          chiudi: function () {
            cornice.remove();
          },
        };
      });
  }

  /** Pagina neutra del ritorno: il frammento passa in sessionStorage e si torna indietro. */
  function ritorno(w) {
    var chiesto = new URLSearchParams(w.location.search);
    if (chiesto.has('admin_consent') || (chiesto.has('error') && !w.location.hash)) {
      // Torna chi amministra gli account di un'azienda, dopo aver detto sì o no per tutti.
      w.location.replace(CORTO + (chiesto.get('admin_consent') && !chiesto.has('error') ? '#permesso-dato' : '#permesso-negato'));
      return;
    }
    var p = new URLSearchParams(w.location.hash.replace(/^#/, ''));
    var andata = null;
    try {
      andata = JSON.parse(w.sessionStorage.getItem(ANDATA) || 'null');
    } catch (e) {
      andata = null;
    }
    var dove = andata && nostra(andata.pagina) ? andata.pagina : CORTO;
    try {
      w.sessionStorage.setItem(TORNATO, JSON.stringify({ code: p.get('code'), state: p.get('state'), error: p.get('error'), error_description: p.get('error_description') }));
    } catch (e) {
      /* senza sessionStorage la pagina dello strumento dirà che l'accesso non è riuscito */
    }
    w.history.replaceState(null, '', RITORNO);
    w.location.replace(dove);
  }

  /** Le liste di esempio della pagina, nella forma di Microsoft: per guardare prima di entrare. */
  function esempio(t, adesso) {
    var n = 0;
    function giorno(tra) {
      var d = new Date(adesso.getFullYear(), adesso.getMonth(), adesso.getDate() + tra);
      return d;
    }
    function dtz(d) {
      return { dateTime: d.toISOString().replace('Z', '0000'), timeZone: 'UTC' };
    }
    return t.esempio.map(function (l, i) {
      return {
        id: 'esempio-' + i,
        displayName: l.nome,
        isShared: !!l.condivisa,
        isOwner: true,
        tasks: l.attivita.map(function (a) {
          var g = a.tra === undefined ? null : giorno(a.tra);
          var ora = g && a.ora ? new Date(g.getFullYear(), g.getMonth(), g.getDate(), +a.ora.slice(0, 2), +a.ora.slice(3)) : null;
          return {
            id: 'esempio-' + i + '-' + n++,
            title: a.titolo,
            status: a.fatta ? 'completed' : 'notStarted',
            importance: a.importante ? 'high' : 'normal',
            createdDateTime: adesso.toISOString(),
            body: { contentType: 'text', content: a.nota || '' },
            dueDateTime: g ? { dateTime: g.getFullYear() + '-' + ('0' + (g.getMonth() + 1)).slice(-2) + '-' + ('0' + g.getDate()).slice(-2) + 'T00:00:00.0000000', timeZone: 'UTC' } : null,
            isReminderOn: !!ora,
            reminderDateTime: ora ? dtz(ora) : null,
            recurrence: a.ogni ? { pattern: { type: a.ogni, interval: 1, daysOfWeek: a.ogni === 'weekly' && g ? [['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][g.getDay()]] : [], dayOfMonth: a.ogni === 'absoluteMonthly' && g ? g.getDate() : 0 }, range: { type: 'noEnd' } } : null,
            checklistItems: (a.passi || []).map(function (p) {
              return { displayName: p, isChecked: false };
            }),
            linkedResources: [],
          };
        }),
      };
    });
  }

  function pagina(w, radice) {
    var doc = w.document;
    var t = JSON.parse(doc.getElementById('testi-todo').textContent);
    var clientId = radice.getAttribute('data-client') || '';
    var G = w.SpuntlyTraslocoGoogle;
    var qs = function (s) {
      return radice.querySelector(s);
    };
    var qsa = function (s) {
      return Array.prototype.slice.call(radice.querySelectorAll(s));
    };
    var inizio = qs('[data-inizio]');
    var stato = qs('[data-stato]');
    var annulla = qs('[data-annulla]');
    var avanza = qs('[data-avanza]');
    var esito = qs('[data-esito]');
    var conAllegati = qs('[data-allegati]');
    var fermo = { si: false };

    function scrivi(dove, testo, grave) {
      dove.hidden = !testo;
      dove.textContent = testo || '';
      dove.classList.toggle('errore', !!grave);
    }
    function f(s, v) {
      return s.replace(/\{(\w+)\}/g, function (m, k) {
        return k in v ? String(v[k]) : m;
      });
    }
    function numero(n) {
      return n.toLocaleString(t.locale);
    }
    function plurale(chiave, n) {
      return f(F.plurale(chiave, n, t), { n: numero(n) });
    }
    /** «Casa, Lavoro e Libri», come si scrive nella lingua della pagina. */
    function inFila(nomi) {
      return typeof Intl.ListFormat === 'function' ? new Intl.ListFormat(t.locale).format(nomi) : nomi.join(', ');
    }
    function giornoOggi() {
      var d = new Date();
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    }
    function scarica(nome, dati, tipo) {
      var url = URL.createObjectURL(new Blob(Array.isArray(dati) ? dati : [dati], { type: tipo }));
      var a = doc.createElement('a');
      a.href = url;
      a.download = nome;
      doc.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 60000);
    }
    function copia(testo, tasto) {
      var prima = tasto.getAttribute('data-scritta') || tasto.textContent;
      tasto.setAttribute('data-scritta', prima);
      function detto(ok) {
        tasto.textContent = ok ? t.copiato : t.nonCopiato;
        setTimeout(function () {
          tasto.textContent = prima;
        }, 2500);
      }
      if (!w.navigator.clipboard) return detto(false);
      w.navigator.clipboard.writeText(testo).then(
        function () {
          detto(true);
        },
        function () {
          detto(false);
        },
      );
    }

    // --- Prima di entrare ---

    var indirizzo = w.location.origin + CORTO;
    var perAdmin = qs('[data-messaggio-admin]');
    if (perAdmin) {
      var si = 'https://login.microsoftonline.com/organizations/v2.0/adminconsent?' + new URLSearchParams({ client_id: clientId, scope: GRAPH.replace('/v1.0', '/') + SCOPE, redirect_uri: w.location.origin + RITORNO }).toString();
      perAdmin.value = f(t.messaggioAdmin, { permesso: si, pagina: indirizzo });
      qs('[data-copia-admin]').addEventListener('click', function () {
        copia(perAdmin.value, this);
      });
    }

    function sbaglio(codice) {
      inizio.hidden = false;
      annulla.hidden = true;
      avanza.hidden = true;
      scrivi(stato, t.errori[codice] || t.errori.accesso, true);
      stato.scrollIntoView({ block: 'center' });
      // Chi si è fermato per colpa dell'account di lavoro trova già aperto che cosa fare.
      var lavoro = qs('[data-lavoro]');
      if (lavoro && codice === 'amministratore') lavoro.open = true;
    }

    function entra() {
      if (!clientId) return sbaglio('accesso');
      var verifier = casuale(48);
      var state = casuale(18);
      crypto.subtle.digest('SHA-256', F.utf8(verifier)).then(function (h) {
        try {
          w.sessionStorage.setItem(ANDATA, JSON.stringify({ verifier: verifier, state: state, pagina: daRitrovare(w.location), allegati: !!(conAllegati && conAllegati.checked) }));
        } catch (e) {
          return sbaglio('memoria');
        }
        var q = new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: w.location.origin + RITORNO,
          response_mode: 'fragment',
          scope: SCOPE,
          state: state,
          code_challenge: F.b64url(new Uint8Array(h)),
          code_challenge_method: 'S256',
          prompt: 'select_account',
        });
        w.location.assign(LOGIN + '/authorize?' + q.toString());
      });
    }
    qsa('[data-entra]').forEach(function (b) {
      b.addEventListener('click', entra);
    });
    annulla.addEventListener('click', function () {
      fermaTutto(fermo);
    });
    qs('[data-esempio]').addEventListener('click', function () {
      scrivi(stato, '');
      mostra({ liste: esempio(t, new Date()), files: [], stato: { saltati: 0, negati: 0, mancate: [] } }, true);
    });

    // --- Di ritorno da Microsoft ---

    var andata = null;
    var tornato = null;
    try {
      andata = JSON.parse(w.sessionStorage.getItem(ANDATA) || 'null');
      tornato = JSON.parse(w.sessionStorage.getItem(TORNATO) || 'null');
      w.sessionStorage.removeItem(ANDATA);
      w.sessionStorage.removeItem(TORNATO);
    } catch (e) {
      /* niente */
    }
    if (w.location.hash === '#permesso-dato') scrivi(stato, t.permessoDato);
    if (w.location.hash === '#permesso-negato') scrivi(stato, t.errori.permessoNegato, true);
    if (!stato.hidden) stato.scrollIntoView({ block: 'center' });
    if (!tornato) return;
    if (conAllegati && andata) conAllegati.checked = !!andata.allegati;
    if (tornato.error) return sbaglio(codiceAccesso(tornato.error, tornato.error_description));
    if (!andata || !tornato.code || !tornato.state || tornato.state !== andata.state) return sbaglio('accesso');

    inizio.hidden = true;
    annulla.hidden = false;
    scrivi(stato, t.entro);
    radice.scrollIntoView({ block: 'center' });
    var corpo = new URLSearchParams({
      client_id: clientId,
      grant_type: 'authorization_code',
      code: tornato.code,
      redirect_uri: w.location.origin + RITORNO,
      code_verifier: andata.verifier,
      scope: SCOPE,
    });
    // «Ferma» vale anche mentre Microsoft non risponde qui.
    var taglio = new AbortController();
    fermo.aperte = [taglio];
    var sveglia = setTimeout(function () {
      taglio.abort();
    }, 30000);
    fetch(LOGIN + '/token', { method: 'POST', body: corpo, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: taglio.signal })
      .then(
        function (r) {
          return r.json().then(
            function (j) {
              if (!r.ok || typeof j.access_token !== 'string') throw errore(codiceAccesso(j.error, j.error_description));
              return j.access_token;
            },
            function () {
              throw errore('accesso');
            },
          );
        },
        function () {
          throw errore(fermo.si ? 'annullato' : 'rete');
        },
      )
      .then(function (token) {
        clearTimeout(sveglia);
        return leggiTutto(token, !!andata.allegati, function (s) {
          avanza.hidden = !s.liste;
          avanza.max = s.liste || 1;
          avanza.value = s.fatte;
          scrivi(stato, s.attesa ? f(t.aspetto, { n: s.attesa }) : f(t.leggo, { fatte: numero(s.fatte), liste: numero(s.liste) }) + ' · ' + plurale('attivita', s.attivita) + (s.allegati ? ' · ' + plurale('allegati', s.allegati) : ''));
        }, fermo);
        // La chiave d'accesso non serve più: resta solo in questa funzione, finita qui.
      })
      .then(function (letto) {
        scrivi(stato, '');
        mostra(letto, false);
      })
      .catch(function (e) {
        clearTimeout(sveglia);
        fermo = { si: true };
        if (e && e.codice === 'annullato') {
          inizio.hidden = false;
          annulla.hidden = true;
          avanza.hidden = true;
          return scrivi(stato, t.annullato);
        }
        sbaglio((e && e.codice) || 'server');
      });

    // --- Le liste ci sono: quali e dove ---

    function mostra(letto, finte) {
      inizio.hidden = true;
      annulla.hidden = true;
      avanza.hidden = true;
      esito.hidden = false;
      var scelte = letto.liste.map(function (l) {
        return l.tasks.length > 0;
      });
      // Tutte vuote: si lasciano scelte, così i nomi delle liste passano lo stesso.
      if (scelte.indexOf(true) < 0) scelte = scelte.map(function () { return true; });
      var fatteAnche = qs('[data-fatte]');
      var tastoGoogle = qs('[data-fai="google"]');
      var portando = false;
      var via = 0;

      function aperte(l) {
        return l.tasks.filter(function (a) {
          return a.status !== 'completed';
        }).length;
      }
      var attivita = letto.liste.reduce(function (n, l) { return n + l.tasks.length; }, 0);
      var giaFatte = attivita - letto.liste.reduce(function (n, l) { return n + aperte(l); }, 0);

      qs('[data-riassunto]').textContent = inFila([plurale('liste', letto.liste.length), plurale('attivita', attivita)].concat(letto.files.length ? plurale('allegati', letto.files.length) : []));
      qs('[data-finte]').hidden = !finte;
      qs('[data-finte-testo]').textContent = t.sonoFinte;
      if (finte) qs('.lettore-riassunto').textContent = t.titoloFinte;
      qs('[data-ricomincia]').hidden = finte;
      scrivi(qs('[data-avvisi]'), [
        letto.stato.mancate.length ? f(t.mancate, { liste: inFila(letto.stato.mancate.map(function (x) { return x || t.senzaNome; })) }) : '',
        letto.stato.saltati ? plurale('saltati', letto.stato.saltati) : '',
        letto.stato.negati ? plurale('negati', letto.stato.negati) : '',
        letto.stato.saltati || letto.stato.negati ? t.doveRimasti : '',
      ].filter(Boolean).join(' '));
      // Dove andare a prendere gli allegati rimasti in To Do: attività, lista e, se si sa, il nome.
      var rimasti = qs('[data-rimasti-elenco]');
      rimasti.textContent = '';
      F.rimastiDi(letto.liste).forEach(function (r) {
        var riga = doc.createElement('li');
        var titolo = doc.createElement('b');
        titolo.textContent = r.attivita.title || t.senzaTitolo;
        riga.append(titolo, ' · ' + (r.lista.displayName || t.senzaNome));
        if (r.attivita.status === 'completed') riga.append(' · ' + t.stati.completed);
        var nomi = r.file.map(function (x) { return x.name; }).filter(Boolean);
        if (nomi.length) riga.append(' · ' + nomi.join(', '));
        rimasti.append(riga);
      });
      qs('[data-rimasti]').hidden = !rimasti.firstChild;
      qs('[data-riga-fatte]').hidden = !giaFatte;
      qs('[data-conto-fatte]').textContent = f(t.fatteAnche, { n: numero(giaFatte) });

      function quali() {
        return scelte.reduce(function (out, s, i) {
          return s ? out.concat(i) : out;
        }, []);
      }
      function portate() {
        return F.scegli(letto.liste, quali(), !!(fatteAnche && fatteAnche.checked));
      }

      // Le liste, una casella ciascuna.
      var elenco = qs('[data-elenco]');
      elenco.textContent = '';
      letto.liste.forEach(function (l, i) {
        var riga = doc.createElement('label');
        riga.className = 'trasloco-lista';
        var c = doc.createElement('input');
        c.type = 'checkbox';
        c.checked = scelte[i];
        c.addEventListener('change', function () {
          scelte[i] = c.checked;
          cambiato();
        });
        var nome = doc.createElement('span');
        nome.className = 'trasloco-nome';
        nome.textContent = l.displayName || t.senzaNome;
        var conto = doc.createElement('span');
        conto.className = 'trasloco-conto';
        conto.textContent = numero(aperte(l));
        conto.title = f(t.daFareFatte, { a: numero(aperte(l)), b: numero(l.tasks.length - aperte(l)) });
        riga.append(c, nome);
        if (l.isShared) {
          var segno = doc.createElement('span');
          segno.className = 'trasloco-segno';
          segno.textContent = t.condivisa;
          riga.append(segno);
        }
        riga.append(conto);
        elenco.append(riga);
      });
      qs('[data-tutte]').onclick = function () {
        var metti = scelte.indexOf(false) >= 0;
        scelte = scelte.map(function () { return metti; });
        Array.prototype.forEach.call(elenco.querySelectorAll('input'), function (c) { c.checked = metti; });
        cambiato();
      };
      if (fatteAnche) fatteAnche.onchange = cambiato;

      // Dove.
      var dove = '';
      // Le liste come si vedono in Spuntly (trasloco-vista.js), e l'invito a guardarle dopo un file.
      var perSpuntly = qs('[data-dove="spuntly"]');
      var vista = perSpuntly && w.SpuntlyTraslocoVista ? w.SpuntlyTraslocoVista.vista(qs('[data-vista]'), t) : null;
      var poi = perSpuntly && qs('[data-poi]');
      qsa('[data-guarda]').forEach(function (b) {
        b.onclick = function () {
          scegliDove(perSpuntly);
          var p = qs('[data-pannello="spuntly"]');
          p.focus({ preventScroll: true });
          p.scrollIntoView({ block: 'start', behavior: 'smooth' });
        };
      });
      qsa('[data-dove]').forEach(function (b) {
        b.setAttribute('aria-pressed', 'false');
        // Sul telefono il tasto premuto resta sopra lo schermo: il riquadro dice dove si è.
        var titolo = doc.createElement('h4');
        titolo.textContent = b.querySelector('b').textContent;
        qs('[data-pannello="' + b.getAttribute('data-dove') + '"]').prepend(titolo);
        b.onclick = function () {
          scegliDove(b);
          var aperto = qs('[data-pannello="' + dove + '"]');
          if (aperto.getBoundingClientRect().bottom > w.innerHeight) aperto.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        };
      });
      function scegliDove(b) {
        dove = b.getAttribute('data-dove');
        qsa('[data-dove]').forEach(function (x) {
          x.setAttribute('aria-pressed', String(x === b));
        });
        qsa('[data-pannello]').forEach(function (p) {
          p.hidden = p.getAttribute('data-pannello') !== dove;
        });
        cambiato();
      }

      /** Ciò che dipende dalle liste scelte: avvisi, indirizzo per Spuntly, tasti spenti. */
      function cambiato() {
        if (dove === 'spuntly' && vista) vista.disegna(portate());
        var giro = ++via;
        var p = portate();
        var n = p.reduce(function (m, l) { return m + l.tasks.length; }, 0);
        var niente = !quali().length;
        // Un file scaricato prima di cambiare le scelte non è più quello.
        qsa('[data-fatto]').forEach(function (x) {
          x.hidden = true;
        });
        if (poi) poi.hidden = true;
        qs('[data-scelte]').textContent = niente ? t.sceltaVuota : !n && giaFatte ? t.tuttoFatto : f(t.porti, { liste: plurale('liste', p.length), attivita: plurale('attivita', n) });
        qs('[data-tutte]').textContent = scelte.indexOf(false) >= 0 ? t.tutte : t.nessuna;
        qsa('[data-fai]').forEach(function (b) {
          // Google mentre lavora resta spento: due giri insieme farebbero dei doppioni.
          b.disabled = niente || (b === tastoGoogle && portando);
        });
        qsa('[data-solo-vere]').forEach(function (x) {
          x.hidden = finte;
        });
        qsa('[data-solo-finte]').forEach(function (x) {
          x.hidden = !finte;
        });
        if (dove === 'excel') {
          var corte = F.corteXlsx(p);
          scrivi(qs('[data-xlsx-conto]'), corte ? plurale('corte', corte) : '');
        }
        if (dove === 'calendario') {
          var r = F.comeIcs(p, t);
          scrivi(qs('[data-ics-conto]'), !r.eventi ? t.icsNiente : [r.senzaData ? plurale('icsSenza', r.senzaData) : '', r.corte ? plurale('corte', r.corte) : ''].filter(Boolean).join(' '));
          qs('[data-fai="calendario"]').disabled = !r.eventi;
          qs('[data-parti]').textContent = '';
        }
        if (dove === 'apple') {
          var daCopiare = qs('[data-apple-liste]');
          daCopiare.textContent = '';
          p.forEach(function (l) {
            var testo = F.perPromemoria(l, t);
            if (!testo) return;
            var riga = doc.createElement('li');
            var nome = doc.createElement('span');
            nome.className = 'trasloco-nome';
            nome.textContent = l.displayName || t.senzaNome;
            var conto = doc.createElement('span');
            conto.className = 'trasloco-conto';
            conto.textContent = numero(aperte(l));
            var tasto = doc.createElement('button');
            tasto.type = 'button';
            tasto.className = 'secondario';
            tasto.textContent = t.copia;
            tasto.setAttribute('aria-label', t.copia + ': ' + nome.textContent);
            tasto.onclick = function () {
              copia(testo, tasto);
            };
            riga.append(nome, conto, tasto);
            daCopiare.append(riga);
          });
        }
        if (dove === 'spuntly' && !finte) {
          var apri = qs('[data-apri]');
          var zipSpuntly = qs('[data-zip-spuntly]');
          apri.removeAttribute('href');
          apri.setAttribute('aria-disabled', 'true');
          apri.onclick = apri.onauxclick = apri.oncontextmenu = null;
          apri.hidden = false;
          zipSpuntly.hidden = true;
          scrivi(qs('[data-troppe]'), '');
          // Una lista senza attività da portare in Spuntly non arriverebbe.
          if (!n) return;
          var verso = radice.getAttribute('data-spuntly');
          var pesa = F.soloQueste(letto, p).files.reduce(function (m, x) { return m + x.dati.length; }, 0);
          posto = posto || deposito(w, verso);
          // Se ci mette un po' (il riquadro non si apre), intanto lo zip c'è.
          var lento = w.setTimeout(function () {
            if (giro === via) zipSpuntly.hidden = false;
          }, 2500);
          posto.then(function (la) {
            w.clearTimeout(lento);
            // Al prossimo giro si riprova: poteva mancare la rete.
            if (!la) posto = null;
            if (giro !== via) return;
            if (!la) {
              apri.hidden = true;
              zipSpuntly.hidden = false;
              scrivi(qs('[data-troppe]'), t.nonPassa);
              return;
            }
            // Gli allegati non ci stanno: passano le liste, e per loro c'è lo zip.
            var leggere = pesa > la.max;
            zipSpuntly.hidden = !leggere;
            if (leggere) scrivi(qs('[data-troppe]'), t.conAllegati);
            // Un codice per queste liste scelte così: chi preme due volte non lascia un pacco in più.
            var codice = casuale(24);
            apri.href = verso + '#trasloco=' + codice;
            apri.removeAttribute('aria-disabled');
            // Si scrive al clic, mentre la scheda nuova si apre e aspetta. Anche col tasto destro
            // («Apri in un'altra scheda», «Copia link»).
            apri.onclick = apri.onauxclick = apri.oncontextmenu = function (e) {
              if (e.type === 'auxclick' && e.button !== 1) return;
              consegna(la, codice, p, leggere, e.type !== 'contextmenu', function () {
                return giro === via;
              });
            };
          });
        }
      }
      var posto = null;
      /** Una domanda sola in giro: chi preme di nuovo fa ripartire l'attesa. */
      var domanda = 0;
      /**
       * Le liste scelte in questo browser, per la scheda di Spuntly che si apre. Se con gli allegati
       * non ci stanno si lasciano senza, e lo si dice. `apre`: la scheda si apre adesso; `ancora()`:
       * nella pagina sono ancora scelte queste.
       */
      function consegna(la, codice, p, leggere, apre, ancora) {
        /** La frase, e lo zip accanto: anche quando il pannello si sta rifacendo con altre scelte. */
        function dillo(testo, grave) {
          function mostra() {
            scrivi(qs('[data-troppe]'), testo, grave);
            qs('[data-zip-spuntly]').hidden = false;
          }
          mostra();
          if (posto) posto.then(mostra);
        }
        function no(r) {
          // Lo spazio è finito, o il riquadro non c'è più: la strada dello zip c'è sempre.
          posto = null;
          if (la.chiudi) la.chiudi();
          if (ancora()) {
            qs('[data-apri]').hidden = true;
            qs('[data-apri]').removeAttribute('href');
          } else cambiato();
          dillo(r && r.grande ? t.troppe : t.nonPassa, true);
        }
        function manda(senza) {
          var cosa = F.perArchivio(letto, senza ? F.senzaAllegati(p) : p);
          var conFile = cosa.nome === 'todo.zip';
          return la
            .scrivi(codice, { nome: cosa.nome, file: new Blob(cosa.parti) })
            .catch(function () {
              return { ok: false };
            })
            .then(function (r) {
              if (r.ok || r.muto || !conFile) return r;
              return manda(true).then(function (r) {
                if (r.ok) dillo(t.conAllegati);
                return r;
              });
            });
        }
        try {
          w.clearTimeout(domanda);
          manda(leggere).then(function (r) {
            if (!r.ok) return no(r);
            if (!apre || !r.leggero) return;
            w.clearTimeout(domanda);
            domanda = w.setTimeout(function () {
              la.presa(codice).then(function (si) {
                // Il tasto resta: possono essere solo in ritardo, e lì ci restano dieci minuti.
                if (!si) dillo(t.nonPassa, true);
              });
            }, ATTESA);
          }, no);
        } catch (e) {
          no();
        }
      }
      // Si parte da come si vedono in Spuntly: le altre strade sono i tasti accanto.
      if (perSpuntly) scegliDove(perSpuntly);
      else cambiato();

      // I file.
      function nome(est) {
        return t.nomeZip + '-' + giornoOggi() + est;
      }
      /** Sul telefono non si vede che un file è arrivato: lo dice una riga sotto il tasto. */
      function salva(sotto, file, dati, tipo) {
        scarica(file, dati, tipo);
        var riga = qs('[data-fatto="' + sotto + '"]');
        riga.textContent = f(t.scaricato, { nome: file });
        riga.hidden = false;
        // Un file non si spunta: subito sotto si può guardare come vanno avanti le liste.
        if (poi && dove !== 'spuntly') {
          // Il calendario in più parti ha i suoi tasti sotto la riga: prima quelli.
          (sotto === 'calendario' ? qs('[data-parti]') : riga).after(poi);
          poi.hidden = false;
          if (poi.getBoundingClientRect().bottom > w.innerHeight) poi.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
      /** `cosa` = tutto ciò che si è letto (la copia completa), o solo le liste scelte (per Spuntly). */
      function comeZip(cosa) {
        try {
          salva('copia', nome('.zip'), F.pacchetto(cosa, t, null, true), 'application/zip');
        } catch (e) {
          // Memoria finita (telefono, tanti allegati): si dice, e restano gli altri file.
          scrivi(stato, t.errori.troppo, true);
          stato.scrollIntoView({ block: 'center' });
        }
      }
      qs('[data-fai="excel"]').onclick = function () {
        salva('excel', nome('.xlsx'), F.comeXlsx(portate(), t, null, letto.liste), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      };
      qs('[data-fai="calendario"]').onclick = function () {
        var r = F.comeIcs(portate(), t);
        var parti = qs('[data-parti]');
        parti.textContent = '';
        if (r.file.length === 1) return salva('calendario', nome('.ics'), r.file[0], 'text/calendar;charset=utf-8');
        r.file.forEach(function (testo, i) {
          var b = doc.createElement('button');
          b.type = 'button';
          b.className = 'secondario';
          b.textContent = f(t.parte, { n: i + 1, tot: r.file.length });
          b.onclick = function () {
            salva('calendario', nome('-' + (i + 1) + '.ics'), testo, 'text/calendar;charset=utf-8');
          };
          parti.append(b);
        });
      };
      qsa('[data-scarica-zip]').forEach(function (b) {
        b.onclick = function () {
          comeZip(b.hasAttribute('data-zip-spuntly') ? F.soloQueste(letto, portate()) : letto);
        };
      });
      qs('[data-scarica-csv]').onclick = function () {
        salva('copia', nome('.csv'), F.comeCsv(letto.liste, t), 'text/csv;charset=utf-8');
      };
      qs('[data-scarica-md]').onclick = function () {
        salva('copia', nome('.md'), F.comeMarkdown(letto.liste, t), 'text/markdown;charset=utf-8');
      };

      // Google Attività.
      if (tastoGoogle && G) {
        var quanto = qs('[data-google-avanza]');
        var dettoG = qs('[data-google-stato]');
        var fermaG = qs('[data-google-ferma]');
        var aspettato = null;
        // Che cosa è già arrivato a Google lo sa solo questa scheda, per tutta la visita: con altre
        // liste scelte, o dopo «Fatto», si porta solo quello che manca.
        var mio = G.trasloco([], t);
        var finito = true;
        w.addEventListener('beforeunload', function (e) {
          if (!finito && mio.stato.fatte) e.preventDefault();
        });
        tastoGoogle.onclick = function () {
          if (portando) return;
          var p = portate();
          scrivi(dettoG, t.googleFinestra);
          // Un altro clic mentre la finestra è aperta (o chiusa per sbaglio) ricomincia da qui.
          if (aspettato) aspettato.lascia();
          aspettato = G.permesso(w, radice.getAttribute('data-google'), casuale);
          aspettato.promessa
            .then(function (chiave) {
              aspettato = null;
              // Le liste di adesso: mentre la finestra di Google era aperta si poteva cambiarle.
              p = portate();
              mio.scegli(p);
              finito = false;
              portando = tastoGoogle.disabled = true;
              quanto.hidden = false;
              fermaG.hidden = false;
              fermaG.onclick = mio.ferma;
              function avanti(s) {
                quanto.max = Math.max(1, s.totale);
                quanto.value = s.fatte;
                scrivi(dettoG, f(t.googleAvanti, { fatte: numero(s.fatte), tot: numero(s.totale) }));
              }
              avanti(mio.stato);
              // Portate tutte, fermato o caduto: la chiave torna a Google, e chi riprende ne chiede una nuova.
              return mio.vai(chiave, avanti).finally(function () {
                G.restituisci(chiave);
              });
            })
            .then(
              function (s) {
                finito = true;
                quanto.hidden = true;
                scrivi(dettoG, f(t.googleFatto, { liste: plurale('liste', p.length), tot: numero(s.totale) }) + (s.corte ? ' ' + plurale('corte', s.corte) : ''));
                qs('[data-google-apri]').hidden = false;
              },
              function (e) {
                aspettato = null;
                var c = (e && e.codice) || 'google';
                var gia = finito ? 0 : mio.stato.fatte;
                scrivi(dettoG, (c === 'annullato' ? t.googleFermo : t.errori[c] || t.errori.google) + (gia ? ' ' + f(t.googleRiprendi, { fatte: numero(gia), tot: numero(mio.stato.totale) }) : ''), c !== 'annullato');
              },
            )
            .then(function () {
              fermaG.hidden = true;
              portando = false;
              tastoGoogle.disabled = !quali().length;
              tastoGoogle.textContent = finito || !mio.stato.fatte ? t.googleTasto : t.googleTastoRiprendi;
            });
        };
      }

      // Chi divideva una lista.
      var condivise = letto.liste.filter(function (l) {
        return l.isShared;
      });
      var riquadro = qs('[data-condivise]');
      riquadro.hidden = !condivise.length;
      if (condivise.length) {
        qs('[data-condivise-nomi]').textContent = inFila(condivise.map(function (l) { return l.displayName || t.senzaNome; }));
        var messaggio = qs('[data-messaggio]');
        messaggio.value = f(t.messaggio, { liste: inFila(condivise.map(function (l) { return l.displayName || t.senzaNome; })), pagina: indirizzo });
        qs('[data-copia-messaggio]').onclick = function () {
          copia(messaggio.value, this);
        };
        var manda = qs('[data-manda-messaggio]');
        manda.hidden = !w.navigator.share;
        manda.onclick = function () {
          w.navigator.share({ text: messaggio.value }).catch(function () {
            /* chiusa senza mandare: niente da dire */
          });
        };
      }

      qs('[data-ricomincia]').onclick = function () {
        w.location.reload();
      };
      esito.focus({ preventScroll: true });
      esito.scrollIntoView({ block: 'start' });
    }
  }

  return {
    avvia: avvia,
    leggiTutto: leggiTutto,
    fermaTutto: fermaTutto,
    codiceAccesso: codiceAccesso,
    esempio: esempio,
    nostra: nostra,
    daRitrovare: daRitrovare,
    RITORNO: RITORNO,
  };
});
