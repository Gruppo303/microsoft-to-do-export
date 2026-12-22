/*
 * Le liste di Microsoft To Do dentro Google Attività, dal browser.
 *
 * Google Attività non legge nessun file: la sola strada è la sua API, con il permesso
 * «tasks» che la persona dà nella finestra di Google. La chiave d'accesso arriva a questa
 * scheda dalla pagina neutra /accesso-google (stesso sito, BroadcastChannel), resta in una
 * variabile e a fine giro, o quando ci si ferma, si restituisce a Google (`restituisci`): dopo
 * non apre più niente, nemmeno a chi la ritrovasse nella cronologia della finestra; le liste vanno dal browser a Google e a nessun altro
 * (la CSP della pagina lascia tasks.googleapis.com e oauth2.googleapis.com solo quando il codice di Google c'è:
 * apps/server/src/sito_strumenti.rs).
 *
 * Che cosa regge Google Attività: titolo, note, giorno di scadenza (senza ora), fatto sì o
 * no, un livello di passaggi. L'ora del promemoria e la ripetizione si scrivono nelle note.
 *
 * Mai doppioni: ogni attività si crea una volta sola. Se la rete cade mentre una sta
 * partendo non si sa se è arrivata: il dubbio si scrive nello stato, e prima di riprovare
 * (subito o quando la persona riprende) si guarda nella lista. Ciò che è già arrivato si
 * ricorda per codice di lista e di attività, account per account: chi riprende con altre
 * liste scelte porta solo quello che manca. Lo stato vive in questa scheda: finché il
 * trasloco è a metà la pagina chiede conferma prima di chiudersi.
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
  var REVOCA = 'https://oauth2.googleapis.com/revoke';
  /** Oltre, una richiesta appesa si taglia: vale come rete caduta. */
  var PAZIENZA = 60000;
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

  /** Il corpo di un'attività come la vuole Google. `conto.corte` conta le note accorciate. */
  function corpoDi(a, t, conto) {
    var note = [];
    if (a.importance === 'high') note.push('★ ' + t.importante);
    var p = F.promemoriaDi(a);
    if (p) note.push(t.promemoria + ': ' + p.giorno + ' ' + p.ora);
    var r = F.ripetizioneDi(a.recurrence, t);
    if (r) note.push(t.siRipete + ': ' + r);
    var out = { title: F.taglia(F.titoloDi(a, t), MAX_TITOLO) };
    var testo = F.noteDi(a, t, false, note, MAX_NOTE, conto);
    if (testo) out.notes = testo;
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

  /** Lo stesso testo, qualunque a capo e spazio in fondo abbia tenuto Google. */
  function pari(x, y) {
    function p(s) {
      return String(s || '').replace(/\r\n?/g, '\n').trim();
    }
    return p(x) === p(y);
  }

  /**
   * Un trasloco che si può fermare e riprendere. `chiama` è fetch (finto nelle prove).
   * `scegli(liste)` cambia che cosa portare: le liste e le attività già create restano fatte.
   */
  function trasloco(liste, t, chiama, pausa) {
    chiama = chiama || function (u, o) {
      return fetch(u, o);
    };
    pausa = pausa || attesa;
    // Un account di Google per voce: { visti, nomi, liste }. `visti` = i codici delle liste
    // incontrate lì (due account non ne hanno mai uno uguale, e ognuno ne ha almeno una);
    // `liste`, per codice di To Do: { id, nome, attivita: { codice: { id, corta, passi } }, miei, dubbi }.
    // `dubbi`: le richieste partite di cui non si sa se sono arrivate ('lista', 'a1', 'a1/3').
    var conti = [];
    var conto = null;
    var corre = false;
    // Le richieste partite adesso: «Ferma» le taglia. Quelle che creano restano «in dubbio».
    var aperte = [];
    var stato = { totale: 0, fatte: 0, liste: 0, corte: 0, ferma: false };

    /** Ogni cosa con il suo codice (la posizione, se non ce l'ha). */
    function conCodice(cose, segno) {
      var usati = Object.create(null);
      return cose.map(function (x, i) {
        var c = x.id ? String(x.id) : segno + i;
        while (usati[c]) c += '~';
        usati[c] = true;
        return { codice: c, x: x };
      });
    }
    function diLista(codice) {
      if (!conto.liste[codice]) conto.liste[codice] = { id: null, nome: '', attivita: Object.create(null), miei: Object.create(null), dubbi: Object.create(null) };
      return conto.liste[codice];
    }

    /** Quanto c'è da portare adesso, e quanto di questo è già arrivato. */
    function conta() {
      stato.totale = stato.fatte = stato.corte = stato.liste = 0;
      conCodice(liste, 'l').forEach(function (l) {
        var f = conto && conto.liste[l.codice];
        conCodice(l.x.tasks || [], 'a').forEach(function (a) {
          var g = f && f.attivita[a.codice];
          stato.totale += 1 + (a.x.checklistItems || []).length;
          if (!g) return;
          stato.fatte += 1 + Object.keys(g.passi).length;
          if (g.corta) stato.corte++;
        });
      });
    }

    function scegli(altre) {
      if (corre) return;
      liste = altre;
      conta();
    }
    conta();

    /** Il giro intero: riparte da dove era. Si rifiuta con un codice (vedi la pagina). */
    function vai(chiave, avanti) {
      // Due giri insieme sullo stesso stato farebbero due volte le stesse attività.
      if (corre) return Promise.reject(errore('corre'));
      corre = true;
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

      function una(metodo, percorso, corpo, giro, partita) {
        if (guasto) return Promise.reject(guasto);
        if (stato.ferma) return Promise.reject(errore('annullato'));
        var taglio = new AbortController();
        var sveglia;
        function chiudi() {
          clearTimeout(sveglia);
          var i = aperte.indexOf(taglio);
          if (i >= 0) aperte.splice(i, 1);
          libera();
        }
        return posto()
          .then(function () {
            if (stato.ferma) throw errore('annullato');
            if (partita) partita();
            aperte.push(taglio);
            sveglia = setTimeout(function () {
              taglio.abort();
            }, PAZIENZA);
            return chiama(API + percorso, {
              method: metodo,
              headers: Object.assign({ Authorization: 'Bearer ' + chiave }, corpo ? { 'Content-Type': 'application/json' } : {}),
              body: corpo ? JSON.stringify(corpo) : undefined,
              credentials: 'omit',
              cache: 'no-store',
              referrerPolicy: 'no-referrer',
              signal: taglio.signal,
            }).then(function (r) {
              // Il corpo si legge qui: finché arriva la richiesta è ancora aperta.
              return r.text().then(null, function (e) {
                if (r.ok) throw e;
                return '';
              }).then(function (testo) {
                return { ok: r.ok, status: r.status, testo: testo };
              });
            });
          })
          .then(
            function (r) {
              chiudi();
              return r;
            },
            function (e) {
              chiudi();
              throw e && e.codice ? e : errore('rete');
            },
          )
          .then(function (r) {
            if (r.ok) {
              try {
                return JSON.parse(r.testo);
              } catch (e) {
                throw errore('rete');
              }
            }
            return Promise.resolve(r.testo).then(function (testo) {
              if (r.status === 401) throw errore('accessoGoogle');
              // Il tetto di un giorno intero non passa aspettando qualche secondo.
              if (/dailyLimitExceeded|PerDay|per day/i.test(testo)) throw errore('quotaGoogle');
              // Con un errore 5xx l'attività può essere stata creata lo stesso: decide chi chiama.
              if (r.status >= 500 && metodo === 'POST') throw errore('dubbio');
              var piano = r.status === 429 || (r.status === 403 && /rate_?limit|quotaExceeded/i.test(testo));
              if ((piano || r.status >= 500) && giro < 6) {
                return dormi(Math.min(32000, 1000 * Math.pow(2, giro)) + Math.floor(Math.random() * 500)).then(function () {
                  return una(metodo, percorso, corpo, giro + 1, partita);
                });
              }
              if (piano) throw errore('quotaGoogle');
              if (r.status === 403) throw errore(/insufficient|PERMISSION_DENIED|scope/i.test(testo) ? 'permessoGoogle' : 'google');
              throw errore('google', r.status);
            });
          })
          .catch(function (e) {
            // Guardare due volte non fa danni: un singhiozzo della rete non ferma il giro.
            if (e.codice === 'rete' && stato.ferma && metodo === 'GET') throw errore('annullato');
            if (e.codice !== 'rete' || metodo !== 'GET' || giro >= 4) throw e;
            return dormi(1000 * Math.pow(2, giro)).then(function () {
              return una(metodo, percorso, corpo, giro + 1);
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
       * Il dubbio resta in `dubbi` anche se qui ci si ferma: chi riprende comincia dal cercare.
       */
      function crea(percorso, corpo, cerca, dubbi, segno, giro) {
        giro = giro || 0;
        function rifai() {
          return cerca().then(function (trovata) {
            delete dubbi[segno];
            return trovata || crea(percorso, corpo, cerca, dubbi, segno, giro + 1);
          });
        }
        if (dubbi[segno]) return rifai();
        return una('POST', percorso, corpo, 0, function () {
          dubbi[segno] = true;
        }).then(function (r) {
          delete dubbi[segno];
          return r;
        }, function (e) {
          if (e.codice !== 'rete' && e.codice !== 'dubbio') {
            // Rifiutata, o mai partita: non è nata.
            delete dubbi[segno];
            throw e;
          }
          // Fermata mentre partiva: può essere arrivata, e il dubbio resta scritto.
          if (stato.ferma) throw errore('annullato');
          if (giro >= 4 || guasto) throw e.codice === 'dubbio' ? errore('google') : e;
          return dormi(1000 * (giro + 1)).then(rifai);
        });
      }

      function lista(voce) {
        var l = voce.x;
        var f = diLista(voce.codice);
        var base = '/lists/' + encodeURIComponent(f.id || '') + '/tasks';
        var pronto = Promise.resolve();
        if (!f.id) {
          // Un nome già usato in Google Attività: la lista nuova si distingue, quella che c'è non
          // si tocca. Chi riprende tiene il nome scelto la prima volta.
          if (!f.nome) {
            var nome = F.taglia(String(l.displayName || t.senzaNome).trim(), 1000);
            var provo = nome;
            for (var n = 1; conto.nomi[provo.toLowerCase()]; n++) provo = nome + ' (To Do' + (n > 1 ? ' ' + n : '') + ')';
            conto.nomi[provo.toLowerCase()] = true;
            f.nome = provo;
          }
          pronto = crea('/users/@me/lists', { title: f.nome }, function () {
            return tutte('/users/@me/lists').then(function (ll) {
              return ll.filter(function (x) {
                return pari(x.title, f.nome);
              })[0];
            });
          }, f.dubbi, 'lista').then(function (r) {
            f.id = r.id;
            conto.visti[r.id] = true;
            base = '/lists/' + encodeURIComponent(r.id) + '/tasks';
          });
        }

        function cercaUna(corpo, padre) {
          return function () {
            return tutte(base + '?showCompleted=true&showHidden=true').then(function (tt) {
              return tt.filter(function (x) {
                return !f.miei[x.id] && pari(x.title, corpo.title) && pari(x.notes, corpo.notes) && (x.parent || '') === (padre || '');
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
            return crea(base + '?parent=' + encodeURIComponent(g.id), c, cercaUna(c, g.id), f.dubbi, k + '/' + qui).then(function (r) {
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
        var tasks = conCodice(l.tasks || [], 'a');
        return pronto.then(function () {
          var fianco = [];
          var k = tasks.length - 1;
          function prossima() {
            if (k < 0) return Promise.all(fianco);
            var qui = tasks[k].codice;
            var a = tasks[k--].x;
            var gia = f.attivita[qui];
            var fatta = gia
              ? Promise.resolve()
              : (function () {
                  var taglio = { corte: 0 };
                  var c = corpoDi(a, t, taglio);
                  return crea(base, c, cercaUna(c, ''), f.dubbi, qui).then(function (r) {
                    stato.corte += taglio.corte;
                    f.miei[r.id] = true;
                    f.attivita[qui] = { id: r.id, corta: taglio.corte > 0, passi: {} };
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
        var voci = conCodice(liste, 'l');
        var i = 0;
        function corsia() {
          if (i >= voci.length) return Promise.resolve();
          return lista(voci[i++]).then(function () {
            stato.liste++;
            avanti(stato);
            return corsia();
          });
        }
        var corsie = [];
        for (var n = 0; n < Math.min(INSIEME, voci.length); n++) {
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

      /**
       * Di chi è questa chiave: l'account di prima (e allora si riprende) o un altro, dove si
       * comincia da capo. Una lista che la persona ha tolto da Google nel frattempo si rifà.
       */
      function riconosci(ll) {
        conto = conti.filter(function (c) {
          return !Object.keys(c.visti).length || ll.some(function (x) {
            return c.visti[x.id];
          });
        })[0];
        if (!conto) conti.push((conto = { visti: Object.create(null), nomi: Object.create(null), liste: Object.create(null) }));
        var ci = Object.create(null);
        ll.forEach(function (x) {
          ci[x.id] = conto.visti[x.id] = conto.nomi[String(x.title || '').toLowerCase()] = true;
        });
        // L'elenco può essere indietro di qualche secondo: si chiede proprio di quella lista.
        return Promise.all(Object.keys(conto.liste).map(function (codice) {
          var f = conto.liste[codice];
          if (!f.id || ci[f.id]) return null;
          return una('GET', '/users/@me/lists/' + encodeURIComponent(f.id), null, 0).then(null, function (e) {
            if (e.dati !== 404) throw e;
            delete conto.nomi[f.nome.toLowerCase()];
            delete conto.liste[codice];
          });
        }));
      }

      return tutte('/users/@me/lists').then(riconosci).then(function () {
        conta();
        return corri();
      }).then(function (s) {
        corre = false;
        return s;
      }, function (e) {
        corre = false;
        throw e;
      });
    }

    return {
      vai: vai,
      stato: stato,
      scegli: scegli,
      ferma: function () {
        stato.ferma = true;
        aperte.slice().forEach(function (c) {
          c.abort();
        });
      },
    };
  }

  /**
   * Il permesso di Google, in una finestra a parte (va chiamata dal clic). La finestra torna
   * su /accesso-google, che passa la chiave a questa scheda e si chiude.
   *
   * Se la persona chiude la finestra non lo si viene a sapere: dopo la pagina di Google il
   * browser può dirla «chiusa» anche quando è aperta. Perciò non scade: il tasto resta
   * acceso, e un altro clic ricomincia. Restituisce { promessa, lascia }: `lascia` smette di
   * aspettare quella di prima.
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
    function lascia() {
      canale.close();
    }
    if (!w.open(ACCESSO + '?' + q.toString(), 'spuntly-google', 'popup,width=520,height=680')) {
      lascia();
      return { promessa: Promise.reject(errore('finestra')), lascia: lascia };
    }
    var promessa = new Promise(function (si, no) {
      canale.onmessage = function (m) {
        var d = m.data || {};
        if (d.state !== segno) return;
        lascia();
        if (d.error) return no(errore(d.error === 'access_denied' ? 'rifiutatoGoogle' : 'accessoGoogle'));
        if (typeof d.access_token !== 'string' || !d.access_token) return no(errore('accessoGoogle'));
        // La persona può togliere la spunta al permesso nella finestra di Google.
        if (String(d.scope || '').split(/[ +]/).indexOf(PERMESSO) < 0) return no(errore('permessoGoogle'));
        si(d.access_token);
      };
    });
    return { promessa: promessa, lascia: lascia };
  }

  /** Finito o fermato: la chiave non serve più, e Google smette di accettarla. */
  function restituisci(chiave, chiama) {
    return (chiama || function (u, o) {
      return fetch(u, o);
    })(REVOCA, { method: 'POST', body: new URLSearchParams({ token: chiave }), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', keepalive: true }).then(null, function () {
      /* scade da sola entro un'ora */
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

  return { corpoDi: corpoDi, trasloco: trasloco, permesso: permesso, restituisci: restituisci, ritorno: ritorno, RITORNO: RITORNO, API: API };
});
