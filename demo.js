// =====================================================================
//  Mode démo : fausse base de données en mémoire, au MÊME format que la vraie base
//  (users, healthlogs, alerts, messages de l'app patient). 7 patients fictifs.
//  Utilisée tant qu'il n'y a pas d'adresse MongoDB dans .env.
//  Tout est remis à zéro quand on redémarre le serveur, sauf les comptes médecins
//  créés, qui sont gardés dans le fichier comptes-demo.json.
// =====================================================================
const bcrypt = require('bcryptjs');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { evaluerRisque, SYMPTOMES } = require('./evaluation-risque');
const HEURE = 3600e3, JOUR = 24 * HEURE, maintenant = Date.now();
const MEDECIN = { id: 'd0c000000000000000000001', nom: 'Dr Pascal Tematio' };
const MOT_DE_PASSE = bcrypt.hashSync('demo1234', 10);       // le même pour tous les comptes de démonstration

// rep = réponses au questionnaire d'inscription de l'app patient (yes / no, ou rang de l'option choisie)
// symptomes = [{ symptôme: gravité sur 10 }, il y a combien d'heures]
const fiches = [
  { prenom: 'Jean-Paul', nom: 'Mbarga', age: 64, sexe: 'M', poids: 88, taille: 172, tel: '+237699000001', groupe: 'D', base: [170, 104], v: 14, dernierH: 2,
    symptomes: [[{ 'Maux de tête': 8, 'Troubles de la vision': 5 }, 4], [{ 'Maux de tête': 6 }, 14]],
    rep: { h1: 'yes', h3: 'yes', h4: 1, h8: 4, v1: 'yes', v1b: 'no', v2: 'no', v4: 'no', d1: 'no', d5: 'no', o1: 'no', o2: 'yes', o5: 'no', m1: 'no', l1: 1, l2: 'no', l3: 'yes', l4: 'yes' },
    traitements: ['Amlodipine 10 mg', 'Hydrochlorothiazide 25 mg'],
    msgs: [['patient', 'Bonjour docteur, j’ai très mal à la tête depuis ce matin et je vois un peu flou.', 3.5]] },
  { prenom: 'Aïcha', nom: 'Ngo Bassa', age: 52, sexe: 'F', poids: 74, taille: 163, tel: '+237699000002', groupe: 'D', base: [150, 94], v: 12, dernierH: 5, pente: 1.6,
    symptomes: [[{ Vertiges: 4 }, 20]],
    rep: { g1: 'no', g9: 'no', h1: 'yes', h3: 'yes', h4: 0, h8: 3, v1: 'no', v2: 'no', v4: 'no', d1: 'yes', d2: 1, d5: 'no', o1: 'no', o2: 'no', o5: 'no', m1: 'no', l1: 0, l2: 'no', l3: 'yes', l4: 'no' },
    traitements: ['Losartan 50 mg'],
    msgs: [['medecin', 'Bonjour Madame Ngo Bassa, pensez à prendre votre tension matin et soir cette semaine.', 50], ['patient', 'D’accord docteur, merci. Je me sens un peu étourdie le matin.', 22]] },
  { prenom: 'Samuel', nom: 'Fotso', age: 58, sexe: 'M', poids: 71, taille: 174, tel: '+237699000003', groupe: 'C', base: [146, 92], v: 10, dernierH: 8, symptomes: [],
    rep: { h1: 'yes', h3: 'yes', h4: 0, h8: 2, v1: 'no', v2: 'no', v4: 'no', d1: 'no', d5: 'no', o1: 'no', o2: 'no', o5: 'no', m1: 'no', l1: 2, l2: 'no', l3: 'no', l4: 'yes' },
    traitements: ['Nifédipine 20 mg'], msgs: [] },
  { prenom: 'Emmanuel', nom: 'Tchoua', age: 47, sexe: 'M', poids: 80, taille: 176, tel: '+237699000004', groupe: 'B', base: [138, 88], v: 9, dernierH: 76, symptomes: [],
    rep: { h1: 'no', h8: 2, v1: 'no', v2: 'no', v4: 'no', d1: 'no', d5: 'no', o1: 'no', o2: 'no', o5: 'no', m1: 'no', l1: 0, l2: 'no', l3: 'no', l4: 'yes' },
    traitements: [], msgs: [] },
  { prenom: 'Brigitte', nom: 'Ekane', age: 61, sexe: 'F', poids: 66, taille: 160, tel: '+237699000005', groupe: 'C', base: [132, 84], v: 9, dernierH: 6, symptomes: [],
    rep: { h1: 'yes', h3: 'yes', h4: 0, h8: 1, v1: 'no', v2: 'no', v4: 'no', d1: 'no', d5: 'no', o1: 'no', o2: 'no', o5: 'no', m1: 'no', l1: 0, l2: 'no', l3: 'no', l4: 'no' },
    traitements: ['Bisoprolol 5 mg'],
    msgs: [['patient', 'Bonjour docteur, mes chiffres sont bons cette semaine 🙂', 30], ['medecin', 'Excellent, continuez comme ça !', 28]] },
  { prenom: 'Mireille', nom: 'Abena', age: 39, sexe: 'F', poids: 62, taille: 165, tel: '+237699000006', groupe: 'A', base: [118, 76], v: 6, dernierH: 3, symptomes: [],
    rep: { g1: 'no', g9: 'no', h1: 'no', h8: 0, v1: 'no', v2: 'no', v4: 'no', d1: 'no', d5: 'no', o1: 'no', o2: 'no', o5: 'no', m1: 'no', l1: 0, l2: 'no', l3: 'no', l4: 'no' },
    traitements: [], msgs: [] }
];
// Le compte de démonstration de l'app patient, avec les mêmes mesures que le script de l'app (12 jours)
const COMPTE_PATIENT = { email: 'demo@tensiocare.com', age: 52, sexe: 'M', poids: 80, taille: 177, groupe: 'C',
  mesures: [[11, 8, 118, 76, 68], [10, 9, 122, 78, 71], [9, 8, 126, 80, 72], [8, 19, 124, 79, 70], [7, 9, 130, 83, 74], [6, 8, 136, 86, 76],
    [5, 18, 142, 89, 80, { 'Maux de tête': 3 }], [4, 9, 138, 87, 77], [3, 14, 164, 102, 88, { 'Maux de tête': 6, Vertiges: 4 }], [2, 9, 146, 91, 79], [1, 9, 134, 84, 73], [0, 8, 124, 79, 70]] };

let graine = 7;
const hasard = () => { graine = (graine * 16807) % 2147483647; return (graine - 1) / 2147483646; };
let compteur = 1;
const nouvelId = () => (compteur++).toString(16).padStart(24, '0');
const imc = (poids, taille) => Math.round(poids / (taille / 100) ** 2 * 10) / 10;
const reponses = rep => Object.fromEntries(Object.entries(rep).map(([q, c]) => [q, { choice: c }]));
const symptomesDe = (actifs = {}) => SYMPTOMES.map(symptom => ({ symptom, hasSymptom: (actifs[symptom] || 0) > 0, severity: actifs[symptom] || 0 }));

const donnees = {
  users: [], healthlogs: [], alerts: [], messages: [], notes_cliniques: [], prises_en_charge: [], rendez_vous: [], traitements: [],
  medecins: [{ _id: MEDECIN.id, prenom: 'Pascal', nom: 'Tematio', email: 'medecin@tensiocare.cm', specialite: 'Cardiologie',
    etablissement: 'Hôpital Laquintinie, Douala', telephone: '+237 6 99 00 00 00', numeroOrdre: 'ONMC-0000', passwordHash: MOT_DE_PASSE, createdAt: new Date() }]
};

// Une mesure au format de l'app patient ; crée aussi l'alerte quand le risque est élevé (comme le fait l'app)
function ajouterMesure(patient, date, sys, dia, pouls, actifs) {
  const symptoms = symptomesDe(actifs), risque = evaluerRisque(sys, dia, symptoms, patient.group);
  const mesure = { _id: nouvelId(), userId: patient._id, tension: { systolique: sys, dyastolique: dia, pouls }, symptoms, riskLevel: risque.level, alertSent: false, alertId: null, recordedAt: date };
  if (risque.isEmergency) {
    const alerte = { _id: nouvelId(), userId: patient._id, healthLogId: mesure._id, patientEmail: patient.email, tension: mesure.tension, activeSymptoms: risque.activeSymptoms,
      triggers: risque.triggers, status: 'unread', readAt: null, acknowledgedAt: null, resolvedAt: null, doctorNote: '', createdAt: date };
    donnees.alerts.push(alerte); mesure.alertSent = true; mesure.alertId = alerte._id;
  }
  donnees.healthlogs.push(mesure);
}

fiches.forEach((f, i) => {
  const _id = (0xa000 + i).toString(16).padStart(24, '0');
  const sansAccent = t => t.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
  const patient = { _id, email: `${sansAccent(f.prenom)}.${sansAccent(f.nom)}@exemple.cm`, passwordHash: MOT_DE_PASSE,
    profile: { firstName: f.prenom, lastName: f.nom, phone: f.tel, age: f.age, weight: f.poids, height: f.taille, bmi: imc(f.poids, f.taille), sex: f.sexe },
    group: f.groupe, registrationAnswers: reponses(f.rep), createdAt: new Date(maintenant - 40 * JOUR) };
  donnees.users.push(patient);
  const tirages = [];
  for (let k = 59; k >= 0; k--) {                       // 2 mesures par jour sur 30 jours
    const heures = f.dernierH + k * 12 + hasard() * 2;
    const derive = k < 14 ? (f.pente || 0) * (7 - k / 2) : -(f.pente || 0) * 7;   // fait monter la tension pour la tendance
    const sys = Math.round(f.base[0] + derive + (hasard() - 0.5) * 2 * f.v);
    const dia = Math.round(f.base[1] + derive / 2 + (hasard() - 0.5) * f.v);
    tirages.push({ heures, sys, dia, pouls: Math.round(66 + hasard() * 22) });
  }
  // chaque symptôme est rattaché à la mesure la plus proche dans le temps
  f.symptomes.forEach(([actifs, h]) => { tirages.reduce((a, b) => Math.abs(b.heures - h) < Math.abs(a.heures - h) ? b : a).actifs = actifs; });
  tirages.forEach(t => ajouterMesure(patient, new Date(maintenant - t.heures * HEURE), t.sys, t.dia, t.pouls, t.actifs));
  f.traitements.forEach(t => {
    const [nom, ...dose] = t.split(' ');
    donnees.traitements.push({ _id: nouvelId(), patientId: _id, nom, dose: dose.join(' '), frequence: '1 fois par jour', actif: true, medecinNom: MEDECIN.nom, createdAt: new Date(maintenant - 30 * JOUR) });
  });
  if (i < 3) {
    const jour = new Date(); jour.setDate(jour.getDate() + (i === 0 ? 0 : i)); jour.setHours(i === 0 ? 16 : 9 + i, 30, 0, 0);
    donnees.rendez_vous.push({ _id: nouvelId(), patientId: _id, date: jour, motif: i === 0 ? 'Contrôle urgent de la tension' : 'Consultation de suivi', statut: 'prévu', medecinNom: MEDECIN.nom, createdAt: new Date() });
  }
  f.msgs.forEach(([qui, texte, h]) => {
    const duMedecin = qui === 'medecin';
    donnees.messages.push({ _id: nouvelId(), userId: _id, sender: duMedecin ? 'doctor' : 'patient', text: texte, doctorId: duMedecin ? MEDECIN.id : '', doctorName: duMedecin ? MEDECIN.nom : '',
      readAt: duMedecin || h > 25 ? new Date(maintenant - (h - 0.2) * HEURE) : null, createdAt: new Date(maintenant - h * HEURE) });
  });
});

{ // compte patient de démonstration
  const c = COMPTE_PATIENT, patient = { _id: (0xa0ff).toString(16).padStart(24, '0'), email: c.email, passwordHash: MOT_DE_PASSE,
    profile: { age: c.age, weight: c.poids, height: c.taille, bmi: imc(c.poids, c.taille), sex: c.sexe }, group: c.groupe,
    registrationAnswers: reponses({ h1: 'yes', h3: 'yes', h4: 0, h8: 3, v1: 'no', v2: 'no', v4: 'no', d1: 'no', d5: 'no', o1: 'no', o2: 'no', o5: 'no', m1: 'no', l1: 0, l2: 'no', l3: 'no', l4: 'no' }),
    createdAt: new Date(maintenant - 12 * JOUR) };
  donnees.users.push(patient);
  for (const [joursAvant, h, sys, dia, pouls, actifs] of c.mesures) {
    const d = new Date(maintenant - joursAvant * JOUR); d.setHours(h, 0, 0, 0);
    if (d <= maintenant) ajouterMesure(patient, d, sys, dia, pouls, actifs);
  }
}

// ---------- Imitation des fonctions MongoDB utilisées par server.js ----------
const egal = (a, b) => String(a) === String(b);
const correspond = (doc, filtre = {}) => Object.entries(filtre).every(([cle, val]) => {
  if (val === null) return doc[cle] == null;                                      // comme MongoDB : vide ou absent
  if (val && typeof val === 'object' && '$in' in val) return val.$in.some(v => egal(v, doc[cle]));
  if (val && typeof val === 'object' && '$ne' in val) return !egal(doc[cle], val.$ne);
  return egal(doc[cle], val);
});
function copie(doc, options = {}) {
  const c = structuredClone(doc);
  for (const [cle, v] of Object.entries(options.projection || {})) {
    if (v !== 0) continue;
    const morceaux = cle.split('.'), dernier = morceaux.pop();
    const cible = morceaux.reduce((o, m) => (o && typeof o === 'object' ? o[m] : undefined), c);
    if (cible && typeof cible === 'object') delete cible[dernier];
  }
  return c;
}

// ---------- Comptes médecins : gardés d'un démarrage à l'autre ----------
const FICHIER_COMPTES = path.join(__dirname, 'comptes-demo.json');
const COMPTE_DEMO = donnees.medecins[0].email;
try {
  for (const c of JSON.parse(fs.readFileSync(FICHIER_COMPTES, 'utf8')))
    if (!donnees.medecins.some(m => m.email === c.email)) donnees.medecins.push({ ...c, createdAt: new Date(c.createdAt) });
} catch {}                                                  // pas encore de fichier : aucun compte créé
function sauverComptes() {
  try { fs.writeFileSync(FICHIER_COMPTES, JSON.stringify(donnees.medecins.filter(m => m.email !== COMPTE_DEMO), null, 2)); }
  catch (e) { if (!process.env.VERCEL) console.error('⚠️ Comptes démo non enregistrés :', e.message); }
}
// Identifiant unique pour ce qui est créé pendant l'utilisation (les données de départ gardent leurs numéros fixes)
const idUnique = () => Date.now().toString(16).padStart(12, '0') + crypto.randomBytes(6).toString('hex');

module.exports = {
  databaseName: 'démo',
  comptesGardes: () => donnees.medecins.length - 1,
  collection(nom) {
    const liste = donnees[nom] || (donnees[nom] = []);
    const garder = () => { if (nom === 'medecins') sauverComptes(); };
    return {
      find: (filtre, options) => ({ toArray: async () => liste.filter(d => correspond(d, filtre)).map(d => copie(d, options)) }),
      findOne: async (filtre, options) => { const d = liste.find(d => correspond(d, filtre)); return d ? copie(d, options) : null; },
      insertOne: async doc => { const d = { ...structuredClone(doc), _id: doc._id || idUnique() }; liste.push(d); garder(); return { insertedId: d._id }; },
      updateOne: async (filtre, maj, options = {}) => {
        const d = liste.find(d => correspond(d, filtre));
        if (d) Object.assign(d, structuredClone(maj.$set)); else if (options.upsert) liste.push({ _id: idUnique(), ...structuredClone(maj.$set) });
        garder(); return { matchedCount: d ? 1 : 0, modifiedCount: d ? 1 : 0 };
      },
      updateMany: async (filtre, maj) => { const l = liste.filter(d => correspond(d, filtre)); l.forEach(d => Object.assign(d, structuredClone(maj.$set))); garder(); return { modifiedCount: l.length }; },
      deleteOne: async filtre => { const i = liste.findIndex(d => correspond(d, filtre)); if (i >= 0) liste.splice(i, 1); garder(); return { deletedCount: i >= 0 ? 1 : 0 }; },
      createIndex: async () => {}
    };
  }
};
