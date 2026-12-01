// =====================================================================
//  Évaluation du risque d'une mesure : MÊMES règles que l'app patient.
//  Copie fidèle de tensiocare-mobile-app/backend/utils/riskEvaluation.ts
//  (si ce fichier change dans l'app patient, recopier les seuils ici).
// =====================================================================

// Symptômes d'alerte d'AVC : ils déclenchent une urgence quand ils sont sévères (5/10 ou plus)
const SYMPTOMES_AVC = ['Difficulté à parler', 'Confusion', 'Troubles de la vision', "Perte d'équilibre"];

// Les huit symptômes suivis par le formulaire de l'app patient
const SYMPTOMES = ['Maux de tête', 'Vertiges', 'Troubles de la vision', 'Fatigue musculaire', 'Picotements', 'Difficulté à parler', 'Confusion', "Perte d'équilibre"];

function evaluerRisque(systolique, diastolique, symptoms = [], group) {
  const obstetrique = group ? ['E1', 'E2', 'E3'].includes(String(group).toUpperCase()) : false;
  const actifs = (Array.isArray(symptoms) ? symptoms : []).filter(s => s && s.hasSymptom === true);
  const activeSymptoms = actifs.map(s => ({ symptom: String(s.symptom ?? ''), severity: Number(s.severity) || 0 }));
  const avcSeveres = actifs.filter(s => SYMPTOMES_AVC.includes(s.symptom) && Number(s.severity) >= 5);

  // 1. Urgence
  const seuilUrgenceSys = obstetrique ? 160 : 180, seuilUrgenceDia = obstetrique ? 110 : 120;
  if (systolique >= seuilUrgenceSys || diastolique >= seuilUrgenceDia || avcSeveres.length) {
    const triggers = [];
    if (systolique >= seuilUrgenceSys) triggers.push(`Systolique critique (${systolique} mmHg ≥ ${seuilUrgenceSys})`);
    if (diastolique >= seuilUrgenceDia) triggers.push(`Diastolique critique (${diastolique} mmHg ≥ ${seuilUrgenceDia})`);
    for (const s of avcSeveres) triggers.push(`Symptôme AVC sévère : ${s.symptom} (${s.severity}/10)`);
    return { level: 'urgence', title: 'Alerte au docteur envoyé', color: '#E85D56', isEmergency: true, triggers, activeSymptoms,
      message: "Votre tension est très élevée. Surveillez vos symptômes et cherchez de l'aide si nécessaire." };
  }

  // 2. Risque élevé
  const pressionPulsee = systolique - diastolique;
  if (systolique >= 140 || diastolique >= 90 || pressionPulsee > 60 || pressionPulsee < 20) {
    const triggers = [];
    if (systolique >= 140) triggers.push(`Systolique élevée (${systolique} mmHg ≥ 140)`);
    if (diastolique >= 90) triggers.push(`Diastolique élevée (${diastolique} mmHg ≥ 90)`);
    if (pressionPulsee > 60) triggers.push(`Pression pulsée élevée (${pressionPulsee} mmHg > 60)`);
    if (pressionPulsee < 20) triggers.push(`Pression pulsée basse (${pressionPulsee} mmHg < 20)`);
    return { level: 'eleve', title: 'Tension élevée', color: '#E07A2F', isEmergency: true, triggers, activeSymptoms,
      message: 'Votre tension est élevée. Surveillez vos symptômes et reposez-vous' };
  }

  // 3. Modéré
  if (systolique >= 135 || diastolique >= 85) {
    return { level: 'modere', title: 'Surveillance de symptômes recommandée', color: '#D4A017', isEmergency: false, triggers: [], activeSymptoms,
      message: 'Votre tension est légèrement supérieure à la cible. Continuez le suivi régulier.' };
  }

  // 4. Normal
  return { level: 'normal', title: 'Tension normale', color: '#20C3AF', isEmergency: false, triggers: [], activeSymptoms,
    message: 'Vos valeurs récentes se situent dans la zone cible. Poursuivez votre suivi.' };
}

module.exports = { evaluerRisque, SYMPTOMES_AVC, SYMPTOMES };
