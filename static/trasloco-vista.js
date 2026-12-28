/*
 * «Così le vedi in Spuntly»: le liste lette da Microsoft To Do, disegnate come le mostra
 * Spuntly, prima di creare un account. Si possono spuntare per provare; è un'anteprima, e le
 * liste da portare restano com'erano.
 *
 * Qui non c'è rete né archivio: entrano le liste, esce un pezzo di pagina. I testi delle liste
 * passano solo da `textContent`. Lo chiama static/todo-liste.js; date e ripetizioni le legge
 * static/trasloco.js. Si deve vedere ciò che arriverà davvero: il giorno e l'ora sono quelli
 * dell'importazione (crates/ar-import/src/todo.rs, crates/ar-shared/src/arrival.rs `on_arrival`),
 * le sezioni e l'ordine quelli di «Da fare» (apps/web/src/pages/work.tsx, `sectionOf` e
 * `compareItems`). Prove in Node: apps/site/strumenti/prova-trasloco.mjs.
 */
(function (radice, fabbrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabbrica(require('./trasloco.js'));
  else if (radice) radice.SpuntlyTraslocoVista = fabbrica(radice.SpuntlyTrasloco);
})(typeof window !== 'undefined' ? window : this, function (F) {
  'use strict';

  var PARTI = ['ritardo', 'oggi', 'prossimi', 'dopo', 'senza'];
  /** Righe per sezione in «Da fare», e righe in tutto: si deve vedere com'è, non tutto quello che c'è. */
  var PER_PARTE = 3;
  var RIGHE = 7;

  function due(n) {
    return (n < 10 ? '0' : '') + n;
  }
  function giorno(d) {
    return d.getFullYear() + '-' + due(d.getMonth() + 1) + '-' + due(d.getDate());
  }

  /** Le ripetizioni che Spuntly conosce (`rule_of` in todo.rs): le altre arrivano una volta sola. */
  var RIPETE = ['daily', 'weekly', 'absoluteMonthly', 'relativeMonthly', 'absoluteYearly', 'relativeYearly'];

  /** Il promemoria di chi si ripete e non ne ha uno: alle 9 della scadenza, come di serie all'arrivo. */
  function alle(g, ore, minuti) {
    return new Date(+g.slice(0, 4), +g.slice(5, 7) - 1, +g.slice(8, 10), ore, minuti).getTime();
  }

  /** Una volta passata di una cosa che si ripete: resta da fare, e suona a più tardi oggi (`on_arrival`). */
  function piuTardi(adesso) {
    var dopo = Math.floor((adesso.getTime() + 3600000) / 60000) * 60000;
    var stanotte = alle(giorno(adesso), 23, 59);
    return stanotte >= adesso.getTime() + 600000 ? Math.min(dopo, stanotte) : dopo;
  }

  /** Un'attività di Microsoft come arriva in Spuntly: `giorno` e `ora` dove la si vede, `quando` per l'ordine. */
  function rigaDi(a, lista, adesso) {
    var p = F.promemoriaDi(a);
    var scade = F.giornoDi(a.dueDateTime);
    var ripete = !!(a.recurrence && a.recurrence.pattern) && RIPETE.indexOf(a.recurrence.pattern.type) >= 0;
    var suona = p ? p.ms : null;
    if (ripete) {
      // Chi si ripete segue il promemoria: la scadenza non resta.
      if (suona === null && scade) suona = alle(scade, 9, 0);
      if (suona !== null && suona <= adesso.getTime()) suona = piuTardi(adesso);
      scade = '';
    } else if (suona !== null && suona <= adesso.getTime()) suona = null;
    var d = suona === null ? null : new Date(suona);
    var g = scade || (d ? giorno(d) : '');
    var passi = a.checklistItems || [];
    return {
      a: a,
      lista: lista,
      giorno: g,
      ora: d && giorno(d) === g ? due(d.getHours()) + ':' + due(d.getMinutes()) : '',
      quando: suona !== null ? suona : scade ? alle(scade, 23, 59) : null,
      ripete: ripete,
      inCorso: a.status === 'inProgress',
      stella: a.importance === 'high',
      passi: passi.length,
      passiFatti: passi.filter(function (x) { return x.isChecked; }).length,
    };
  }

  function parteDi(g, oggi, fraSette) {
    if (!g) return 'senza';
    if (g < oggi) return 'ritardo';
    if (g === oggi) return 'oggi';
    return g <= fraSette ? 'prossimi' : 'dopo';
  }

  /** Le email contrassegnate restano in Outlook: in Spuntly non arrivano (`flagged` in todo.rs). */
  function arriva(l) {
    return l.wellknownListName !== 'flaggedEmails';
  }

  /** Le cose da fare di queste liste, divise come in «Da fare»: { ritardo: [righe], oggi: … }. */
  function parti(liste, adesso, lingua) {
    var oggi = giorno(adesso);
    var fraSette = giorno(new Date(adesso.getFullYear(), adesso.getMonth(), adesso.getDate() + 7));
    var out = {};
    PARTI.forEach(function (p) { out[p] = []; });
    liste.filter(arriva).forEach(function (l) {
      l.tasks.forEach(function (a) {
        if (a.status === 'completed') return;
        var r = rigaDi(a, l, adesso);
        out[parteDi(r.giorno, oggi, fraSette)].push(r);
      });
    });
    var titoli = new Intl.Collator(lingua);
    PARTI.forEach(function (p) {
      out[p].sort(function (x, y) {
        return x.quando !== y.quando ? (x.quando === null ? 1 : y.quando === null ? -1 : x.quando - y.quando)
          : x.inCorso !== y.inCorso ? (x.inCorso ? -1 : 1)
          : x.stella !== y.stella ? (x.stella ? -1 : 1)
          : titoli.compare(x.a.title || '', y.a.title || '');
      });
    });
    return out;
  }

  /** Quali righe si vedono: qualcuna per sezione, così si capisce com'è fatta anche con cento in ritardo. */
  function inVista(p, altre) {
    var posto = RIGHE;
    var viste = PARTI.map(function (k) {
      var n = Math.min(PER_PARTE, posto, p[k].length);
      posto -= n;
      return { parte: k, tutte: p[k].length, n: n };
    });
    // Il posto avanzato e quelle in più si aggiungono: ciò che si vedeva resta.
    var resta = posto + (altre || 0);
    return viste.map(function (x) {
      var piu = Math.min(resta, x.tutte - x.n);
      resta -= piu;
      return { parte: x.parte, tutte: x.tutte, righe: p[x.parte].slice(0, x.n + piu) };
    }).filter(function (x) { return x.righe.length; });
  }

  /** `t` = i testi della pagina. Ridisegna con `disegna(liste)`, le liste scelte. */
  function vista(posto, t) {
    var doc = posto.ownerDocument;
    /** Spuntate per prova, finché la pagina resta aperta. */
    var fatte = [];
    var scelta = null;
    var liste = [];
    /** Quante righe in più ha chiesto chi guarda. */
    var altre = 0;

    function el(nome, classe, testo) {
      var e = doc.createElement(nome);
      if (classe) e.className = classe;
      if (testo !== undefined) e.textContent = testo;
      return e;
    }
    function data(g, ora) {
      // Senza ora si parte da mezzogiorno: nessun cambio d'ora sposta il giorno.
      var d = new Date(+g.slice(0, 4), +g.slice(5, 7) - 1, +g.slice(8, 10), ora ? +ora.slice(0, 2) : 12, ora ? +ora.slice(3) : 0);
      var come = { day: 'numeric', month: 'short' };
      if (d.getFullYear() !== new Date().getFullYear()) come.year = 'numeric';
      else come.weekday = 'short';
      if (ora) { come.hour = 'numeric'; come.minute = '2-digit'; }
      return new Intl.DateTimeFormat(t.locale, come).format(d);
    }
    function conto(e, n) {
      e.textContent = new Intl.NumberFormat(t.locale).format(n);
    }

    function riga(r, conLista) {
      var li = el('li', 'vista-riga');
      var titolo = r.a.title || t.senzaTitolo;
      var tondo = el('button', 'vista-tondo');
      tondo.type = 'button';
      tondo.setAttribute('role', 'checkbox');
      tondo.setAttribute('aria-label', titolo);
      function segna() {
        var si = fatte.indexOf(r.a) >= 0;
        tondo.setAttribute('aria-checked', String(si));
        li.classList.toggle('fatta', si);
      }
      tondo.onclick = function () {
        var dove = fatte.indexOf(r.a);
        if (dove < 0) fatte.push(r.a);
        else fatte.splice(dove, 1);
        segna();
        contate();
      };
      segna();
      var corpo = el('div', 'vista-corpo');
      corpo.append(el('span', 'vista-titolo', titolo));
      var sotto = [
        r.giorno ? data(r.giorno, r.ora) : '',
        r.ripete ? F.ripetizioneDi(r.a.recurrence, t) : '',
        r.passi ? r.passiFatti + '/' + r.passi : '',
        conLista ? r.lista.displayName || t.senzaNome : '',
      ].filter(Boolean);
      if (sotto.length) {
        var piccolo = el('span', 'vista-sotto');
        sotto.forEach(function (x) { piccolo.append(el('span', '', x)); });
        corpo.append(piccolo);
      }
      li.append(tondo, corpo);
      if (r.stella) {
        var stella = el('span', 'vista-stella', '★');
        stella.setAttribute('role', 'img');
        stella.setAttribute('aria-label', t.importante);
        li.append(stella);
      }
      return li;
    }

    /** I numeri accanto alle sezioni: scendono quando si spunta. */
    var numeri = [];
    function contate() {
      numeri.forEach(function (x) {
        conto(x.e, x.righe.filter(function (r) { return fatte.indexOf(r.a) < 0; }).length);
      });
    }

    function corpo(dove) {
      dove.textContent = '';
      numeri = [];
      var mostrate = 0;
      var tutte = 0;
      var p = parti(scelta ? [scelta] : liste, new Date(), t.locale);
      PARTI.forEach(function (k) { tutte += p[k].length; });
      // Per due o tre righe in più non vale la pena di un tasto.
      inVista(p, altre || (tutte <= RIGHE + 3 ? 3 : 0)).forEach(function (x) {
        var h = el('p', 'vista-parte' + (x.parte === 'ritardo' ? ' ritardo' : ''), t.vistaParti[x.parte] + ' ');
        var n = el('span', '');
        numeri.push({ e: n, righe: p[x.parte] });
        h.append(n);
        var ul = el('ul', 'vista-righe');
        x.righe.forEach(function (r) { ul.append(riga(r, !scelta && liste.length > 1)); });
        mostrate += x.righe.length;
        dove.append(h, ul);
      });
      contate();
      if (tutte <= mostrate) return;
      // Solo il numero: con la parola accanto, in russo o in arabo la frase sarebbe sbagliata.
      var piu = el('button', 'vista-altre', '+ ' + new Intl.NumberFormat(t.locale).format(tutte - mostrate));
      piu.type = 'button';
      piu.onclick = function () {
        altre += 50;
        corpo(dove);
        var tondi = dove.querySelectorAll('.vista-tondo');
        if (tondi[mostrate]) tondi[mostrate].focus({ preventScroll: true });
      };
      dove.append(piu);
    }

    function disegna(nuove) {
      liste = nuove.filter(function (l) { return arriva(l) && l.tasks.some(function (a) { return a.status !== 'completed'; }); });
      // Le liste arrivano rifatte a ogni scelta: la stessa si riconosce dal codice.
      scelta = (scelta && liste.length > 1 && liste.filter(function (l) { return l.id === scelta.id; })[0]) || null;
      posto.textContent = '';
      posto.hidden = !liste.length;
      if (!liste.length) return;
      var dentro = el('div', 'vista-dentro');
      posto.append(el('p', 'vista-testa', t.vista));
      if (liste.length > 1) {
        var schede = el('div', 'vista-schede');
        schede.setAttribute('role', 'group');
        schede.setAttribute('aria-label', t.vista);
        [null].concat(liste).forEach(function (quale) {
          var b = el('button', 'vista-scheda');
          b.type = 'button';
          b.append(el('span', '', quale ? quale.displayName || t.senzaNome : t.vistaTutte));
          b.setAttribute('aria-pressed', String(scelta === quale));
          b.onclick = function () {
            scelta = quale;
            altre = 0;
            Array.prototype.forEach.call(schede.children, function (x) { x.setAttribute('aria-pressed', String(x === b)); });
            corpo(dentro);
          };
          schede.append(b);
        });
        posto.append(schede);
      }
      corpo(dentro);
      posto.append(dentro, el('p', 'vista-prova', t.vistaProva));
    }
    return { disegna: disegna };
  }

  return { parti: parti, inVista: inVista, vista: vista };
});
