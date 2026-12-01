// =====================================================================
//  TensioCare · Serveur commun (Node.js + Express + MongoDB)
//  - Espace médecin : pages du dossier public/ et routes /api/... (session par cookie)
//  - Application patient : version web dans public/patient/ et routes /api/auth, /api/logs,
//    /api/alerts, /api/messages/mine (jeton « Bearer », comme le serveur de l'app mobile)
//  Les deux lisent et écrivent la MÊME base MongoDB que l'application mobile.
//  Équipe FB12 · GNG1503 · uOttawa
// =====================================================================
require('dotenv').config();
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const { MongoClient, ObjectId } = require('mongodb');
const { evaluerRisque, SYMPTOMES_AVC } = require('./evaluation-risque');

// ===== Collections de la base partagée =====
const C = {
  patients: 'users',                  // comptes patients (créés par l'app patient)
  mesures: 'healthlogs',              // mesures de tension + symptômes (app patient)
  alertesPatient: 'alerts',           // alertes créées par l'app patient ; on y écrit le statut et le mot du médecin
  messages: 'messages',               // discussion médecin <-> patient (partagée)
  medecins: 'medecins',               // comptes médecins (créés ici)
  notes: 'notes_cliniques',           // notes privées du médecin
  prises: 'prises_en_charge',         // traçabilité des alertes traitées
  prisesAnnulees: 'prises_en_charge_annulees',   // trace des prises en charge annulées
  rdv: 'rendez_vous',                 // agenda du médecin
  traitements: 'traitements'          // traitements prescrits
};

const HEURE = 3600e3, JOUR = 24 * HEURE;
const URI = process.env.MONGODB_URI || process.env.MONGO_URI || '';
const empreinte = t => crypto.createHash('sha256').update(t).digest('hex');
// Clés de signature : celles du fichier .env, sinon dérivées de l'adresse de la base (secrète elle aussi)
const SECRET_SESSION = process.env.SESSION_SECRET || empreinte('tensiocare-medecin:' + (URI || 'demo'));
const SECRET_JETON = process.env.JWT_SECRET || empreinte('tensiocare-patient:' + (URI || 'demo'));

const app = express();
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// Les routes de l'app patient utilisent un jeton (pas de cookie) : on peut donc les appeler depuis une autre adresse
// (app mobile, app en développement sur un autre port)
app.use(['/api/health', '/api/auth', '/api/logs', '/api/alerts', '/api/messages/mine'], (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  req.method === 'OPTIONS' ? res.sendStatus(204) : next();
});

// ---------------------------------------------------------------------
//  Connexion à la base (gardée d'une requête à l'autre, y compris sur Vercel)
// ---------------------------------------------------------------------
let db = null, modeDemo = false, connexion = null;
const sansSecret = t => String(t || '').replace(/\/\/[^@\s/]*@/g, '//***@');
function ouvrirBase() {
  if (!connexion) connexion = (async () => {
    if (!URI) { modeDemo = true; return require('./demo'); }           // pas d'adresse : patients fictifs en mémoire
    const client = new MongoClient(URI, { serverSelectionTimeoutMS: 10000 });
    await client.connect();
    // Sans DB_NAME : la base nommée dans l'adresse, sinon « test » (même règle que l'app patient)
    const base = client.db(process.env.DB_NAME || undefined);
    await Promise.all([
      base.collection(C.medecins).createIndex({ email: 1 }, { unique: true }),
      base.collection(C.messages).createIndex({ userId: 1, createdAt: 1 })
    ]).catch(() => {});
    return base;
  })().catch(e => { connexion = null; throw e; });
  return connexion;
}
app.use('/api', (req, res, next) => ouvrirBase().then(b => { db = b; next(); }).catch(e => {
  console.error('❌ Base de données injoignable :', sansSecret(e.message));
  res.status(503).json({ erreur: 'Base de données injoignable. Réessaie dans quelques secondes.', error: 'Base de données injoignable.' });
}));

const route = fn => (req, res) => fn(req, res).catch(e => {
  console.error(e);
  res.status(500).json({ erreur: 'Erreur serveur : ' + sansSecret(e.message), error: 'Erreur du serveur.' });
});
const versId = id => { try { return new ObjectId(String(id)); } catch { return id; } };
const deuxFormes = id => [String(id), versId(id)];           // un identifiant peut être rangé en texte ou en ObjectId
const somme = t => t.reduce((a, b) => a + b, 0), moyenne = t => somme(t) / t.length;

// ---------------------------------------------------------------------
//  Jetons signés (format JWT HS256) : cookie de session du médecin, jeton du patient
// ---------------------------------------------------------------------
const b64 = v => Buffer.from(v).toString('base64url');
function signerJeton(charge, secret, dureeS) {
  const t = Math.floor(Date.now() / 1000);
  const corps = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({ ...charge, iat: t, exp: t + dureeS }));
  return corps + '.' + crypto.createHmac('sha256', secret).update(corps).digest('base64url');
}
function lireJeton(jeton, secret) {
  const [entete, charge, signature] = String(jeton || '').split('.');
  if (!entete || !charge || !signature) return null;
  const attendu = crypto.createHmac('sha256', secret).update(entete + '.' + charge).digest();
  const recu = Buffer.from(signature, 'base64url');
  if (recu.length !== attendu.length || !crypto.timingSafeEqual(recu, attendu)) return null;
  try { const c = JSON.parse(Buffer.from(charge, 'base64url').toString()); return c.exp && c.exp < Date.now() / 1000 ? null : c; } catch { return null; }
}

// Session du médecin : un cookie signé, valable 12 h (rien n'est gardé en mémoire sur le serveur)
const COOKIE = 'tc_medecin', DUREE_SESSION = 12 * 3600;
const lireCookie = (req, nom) => { const c = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(nom + '=')); return c ? decodeURIComponent(c.slice(nom.length + 1)) : null; };
function ouvrirSession(req, res, medecin) {
  const https = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${signerJeton(medecin, SECRET_SESSION, DUREE_SESSION)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DUREE_SESSION}${https ? '; Secure' : ''}`);
}
const fermerSession = res => res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
const protege = (req, res, next) => {
  const s = lireJeton(lireCookie(req, COOKIE), SECRET_SESSION);
  if (!s || !s.id) return res.status(401).json({ erreur: 'Session expirée, reconnecte-toi.' });
  req.medecin = { id: s.id, nom: s.nom }; next();
};

// ---------------------------------------------------------------------
//  Règles cliniques du Dr Tematio
// ---------------------------------------------------------------------
const horsNormes = m => { const pp = m.sys - m.dia; return m.sys >= 140 || m.dia >= 90 || pp > 60 || pp < 20; };
// Une mesure déclenche une alerte si la tension est hors normes ou si un symptôme d'AVC est sévère (comme dans l'app patient)
const anormale = m => horsNormes(m) || m.avcSevere;
const GRAVITE = { orange: 0, persistance: 1, symptome: 2, severe: 3, avc: 4 };
const minuscule = t => String(t || '').charAt(0).toLowerCase() + String(t || '').slice(1);
// Symptômes neurologiques qui peuvent annoncer un AVC (règle « VITE » : visage, bras, parole, vision, équilibre)
const NEURO = /paralys|engourd|fourmill|parole|parler|langage|visage|bouche|faiblesse|équilibre|equilibre|confusion|vision|aveugl/i;
const estNeuro = nom => SYMPTOMES_AVC.includes(nom) || NEURO.test(nom || '');

// Les mesures anormales consécutives forment UN épisode d'alerte (pas de doublons).
// L'épisode passe au rouge si : ≥ 180/110 (≥ 160 pendant une grossesse), symptôme dans les 24 h, ou anomalie qui dure ≥ 2 h.
// Une fois pris en charge, toute nouvelle anomalie ouvre un nouvel épisode.
function calculerAlertes(mesures, symptomes, prises, grossesse = false) {
  const episodes = []; let ep = null;
  for (const m of mesures) {
    if (!anormale(m)) { ep = null; continue; }
    const prise = ep && prises.get(ep.id);
    if (!ep || (prise && new Date(prise.date) < m.date)) {
      ep = { id: m.id, debut: m.date, date: m.date, nbMesures: 0, sys: m.sys, dia: m.dia, pire: { sys: m.sys, dia: m.dia }, cle: 'orange', raison: 'Mesure hors normes', mesureIds: [] };
      episodes.push(ep);
    }
    ep.nbMesures++; ep.date = m.date; ep.sys = m.sys; ep.dia = m.dia; ep.mesureIds.push(m.id);
    if (m.sys > ep.pire.sys) ep.pire = { sys: m.sys, dia: m.dia };
    const symptome = symptomes.find(s => Math.abs(m.date - s.date) <= JOUR);
    let cle = 'orange', raison = ep.raison;
    const neuro = symptomes.find(s => estNeuro(s.nom) && Math.abs(m.date - s.date) <= JOUR);
    if (neuro) { cle = 'avc'; raison = `Signe possible d’AVC : ${minuscule(neuro.nom)}`; }
    else if (m.sys >= 180 || m.dia >= 110 || (grossesse && m.sys >= 160)) { cle = 'severe'; raison = 'Tension très élevée'; }
    else if (symptome) { cle = 'symptome'; raison = `Symptôme signalé : ${minuscule(symptome.nom)}`; }
    else if (m.date - ep.debut >= 2 * HEURE) { cle = 'persistance'; raison = 'Élevée depuis plus de 2 h'; }
    if (GRAVITE[cle] > GRAVITE[ep.cle]) { ep.cle = cle; ep.raison = raison; }
  }
  // une alerte non traitée dont la dernière mesure date de plus de 7 jours est archivée automatiquement
  return episodes.filter(e => prises.get(e.id) || Date.now() - e.date <= 7 * JOUR).map(e => {
    const p = prises.get(e.id);
    return { id: e.id, debut: e.debut, date: e.date, nbMesures: e.nbMesures, sys: e.sys, dia: e.dia, pp: e.sys - e.dia, pire: e.pire,
      niveau: e.cle === 'orange' ? 'orange' : 'rouge', raison: e.raison, mesureIds: e.mesureIds,
      priseEnCharge: !!p, prise: p ? { par: p.parNom, note: p.note, date: p.date } : null };
  }).reverse();
}

function statistiques(mesures, jours = 7) {
  const r = mesures.filter(m => Date.now() - m.date <= jours * JOUR);
  if (!r.length) return { n: 0 };
  const moy = t => Math.round(moyenne(t));
  return {
    n: r.length, moySys: moy(r.map(m => m.sys)), moyDia: moy(r.map(m => m.dia)), moyPP: moy(r.map(m => m.sys - m.dia)),
    maxSys: Math.max(...r.map(m => m.sys)), minSys: Math.min(...r.map(m => m.sys)),
    moyPouls: r.some(m => m.pouls) ? moy(r.filter(m => m.pouls).map(m => m.pouls)) : null,
    pctHors: Math.round(100 * r.filter(horsNormes).length / r.length)
  };
}

// Tendance : pente (régression linéaire) de la systolique sur 7 jours, en mmHg par jour
function tendance(mesures) {
  const r = mesures.filter(m => Date.now() - m.date <= 7 * JOUR);
  if (r.length < 3) return { pente: 0, sens: 'stable' };
  const xs = r.map(m => m.date / JOUR), ys = r.map(m => m.sys), mx = moyenne(xs), my = moyenne(ys);
  const den = somme(xs.map(x => (x - mx) ** 2));
  const pente = den ? somme(xs.map((x, i) => (x - mx) * (ys[i] - my))) / den : 0;
  return { pente: Math.round(pente * 10) / 10, sens: pente > 1.5 ? 'hausse' : pente < -1.5 ? 'baisse' : 'stable' };
}

// ---------------------------------------------------------------------
//  Lecture du compte patient (format de l'app patient)
// ---------------------------------------------------------------------
// Réponses du questionnaire d'inscription : registrationAnswers.<question>.choice vaut "yes" / "no" ou le rang de l'option choisie
const choix = (p, q) => { const r = p.registrationAnswers && p.registrationAnswers[q]; return r && typeof r === 'object' ? r.choice : undefined; };
const oui = (p, q) => choix(p, q) === 'yes';
const TITRES_GROUPE = { A: 'Groupe A · Prévention', B: 'Groupe B · Surveillance accrue', C: 'Groupe C · HTA connue suivie', D: 'Groupe D · Risque élevé',
  E1: 'Groupe E1 · Grossesse standard', E2: 'Groupe E2 · Grossesse à risque élevé', E3: 'Groupe E3 · Post-partum' };
// [question, libellé pour le médecin, options si c'est une question à choix] : repris du questionnaire de l'app patient
const QUESTIONS = [
  ['h1', 'Hypertension diagnostiquée'], ['h3', 'Médicaments pour la tension'], ['h4', 'Nombre de médicaments', ['1', '2', '3 ou plus']],
  ['h8', 'Dernière tension connue', ['Moins de 120/80', '120-129 / moins de 80', '130-139 / 80-89', '140-159 / 90-99', '160-179 / 100-109', '180/110 ou plus', 'Jamais mesurée']],
  ['v1', 'AVC ou AIT'], ['v1b', 'AVC dans les 12 derniers mois'], ['v2', 'Infarctus'], ['v4', 'Insuffisance cardiaque'],
  ['d1', 'Diabète'], ['d2', 'Type de diabète', ['Type 1', 'Type 2', 'Diabète de grossesse passé']],
  ['d5', 'Maladie rénale chronique'], ['d6', 'Stade de la maladie rénale', ['Stade 1 à 3', 'Stade 4 à 5 ou dialyse']],
  ['o1', 'Apnée du sommeil'], ['o2', 'Cholestérol élevé'], ['o5', 'Cause secondaire d’hypertension évoquée'],
  ['m1', 'Anti-inflammatoires plus de 3 fois par semaine'],
  ['l1', 'Tabac', ['Jamais', 'Ancien fumeur', 'Fumeur actuel']], ['l2', 'Alcool au-dessus des repères'],
  ['l3', 'Aliments salés presque chaque jour'], ['l4', 'Moins de 150 min d’activité physique par semaine'],
  ['g1', 'Enceinte'], ['gu', 'Signes d’alerte pendant la grossesse'], ['g2', 'Hypertension avant la grossesse'], ['g5', 'Diabète pendant la grossesse'],
  ['g7', '40 ans ou plus, ou IMC de 30 ou plus'], ['g11', 'Avancement de la grossesse', ['Moins de 20 semaines', '20 semaines ou plus']],
  ['g9', 'Accouchement il y a moins de 12 semaines']
];

// Antécédents qui comptent dans le score de risque
function facteursRisque(p) {
  const f = [], age = +((p.profile || {}).age || 0);
  if (oui(p, 'v1')) f.push({ nom: 'Antécédent d’AVC ou d’AIT', pts: 15 });
  if (oui(p, 'v2') || oui(p, 'v4')) f.push({ nom: oui(p, 'v2') && oui(p, 'v4') ? 'Infarctus et insuffisance cardiaque' : oui(p, 'v2') ? 'Antécédent d’infarctus' : 'Insuffisance cardiaque', pts: 10 });
  if ((oui(p, 'd1') && choix(p, 'd2') !== 2) || oui(p, 'g5')) f.push({ nom: 'Diabète', pts: 5 });
  if (choix(p, 'l1') === 1 || choix(p, 'l1') === 2) f.push({ nom: choix(p, 'l1') === 2 ? 'Tabac (fumeur actuel)' : 'Tabac (ancien fumeur)', pts: 5 });
  if (age >= 65) f.push({ nom: `Âge (${age} ans)`, pts: 5 });
  return f;
}

function scoreRisque(stats, symptomes, facteurs = []) {
  let pts = somme(facteurs.map(f => f.pts));
  if (stats.n) {
    const s = stats.moySys;
    pts += s >= 180 ? 40 : s >= 160 ? 30 : s >= 140 ? 20 : s >= 130 ? 10 : 0;
    pts += Math.round(30 * stats.pctHors / 100);
  }
  // 10 points par symptôme différent signalé dans les 7 derniers jours (30 au maximum)
  pts += Math.min(30, 10 * new Set(symptomes.filter(s => Date.now() - s.date <= 7 * JOUR).map(s => s.nom)).size);
  return Math.min(100, pts);
}
const niveauRisque = s => s >= 75 ? 'critique' : s >= 50 ? 'élevé' : s >= 25 ? 'modéré' : 'faible';

// L'app patient ne demande pas le nom : on le déduit du courriel (jean.dupont@exemple.com devient « Jean Dupont »)
function nomPatient(p) {
  const pr = p.profile || {};
  const nom = [pr.firstName || pr.prenom, pr.lastName || pr.nom].filter(Boolean).join(' ') || pr.name;
  if (nom) return nom;
  const debut = String(p.email || '').split('@')[0].replace(/[._+]+/g, ' ').trim();
  return debut ? debut.replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : 'Patient';
}
const telephonePatient = p => { const pr = p.profile || {}; return pr.phone || pr.telephone || null; };
const sexePatient = p => { const s = (p.profile || {}).sex; return s === 'M' ? 'Homme' : s === 'F' ? 'Femme' : s || ''; };

// Fiche lisible pour l'onglet « Dossier » (jamais le mot de passe ni les réponses brutes)
function fichePatient(p) {
  const pr = p.profile || {}, f = [];
  const ajoute = (etiquette, valeur) => { if (valeur != null && valeur !== '' && valeur !== false) f.push({ etiquette, valeur: String(valeur) }); };
  ajoute('Courriel', p.email); ajoute('Téléphone', telephonePatient(p));
  ajoute('Âge', pr.age && pr.age + ' ans'); ajoute('Sexe', sexePatient(p));
  ajoute('Poids', pr.weight && pr.weight + ' kg'); ajoute('Taille', pr.height && pr.height + ' cm'); ajoute('IMC', pr.bmi && String(pr.bmi).replace('.', ','));
  ajoute('Groupe de suivi', TITRES_GROUPE[p.group] || p.group);
  for (const [q, libelle, options] of QUESTIONS) {
    const c = choix(p, q); if (c === undefined || c === null) continue;
    ajoute(libelle, options ? options[c] : c === 'yes' ? 'Oui' : c === 'no' ? 'Non' : c);
  }
  return f;
}

// Une mesure de l'app patient, dans la forme utilisée ici
function lireMesure(l) {
  const t = l.tension || {};
  const symptomes = (Array.isArray(l.symptoms) ? l.symptoms : []).filter(s => s && s.hasSymptom === true)
    .map(s => ({ nom: String(s.symptom || ''), gravite: Number(s.severity) || 0 }));
  return { id: String(l._id), sys: +t.systolique, dia: +(t.dyastolique ?? t.diastolique), pouls: t.pouls != null ? +t.pouls : null,
    date: new Date(l.recordedAt || l.createdAt), symptomes, avcSevere: symptomes.some(s => SYMPTOMES_AVC.includes(s.nom) && s.gravite >= 5) };
}

// ---------------------------------------------------------------------
//  Dossier d'un patient
// ---------------------------------------------------------------------
function construireDossier(p, journaux, listePrises, messages) {
  const id = String(p._id);
  const mesures = journaux.map(lireMesure).filter(m => m.sys && m.dia && !isNaN(m.date)).sort((a, b) => a.date - b.date);
  const symptomes = mesures.flatMap(m => m.symptomes.map(s => ({ ...s, date: m.date }))).sort((a, b) => b.date - a.date);
  const prises = new Map(listePrises.map(x => [x.alerteId, x]));
  const alertes = calculerAlertes(mesures, symptomes, prises, /^E/.test(p.group || ''));
  const stats = statistiques(mesures);
  const facteurs = facteursRisque(p);
  const score = scoreRisque(stats, symptomes, facteurs);
  const derniere = mesures.at(-1) || null;
  return {
    id, nom: nomPatient(p), email: p.email, telephone: telephonePatient(p),
    profil: { age: (p.profile || {}).age || null, sex: sexePatient(p), imc: (p.profile || {}).bmi || null },
    groupe: TITRES_GROUPE[p.group] || p.group || null, fiche: fichePatient(p), inscrit: p.createdAt || null, facteurs,
    mesures: mesures.map(({ symptomes, avcSevere, ...m }) => m), symptomes: symptomes.map(s => ({ ...s, gravite: s.gravite + '/10' })),
    alertes, stats, score, niveau: niveauRisque(score), tendance: tendance(mesures), derniere: derniere && { id: derniere.id, sys: derniere.sys, dia: derniere.dia, pouls: derniere.pouls, date: derniere.date },
    silenceH: derniere ? Math.floor((Date.now() - derniere.date) / HEURE) : null,
    nonLus: messages.filter(m => m.sender === 'patient' && !m.readAt).length
  };
}
const sansMotDePasse = { projection: { passwordHash: 0, 'registrationAnswers.compte': 0 } };
async function dossier(p) {
  const id = String(p._id);
  const [journaux, prises, messages] = await Promise.all([
    db.collection(C.mesures).find({ userId: { $in: deuxFormes(id) } }).toArray(),
    db.collection(C.prises).find({ patientId: id }).toArray(),
    db.collection(C.messages).find({ userId: { $in: deuxFormes(id) } }).toArray()]);
  return construireDossier(p, journaux, prises, messages);
}
// Tous les patients d'un coup : 4 lectures en tout, quel que soit le nombre de patients
async function tousLesDossiers() {
  const [patients, journaux, prises, messages] = await Promise.all([
    db.collection(C.patients).find({}, sansMotDePasse).toArray(), db.collection(C.mesures).find({}).toArray(),
    db.collection(C.prises).find({}).toArray(), db.collection(C.messages).find({}).toArray()]);
  const ranger = (liste, cle) => { const m = new Map(); for (const x of liste) { const k = String(x[cle]); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); } return m; };
  const j = ranger(journaux, 'userId'), pr = ranger(prises, 'patientId'), ms = ranger(messages, 'userId');
  return patients.map(p => { const id = String(p._id); return construireDossier(p, j.get(id) || [], pr.get(id) || [], ms.get(id) || []); }).sort((a, b) => b.score - a.score);
}
const trouverPatient = id => db.collection(C.patients).findOne({ _id: { $in: deuxFormes(id) } }, sansMotDePasse);
const resume = d => ({
  id: d.id, nom: d.nom, email: d.email, telephone: d.telephone, score: d.score, niveau: d.niveau, stats: d.stats, tendance: d.tendance,
  derniere: d.derniere, silenceH: d.silenceH, nonLus: d.nonLus, controle: d.stats.n ? d.stats.moySys < 140 && d.stats.moyDia < 90 : null,
  rouges: d.alertes.filter(a => !a.priseEnCharge && a.niveau === 'rouge').length,
  oranges: d.alertes.filter(a => !a.priseEnCharge && a.niveau === 'orange').length
});

// Briefing du jour : une phrase claire par patient qui demande de l'attention
function phraseBriefing(d) {
  const p = [], pl = n => n > 1 ? 's' : '';
  const rouges = d.alertes.filter(a => !a.priseEnCharge && a.niveau === 'rouge').length;
  if (rouges) p.push(`${rouges} alerte${pl(rouges)} rouge${pl(rouges)} à traiter`);
  if (d.tendance.sens === 'hausse') p.push(`systolique en hausse de ${String(d.tendance.pente).replace('.', ',')} mmHg par jour`);
  const sy = d.symptomes.find(s => Date.now() - s.date <= JOUR);
  if (sy) p.push(`symptôme « ${sy.nom} » signalé il y a ${Math.max(1, Math.round((Date.now() - sy.date) / HEURE))} h`);
  if (d.silenceH != null && d.silenceH >= 48) p.push(`aucune mesure depuis ${Math.floor(d.silenceH / 24)} jours`);
  if (d.nonLus) p.push(`${d.nonLus} message${pl(d.nonLus)} non lu${pl(d.nonLus)}`);
  return p.length ? { id: d.id, nom: d.nom, niveau: d.niveau, score: d.score, derniere: d.derniere, phrases: p } : null;
}

// =====================================================================
//  APPLICATION PATIENT : mêmes adresses et mêmes réponses que le serveur de l'app mobile
// =====================================================================
const COURRIEL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GROUPES = Object.keys(TITRES_GROUPE);
const DUREE_JETON = 7 * 24 * 3600;
const authPatient = (req, res, next) => {
  const entete = req.headers.authorization || '';
  const s = entete.startsWith('Bearer ') ? lireJeton(entete.slice(7), SECRET_JETON) : null;
  if (!s || !s.userId) return res.status(401).json({ error: 'Session expirée. Reconnectez-vous.' });
  req.userId = String(s.userId); next();
};
const comptePatient = id => db.collection(C.patients).findOne({ _id: { $in: deuxFormes(id) } });
const publicPatient = u => ({ id: u._id, email: u.email, group: u.group, profile: u.profile });
const parDate = (cle, sens) => (a, b) => sens * (new Date(a[cle]) - new Date(b[cle]));

app.get('/api/health', (req, res) => res.json({ status: 'ok', db: 'connected', mode: modeDemo ? 'demo' : 'mongodb' }));

// Inscription d'un patient (questionnaire de l'app)
app.post('/api/auth/register', route(async (req, res) => {
  const b = req.body || {}, email = String(b.email || '').trim().toLowerCase();
  if (!COURRIEL.test(email)) return res.status(400).json({ error: 'Adresse courriel invalide.' });
  if (String(b.password || '').length < 8) return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
  if (!GROUPES.includes(b.group)) return res.status(400).json({ error: 'Groupe de suivi manquant.' });
  if (await db.collection(C.patients).findOne({ email })) return res.status(400).json({ error: 'Un compte existe déjà avec ce courriel.' });
  // Le formulaire « compte » (courriel + mot de passe en clair) n'est jamais rangé avec les réponses
  const { compte, ...reponses } = b.registrationAnswers && typeof b.registrationAnswers === 'object' ? b.registrationAnswers : {};
  const pr = b.profile || {};
  const user = { email, passwordHash: await bcrypt.hash(String(b.password), 12),
    profile: { age: +pr.age || 0, weight: +pr.weight || 0, height: +pr.height || 0, bmi: +pr.bmi || 0, sex: ['F', 'M'].includes(pr.sex) ? pr.sex : '' },
    group: b.group, registrationAnswers: reponses, createdAt: new Date(), __v: 0 };
  user._id = (await db.collection(C.patients).insertOne(user)).insertedId;
  res.status(201).json({ token: signerJeton({ userId: String(user._id) }, SECRET_JETON, DUREE_JETON), user: publicPatient(user) });
}));

// Connexion d'un patient
app.post('/api/auth/login', route(async (req, res) => {
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  const user = email ? await db.collection(C.patients).findOne({ email }) : null;
  if (!user || !(await bcrypt.compare(String((req.body || {}).password || ''), user.passwordHash || ''))) return res.status(401).json({ error: 'Courriel ou mot de passe incorrect.' });
  const history = (await db.collection(C.mesures).find({ userId: { $in: deuxFormes(user._id) } }).toArray()).sort(parDate('recordedAt', -1));
  res.json({ token: signerJeton({ userId: String(user._id) }, SECRET_JETON, DUREE_JETON), user: publicPatient(user), history });
}));

app.get('/api/auth/me', authPatient, route(async (req, res) => {
  const user = await comptePatient(req.userId);
  if (!user) return res.status(404).json({ error: 'Compte introuvable.' });
  res.json({ _id: user._id, email: user.email, group: user.group, profile: user.profile });
}));

// Nouvelle mesure : enregistre la tension et les symptômes, crée une alerte pour le médecin si le risque est élevé
app.post('/api/logs', authPatient, route(async (req, res) => {
  const { tension, symptoms } = req.body || {};
  if (!tension) return res.status(400).json({ error: 'Mesure de tension manquante.' });
  const systolique = Number(tension.systolique), dyastolique = Number(tension.dyastolique ?? tension.diastolique), pouls = Number(tension.pouls);
  if (![systolique, dyastolique, pouls].every(Number.isFinite)) return res.status(400).json({ error: 'Valeurs de tension invalides.' });
  const user = await comptePatient(req.userId);
  if (!user) return res.status(404).json({ error: 'Compte introuvable.' });
  const liste = Array.isArray(symptoms) ? symptoms : [];
  const risk = evaluerRisque(systolique, dyastolique, liste, user.group);
  const log = { userId: user._id, tension: { systolique, dyastolique, pouls }, symptoms: liste, riskLevel: risk.level, alertSent: false, alertId: null, recordedAt: new Date(), __v: 0 };
  log._id = (await db.collection(C.mesures).insertOne(log)).insertedId;
  let alert = null;
  if (risk.isEmergency) {
    alert = { userId: user._id, healthLogId: log._id, patientEmail: user.email, tension: { systolique, dyastolique, pouls }, activeSymptoms: risk.activeSymptoms, triggers: risk.triggers,
      status: 'unread', readAt: null, acknowledgedAt: null, resolvedAt: null, doctorNote: '', createdAt: new Date(), __v: 0 };
    alert._id = (await db.collection(C.alertesPatient).insertOne(alert)).insertedId;
    log.alertSent = true; log.alertId = alert._id;
    await db.collection(C.mesures).updateOne({ _id: log._id }, { $set: { alertSent: true, alertId: alert._id } });
  }
  res.status(201).json({ ...log, risk, alert });
}));

app.get('/api/logs', authPatient, route(async (req, res) =>
  res.json((await db.collection(C.mesures).find({ userId: { $in: deuxFormes(req.userId) } }).toArray()).sort(parDate('recordedAt', -1)))));

// Alertes du patient, avec le statut et le mot écrits par le médecin
app.get('/api/alerts/mine', authPatient, route(async (req, res) =>
  res.json((await db.collection(C.alertesPatient).find({ userId: { $in: deuxFormes(req.userId) } }).toArray()).sort(parDate('createdAt', -1)))));

// ----- Discussion avec le médecin (collection « messages ») -----
// { userId: <patient>, sender: "patient" | "doctor", text, doctorId, doctorName, readAt, createdAt }
const filDuPatient = id => ({ userId: { $in: deuxFormes(id) } });
app.get('/api/messages/mine', authPatient, route(async (req, res) =>
  res.json((await db.collection(C.messages).find(filDuPatient(req.userId)).toArray()).sort(parDate('createdAt', 1)))));

app.get('/api/messages/mine/unread-count', authPatient, route(async (req, res) =>
  res.json({ count: (await db.collection(C.messages).find({ ...filDuPatient(req.userId), sender: 'doctor', readAt: null }).toArray()).length })));

app.post('/api/messages/mine', authPatient, route(async (req, res) => {
  const text = typeof (req.body || {}).text === 'string' ? req.body.text.trim() : '';
  if (!text) return res.status(400).json({ error: 'Le message est vide.' });
  if (text.length > 1000) return res.status(400).json({ error: 'Message trop long (1000 caractères maximum).' });
  const user = await comptePatient(req.userId);
  if (!user) return res.status(404).json({ error: 'Compte introuvable.' });
  const message = { userId: user._id, sender: 'patient', text, doctorId: '', doctorName: '', readAt: null, createdAt: new Date(), __v: 0 };
  message._id = (await db.collection(C.messages).insertOne(message)).insertedId;
  res.status(201).json(message);
}));

app.patch('/api/messages/mine/read', authPatient, route(async (req, res) => {
  const r = await db.collection(C.messages).updateMany({ ...filDuPatient(req.userId), sender: 'doctor', readAt: null }, { $set: { readAt: new Date() } });
  res.json({ updated: (r && r.modifiedCount) || 0 });
}));

// =====================================================================
//  ESPACE MÉDECIN
// =====================================================================
const publicMedecin = m => ({ id: String(m._id), prenom: m.prenom, nom: m.nom, email: m.email, specialite: m.specialite, etablissement: m.etablissement, telephone: m.telephone, numeroOrdre: m.numeroOrdre });
const compteMedecin = id => db.collection(C.medecins).findOne({ _id: { $in: deuxFormes(id) } });

app.post('/api/inscription', route(async (req, res) => {
  const b = req.body || {};
  const email = String(b.email || '').trim().toLowerCase();
  if (!b.prenom || !b.nom) return res.status(400).json({ erreur: 'Le prénom et le nom sont obligatoires.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ erreur: 'Adresse courriel invalide.' });
  if (String(b.mdp || '').length < 8) return res.status(400).json({ erreur: 'Le mot de passe doit contenir au moins 8 caractères.' });
  if (await db.collection(C.medecins).findOne({ email })) return res.status(409).json({ erreur: 'Un compte existe déjà avec ce courriel.' });
  const doc = { prenom: String(b.prenom).trim(), nom: String(b.nom).trim(), email, specialite: b.specialite || 'Médecine générale', etablissement: b.etablissement || '',
    telephone: b.telephone || '', numeroOrdre: b.numeroOrdre || '', passwordHash: await bcrypt.hash(String(b.mdp), 12), createdAt: new Date() };
  const r = await db.collection(C.medecins).insertOne(doc);
  ouvrirSession(req, res, { id: String(r.insertedId), nom: `Dr ${doc.prenom} ${doc.nom}` });
  res.json({ ok: true });
}));

app.post('/api/connexion', route(async (req, res) => {
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  const m = await db.collection(C.medecins).findOne({ email });
  if (!m || !(await bcrypt.compare(String((req.body || {}).mdp || ''), m.passwordHash))) return res.status(401).json({ erreur: 'Courriel ou mot de passe incorrect.' });
  ouvrirSession(req, res, { id: String(m._id), nom: `Dr ${m.prenom} ${m.nom}` });
  res.json({ ok: true });
}));
app.post('/api/deconnexion', (req, res) => { fermerSession(res); res.json({ ok: true }); });

app.get('/api/moi', protege, route(async (req, res) => {
  const m = await compteMedecin(req.medecin.id);
  if (!m) return res.status(401).json({ erreur: 'Compte introuvable.' });
  res.json({ ...publicMedecin(m), demo: modeDemo });
}));
app.put('/api/moi', protege, route(async (req, res) => {
  const b = req.body || {}, maj = {};
  for (const k of ['prenom', 'nom', 'specialite', 'etablissement', 'telephone', 'numeroOrdre']) if (b[k] != null) maj[k] = String(b[k]).trim();
  const m = await compteMedecin(req.medecin.id);
  if (!m) return res.status(401).json({ erreur: 'Compte introuvable.' });
  if (b.nouveauMdp) {
    if (!(await bcrypt.compare(String(b.ancienMdp || ''), m.passwordHash))) return res.status(400).json({ erreur: 'Ancien mot de passe incorrect.' });
    if (String(b.nouveauMdp).length < 8) return res.status(400).json({ erreur: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
    maj.passwordHash = await bcrypt.hash(String(b.nouveauMdp), 12);
  }
  await db.collection(C.medecins).updateOne({ _id: m._id }, { $set: maj });
  if (maj.prenom || maj.nom) ouvrirSession(req, res, { id: req.medecin.id, nom: `Dr ${maj.prenom || m.prenom} ${maj.nom || m.nom}` });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------
//  Tableau de bord, patients, alertes
// ---------------------------------------------------------------------
app.get('/api/tableau', protege, route(async (req, res) => {
  const ds = await tousLesDossiers();
  const alertes = ds.flatMap(d => d.alertes.filter(a => !a.priseEnCharge).map(a => ({ ...a, patientId: d.id, patient: d.nom })))
    .sort((a, b) => (b.niveau === 'rouge') - (a.niveau === 'rouge') || new Date(b.date) - new Date(a.date));
  res.json({
    kpis: {
      patients: ds.length,
      aRisque: ds.filter(d => d.niveau === 'critique' || d.niveau === 'élevé').length,
      rouges: alertes.filter(a => a.niveau === 'rouge').length,
      oranges: alertes.filter(a => a.niveau === 'orange').length,
      nonLus: somme(ds.map(d => d.nonLus)),
      silencieux: ds.filter(d => d.silenceH == null || d.silenceH >= 48).length,
      controles: (() => { const m = ds.filter(d => d.stats.n); return m.length ? Math.round(100 * m.filter(d => d.stats.moySys < 140 && d.stats.moyDia < 90).length / m.length) : null; })(),
      rdvAujourdhui: (await db.collection(C.rdv).find({ statut: 'prévu' }).toArray()).filter(r => new Date(r.date).toDateString() === new Date().toDateString()).length
    },
    briefing: ds.map(phraseBriefing).filter(Boolean),
    triage: ds.slice(0, 6).map(resume),
    alertes: alertes.slice(0, 6)
  });
}));

app.get('/api/compteurs', protege, route(async (req, res) => {
  const ds = await tousLesDossiers();
  res.json({ alertes: somme(ds.map(d => d.alertes.filter(a => !a.priseEnCharge && a.niveau === 'rouge').length)), messages: somme(ds.map(d => d.nonLus)) });
}));

app.get('/api/patients', protege, route(async (req, res) => res.json((await tousLesDossiers()).map(resume))));

app.get('/api/patients/:id', protege, route(async (req, res) => {
  const p = await trouverPatient(req.params.id);
  if (!p) return res.status(404).json({ erreur: 'Patient introuvable.' });
  const d = await dossier(p);
  d.notes = (await db.collection(C.notes).find({ patientId: d.id }).toArray()).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(n => ({ texte: n.texte, par: n.medecinNom, date: n.createdAt }));
  d.traitements = (await db.collection(C.traitements).find({ patientId: d.id }).toArray()).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(t => ({ id: String(t._id), nom: t.nom, dose: t.dose, frequence: t.frequence, actif: t.actif !== false, par: t.medecinNom, date: t.createdAt }));
  d.rdv = (await db.collection(C.rdv).find({ patientId: d.id, statut: 'prévu' }).toArray()).filter(r => new Date(r.date) >= new Date(Date.now() - 2 * HEURE))
    .sort((a, b) => new Date(a.date) - new Date(b.date)).map(r => ({ id: String(r._id), date: r.date, motif: r.motif }));
  res.json(d);
}));

app.post('/api/patients/:id/notes', protege, route(async (req, res) => {
  const texte = String(req.body.texte || '').trim();
  if (!texte) return res.status(400).json({ erreur: 'La note est vide.' });
  await db.collection(C.notes).insertOne({ patientId: req.params.id, medecinId: req.medecin.id, medecinNom: req.medecin.nom, texte, createdAt: new Date() });
  res.json({ ok: true });
}));

app.get('/api/alertes', protege, route(async (req, res) => {
  const traitees = req.query.etat === 'traitees';
  const ds = await tousLesDossiers();
  const liste = ds.flatMap(d => d.alertes.filter(a => a.priseEnCharge === traitees).map(a => ({ ...a, patientId: d.id, patient: d.nom, telephone: d.telephone })));
  liste.sort(traitees ? (a, b) => new Date(b.prise.date) - new Date(a.prise.date)
                      : (a, b) => (b.niveau === 'rouge') - (a.niveau === 'rouge') || new Date(b.date) - new Date(a.date));
  res.json(liste);
}));

// ----- Ce que le patient voit dans son application (collection « alerts » de l'app patient) -----
// unread : envoyée, pas encore vue · read : vue par le médecin · acknowledged : prise en charge (+ doctorNote = mot du médecin)
const alertesDesMesures = ids => ({ healthLogId: { $in: ids.flatMap(deuxFormes) } });

// Le médecin a les alertes sous les yeux (page Alertes ou dossier ouvert) : le patient voit « vue par votre médecin »
app.post('/api/alertes/vues', protege, route(async (req, res) => {
  const filtre = { status: 'unread' };
  if ((req.body || {}).patientId) filtre.userId = { $in: deuxFormes(req.body.patientId) };
  const r = await db.collection(C.alertesPatient).updateMany(filtre, { $set: { status: 'read', readAt: new Date() } });
  res.json({ ok: true, vues: (r && r.modifiedCount) || 0 });
}));

app.post('/api/alertes/:alerteId/prise-en-charge', protege, route(async (req, res) => {
  const { patientId, note } = req.body || {};
  if (!patientId) return res.status(400).json({ erreur: 'Patient manquant.' });
  const p = await trouverPatient(patientId);
  if (!p) return res.status(404).json({ erreur: 'Patient introuvable.' });
  const alerte = (await dossier(p)).alertes.find(a => a.id === req.params.alerteId);
  const mesureIds = alerte ? alerte.mesureIds : [req.params.alerteId];
  const mot = String(note || '').trim().slice(0, 1000), maintenant = new Date();
  await db.collection(C.prises).updateOne(
    { alerteId: req.params.alerteId },
    { $set: { alerteId: req.params.alerteId, patientId: String(patientId), mesureIds, note: mot, par: req.medecin.id, parNom: req.medecin.nom, date: maintenant } },
    { upsert: true });
  // Côté patient : « Prise en charge par votre médecin », avec le mot du médecin
  await db.collection(C.alertesPatient).updateMany({ ...alertesDesMesures(mesureIds), readAt: null }, { $set: { readAt: maintenant } });
  await db.collection(C.alertesPatient).updateMany(alertesDesMesures(mesureIds), { $set: { status: 'acknowledged', acknowledgedAt: maintenant, doctorNote: mot } });
  res.json({ ok: true });
}));

// Annule une prise en charge faite par erreur : l'alerte revient dans « À traiter ».
// Rien n'est perdu : l'annulation est gardée dans une collection à part (qui, quand).
app.delete('/api/alertes/:alerteId/prise-en-charge', protege, route(async (req, res) => {
  const ancienne = await db.collection(C.prises).findOne({ alerteId: req.params.alerteId });
  if (!ancienne) return res.status(404).json({ erreur: 'Cette alerte n’est pas prise en charge.' });
  const { _id, ...reste } = ancienne;
  await db.collection(C.prisesAnnulees).insertOne({ ...reste, annuleePar: req.medecin.id, annuleeParNom: req.medecin.nom, annuleeLe: new Date() });
  await db.collection(C.prises).deleteOne({ alerteId: req.params.alerteId });
  // Côté patient : l'alerte redevient « vue par votre médecin », sans mot
  await db.collection(C.alertesPatient).updateMany({ ...alertesDesMesures(ancienne.mesureIds || [req.params.alerteId]), status: 'acknowledged' },
    { $set: { status: 'read', acknowledgedAt: null, doctorNote: '' } });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------
//  Traitements et rendez-vous
// ---------------------------------------------------------------------
app.post('/api/patients/:id/traitements', protege, route(async (req, res) => {
  const { nom, dose, frequence } = req.body || {};
  if (!String(nom || '').trim()) return res.status(400).json({ erreur: 'Indique le nom du médicament.' });
  await db.collection(C.traitements).insertOne({ patientId: req.params.id, nom: String(nom).trim(), dose: String(dose || '').trim(), frequence: String(frequence || '').trim(),
    actif: true, medecinId: req.medecin.id, medecinNom: req.medecin.nom, createdAt: new Date() });
  res.json({ ok: true });
}));
app.post('/api/traitements/:id/arreter', protege, route(async (req, res) => {
  await db.collection(C.traitements).updateOne({ _id: { $in: deuxFormes(req.params.id) } }, { $set: { actif: false, arreteLe: new Date() } });
  res.json({ ok: true });
}));
app.post('/api/patients/:id/rdv', protege, route(async (req, res) => {
  const date = new Date(req.body.date);
  if (isNaN(date)) return res.status(400).json({ erreur: 'Choisis une date et une heure.' });
  await db.collection(C.rdv).insertOne({ patientId: req.params.id, date, motif: String(req.body.motif || 'Consultation de suivi').trim(), statut: 'prévu',
    medecinId: req.medecin.id, medecinNom: req.medecin.nom, createdAt: new Date() });
  res.json({ ok: true });
}));
app.post('/api/rdv/:id/annuler', protege, route(async (req, res) => {
  await db.collection(C.rdv).updateOne({ _id: { $in: deuxFormes(req.params.id) } }, { $set: { statut: 'annulé' } });
  res.json({ ok: true });
}));
app.get('/api/agenda', protege, route(async (req, res) => {
  const patients = new Map((await db.collection(C.patients).find({}, sansMotDePasse).toArray()).map(p => [String(p._id), p]));
  const liste = (await db.collection(C.rdv).find({ statut: 'prévu' }).toArray()).filter(r => new Date(r.date) >= new Date(Date.now() - 2 * HEURE))
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .map(r => ({ id: String(r._id), patientId: r.patientId, patient: patients.has(r.patientId) ? nomPatient(patients.get(r.patientId)) : 'Patient', date: r.date, motif: r.motif }));
  res.json(liste);
}));

// ---------------------------------------------------------------------
//  Messagerie médecin <-> patient (même collection « messages » que l'app patient)
// ---------------------------------------------------------------------
app.get('/api/conversations', protege, route(async (req, res) => {
  const [patients, messages] = await Promise.all([db.collection(C.patients).find({}, sansMotDePasse).toArray(), db.collection(C.messages).find({}).toArray()]);
  const liste = patients.map(p => {
    const id = String(p._id);
    const msgs = messages.filter(m => String(m.userId) === id).sort(parDate('createdAt', 1));
    const dernier = msgs.at(-1);
    return { id, nom: nomPatient(p), email: p.email, telephone: telephonePatient(p), nonLus: msgs.filter(m => m.sender === 'patient' && !m.readAt).length,
      dernier: dernier ? { texte: dernier.text, de: dernier.sender === 'doctor' ? 'medecin' : 'patient', date: dernier.createdAt } : null };
  });
  liste.sort((a, b) => (b.dernier ? new Date(b.dernier.date) : 0) - (a.dernier ? new Date(a.dernier.date) : 0));
  res.json(liste);
}));

app.get('/api/messages/:patientId', protege, route(async (req, res) => {
  const fil = filDuPatient(req.params.patientId);
  await db.collection(C.messages).updateMany({ ...fil, sender: 'patient', readAt: null }, { $set: { readAt: new Date() } });
  const msgs = (await db.collection(C.messages).find(fil).toArray()).sort(parDate('createdAt', 1));
  res.json(msgs.map(m => ({ de: m.sender === 'doctor' ? 'medecin' : 'patient', texte: m.text, date: m.createdAt, auteur: m.doctorName || null, lu: !!m.readAt })));
}));

app.post('/api/messages/:patientId', protege, route(async (req, res) => {
  const texte = String(req.body.texte || '').trim();
  if (!texte) return res.status(400).json({ erreur: 'Le message est vide.' });
  if (texte.length > 1000) return res.status(400).json({ erreur: 'Message trop long (1000 caractères maximum).' });
  const p = await trouverPatient(req.params.patientId);
  if (!p) return res.status(404).json({ erreur: 'Patient introuvable.' });
  await db.collection(C.messages).insertOne({ userId: p._id, sender: 'doctor', text: texte, doctorId: req.medecin.id, doctorName: req.medecin.nom, readAt: null, createdAt: new Date(), __v: 0 });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------
//  Application patient (version web) : une adresse /patient/... sans fichier renvoie la page de l'app
// ---------------------------------------------------------------------
let pagesPatient = {};
try { pagesPatient = require('./pages-patient'); } catch {}       // fichier fabriqué par outils/construire-app-patient.sh
app.get(/^\/patient(\/.*)?$/, (req, res, next) => {
  if (/\.[a-z0-9]+$/i.test(req.path)) return next();               // un fichier manquant reste une erreur 404
  const chemin = req.path.replace(/^\/patient\/?/, '').replace(/\/$/, '') || 'index';
  const page = pagesPatient[chemin] || pagesPatient['+not-found'] || pagesPatient.index;
  page ? res.type('html').send(page) : next();
});

// ---------------------------------------------------------------------
//  Démarrage (sur Vercel, c'est l'export ci-dessous qui est utilisé)
// ---------------------------------------------------------------------
module.exports = app;
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`✅ Espace médecin : http://localhost:${PORT}`);
    console.log(`✅ App patient    : http://localhost:${PORT}/patient/`);
  });
  ouvrirBase().then(base => {
    if (modeDemo) {
      console.log('🧪 Mode démo : patients fictifs (pas d’adresse MongoDB dans .env)');
      console.log('   Médecin : medecin@tensiocare.cm / demo1234   ·   Patient : demo@tensiocare.com / demo1234');
      if (base.comptesGardes()) console.log(`   ${base.comptesGardes()} compte(s) médecin créé(s) retrouvé(s) dans comptes-demo.json`);
    } else console.log(`✅ Connecté à MongoDB (base : ${base.databaseName})`);
  }).catch(e => console.error('❌ Connexion MongoDB impossible :', sansSecret(e.message)));
}
