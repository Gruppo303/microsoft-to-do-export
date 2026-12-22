/*
 * Le liste di Microsoft To Do dentro Google Attività, dal browser.
 *
 * Google Attività non legge nessun file: la sola strada è la sua API, con il permesso
 * «tasks» che la persona dà nella finestra di Google. La chiave d'accesso arriva a questa
 * scheda dalla pagina neutra /accesso-google (stesso sito, BroadcastChannel), resta in una
 * variabile e si butta alla fine; le liste vanno dal browser a Google e a nessun altro
 * (la CSP della pagina lascia tasks.googleapis.com solo quando il codice di Google c'è:
 * apps/server/src/sito_strumenti.rs).
 *
 * Che cosa regge Google Attività: titolo, note, giorno di scadenza (senza ora), fatto sì o
 * no, un livello di passaggi. L'ora del promemoria e la ripetizione si scrivono nelle note.
 *
 * Mai doppioni: ogni attività si crea una volta sola. Se la rete cade mentre una sta
 * partendo non si sa se è arrivata: prima di riprovare si guarda nella lista.
 *
 * Prove con Google finto: apps/site/strumenti/prova-trasloco.mjs.
 */
(function (radice, fabbrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabbrica(require('./trasloco.js'));
  else if (radice) {
    var G = fabbrica(radice.SpuntlyTrasloco);
    radice.SpuntlyTraslocoGoogle = G;
    if (radice.location.pathname === G.RITORNO) G.ritorno(radice);
  }
})(typeof window !== 'undefined' ? window : this, function (F) {
  'use strict';

  var API = 'https://tasks.googleapis.com/tasks/v1';
  var ACCESSO = 'https://accounts.google.com/o/oauth2/v2/auth';
  var PERMESSO = 'https://www.googleapis.com/auth/tasks';
  var RITORNO = '/accesso-google';
  var CANALE = 'spuntly-google';
  var INSIEME = 4;
  var MAX_TITOLO = 1024;
  var MAX_NOTE = 8192;

  function errore(codice, dati) {
    var e = new Error(codice);
    e.codice = codice;
    e.dati = dati;
    return e;
  }

  function attesa(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  /** Il corpo di un'attività come la vuole Google. */
  function corpoDi(a, t) {
    var note = [F.noteDi(a, t, false)];
    if (a.importance === 'high') note.push('★ ' + t.importante);
    var p = F.promemoriaDi(a);
    if (p) note.push(t.promemoria + ': ' + p.giorno + ' ' + p.ora);
    var r = F.ripetizioneDi(a.recurrence, t);
    if (r) note.push(t.siRipete + ': ' + r);
    var out = { title: F.taglia(F.titoloDi(a, t), MAX_TITOLO) };
    var testo = note.filter(Boolean).join('\n\n');
    if (testo) out.notes = F.taglia(testo, MAX_NOTE);
    var g = F.giornoDi(a.dueDateTime) || (p ? p.giorno : '');
    if (g) out.due = g + 'T00:00:00.000Z';
    if (a.status === 'completed') out.status = 'completed';
    return out;
  }

  function passoDi(c, t) {
    var out = { title: F.taglia(String(c.displayName || '').replace(/\s+/g, ' ').trim() || t.senzaTitolo, MAX_TITOLO) };
    if (c.isChecked) out.status = 'completed';
    return out;
  }

  /**
   * Un trasloco che si può fermare e riprendere. `chiama` è fetch (finto nelle prove).
   * Le liste e le attività già create si ricordano in `fatto`, per posizione.
   */
  function trasloco(liste, t, chiama, pausa) {
    chiama = chiama || function (u, o) {
      return fetch(u, o);
    };
    pausa = pausa || attesa;
    var totale = liste.reduce(function (n, l) {
      return n + (l.tasks || []).reduce(function (m, a) {
        return m + 1 + (a.checklistItems || []).length;
      }, 0);
    }, 0);
    // Per lista: { id, attivita: { posizione: { id, passi: { posizione: true } } }, dubbi: [corpo] }
    var fatto = liste.map(function () {
      return { id: null, attivita: {}, miei: Object.create(null) };
    });
    var stato = { totale: totale, fatte: 0, liste: 0, ferma: false };
    var nomi = null;

    /** Il giro intero: riparte da dove era. Si rifiuta con un codice (vedi la pagina). */
    function vai(chiave, avanti) {
      stato.ferma = false;
      var guasto = null;
      var inCorso = 0;
      var coda = [];
      var accanto = [];

      /** Aspetta, ma se intanto ci si ferma smette subito. */
      function dormi(ms) {
        return pausa(Math.min(ms, 500)).then(function () {
          return ms <= 500 || guasto || stato.ferma ? undefined : dormi(ms - 500);
        });
      }

      function posto() {
        if (inCorso < INSIEME) {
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

      function una(metodo, percorso, corpo, giro) {
        if (guasto) return Promise.reject(guasto);
        if (stato.ferma) return Promise.reject(errore('annullato'));
        return posto()
          .then(function () {
            return chiama(API + percorso, {
              method: metodo,
              headers: Object.assign({ Authorization: 'Bearer ' + chiave }, corpo ? { 'Content-Type': 'application/json' } : {}),
              body: corpo ? JSON.stringify(corpo) : undefined,
              credentials: 'omit',
              cache: 'no-store',
              referrerPolicy: 'no-referrer',
            });
          })
          .then(
            function (r) {
              libera();
              return r;
            },
            function () {
              libera();
              throw errore('rete');
            },
          )
          .then(function (r) {
            if (r.ok) return r.json().catch(function () {
              throw errore('rete');
            });
            return r.text().then(
              function (s) {
                return s;
              },
              function () {
                return '';
              },
            ).then(function (testo) {
              if (r.status === 401) throw errore('accessoGoogle');
              // Il tetto di un giorno intero non passa aspettando qualche secondo.
              if (/dailyLimitExceeded|PerDay|per day/i.test(testo)) throw errore('quotaGoogle');
              if ((r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimit|RATE_LIMIT|quotaExceeded/.test(testo))) && giro < 6) {
                return dormi(Math.min(32000, 1000 * Math.pow(2, giro)) + Math.floor(Math.random() * 500)).then(function () {
                  // Con un errore 5xx l'attività può essere stata creata lo stesso: decide chi chiama.
                  if (r.status >= 500 && metodo === 'POST') throw errore('dubbio');
                  return una(metodo, percorso, corpo, giro + 1);
                });
              }
              if (r.status === 429) throw errore('quotaGoogle');
              if (r.status === 403) throw errore(/insufficient|PERMISSION_DENIED|scope/i.test(testo) ? 'permessoGoogle' : 'google');
              throw errore('google', r.status);
            });
          });
      }

      function tutte(percorso) {
        var out = [];
        function pagina(segno) {
          return una('GET', percorso + (percorso.indexOf('?') < 0 ? '?' : '&') + 'maxResults=100' + (segno ? '&pageToken=' + encodeURIComponent(segno) : ''), null, 0).then(function (j) {
            (j.items || []).forEach(function (x) {
              out.push(x);
            });
            return j.nextPageToken ? pagina(j.nextPageToken) : out;
          });
        }
        return pagina('');
      }

      /**
       * Crea una cosa sola. Se non si sa se la richiesta è arrivata (rete caduta, errore di
       * Google) si cerca fra quelle che ci sono: c'è già, si prende quella; se no si riprova.
       */
      function crea(percorso, corpo, cerca, giro) {
        giro = giro || 0;
        return una('POST', percorso, corpo, 0).catch(function (e) {
          if ((e.codice !== 'rete' && e.codice !== 'dubbio') || giro >= 4 || stato.ferma) throw e.codice === 'dubbio' ? errore('google') : e;
          return dormi(1000 * (giro + 1)).then(cerca).then(function (trovata) {
            return trovata || crea(percorso, corpo, cerca, giro + 1);
          });
        });
      }

      function lista(i) {
        var l = liste[i];
        var f = fatto[i];
        var base = '/lists/' + encodeURIComponent(f.id || '') + '/tasks';
        var pronto = Promise.resolve();
        if (!f.id) {
          // Un nome già usato in Google Attività: la lista nuova si distingue, quella che c'è non si tocca.
          var nome = F.taglia(String(l.displayName || t.senzaNome).trim(), 1000);
          if (nomi[nome.toLowerCase()]) {
            var n = 1;
            var provo;
            do {
              provo = nome + ' (To Do' + (n > 1 ? ' ' + n : '') + ')';
              n++;
            } while (nomi[provo.toLowerCase()]);
            nome = provo;
          }
          nomi[nome.toLowerCase()] = true;
          pronto = crea('/users/@me/lists', { title: nome }, function () {
            return tutte('/users/@me/lists').then(function (ll) {
              return ll.filter(function (x) {
                return x.title === nome;
              })[0];
            });
          }).then(function (r) {
            f.id = r.id;
            base = '/lists/' + encodeURIComponent(r.id) + '/tasks';
          }, function (e) {
            delete nomi[nome.toLowerCase()];
            throw e;
          });
        }

        function cercaUna(corpo, padre) {
          return function () {
            return tutte(base + '?showCompleted=true&showHidden=true').then(function (tt) {
              return tt.filter(function (x) {
                return !f.miei[x.id] && x.title === corpo.title && (x.notes || '') === (corpo.notes || '') && (x.parent || '') === (padre || '');
              })[0];
            });
          };
        }

        function passi(a, k) {
          var g = f.attivita[k];
          var voci = a.checklistItems || [];
          var j = voci.length - 1;
          function giro() {
            while (j >= 0 && g.passi[j]) j--;
            if (j < 0) return Promise.resolve();
            var c = passoDi(voci[j], t);
            var qui = j;
            return crea(base + '?parent=' + encodeURIComponent(g.id), c, cercaUna(c, g.id)).then(function (r) {
              f.miei[r.id] = true;
              g.passi[qui] = true;
              stato.fatte++;
              avanti(stato);
              return giro();
            });
          }
          return giro();
        }

        // Google mette ogni attività nuova in cima: si parte dall'ultima, così l'ordine resta.
        // Le attività di una lista vanno una dopo l'altra, i loro passaggi intanto.
        var tasks = l.tasks || [];
        return pronto.then(function () {
          var fianco = [];
          var k = tasks.length - 1;
          function prossima() {
            if (k < 0) return Promise.all(fianco);
            var qui = k--;
            var a = tasks[qui];
            var gia = f.attivita[qui];
            var fatta = gia
              ? Promise.resolve()
              : (function () {
                  var c = corpoDi(a, t);
                  return crea(base, c, cercaUna(c, '')).then(function (r) {
                    f.miei[r.id] = true;
                    f.attivita[qui] = { id: r.id, passi: {} };
                    stato.fatte++;
                    avanti(stato);
                  });
                })();
            return fatta.then(function () {
              var p = passi(a, qui);
              // L'errore si legge alla fine, con gli altri: intanto non resta «non gestito».
              accanto.push(p.catch(function () {}));
              fianco.push(p);
              return prossima();
            });
          }
          return prossima();
        });
      }

      function corri() {
        var i = 0;
        function corsia() {
          if (i >= liste.length) return Promise.resolve();
          var qui = i++;
          return lista(qui).then(function () {
            stato.liste = Math.max(stato.liste, i);
            avanti(stato);
            return corsia();
          });
        }
        var corsie = [];
        for (var n = 0; n < Math.min(INSIEME, liste.length); n++) {
          corsie.push(
            corsia().catch(function (e) {
              // La prima che si ferma ferma le altre: si dice una cosa sola, e si riprende da lì.
              guasto = guasto || e;
              throw e;
            }),
          );
        }
        return Promise.all(corsie.map(function (c) {
          return c.catch(function () {});
        })).then(function () {
          // Le richieste già partite si aspettano: quella che arriva dopo «fermato» si è creata
          // lo stesso, e chi riprende deve saperlo per non rifarla.
          return Promise.all(accanto);
        }).then(function () {
          if (guasto) throw guasto;
          return stato;
        });
      }

      if (nomi) return corri();
      return tutte('/users/@me/lists').then(function (ll) {
        nomi = Object.create(null);
        ll.forEach(function (x) {
          nomi[String(x.title || '').toLowerCase()] = true;
        });
        return corri();
      });
    }

    return {
      vai: vai,
      stato: stato,
      ferma: function () {
        stato.ferma = true;
      },
    };
  }

  /**
   * Il permesso di Google, in una finestra a parte (va chiamata dal clic). La finestra torna
   * su /accesso-google, che passa la chiave a questa scheda e si chiude.
   */
  function permesso(w, codice, casuale) {
    var segno = casuale(18);
    var q = new URLSearchParams({
      client_id: codice,
      response_type: 'token',
      redirect_uri: w.location.origin + RITORNO,
      scope: PERMESSO,
      state: segno,
      include_granted_scopes: 'false',
      prompt: 'select_account',
    });
    var canale = new w.BroadcastChannel(CANALE);
    var finestra = w.open(ACCESSO + '?' + q.toString(), 'spuntly-google', 'popup,width=520,height=680');
    if (!finestra) {
      canale.close();
      return Promise.reject(errore('finestra'));
    }
    return new Promise(function (si, no) {
      var guarda = w.setInterval(function () {
        // Dopo la pagina di Google il browser può dire «chiusa» anche se è aperta (finestre di
        // siti diversi non si vedono): si aspetta la risposta ancora un poco prima di credergli.
        if (!finestra.closed) return;
        w.clearInterval(guarda);
        w.setTimeout(function () {
          chiudi();
          no(errore('rifiutatoGoogle'));
        }, 180000);
      }, 1000);
      function chiudi() {
        w.clearInterval(guarda);
        canale.close();
      }
      canale.onmessage = function (m) {
        var d = m.data || {};
        if (d.state !== segno) return;
        chiudi();
        if (d.error) return no(errore(d.error === 'access_denied' ? 'rifiutatoGoogle' : 'accessoGoogle'));
        if (typeof d.access_token !== 'string' || !d.access_token) return no(errore('accessoGoogle'));
        // La persona può togliere la spunta al permesso nella finestra di Google.
        if (String(d.scope || '').split(/[ +]/).indexOf(PERMESSO) < 0) return no(errore('permessoGoogle'));
        si(d.access_token);
      };
    });
  }

  /** La pagina neutra: passa ciò che ha portato Google e si chiude. */
  function ritorno(w) {
    var p = new URLSearchParams(w.location.hash.replace(/^#/, ''));
    w.history.replaceState(null, '', RITORNO);
    var c = new w.BroadcastChannel(CANALE);
    c.postMessage({ state: p.get('state'), access_token: p.get('access_token'), scope: p.get('scope'), error: p.get('error') });
    c.close();
    w.setTimeout(function () {
      w.close();
    }, 50);
  }

  return { corpoDi: corpoDi, trasloco: trasloco, permesso: permesso, ritorno: ritorno, RITORNO: RITORNO, API: API };
});
