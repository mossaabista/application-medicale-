// =====================================================================
//  Outils partagés par toutes les pages de l'espace médecin
// =====================================================================
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(url, options = {}) {
  const o = { ...options, headers: { 'Content-Type': 'application/json' } };
  if (o.body && typeof o.body !== 'string') o.body = JSON.stringify(o.body);
  const r = await fetch(url, o);
  let data = {}; try { data = await r.json(); } catch {}
  if (r.status === 401 && !/connexion|inscription/.test(url)) { location.href = 'index.html'; throw new Error('Session terminée'); }
  if (!r.ok) throw new Error(data.erreur || (r.status === 404 ? 'Cette action n’est pas encore disponible : le serveur doit être relancé.' : 'Le serveur ne répond pas. Vérifie qu’il est lancé.'));
  return data;
}

// ---------- Dates ----------
const quand = d => new Date(d).toLocaleString('fr-CA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const heure = d => new Date(d).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });
const jour = d => new Date(d).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' });
function ilya(d) {
  const min = Math.round((Date.now() - new Date(d)) / 60000);
  if (min < 1) return 'à l’instant'; if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60); if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} jours`;
}
const initiales = nom => String(nom || '?').split(/[\s-]+/).filter(Boolean).slice(0, 2).map(m => m[0].toUpperCase()).join('');
const niveau = n => `<span class="niveau ${esc(n)}">${{ critique: 'Critique', 'élevé': 'Élevé', 'modéré': 'Modéré', faible: 'Faible' }[n] || esc(n)}</span>`;
const nombre = v => String(v).replace('.', ',');
const tendance = t => !t ? '' : t.sens === 'hausse' ? `<span class="hausse">En hausse, +${nombre(t.pente)} mmHg par jour</span>`
  : t.sens === 'baisse' ? `<span class="baisse">En baisse, ${nombre(t.pente)} mmHg par jour</span>` : '<span class="doux">Stable</span>';
const lienWhatsApp = (tel, texte = '') => tel ? `https://wa.me/${String(tel).replace(/\D/g, '')}${texte ? '?text=' + encodeURIComponent(texte) : ''}` : null;

// ---------- Icônes dessinées à la main (trait, 24 px) ----------
const ICONES = {
  coeur: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/><path d="M7.5 11h2.2l1.2-2.2 1.8 4.4 1.2-2.2h2.6"/>',
  patients: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14.2c2.3 0 4 1.4 4.5 4.3"/>',
  alerte: '<path d="M3 12h3.5l2-5 3.5 10 2.5-7 1.5 2H21"/>',
  messages: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5z"/>',
  agenda: '<rect x="4" y="5.5" width="16" height="14" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/><path d="M8 14h2.5"/>',
  compte: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  stetho: '<path d="M6 3.5v5a4 4 0 0 0 8 0v-5"/><path d="M10 12.5v2.5a4.5 4.5 0 0 0 9 0v-2"/><circle cx="19" cy="11" r="2"/>',
  pilule: '<rect x="3.5" y="9" width="17" height="7" rx="3.5" transform="rotate(-35 12 12.5)"/><path d="M10.2 8.6l4.1 5.8"/>',
  cerveau: '<path d="M9 4.5a3 3 0 0 0-3 3 3 3 0 0 0-1.5 5.3A3 3 0 0 0 9 17.5V4.5z"/><path d="M15 4.5a3 3 0 0 1 3 3 3 3 0 0 1 1.5 5.3A3 3 0 0 1 15 17.5V4.5z"/><path d="M9 19.5h6"/>',
  telephone: '<path d="M6.5 3.5h3l1.5 4-2 1.5a10 10 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z"/>',
  imprimer: '<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v6H7z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', retour: '<path d="M14.5 5.5L8 12l6.5 6.5"/>', suivant: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  goutte: '<path d="M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5z"/>'
};
const icone = (nom, extra = '') => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" ${extra}>${ICONES[nom] || ''}</svg>`;

// ---------- Notification ----------
// toast('Texte')  ·  toast('Erreur', true)  ·  toast('Fait', false, { texte: 'Annuler', fn: () => … }) : avec un bouton pour revenir en arrière
function toast(message, rouge = false, action = null) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = message; t.className = 'visible' + (rouge ? ' rouge' : '') + (action ? ' avec-action' : '');
  if (action) { const b = document.createElement('button'); b.textContent = action.texte; b.onclick = () => { t.className = ''; action.fn(); }; t.appendChild(b); }
  clearTimeout(t._m); t._m = setTimeout(() => t.className = '', action ? 8000 : 3200);
}
function bip() {
  try { const c = new AudioContext(), o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(.12, c.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, c.currentTime + .5); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + .5); } catch {}
}

// ---------- Mise en page : rail de navigation ----------
async function miseEnPage(pageActive) {
  const moi = await api('/api/moi');
  const liens = [['tableau', 'coeur', 'Accueil'], ['patients', 'patients', 'Patients'], ['alertes', 'alerte', 'Alertes'], ['messages', 'messages', 'Messages'], ['agenda', 'agenda', 'Agenda']];
  document.body.insertAdjacentHTML('afterbegin', `<nav class="rail" aria-label="Navigation principale">
    <a class="marque" href="tableau.html" title="TensioCare"><img src="logo-tensiocare.png" alt="TensioCare"></a>
    ${liens.map(([p, ic, t]) => `<a href="${p}.html" class="${p === pageActive ? 'actif' : ''}">${icone(ic)}${t}${p === 'alertes' ? '<span class="pastille" id="nb-alertes"></span>' : p === 'messages' ? '<span class="pastille" id="nb-messages"></span>' : ''}</a>`).join('')}
    <a href="compte.html" class="compte ${pageActive === 'compte' ? 'actif' : ''}" title="Dr ${esc(moi.prenom)} ${esc(moi.nom)}">${icone('compte')}Compte</a>
  </nav>`);
  if (moi.demo) document.querySelector('.colonne').insertAdjacentHTML('afterbegin', '<div class="demo">Mode démonstration avec des patients fictifs. Ajoute l’adresse MongoDB dans le fichier .env pour voir les vrais patients.</div>');
  surveiller(); setInterval(surveiller, 5000);
  return moi;
}

// ---------- Surveillance en continu (toutes les 5 s) ----------
// Enregistre l'heure à laquelle chaque alerte arrive à l'écran du médecin : c'est la mesure de l'essai 14 (≤ 60 s).
const JOURNAL = 'tensiocare-journal-alertes';
const lireJournal = () => { try { return JSON.parse(localStorage.getItem(JOURNAL)) || {}; } catch { return {}; } };
let premierPassage = true;
async function surveiller() {
  try {
    const [c, alertes] = await Promise.all([api('/api/compteurs'), api('/api/alertes')]);
    for (const [id, v] of [['nb-alertes', c.alertes], ['nb-messages', c.messages]]) { const e = document.getElementById(id); if (e) e.textContent = v || ''; }
    const j = lireJournal(), maintenant = Date.now(); let nouvelles = [];
    for (const a of alertes) {
      if (j[a.id]) continue;
      const delai = (maintenant - new Date(a.debut)) / 1000;
      j[a.id] = { patient: a.patient, mesure: a.debut, recue: new Date(maintenant).toISOString(), delai: delai <= 600 ? Math.round(delai * 10) / 10 : null, niveau: a.niveau };
      if (!premierPassage) nouvelles.push(a);
    }
    try { localStorage.setItem(JOURNAL, JSON.stringify(j)); } catch {}
    if (nouvelles.length) {
      const a = nouvelles.find(x => x.niveau === 'rouge') || nouvelles[0];
      toast(`Nouvelle alerte ${a.niveau === 'rouge' ? 'urgente' : ''} : ${a.patient}, ${a.sys}/${a.dia}`, a.niveau === 'rouge'); bip();
      if (typeof rafraichir === 'function' && !document.querySelector('.alerte.ouverte')) rafraichir();
    }
    premierPassage = false;
  } catch {}
}
const delaiRecu = id => { const e = lireJournal()[id]; return e && e.delai != null ? `<span class="recue">Reçue en ${e.delai < 60 ? e.delai + ' s' : Math.round(e.delai / 60) + ' min'}</span>` : ''; };

// Le médecin a les alertes sous les yeux : le patient voit « Notification vue par votre médecin » dans son application.
// On ne le signale que si la page est réellement affichée (pas un onglet oublié en arrière-plan).
function alertesVues(patientId) {
  if (document.visibilityState !== 'visible') return;
  api('/api/alertes/vues', { method: 'POST', body: patientId ? { patientId } : {} }).catch(() => {});
}

// ---------- Ligne d'alerte ----------
// Trois niveaux de texte seulement : le nom (ou le motif), une ligne discrète, la tension.
// avecPatient = true : liste de la page Alertes (on montre qui). Sinon : dossier du patient (on montre pourquoi).
function carteAlerte(a, { avecPatient = false } = {}) {
  const etat = a.priseEnCharge ? 'traitee' : a.niveau;
  const suivi = a.prise ? `Prise en charge par ${esc(a.prise.par)}, le ${jour(a.prise.date)} à ${heure(a.prise.date)}${a.prise.note ? ` : ${esc(a.prise.note)}` : ''}` : '';
  const serie = a.nbMesures > 1 ? `${a.nbMesures} mesures hors normes depuis le ${jour(a.debut)}${a.pire.sys > a.sys ? `, jusqu’à ${a.pire.sys}/${a.pire.dia}` : ''}` : '';
  const sous = a.prise ? suivi : avecPatient ? `${esc(a.raison)}, ${ilya(a.date)}` : [`Dernière mesure ${ilya(a.date)}`, serie].filter(Boolean).join('. ');
  return `<div class="alerte ${etat} ${avecPatient ? '' : 'sans-nom'}" id="al-${a.id}">
    ${avecPatient ? `<span class="avatar ${etat}">${initiales(a.patient)}</span>` : '<span class="barre"></span>'}
    ${avecPatient ? `<a class="nom" href="patient.html?id=${a.patientId}">${esc(a.patient)}</a>` : `<span class="nom">${esc(a.raison)}</span>`}
    <span class="sous">${sous}</span>
    <b class="valeur chiffre">${a.sys}/${a.dia}</b>
    ${a.priseEnCharge ? `<button class="lien-btn mini" onclick="annulerPrise('${a.id}')" title="L’alerte revient dans « À traiter »">Remettre à traiter</button>`
      : `<button class="mini ${a.niveau === 'rouge' ? 'urgent' : ''}" onclick="ouvrirPrise('${a.id}')">Prendre en charge</button>`}
    ${a.priseEnCharge ? '' : `<div class="form-prise">
      <textarea id="note-${a.id}" aria-label="Un mot pour le patient (facultatif)" placeholder="Un mot pour le patient (facultatif). Il le verra dans son application."></textarea>
      <div class="rangee" style="margin-top:10px"><button class="mini" onclick="validerPrise('${a.id}','${a.patientId}')">${icone('ok')}Confirmer</button>
      <button class="mini discret" onclick="ouvrirPrise('${a.id}')">Annuler</button></div></div>`}
  </div>`;
}
function ouvrirPrise(id) { const e = document.getElementById('al-' + id); e.classList.toggle('ouverte'); if (e.classList.contains('ouverte')) e.querySelector('textarea').focus(); }
async function validerPrise(alerteId, patientId) {
  try {
    await api(`/api/alertes/${alerteId}/prise-en-charge`, { method: 'POST', body: { patientId, note: document.getElementById('note-' + alerteId).value } });
    toast('Alerte rangée dans « Prises en charge »', false, { texte: 'Annuler', fn: () => annulerPrise(alerteId) }); surveiller();
    if (typeof rafraichir === 'function') rafraichir();
  } catch (e) { toast(e.message, true); }
}
// Prise en charge faite par erreur : l'alerte revient dans « À traiter »
async function annulerPrise(alerteId) {
  try {
    await api(`/api/alertes/${alerteId}/prise-en-charge`, { method: 'DELETE' });
    toast('Alerte remise dans « À traiter »'); surveiller();
    if (typeof rafraichir === 'function') rafraichir();
  } catch (e) { toast(e.message, true); }
}

// ---------- Visite guidée : montre l'écran pas à pas à la première connexion ----------
const CLE_VISITE = 'tensiocare-visite', CLE_MODE = 'tensiocare-visite-mode', CLE_CONNEXION = 'tensiocare-vient-de-se-connecter';
// Appelée juste après une connexion réussie : la visite se lancera en arrivant sur l'accueil.
function noterConnexion() { try { sessionStorage.setItem(CLE_CONNEXION, '1'); } catch {} }
// La visite se montre la toute première fois, puis à chaque connexion (sauf si on l'a désactivée dans « Compte »).
function visiteAMontrer() {
  try {
    const vientDeSeConnecter = sessionStorage.getItem(CLE_CONNEXION); sessionStorage.removeItem(CLE_CONNEXION);
    return !localStorage.getItem(CLE_VISITE) || (!!vientDeSeConnecter && localStorage.getItem(CLE_MODE) !== 'une-fois');
  } catch { return false; }
}
function visiteGuidee(etapes) {
  etapes = etapes.filter(e => document.querySelector(e.cible));
  if (!etapes.length) return;
  let i = 0;
  const creer = classe => Object.assign(document.createElement('div'), { className: classe });
  const ecran = creer('visite-ecran'), cadre = creer('visite-cadre'), bulle = creer('visite-bulle');
  bulle.setAttribute('role', 'dialog'); bulle.setAttribute('aria-live', 'polite');
  document.body.append(ecran, cadre, bulle);
  document.documentElement.style.overflow = 'hidden';
  function finir() {
    [ecran, cadre, bulle].forEach(e => e.remove()); document.documentElement.style.overflow = '';
    removeEventListener('resize', placer); removeEventListener('keydown', touche);
    try { localStorage.setItem(CLE_VISITE, '1'); } catch {}
    scrollTo({ top: 0 });
  }
  const touche = e => { if (e.key === 'Escape') finir(); };
  function placer() {
    const b = document.querySelector(etapes[i].cible).getBoundingClientRect(), m = 8;
    const r = { left: b.left, top: b.top, right: b.right, width: b.width, height: b.height + (etapes[i].bas || 0), bottom: b.bottom + (etapes[i].bas || 0) };   // « bas » : agrandit le cadre vers le bas
    Object.assign(cadre.style, { left: r.left + scrollX - m + 'px', top: r.top + scrollY - m + 'px', width: r.width + 2 * m + 'px', height: r.height + 2 * m + 'px' });
    const lb = bulle.offsetWidth, hb = bulle.offsetHeight;
    let x = Math.min(Math.max(16, r.left + r.width / 2 - lb / 2), innerWidth - lb - 16);
    let y = r.bottom + 18 + hb < innerHeight ? r.bottom + 18 : r.top - hb - 18 > 0 ? r.top - hb - 18 : innerHeight - hb - 96;
    if (r.height > innerHeight * 0.6 && r.width < 160) { x = r.right + 20; y = 110; }   // cible haute et étroite (le rail) : bulle à côté
    Object.assign(bulle.style, { left: x + scrollX + 'px', top: y + scrollY + 'px' });
  }
  function montrer() {
    const e = etapes[i], fin = i === etapes.length - 1;
    bulle.innerHTML = `<h2>${e.titre}</h2><p>${e.texte}</p><div class="pied"><span class="pas">${i + 1} sur ${etapes.length}</span>
      <span class="rangee">${fin ? '' : '<button class="mini discret" data-a="passer">Passer</button>'}<button class="mini" data-a="suite">${fin ? 'Commencer' : 'Suivant'}</button></span></div>`;
    const cible = document.querySelector(e.cible), grande = cible.getBoundingClientRect().height > innerHeight * 0.4;
    cible.scrollIntoView({ block: grande ? 'start' : 'center', behavior: 'instant' });   // une grande cible se cale en haut, pour laisser la place à la bulle
    if (grande) scrollBy(0, -24);
    placer(); bulle.querySelector('[data-a=suite]').focus({ preventScroll: true });
  }
  bulle.addEventListener('click', ev => { const a = ev.target.closest('[data-a]')?.dataset.a;
    if (a === 'passer') finir(); else if (a === 'suite') { i++; i < etapes.length ? montrer() : finir(); } });
  addEventListener('resize', placer); addEventListener('keydown', touche);
  montrer();
}

// ---------- Téléphone : indicatif du pays (Cameroun par défaut) + numéro ----------
const INDICATIFS = [['Cameroun', '237'], ['Afghanistan', '93'], ['Afrique du Sud', '27'], ['Albanie', '355'], ['Algérie', '213'], ['Allemagne', '49'], ['Andorre', '376'], ['Angola', '244'],
  ['Arabie saoudite', '966'], ['Argentine', '54'], ['Arménie', '374'], ['Australie', '61'], ['Autriche', '43'], ['Azerbaïdjan', '994'], ['Bahreïn', '973'], ['Bangladesh', '880'],
  ['Belgique', '32'], ['Bénin', '229'], ['Bhoutan', '975'], ['Biélorussie', '375'], ['Bolivie', '591'], ['Bosnie-Herzégovine', '387'], ['Botswana', '267'], ['Brésil', '55'], ['Brunei', '673'],
  ['Bulgarie', '359'], ['Burkina Faso', '226'], ['Burundi', '257'], ['Cambodge', '855'], ['Canada', '1'], ['Cap-Vert', '238'], ['Centrafrique', '236'], ['Chili', '56'], ['Chine', '86'],
  ['Chypre', '357'], ['Colombie', '57'], ['Comores', '269'], ['Congo (Brazzaville)', '242'], ['Congo (RDC)', '243'], ['Corée du Sud', '82'], ['Costa Rica', '506'], ['Côte d’Ivoire', '225'],
  ['Croatie', '385'], ['Cuba', '53'], ['Danemark', '45'], ['Djibouti', '253'], ['Égypte', '20'], ['Émirats arabes unis', '971'], ['Équateur', '593'], ['Érythrée', '291'], ['Espagne', '34'],
  ['Estonie', '372'], ['Eswatini', '268'], ['États-Unis', '1'], ['Éthiopie', '251'], ['Finlande', '358'], ['France', '33'], ['Gabon', '241'], ['Gambie', '220'], ['Géorgie', '995'], ['Ghana', '233'],
  ['Grèce', '30'], ['Guatemala', '502'], ['Guinée', '224'], ['Guinée-Bissau', '245'], ['Guinée équatoriale', '240'], ['Haïti', '509'], ['Honduras', '504'], ['Hong Kong', '852'], ['Hongrie', '36'],
  ['Inde', '91'], ['Indonésie', '62'], ['Irak', '964'], ['Iran', '98'], ['Irlande', '353'], ['Islande', '354'], ['Israël', '972'], ['Italie', '39'], ['Japon', '81'], ['Jordanie', '962'],
  ['Kazakhstan', '7'], ['Kenya', '254'], ['Koweït', '965'], ['Laos', '856'], ['Lesotho', '266'], ['Lettonie', '371'], ['Liban', '961'], ['Liberia', '231'], ['Libye', '218'], ['Liechtenstein', '423'],
  ['Lituanie', '370'], ['Luxembourg', '352'], ['Madagascar', '261'], ['Malaisie', '60'], ['Malawi', '265'], ['Mali', '223'], ['Malte', '356'], ['Maroc', '212'], ['Maurice', '230'], ['Mauritanie', '222'],
  ['Mexique', '52'], ['Moldavie', '373'], ['Monaco', '377'], ['Mongolie', '976'], ['Monténégro', '382'], ['Mozambique', '258'], ['Namibie', '264'], ['Népal', '977'], ['Nicaragua', '505'], ['Niger', '227'],
  ['Nigeria', '234'], ['Norvège', '47'], ['Nouvelle-Zélande', '64'], ['Oman', '968'], ['Ouganda', '256'], ['Ouzbékistan', '998'], ['Pakistan', '92'], ['Palestine', '970'], ['Panama', '507'],
  ['Paraguay', '595'], ['Pays-Bas', '31'], ['Pérou', '51'], ['Philippines', '63'], ['Pologne', '48'], ['Portugal', '351'], ['Qatar', '974'], ['République tchèque', '420'], ['Roumanie', '40'],
  ['Royaume-Uni', '44'], ['Russie', '7'], ['Rwanda', '250'], ['Sao Tomé-et-Principe', '239'], ['Sénégal', '221'], ['Serbie', '381'], ['Seychelles', '248'], ['Sierra Leone', '232'], ['Singapour', '65'],
  ['Slovaquie', '421'], ['Slovénie', '386'], ['Somalie', '252'], ['Soudan', '249'], ['Soudan du Sud', '211'], ['Sri Lanka', '94'], ['Suède', '46'], ['Suisse', '41'], ['Syrie', '963'], ['Taïwan', '886'],
  ['Tanzanie', '255'], ['Tchad', '235'], ['Thaïlande', '66'], ['Togo', '228'], ['Tunisie', '216'], ['Turquie', '90'], ['Ukraine', '380'], ['Uruguay', '598'], ['Venezuela', '58'], ['Viêt Nam', '84'],
  ['Yémen', '967'], ['Zambie', '260'], ['Zimbabwe', '263']];

// Transforme un champ <input> en [ +237 ▾ ][ numéro ]. Renvoie { lire(), ecrire(valeur), valide() }.
function champTelephone(champ) {
  const boite = Object.assign(document.createElement('div'), { className: 'tel' });
  const etiquette = Object.assign(document.createElement('label'), { className: 'indicatif' });
  const code = document.createElement('span'), choix = document.createElement('select');
  choix.setAttribute('aria-label', 'Indicatif du pays');
  choix.innerHTML = INDICATIFS.map(([pays, c], i) => `<option value="${c}" data-i="${i}">${pays} (+${c})</option>`).join('');
  champ.parentNode.insertBefore(boite, champ); etiquette.append(code, choix); boite.append(etiquette, champ);
  Object.assign(champ, { type: 'tel', inputMode: 'tel', autocomplete: 'tel-national', placeholder: 'Numéro' });
  const afficher = () => code.textContent = '+' + choix.value;
  choix.addEventListener('change', () => { afficher(); champ.focus(); }); afficher();
  const chiffres = t => String(t || '').replace(/\D/g, '');
  return {
    lire() { const n = champ.value.trim(); return !n ? '' : n.startsWith('+') ? n : `+${choix.value} ${n}`; },   // un numéro déjà écrit avec « + » est gardé tel quel
    valide() { const n = chiffres(champ.value).length; return !n || (n >= 6 && n <= 13); },
    ecrire(valeur) {
      let v = String(valeur || '').trim().replace(/^00/, '+'); choix.value = INDICATIFS[0][1];
      const brut = chiffres(v), connu = c => INDICATIFS.some(x => x[1] === c);
      // numéro international : avec un « + », ou long et commençant par un indicatif connu
      let trouve = '';
      for (let n = 3; n >= 1 && !trouve; n--) if (connu(brut.slice(0, n)) && (v.startsWith('+') || brut.length - n >= 9)) trouve = brut.slice(0, n);
      if (trouve && (v.startsWith('+') || brut.length >= 11)) {
        choix.value = trouve; let reste = v.replace(/^\+/, '').trim();
        for (const c of trouve) reste = reste.replace(new RegExp('^\\s*' + c), '');
        champ.value = reste.trim();
      } else champ.value = v;
      afficher();
    }
  };
}
