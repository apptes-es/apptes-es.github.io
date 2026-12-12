'use strict';
/* ---------------- ESTADO ---------------- */
let currentTest = null; // {mode, subject, label, questions:[...], answers:[...], timed, endTime}
let currentIndex = 0;
let timerInterval = null;
let lastWrongIds = [];
let lastQuizIndex = -1;   // para animar la entrada de cada pregunta
let justAnswered = false; // para animar la respuesta recién elegida
let homeTab = 'asignaturas';   // 'asignaturas' | 'progreso'
let subjectTab = 'practicar';  // 'practicar' | 'progreso'
let currentSubjectId = null;

const HISTORY_KEY = 'tes_test_history_v1';
const PROGRESS_KEY = 'tes_test_progress_v1';
const THEME_KEY = 'tes_theme_v1';
const FAILED_KEY = 'tes_failed_ids_v1';
const SRS_KEY = 'tes_srs_v1';            // repaso espaciado: {id: {s: paso, d: cuándo toca}}
const SRS_DAYS = [1, 3, 7];               // una fallada vuelve a los 1, 3 y 7 días
const APP_VERSION = 'tes-test-v24';
const DONATE_URL = 'https://revolut.me/abraha6lvj';   // "Invítame a un café"       // igual que CACHE en sw.js: para avisar de versión nueva
const MASTERY_KEY = 'tes_mastered_ids_v1';
const STREAK_KEY = 'tes_qstreak_v1';   // preguntas acertadas una vez (a un acierto de quedar dominadas)
const FAV_KEY = 'tes_fav_v1';          // preguntas marcadas como favoritas
const RECORD_MIN = 10;                 // el récord personal solo cuenta tests de al menos 10 preguntas
const BONUS_MIN = 20;                  // el +10 del ranking exige un simulacro de al menos 20 preguntas
// Opciones del test que se eligen en la pantalla de la asignatura (se recuerdan mientras la app está abierta)
const testPrefs = { timed:false, blind:false, size:40 };
function setTestPref(name, value){
  if(name === 'size') testPrefs.size = Math.max(5, Math.min(TEST_SIZE, parseInt(value, 10) || TEST_SIZE));
  else if(name === 'timed' || name === 'blind') testPrefs[name] = !!value;
  const hint = document.getElementById('simHint');
  if(hint && currentSubjectId) hint.textContent = simHintText(questionsOf(currentSubjectId).length);
}
// Tamaño de los simulacros de cada asignatura: entre 30 y 50.
// Si el banco aún no tiene tantas preguntas, el test usa todas las disponibles.
const TEST_SIZE = 40;
const SEEN_KEY = 'tes_seen_v1';        // última vez que salió cada pregunta
const RECENT_KEY = 'tes_recent_tests_v1'; // preguntas de los 2 últimos tests aleatorios de cada asignatura
const LETTERS = ['A','B','C','D'];
const PASS_RATIO = 0.5;
const TIMED_SECONDS = 45 * 60; // 45 minutos en modo cronometrado

function passScoreFor(total){ return Math.ceil(total * PASS_RATIO); }

/* ---------------- ASIGNATURAS ---------------- */
function getSubject(id){ return SUBJECTS.find(s=>s.id===id) || {id, name:id||'Sin asignatura', short:id||'—', icon:'book', color:'#1C5FB0'}; }
const QUESTIONS_BY_SUBJECT = {};
function rebuildSubjectIndex(){
  Object.keys(QUESTIONS_BY_SUBJECT).forEach(k=>delete QUESTIONS_BY_SUBJECT[k]);
  QUESTIONS.forEach(q=>{ (QUESTIONS_BY_SUBJECT[q.subject] = QUESTIONS_BY_SUBJECT[q.subject] || []).push(q); });
}
rebuildSubjectIndex();
function questionsOf(subjectId){ return QUESTIONS_BY_SUBJECT[subjectId] || []; }
function temasOf(subjectId){
  const out = [];
  questionsOf(subjectId).forEach(q=>{ if(!out.includes(q.exam)) out.push(q.exam); });
  return out;
}
function subjectMastery(subjectId){
  const qs = questionsOf(subjectId);
  if(!qs.length) return 0;
  const m = new Set(loadMasteredIds());
  const half = safeGetJSON(STREAK_KEY, {}) || {};
  const pts = qs.reduce((t,q)=>t + (m.has(q.id) ? 1 : half[q.id] ? 0.5 : 0), 0);
  return Math.round(pts / qs.length * 100);
}
function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

/* ---------------- FRASES DE REFUERZO ---------------- */
const CORRECT_PHRASES = [
  '¡Más acertado que un catéter bien puesto!',
  '¡Más fino que una vía cogida a la primera!',
  '¡Correcto! Eso ha sido un 15 en la escala de Glasgow.',
  '¡Dentro! Más preciso que un pulsioxímetro recién estrenado.',
  '¡Toma ya! Más estable que un paciente en el colchón de vacío.',
  '¡Acierto! El DEA analiza... no se recomienda descarga, estás perfecto.',
  '¡Correcto! Ni el médico del SAMU lo clava así.',
  '¡Eso es! Constantes vitales de campeón.',
  '¡Bien! Triaje en verde: tú solito caminas hacia el aprobado.',
  '¡Perfecto! Más rápido que la ambulancia con la sirena puesta.',
  '¡Olé! Más bien colocado que un collarín cervical.',
  '¡Correcto! Saturando al 100% sin gafas nasales.'
];
const INCORRECT_TEMPLATES = [
  'Vía fallida, toca pinchar otra vez. Era la {L}.',
  'Uy, eso ha sido un Glasgow de 3. La correcta era la {L}.',
  'Esa respuesta ha entrado en parada. La buena era la {L}.',
  'Más perdido que una ambulancia sin GPS. Era la {L}.',
  'Error de triaje: esa iba directa a tarjeta negra. Era la {L}.',
  'Te has ido con la sirena puesta a la dirección equivocada. Era la {L}.',
  'Se te ha soltado el torniquete. La correcta era la {L}.',
  'Saturación bajando... la buena era la {L}.',
  'Esa respuesta necesita oxígeno a alto flujo. Era la {L}.',
  'Tranquilo, esto se reanima. La correcta era la {L}.'
];
function pickPhrase(correct, correctLetter){
  if(correct) return CORRECT_PHRASES[Math.floor(Math.random()*CORRECT_PHRASES.length)];
  const t = INCORRECT_TEMPLATES[Math.floor(Math.random()*INCORRECT_TEMPLATES.length)];
  return t.replace('{L}', correctLetter);
}
function resultMessage(pct){
  if(pct === 100) return 'Turno perfecto. Todos los pacientes atendidos y ni una incidencia.';
  if(pct >= 85) return 'Guardia de lujo. Estás para salir en la próxima dotación.';
  if(pct >= 70) return 'Muy buena intervención. Unos ajustes y quedas de diez.';
  if(pct >= 50) return 'Aviso resuelto. Repasa las falladas para llegar con más margen.';
  if(pct >= 30) return 'Paciente estable, pero hay que reforzar. Repasa y vuelve a intentarlo.';
  return 'Toca volver a la base a repasar. Cada test te deja más preparado.';
}

/* ---------------- MASCOTA: "Ambu", la ambulancia ---------------- */
function mascotSVG(state, size){
  size = size || 34;
  const navy = '#10233D';
  const sirenOn = state === 'happy';
  const sirenCol = state === 'sad' ? '#9AA6B6' : '#2F8CFF';
  const sirenCol2 = state === 'sad' ? '#9AA6B6' : '#E0312B';
  let eyes, mouth, extra = '';
  if(state === 'happy'){
    eyes = `<path d="M11 33.5Q14 29.5 17 33.5" fill="none" stroke="${navy}" stroke-width="2.2" stroke-linecap="round"/>
            <path d="M31 33.5Q34 29.5 37 33.5" fill="none" stroke="${navy}" stroke-width="2.2" stroke-linecap="round"/>`;
    mouth = `<path d="M19.5 35Q24 40.5 28.5 35Z" fill="${navy}"/><path d="M21.5 37.4Q24 39 26.5 37.4" fill="none" stroke="#E0312B" stroke-width="1.4" stroke-linecap="round"/>`;
    extra = `<circle cx="10" cy="37.5" r="1.8" fill="#FF8A8A" opacity=".55"/><circle cx="38" cy="37.5" r="1.8" fill="#FF8A8A" opacity=".55"/>`;
  } else if(state === 'sad'){
    eyes = `<circle cx="14" cy="33" r="3.4" fill="#fff" stroke="${navy}" stroke-width="1.4"/><circle cx="14" cy="34" r="1.5" fill="${navy}"/>
            <circle cx="34" cy="33" r="3.4" fill="#fff" stroke="${navy}" stroke-width="1.4"/><circle cx="34" cy="34" r="1.5" fill="${navy}"/>
            <path d="M10.5 28.8L17 30.4M37.5 28.8L31 30.4" stroke="${navy}" stroke-width="1.6" stroke-linecap="round"/>`;
    mouth = `<path d="M20.5 38.5Q24 35.5 27.5 38.5" fill="none" stroke="${navy}" stroke-width="2" stroke-linecap="round"/>`;
    extra = `<path d="M40.5 17Q42.5 20.5 40.5 22Q38.5 20.5 40.5 17Z" fill="#6FB6FF"/>`;
  } else {
    eyes = `<circle cx="14" cy="33" r="3.4" fill="#fff" stroke="${navy}" stroke-width="1.4"/><circle cx="14.4" cy="33" r="1.6" fill="${navy}"/>
            <circle cx="34" cy="33" r="3.4" fill="#fff" stroke="${navy}" stroke-width="1.4"/><circle cx="34.4" cy="33" r="1.6" fill="${navy}"/>`;
    mouth = `<path d="M21 37.2Q24 38.8 27 37.2" fill="none" stroke="${navy}" stroke-width="2" stroke-linecap="round"/>`;
  }
  // franja reflectante (cuadros verde/amarillo)
  let checks = '';
  for(let i=0;i<9;i++){
    checks += `<rect x="${6+i*4}" y="25" width="4" height="4" fill="${i%2? '#2FA35B':'#F5C518'}"/>`;
  }
  const rays = sirenOn ? `<g stroke="#2F8CFF" stroke-width="1.6" stroke-linecap="round" class="siren-a"><path d="M13 5L10 3"/><path d="M12 8.5H8.5"/></g>
                          <g stroke="#E0312B" stroke-width="1.6" stroke-linecap="round" class="siren-b"><path d="M35 5L38 3"/><path d="M36 8.5H39.5"/></g>` : '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">
    ${rays}
    <rect x="16" y="4.5" width="8" height="6" rx="2" fill="${sirenCol}" class="${sirenOn?'siren-a':''}"/>
    <rect x="24" y="4.5" width="8" height="6" rx="2" fill="${sirenCol2}" class="${sirenOn?'siren-b':''}"/>
    <rect x="9" y="41" width="7" height="5" rx="1.5" fill="${navy}"/>
    <rect x="32" y="41" width="7" height="5" rx="1.5" fill="${navy}"/>
    <rect x="5" y="10" width="38" height="33" rx="8" fill="#FFFFFF" stroke="${navy}" stroke-width="2"/>
    <rect x="9.5" y="13.5" width="29" height="10" rx="3" fill="#BFE0FF" stroke="${navy}" stroke-width="1.4"/>
    <path d="M13 16L17 16" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".9"/>
    ${checks}
    <circle cx="24" cy="27" r="4.2" fill="#fff" stroke="${navy}" stroke-width="1"/>
    <path d="M24 24.4V29.6M21.4 27H26.6" stroke="#E0312B" stroke-width="1.9" stroke-linecap="round"/>
    ${eyes}${mouth}${extra}
    ${xmasOn() ? (xmasPhase() === 'reyes' ? xmasCrownSVG() : xmasHatSVG()) : ''}
  </svg>`;
}
// Gorro navideño de la mascota (solo en Navidad)
function xmasHatSVG(){
  return `<g class="xmas-hat">
    <path d="M10 11.5C12 4 19 0.5 27 1.5C33 2.3 37.5 5 40.5 9.5L38 11.5Z" fill="#C62828"/>
    <path d="M27 1.5C33 2.3 37.5 5 40.5 9.5" fill="none" stroke="#8E1B1B" stroke-width=".8" opacity=".5"/>
    <rect x="7" y="9.5" width="34" height="5.2" rx="2.6" fill="#fff" stroke="#10233D" stroke-width="1"/>
    <circle cx="41.5" cy="10" r="3.1" fill="#fff" stroke="#10233D" stroke-width="1"/>
  </g>`;
}
// Corona dorada de la mascota el día de Reyes
function xmasCrownSVG(){
  return `<g class="xmas-crown">
    <path d="M11 13.5L9 3.5L16.5 8.5L24 1.5L31.5 8.5L39 3.5L37 13.5Z" fill="#F5C518" stroke="#10233D" stroke-width="1" stroke-linejoin="round"/>
    <circle cx="24" cy="9" r="1.7" fill="#E0312B"/><circle cx="16.5" cy="10.5" r="1.3" fill="#2F8CFF"/><circle cx="31.5" cy="10.5" r="1.3" fill="#2FA35B"/>
  </g>`;
}
function starOfLifeSVG(size){
  size = size || 26;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">
    <g fill="#1C5FB0">
      <rect x="9.6" y="1.5" width="4.8" height="21" rx="1"/>
      <rect x="9.6" y="1.5" width="4.8" height="21" rx="1" transform="rotate(60 12 12)"/>
      <rect x="9.6" y="1.5" width="4.8" height="21" rx="1" transform="rotate(120 12 12)"/>
    </g>
    <path d="M12 5V19.5" stroke="#fff" stroke-width="1.2" stroke-linecap="round"/>
    <path d="M13.6 7.2C10.6 8 10.6 10 12 10.8C13.6 11.7 13.6 13.6 12 14.4C10.6 15.1 10.8 16.6 12.6 17.2" fill="none" stroke="#fff" stroke-width="1.1" stroke-linecap="round"/>
  </svg>`;
}
function ecgSVG(){
  return `<svg class="hero-ecg" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden="true">
    <polyline fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round" points="0,35 60,35 72,35 80,28 88,35 100,35 108,42 116,5 126,56 134,35 150,35 162,30 176,35 230,35 242,35 250,28 258,35 270,35 278,42 286,5 296,56 304,35 320,35 332,30 346,35 400,35"/>
  </svg>`;
}

/* ---------------- ICONOS ---------------- */
const ICON_PATHS = {
  warning: '<path d="M12 3L2 21H22L12 3Z"/><path d="M12 9V14"/><circle cx="12" cy="17.3" r="0.6" fill="currentColor" stroke="none"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7V12L15.5 14"/>',
  check: '<path d="M4 12L9.5 17.5L20 6"/>',
  cross: '<path d="M5 5L19 19M19 5L5 19"/>',
  chevronLeft: '<path d="M15 5L8 12L15 19"/>',
  chevronRight: '<path d="M9 5L16 12L9 19"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4A6.5 6.5 0 0 0 20 14.5Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2V4M12 20V22M4 12H2M22 12H20M4.9 4.9L6.3 6.3M17.7 17.7L19.1 19.1M4.9 19.1L6.3 17.7M17.7 6.3L19.1 4.9"/>',
  award: '<circle cx="12" cy="8" r="5"/><path d="M8.5 12.5L7 21L12 18L17 21L15.5 12.5"/>',
  pulse: '<path d="M2 12H6L8.5 6L12.5 18L15 10L16.5 12H22"/>',
  heart: '<path d="M12 20.5C12 20.5 3 15 3 8.8C3 6 5.2 4 7.8 4C9.6 4 11.2 5 12 6.5C12.8 5 14.4 4 16.2 4C18.8 4 21 6 21 8.8C21 15 12 20.5 12 20.5Z"/>',
  truck: '<path d="M2 16V6.5C2 5.7 2.7 5 3.5 5H14V16"/><path d="M14 9H18L21.5 12.5V16H14"/><circle cx="6.5" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/><path d="M8 9.5H10M9 8.5V10.5" stroke-width="2"/>',
  chat: '<path d="M4 5H20V15H10L5 19V15H4Z"/><path d="M12 12.2C12 12.2 9 10.4 9 8.7C9 7.9 9.6 7.3 10.4 7.3C11 7.3 11.6 7.6 12 8.2C12.4 7.6 13 7.3 13.6 7.3C14.4 7.3 15 7.9 15 8.7C15 10.4 12 12.2 12 12.2Z"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5.5C9 4.7 9.7 4 10.5 4H13.5C14.3 4 15 4.7 15 5.5V7"/><path d="M3 12.5H21"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20H16M12 16V20"/><path d="M7 12L10 9L12.5 11L16.5 7.5"/>',
  book: '<path d="M4 5C4 4.4 4.4 4 5 4H11V20H5C4.4 20 4 19.6 4 19Z"/><path d="M20 5C20 4.4 19.6 4 19 4H13V20H19C19.6 20 20 19.6 20 19Z"/>',
  siren: '<path d="M6 18V12C6 8.7 8.7 6 12 6C15.3 6 18 8.7 18 12V18"/><path d="M4 18H20V21H4Z"/><path d="M12 2V3.5M4.2 5.2L5.3 6.3M19.8 5.2L18.7 6.3"/>',
  shield: '<path d="M12 3L20 6V12C20 16.5 16.5 20 12 21C7.5 20 4 16.5 4 12V6Z"/><path d="M12 8.5V15.5M8.5 12H15.5"/>',
  route: '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8 18H15.5C17.4 18 18.5 16.8 18.5 15.3C18.5 13.8 17.4 12.5 15.5 12.5H8.5C6.6 12.5 5.5 11.2 5.5 9.7C5.5 8.2 6.6 7 8.5 7H15.8"/>',
  medal: '<path d="M8 3L12 10L16 3"/><circle cx="12" cy="15" r="6"/><path d="M12 12.3V17.7M9.3 15H14.7"/>',
  download: '<path d="M12 3V15"/><path d="M7 10L12 15L17 10"/><path d="M4 17V20H20V17"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21C4 16.6 7.6 14 12 14C16.4 14 20 16.6 20 21"/>',
  flame: '<path d="M12 21C8 21 6 18 6 15C6 11 9 9 9 6C9 4 8 3 8 3C13 4 14 9 12 11C14 10 15 8 15 6C17 8 18 11 18 14C18 18 16 21 12 21Z"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  star: '<path d="M12 3L14.8 8.9L21 9.7L16.5 14.1L17.6 20.5L12 17.4L6.4 20.5L7.5 14.1L3 9.7L9.2 8.9Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'
};
function icon(name, size){
  size = size || 16;
  const d = ICON_PATHS[name] || '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px" aria-hidden="true">${d}</svg>`;
}
function confettiHtml(count){
  const colors = xmasOn() ? ['#C62828','#F5C518','#1E7A46','#FFFFFF','#E8B83A'] : ['#F5C518','#2FA35B','#2F8CFF','#E0312B','#FFFFFF'];
  let out = '<div class="confetti-wrap">';
  for(let i=0;i<count;i++){
    const left = Math.round(Math.random()*100);
    const delay = (Math.random()*0.35).toFixed(2);
    const dur = (0.9+Math.random()*0.8).toFixed(2);
    const color = colors[i % colors.length];
    const rot = Math.floor(Math.random()*360);
    out += `<span class="confetti-piece" style="left:${left}%; background:${color}; animation-delay:${delay}s; animation-duration:${dur}s; transform:rotate(${rot}deg);"></span>`;
  }
  return out + '</div>';
}

/* ---------------- TEMA (claro / oscuro / rosa) ---------------- */
// El botón va rotando: claro → oscuro → rosa → claro
const THEMES = ['light', 'dark', 'pink'];
const THEME_COLORS = { light:'#10233D', dark:'#10233D', pink:'#D9488F' };
const THEME_NEXT_LABEL = { light:'Modo oscuro', dark:'Modo rosa', pink:'Modo claro' };
function currentTheme(){
  const t = document.documentElement.getAttribute('data-theme');
  return t === 'dark' || t === 'pink' ? t : 'light';
}
function applyThemeIcon(){
  const t = currentTheme();
  const el = document.getElementById('themeIcon');
  if(el) el.innerHTML = icon(t === 'light' ? 'moon' : t === 'dark' ? 'heart' : 'sun', 18);
  const btn = document.getElementById('themeToggle');
  if(btn){ btn.title = THEME_NEXT_LABEL[t]; btn.setAttribute('aria-label', 'Cambiar a ' + THEME_NEXT_LABEL[t].toLowerCase()); }
  const meta = document.querySelector('meta[name="theme-color"]');
  if(meta) meta.setAttribute('content', THEME_COLORS[t]);
}
function setTheme(t){
  if(t === 'light') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  Store.setRaw(THEME_KEY, t);
  if(t === 'pink' && typeof loadPinkFont === 'function') loadPinkFont();
  applyThemeIcon();
}
function toggleTheme(){
  const t = currentTheme();
  const next = THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
  setTheme(next);
  if(next === 'pink' && typeof burstConfetti === 'function') burstConfetti(70);
}


/* ---------------- NAVIDAD (del 1 de diciembre al 6 de enero) ---------------- */
// Se activa sola en esas fechas; cada uno puede quitar los adornos desde la portada.
const XMAS_OFF_KEY = 'tes_xmas_off_v1';
const XMAS_TEXTS = {
  adviento:   { h:'Ya llega la <em>Navidad</em>', v:'«Preparad el camino del Señor»', r:'Mc 1,3' },
  nochebuena: { h:'¡Feliz <em>Nochebuena</em>!', v:'«Hoy os ha nacido un Salvador»', r:'Lc 2,11' },
  navidad:    { h:'¡Feliz <em>Navidad</em>!', v:'«Y el Verbo se hizo carne y habitó entre nosotros»', r:'Jn 1,14' },
  anonuevo:   { h:'¡Feliz <em>Año Nuevo</em>!', v:'«Gloria a Dios en el cielo y en la tierra paz a los hombres»', r:'Lc 2,14' },
  reyes:      { h:'¡Felices <em>Reyes</em>!', v:'«Hemos visto su estrella y venimos a adorarle»', r:'Mt 2,2' }
};
function xmasPhase(d){
  d = d || new Date();
  const m = d.getMonth(), day = d.getDate();
  if(m === 11) return day < 24 ? 'adviento' : day === 24 ? 'nochebuena' : 'navidad';
  if(m === 0 && day <= 6) return day >= 5 ? 'reyes' : 'anonuevo';
  return null;
}
function xmasOn(){
  try{ return !!xmasPhase() && Store.getRaw(XMAS_OFF_KEY) !== '1'; }catch(e){ return false; }
}
function applyXmas(){ document.documentElement.toggleAttribute('data-xmas', xmasOn()); }
function toggleXmas(){
  if(!xmasPhase()) return;
  Store.setRaw(XMAS_OFF_KEY, xmasOn() ? '1' : '0');
  applyXmas();
  renderHome();
}
// Belén en silueta: portal con la Sagrada Familia, la estrella y los Reyes Magos de camino
function belenSVG(stage){
  stage = stage || 0;
  // Los Reyes avanzan hacia el portal: llegan con 6 días de estudio
  const kp = Math.min(1, stage / XMAS_KINGS_DAYS), kx = Math.round(kp * 168);
  const king = (x, crown) => `<g transform="translate(${x} 0)">
      <path d="M-4.2 71L-2.4 58.5Q0 55.8 2.4 58.5L4.6 71Z"/>
      <circle cx="0" cy="55" r="2.6"/>
      <path d="M-2.4 53L-2.4 50.2L-1.2 51.6L0 49.6L1.2 51.6L2.4 50.2L2.4 53Z" fill="#E8B83A"/>
      ${crown ? `<rect x="3.2" y="61" width="3.2" height="2.6" rx=".6" fill="#E8B83A"/>` : `<path d="M3 59L7 63" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>`}
    </g>`;
  return `<svg class="belen" viewBox="0 0 400 84" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
    <defs>
      <radialGradient id="belenGlow" cx="50%" cy="60%" r="50%">
        <stop offset="0" stop-color="#FFD978" stop-opacity=".95"/>
        <stop offset=".45" stop-color="#FFB547" stop-opacity=".45"/>
        <stop offset="1" stop-color="#FFB547" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="starTail" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#FFE8A3" stop-opacity=".9"/>
        <stop offset="1" stop-color="#FFE8A3" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <path class="belen-hill" d="M0 60Q55 46 120 56T245 50T400 48V84H0Z"/>
    <ellipse cx="300" cy="60" rx="62" ry="30" fill="url(#belenGlow)"/>
    <path d="M296.6 13L299.5 33L302.4 13Z" fill="url(#starTail)"/>
    <g class="belen-star" transform="translate(299.5 9)">
      <path d="M0-8.5L1.6-1.6L8.5 0L1.6 1.6L0 8.5L-1.6 1.6L-8.5 0L-1.6-1.6Z" fill="#FFE08A"/>
      <path d="M0-4.5L.8-.8L4.5 0L.8.8L0 4.5L-.8.8L-4.5 0L-.8-.8Z" fill="#fff" transform="rotate(45)"/>
    </g>
    <g class="belen-ink">
      <path d="M0 74Q90 64 190 70T400 68V84H0Z"/>
      <!-- palmera -->
      <g transform="translate(-48 0)">
      <path d="M201 72Q199 58 205 44L207 44.6Q202 58 204 72Z"/>
      <path d="M206 44Q196 38 186 43Q196 40 205.5 45.5Z"/>
      <path d="M206 44Q215 36 226 40Q215 39 206.8 45.6Z"/>
      <path d="M206 44Q201 33 191 33Q201 36 205.3 45Z"/>
      <path d="M206 44Q213 32 222 31Q212 36 206.6 45.2Z"/>
      <path d="M206 44Q205 49 199 54Q204 48 206.3 44.4Z"/>
      </g>
      ${stage >= 1 ? `<!-- buey y mula, tumbados mirando al pesebre -->
      <ellipse cx="353" cy="68.8" rx="8.5" ry="3.8"/>
      <ellipse cx="343.6" cy="65.6" rx="3.4" ry="2.5"/>
      <path d="M342.4 63.6Q340.6 60.6 338.4 61.4M345 63.4Q346.6 60.4 349 61" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>
      <ellipse cx="372" cy="69.4" rx="7.5" ry="3.4"/>
      <path d="M367.5 68.5Q365 63.5 363.2 60.8" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
      <ellipse cx="362.2" cy="60.6" rx="3" ry="1.9" transform="rotate(-20 362.2 60.6)"/>
      <path d="M363.2 59.2L362.4 54.8M364.8 59.6L365.6 55.4" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>` : ''}
      ${stage >= 2 ? `<!-- pastor con su cayado, en el monte del fondo -->
      <g transform="translate(-28 -10) scale(1)" opacity=".8">
      <path d="M128 70L130 56Q133 52 136 56L138 70Z"/>
      <circle cx="133" cy="52.4" r="2.7"/>
      <path d="M140 70V49Q140 46 142.5 46.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
      </g>` : ''}
      ${stage >= 3 ? `<!-- ovejas -->
      <g transform="translate(-28 -10)" opacity=".8">
      <g transform="translate(112 1)"><ellipse cx="0" cy="68" rx="5" ry="3.2"/><circle cx="5" cy="66.5" r="1.8"/><path d="M-2.5 70.5V73M2.5 70.5V73" stroke="currentColor" stroke-width="1"/></g>
      <g transform="translate(150 0)"><ellipse cx="0" cy="68" rx="4.4" ry="2.9"/><circle cx="4.4" cy="66.7" r="1.6"/><path d="M-2 70.5V73M2 70.5V73" stroke="currentColor" stroke-width="1"/></g>
      <g transform="translate(161 2)"><ellipse cx="0" cy="68" rx="4" ry="2.6"/><circle cx="4" cy="66.8" r="1.5"/></g>
      </g>` : ''}
      <!-- portal -->
      <path d="M255 45.5L300 27L345 45.5L341.5 48.5L300 32.5L258.5 48.5Z"/>
      <rect x="262" y="46" width="4" height="26"/>
      <rect x="334" y="46" width="4" height="26"/>
      <!-- José con su vara -->
      <path d="M313 72L315.5 55Q318.8 50.5 322 55L324.5 72Z"/>
      <circle cx="318.7" cy="50.6" r="3.2"/>
      <path d="M327 44V72" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      <!-- María arrodillada -->
      <path d="M277 72Q276.5 62 281 57.5Q284.5 52.8 288.5 56Q291.5 60 293 66L291 72Z"/>
      <circle cx="285" cy="54" r="3"/>
      <!-- pesebre -->
      <path d="M293.5 64.5H306.5L304.6 69H295.4Z"/>
      <path d="M296 68.5L294 72M304 68.5L306 72" stroke="currentColor" stroke-width="1.2"/>
      <!-- Reyes Magos de camino -->
      <g transform="translate(${kx} ${-Math.round(kp*1)})">${king(38, true)}${king(56, false)}${king(74, true)}</g>
    </g>
    ${stage >= 4 ? `<!-- ángel -->
    <g class="belen-angel" fill="#FFE9A8" transform="translate(268 18)">
      <path d="M0 -2Q-9 -9 -12 -1Q-6 -2 -1 2Z" opacity=".85"/><path d="M0 -2Q9 -9 12 -1Q6 -2 1 2Z" opacity=".85"/>
      <path d="M-3 10L-1.4 0.5Q0 -1 1.4 0.5L3 10Z"/><circle cx="0" cy="-3.2" r="2.2"/>
      <circle cx="0" cy="-3.2" r="3.6" fill="none" stroke="#FFE9A8" stroke-width=".6"/>
    </g>` : ''}
    ${stage >= 5 ? `<!-- río -->
    <path d="M0 79Q40 75 80 78T170 77T240 80" fill="none" stroke="#7FB2E5" stroke-width="2" opacity=".55" stroke-linecap="round"/>` : ''}
    <ellipse cx="300" cy="63.2" rx="4.6" ry="1.9" fill="#FFE9A8"/>
    <circle cx="300" cy="61.5" r="3.6" fill="none" stroke="#FFE9A8" stroke-width=".7" opacity=".7"/>
  </svg>`;
}
function xmasHeroHtml(){
  const t = XMAS_TEXTS[xmasPhase()] || XMAS_TEXTS.navidad;
  return `<div class="hero xmas">
    <div class="xmas-sky" aria-hidden="true"></div>
    <div class="xmas-snow" aria-hidden="true"></div>
    <button type="button" class="xmas-off" data-action="toggleXmas" aria-label="Quitar los adornos de Navidad" title="Quitar adornos">${icon('cross',14)}</button>
    <div class="hero-top">
      <div class="hero-mascot mascot-idle">${mascotSVG('happy', 76)}</div>
      <div>
        <h2>${t.h}</h2>
      </div>
    </div>
    <p class="xmas-verse">${t.v} <span>${t.r}</span></p>
    <p>${QUESTIONS.length} preguntas de ${SUBJECTS.length} asignaturas. Entrena por temas o con simulacros de examen.</p>
    ${belenSVG(xmasStudyDays().length)}
  </div>`;
}


/* ---- Nieve en las preguntas: cae y se va acumulando en los bordes cuanto más tiempo pasas en la misma pregunta ---- */
let snowQ = null;          // { test, index, start }: pregunta en la que se está acumulando
let snowTick = null, snowRaf = null;
function snowCapSVG(seed, cls){
  // borde de nieve con bultos irregulares (aleatorio pero fijo para cada elemento)
  let r = seed * 9301 + 49297;
  const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  let d = 'M0 40 L0 ' + (22 + rnd()*10).toFixed(1);
  for(let x = 0; x < 200; ){
    const w = 14 + rnd()*22, top = 4 + rnd()*16;
    d += ` Q${(x + w/2).toFixed(1)} ${top.toFixed(1)} ${Math.min(200, x + w).toFixed(1)} ${(18 + rnd()*12).toFixed(1)}`;
    x += w;
  }
  d += ' L200 40Z';
  return `<svg class="snow-cap ${cls||''}" viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}
function xmasQuizSnow(){
  const quiz = document.querySelector('.quiz');
  if(!quiz || !xmasOn()){ stopQuizSnow(); return; }
  if(!snowQ || snowQ.test !== currentTest || snowQ.index !== currentIndex) snowQ = { test: currentTest, index: currentIndex, start: Date.now() };
  // copos acumulados en el borde de la tarjeta y de cada opción
  const card = quiz.querySelector('.q-card');
  if(card) card.insertAdjacentHTML('afterbegin', snowCapSVG(currentIndex + 7, 'big'));
  quiz.querySelectorAll('.option').forEach((o,i)=>o.insertAdjacentHTML('afterbegin', snowCapSVG(currentIndex*5 + i + 3, 'small')));
  updateQuizSnow();
  if(!snowTick) snowTick = setInterval(updateQuizSnow, 1000);
  startSnowfall();
}
function updateQuizSnow(){
  const quiz = document.querySelector('.quiz');
  if(!quiz || !snowQ){ stopQuizSnow(); return; }
  // empieza a cuajar a los 3 s y crece hasta el máximo a los 2 minutos
  const t = Math.max(0, (Date.now() - snowQ.start)/1000 - 3);
  quiz.style.setProperty('--snow', Math.min(1, Math.sqrt(t/120)).toFixed(3));
}
function startSnowfall(){
  if(prefersReducedMotion() || snowRaf) return;
  let cv = document.getElementById('snowfall');
  if(!cv){
    cv = document.createElement('canvas');
    cv.id = 'snowfall'; cv.setAttribute('aria-hidden', 'true');
    document.body.appendChild(cv);
  }
  const ctx = cv.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let W = 0, H = 0;
  const flakes = Array.from({length: 38}, ()=>({ x: Math.random(), y: Math.random(), r: 1 + Math.random()*2.2, v: .25 + Math.random()*.55, w: Math.random()*6.28 }));
  const flakeColor = currentTheme() === 'pink' ? 'rgba(255,228,242,.95)' : 'rgba(255,255,255,.9)';
  let last = performance.now();
  const frame = now => {
    if(!document.querySelector('.quiz') || !xmasOn()){ stopQuizSnow(); return; }
    const dt = Math.min(50, now - last); last = now;
    if(W !== innerWidth || H !== innerHeight){ W = innerWidth; H = innerHeight; cv.width = W*dpr; cv.height = H*dpr; }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle = flakeColor;
    ctx.shadowColor = 'rgba(60,90,130,.45)'; ctx.shadowBlur = 2;
    for(const f of flakes){
      f.y += f.v * dt / 1000 * 60 / H * 1.2;
      f.w += dt / 1000;
      if(f.y > 1.02){ f.y = -0.02; f.x = Math.random(); }
      const x = (f.x * W + Math.sin(f.w) * 12 + W) % W;
      ctx.beginPath(); ctx.arc(x, f.y*H, f.r, 0, 6.283); ctx.fill();
    }
    snowRaf = requestAnimationFrame(frame);
  };
  cv.style.display = 'block';
  snowRaf = requestAnimationFrame(frame);
}
// Sacude la tarjeta y tira la nieve; devuelve true si hay animación (y llama a done al terminar)
let snowShaking = false, snowShaken = false;
function shakeOffSnow(done){
  if(snowShaken){ snowShaken = false; return false; }
  if(snowShaking) return true;
  const quiz = document.querySelector('.quiz');
  const card = quiz && quiz.querySelector('.q-card');
  const amount = quiz ? parseFloat(quiz.style.getPropertyValue('--snow')) || 0 : 0;
  if(!xmasOn() || !card || amount < 0.05 || prefersReducedMotion()) return false;
  snowShaking = true;
  stopQuizSnow();
  quiz.classList.add('snow-shaking');
  card.classList.add('snow-shake');
  // copos sueltos que salen despedidos de los montones
  quiz.querySelectorAll('.snow-cap').forEach(cap=>{
    const r = cap.getBoundingClientRect();
    const n = cap.classList.contains('big') ? 14 : 6;
    for(let i=0;i<n;i++){
      const f = document.createElement('i');
      f.className = 'snow-bit';
      const size = 3 + Math.random()*5;
      f.style.cssText = `left:${r.left + Math.random()*r.width}px; top:${r.top + Math.random()*r.height}px; width:${size}px; height:${size}px;
        --dx:${(Math.random()*80-40).toFixed(0)}px; animation-delay:${(.25 + Math.random()*.3).toFixed(2)}s;`;
      document.body.appendChild(f);
      setTimeout(()=>f.remove(), 1700);
    }
  });
  setTimeout(()=>{ snowShaking = false; snowShaken = true; done(); }, 1250);
  return true;
}
function stopQuizSnow(){
  if(snowTick){ clearInterval(snowTick); snowTick = null; }
  if(snowRaf){ cancelAnimationFrame(snowRaf); snowRaf = null; }
  const cv = document.getElementById('snowfall');
  if(cv) cv.style.display = 'none';
}


/* ---- Temporada de Navidad: exámenes hasta el 18 de diciembre ---- */
const XMAS_STUDY_LAST = 18;   // último día de exámenes: el camino a Belén se cierra ese día
const XMAS_KINGS_DAYS = 6;   // días de estudio que necesitan los Reyes para llegar al portal
function xmasSeasonYear(){ const d = new Date(); return d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear(); }
function xmasDayKey(day){ return xmasSeasonYear() + '-12-' + String(day).padStart(2,'0'); }
// Días de diciembre (del 1 al 18) en los que se ha hecho al menos un test
function xmasStudyDays(){
  try{
    const days = loadStats().days || {};
    const out = [];
    for(let d = 1; d <= XMAS_STUDY_LAST; d++){ const k = days[xmasDayKey(d)]; if(k && k.t > 0) out.push(d); }
    return out;
  }catch(e){ return []; }
}
function xmasInStudyPeriod(){ const d = new Date(); return d.getMonth() === 11 && d.getDate() <= XMAS_STUDY_LAST; }
// Lo que aparece en el belén al llegar a cada número de días
const BELEN_STEPS = [[1,'el buey y la mula','Llegan al belén el buey y la mula.'],[2,'un pastor','Llega al belén un pastor.'],[3,'las ovejas','Llegan las ovejas del pastor.'],[4,'el ángel','Aparece el ángel sobre el portal.'],[5,'el río','Ya corre el río del belén.'],[6,'los Reyes llegan al portal','¡Los Reyes llegan al portal!']];
function belenNextStep(n){ return BELEN_STEPS.find(s=>s[0] > n) || null; }
function caminoBelenHtml(){
  if(!xmasOn()) return '';
  const studied = xmasStudyDays(), set = new Set(studied), n = studied.length;
  const now = new Date(), inPeriod = xmasInStudyPeriod(), today = inPeriod ? now.getDate() : 0;
  if(!inPeriod && !n) return '';
  const next = belenNextStep(n);
  const cells = Array.from({length: XMAS_STUDY_LAST}, (_,i)=>{
    const d = i + 1, done = set.has(d), isToday = d === today, past = inPeriod ? d < today : true;
    return `<div class="cb-cell ${done?'done':''} ${isToday?'today':''} ${!done && past?'missed':''}" title="${d} de diciembre">${done ? icon('star',13) : d}</div>`;
  }).join('');
  const msg = !inPeriod
    ? `Estudiaste ${n} de ${XMAS_STUDY_LAST} días antes de los exámenes${n >= XMAS_KINGS_DAYS ? ' y los Reyes llegaron al portal' : ''}.`
    : set.has(today)
      ? (next ? `Hoy ya está. Con ${next[0]} ${next[0] === 1 ? 'día' : 'días'}: ${next[1]}.` : '¡Belén completo! Los Reyes ya están en el portal.')
      : `Haz un test hoy para abrir la casilla del ${today}.${next ? ' Con ' + next[0] + (next[0] === 1 ? ' día: ' : ' días: ') + next[1] + '.' : ''}`;
  return `<div class="camino-belen">
    <div class="cb-head"><span class="ne-eyebrow">${icon('star',12)} Camino a Belén</span><b>${n}/${XMAS_STUDY_LAST} días</b></div>
    <p>Cada día que estudies hasta el último examen (18 de diciembre) aparece una figura nueva en el belén y los Reyes se acercan al portal: llegan con 6 días. Cuentan también los días que ya estudiaste desde el 1.</p>
    <div class="cb-grid">${cells}</div>
    <p class="cb-msg">${msg}</p>
  </div>`;
}

/* ---- Las 12 uvas: 12 preguntas, una por campanada, 7 segundos cada una ---- */
const UVAS_SECONDS = 7;
let uvasTimer = null;
function uvasCardHtml(){
  if(!xmasOn()) return '';
  return `<div class="uvas-card">
    <div class="uvas-icon" aria-hidden="true">${uvasSVG(30)}</div>
    <div class="srs-body"><span class="ne-eyebrow">Las 12 uvas</span><b>12 preguntas, ${UVAS_SECONDS} segundos por campanada</b></div>
    <button class="btn-mini" data-action="startUvas">Jugar</button>
  </div>`;
}
function uvasSVG(size){
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3.5Q13 1.5 15.5 2" fill="none" stroke="#5B7A2E" stroke-width="1.4" stroke-linecap="round"/>
    <path d="M12.5 3.5Q16 3 17 5.5Q14.5 6 12.5 3.5Z" fill="#6FA33A"/>
    ${[[9,7],[15,7],[12,7.5],[7.5,11.5],[12,12],[16.5,11.5],[9.8,16],[14.2,16],[12,20]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="3" fill="#8BC34A" stroke="#4E7A22" stroke-width=".8"/>`).join('')}
  </svg>`;
}
function startUvas(){
  const pool = shuffle(dedupe(QUESTIONS.slice()));
  const picked = pool.slice(0, 12).map(shuffleQuestionOptions);
  if(picked.length < 12) return;
  const t = makeTestShell('uvas', null, 'Las 12 uvas', picked);
  t.uvasDeadline = [];
  launch(t, false);
}
function uvasTick(){
  clearTimeout(uvasTimer); uvasTimer = null;
  if(!currentTest || currentTest.mode !== 'uvas' || !document.querySelector('.quiz.uvas')) return;
  const answered = currentTest.answers[currentIndex] !== null;
  if(!currentTest.uvasDeadline[currentIndex]) currentTest.uvasDeadline[currentIndex] = Date.now() + UVAS_SECONDS*1000;
  const left = answered ? 1100 : Math.max(0, currentTest.uvasDeadline[currentIndex] - Date.now());
  uvasTimer = setTimeout(()=>{
    if(!currentTest || currentTest.mode !== 'uvas' || !document.querySelector('.quiz.uvas')) return;
    if(currentIndex < currentTest.questions.length - 1){ currentIndex++; renderQuiz(); }
    else finishTest('auto');
  }, left);
}
function uvasBarHtml(){
  if(!currentTest.uvasDeadline[currentIndex]) currentTest.uvasDeadline[currentIndex] = Date.now() + UVAS_SECONDS*1000;
  const left = Math.max(0, currentTest.uvasDeadline[currentIndex] - Date.now());
  const answered = currentTest.answers[currentIndex] !== null;
  return `<div class="uvas-bar"><span>${icon('clock',13)} Campanada ${currentIndex+1} de 12</span>
    <div class="uvas-track"><div class="uvas-fill ${answered?'stop':''}" style="animation-duration:${UVAS_SECONDS}s; animation-delay:-${((UVAS_SECONDS*1000 - left)/1000).toFixed(2)}s"></div></div></div>`;
}

/* ---- El Gordo: cada día (hasta el 22) hay una pregunta premiada por asignatura ---- */
const GORDO_KEY = 'tes_gordo_v1';
function gordoActive(){ const d = new Date(); return xmasOn() && d.getMonth() === 11 && d.getDate() <= 22; }
function gordoIdFor(subjectId){
  const qs = questionsOf(subjectId).map(q=>q.id).sort();
  if(!qs.length) return null;
  const seed = dayKey(Date.now()) + '|' + subjectId;
  let h = 2166136261;
  for(let i=0;i<seed.length;i++){ h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return qs[h % qs.length];
}
function isGordo(q){ return gordoActive() && q && gordoIdFor(q.subject) === q.id; }
// Devuelve true solo la primera vez que se gana hoy en esa asignatura
function claimGordo(q){
  const won = safeGetJSON(GORDO_KEY, {}) || {};
  const k = dayKey(Date.now()) + '|' + q.subject;
  if(won[k]) return false;
  won[k] = q.id;
  safeSetJSON(GORDO_KEY, won);
  return true;
}
function gordoHtml(q){
  return `<div class="gordo-banner">${icon('award',18)} <span><b>¡Te ha tocado el Gordo!</b> Era la pregunta premiada de hoy en ${escapeHtml(getSubject(q.subject).short)}.</span></div>`;
}

/* ---- Regalo o carbón al terminar un test ---- */
const XMAS_GIFTS = ['una guardia tranquila', 'un fonendo nuevo', 'turrón del blando y del duro', 'un aprobado con nota', 'un compañero que no ronca en la base', 'una ambulancia con la calefacción que funciona', 'café caliente en la guardia de Nochebuena', 'un paciente agradecido'];
function xmasGiftHtml(pass){
  if(!xmasOn()) return '';
  return `<div class="xmas-gift" id="xmasGift">
    <button type="button" class="gift-box" data-action="openXmasGift" data-args='[${pass ? 1 : 0}]' aria-label="Abrir el regalo de los Reyes">
      ${giftSVG()}<span>Los Reyes te han dejado algo. Toca para abrirlo</span>
    </button>
  </div>`;
}
function giftSVG(){
  return `<svg width="46" height="46" viewBox="0 0 48 48" aria-hidden="true">
    <rect x="7" y="20" width="34" height="23" rx="3" fill="#C62828"/><rect x="5" y="14" width="38" height="8" rx="2.5" fill="#E0312B"/>
    <rect x="21" y="14" width="6" height="29" fill="#F5C518"/>
    <path d="M24 14C19 6 11 8 14 12.5C16 15 21 14 24 14ZM24 14C29 6 37 8 34 12.5C32 15 27 14 24 14Z" fill="#F5C518" stroke="#C9A20E" stroke-width="1"/>
  </svg>`;
}
function openXmasGift(pass){
  const box = document.getElementById('xmasGift');
  if(!box) return;
  if(pass){
    const g = XMAS_GIFTS[Math.floor(Math.random() * XMAS_GIFTS.length)];
    box.innerHTML = `<div class="gift-open ok">${giftSVG()}<div><b>¡Regalo!</b><span>Los Reyes te traen ${g}. Este test lo has bordado.</span></div></div>`;
    if(typeof burstConfetti === 'function') burstConfetti(90);
    vibrate([20,40,20]);
  } else {
    box.innerHTML = `<div class="gift-open coal"><svg width="44" height="44" viewBox="0 0 48 48" aria-hidden="true"><path d="M8 34L12 22L22 16L34 18L41 28L37 38L22 41Z" fill="#2B2B30" stroke="#111" stroke-width="1.2"/><path d="M15 25L21 21L28 22M26 32L33 29" stroke="#55555E" stroke-width="1.4" stroke-linecap="round"/></svg><div><b>Carbón… del dulce</b><span>Esta vez toca carbón, pero los Reyes confían en ti: repasa las falladas y el próximo es regalo.</span></div></div>`;
    vibrate(30);
  }
}


/* ---------------- PREGUNTAS RESPONDIDAS ----------------
   Lista de todas las preguntas que se han contestado alguna vez, con su estado:
   dominada (2 aciertos seguidos), acertada una vez o fallada la última vez. */
let answeredFilter = 'all';
function answeredStatusMap(){
  const map = {};
  loadMasteredIds().forEach(id=>{ map[id] = 'ok'; });
  Object.keys(safeGetJSON(STREAK_KEY, {}) || {}).forEach(id=>{ map[id] = 'half'; });
  loadFailedIds().forEach(id=>{ map[id] = 'no'; });
  return map;
}
function answeredOf(subjectId){
  const st = answeredStatusMap();
  const pool = subjectId ? questionsOf(subjectId) : QUESTIONS;
  return pool.filter(q=>st[q.id]).map(q=>({ q, st: st[q.id] }));
}
function answeredCardHtml(subjectId){
  const n = answeredOf(subjectId).length;
  const total = subjectId ? questionsOf(subjectId).length : QUESTIONS.length;
  return `<button type="button" class="answered-card" data-action="openAnswered" data-args='[${subjectId ? '"' + subjectId + '"' : 'null'}]' ${n ? '' : 'disabled'}>
    <span class="ac-icon">${icon('check',20)}</span>
    <span class="ac-body"><b>Preguntas respondidas</b><span>${n ? `${n} de ${total} · ver el listado con la respuesta correcta` : 'Aún no has respondido ninguna'}</span></span>
    ${n ? icon('chevronRight',18) : ''}
  </button>`;
}
function openAnswered(subjectId, filter){
  answeredFilter = filter || 'all';
  renderAnswered(subjectId || null);
  window.scrollTo(0,0);
}
function renderAnswered(subjectId){
  clearTimer();
  const s = subjectId ? getSubject(subjectId) : null;
  document.getElementById('topbarSub').textContent = 'Preguntas respondidas' + (s ? ' · ' + s.short : '');
  const all = answeredOf(subjectId);
  const count = k => all.filter(x=>x.st === k).length;
  const order = { no:0, half:1, ok:2 };
  const list = all.filter(x=>answeredFilter === 'all' || x.st === answeredFilter)
    .sort((a,b)=>(order[a.st] - order[b.st]) || (a.q.subject < b.q.subject ? -1 : a.q.subject > b.q.subject ? 1 : 0) || String(a.q.exam).localeCompare(String(b.q.exam), 'es', {numeric:true}));
  const LBL = { no:'Fallada', half:'Acertada 1 vez', ok:'Dominada' };
  const chip = (k, label, n) => `<button type="button" class="af-chip ${answeredFilter === k ? 'on' : ''}" data-action="openAnswered" data-args='[${subjectId ? '"' + subjectId + '"' : 'null'}, "${k}"]'>${label} <b>${n}</b></button>`;
  document.getElementById('screen').innerHTML = `
    <div class="answered-screen">
      <button class="back-link" data-action="${subjectId ? 'openSubject' : 'renderHome'}" ${subjectId ? `data-args='["${subjectId}"]'` : ''}>${icon('chevronLeft',16)} ${s ? escapeHtml(s.short) : 'Inicio'}</button>
      <h2 class="answered-title">Preguntas respondidas</h2>
      <p class="sim-hint">${all.length} ${all.length === 1 ? 'pregunta' : 'preguntas'}${s ? ' de ' + escapeHtml(s.name) : ' de todas las asignaturas'}. Se muestra cómo te fue la última vez.</p>
      <div class="af-chips">
        ${chip('all', 'Todas', all.length)}${chip('no', 'Falladas', count('no'))}${chip('half', 'Acertadas 1 vez', count('half'))}${chip('ok', 'Dominadas', count('ok'))}
      </div>
      ${list.length ? list.map(({q, st})=>{
        const sj = getSubject(q.subject);
        return `<div class="review-item" style="--sc:${sj.color}">
          <div class="review-tag"><span>${s ? '' : escapeHtml(sj.short) + ' · '}${escapeHtml(q.exam)} <i class="ans-st ${st}">${LBL[st]}</i></span>${favBtnHtml(q.id)}</div>
          <div class="rq">${escapeHtml(q.text)}</div>
          <div class="ra correct-ans">Correcta: ${escapeHtml(q.options[q.correct])}</div>
          ${q.e ? `<div class="explain">${icon('book',14)} <span>${escapeHtml(q.e)}</span></div>` : ''}
        </div>`;
      }).join('') : '<p class="empty-hint">No hay preguntas en este apartado.</p>'}
    </div>`;
}

/* ---------------- UTIL ---------------- */
// Todo el guardado pasa por Store (store.js), así la sincronización en la nube solo toca ese módulo.
function safeGetJSON(key, fallback){ return Store.get(key, fallback); }
function safeSetJSON(key, value){ return Store.set(key, value); }
function safeRemove(key){ Store.remove(key); }
function shuffle(arr){
  const a = arr.slice();
  for(let i=a.length-1;i>0;i--){
    const j = Math.floor(Math.random()*(i+1));
    [a[i],a[j]]=[a[j],a[i]];
  }
  return a;
}
const QUESTION_BY_ID = new Map();
function rebuildIdIndex(){ QUESTION_BY_ID.clear(); QUESTIONS.forEach(q=>QUESTION_BY_ID.set(q.id, q)); }
rebuildIdIndex();
// Se llama cuando llega un banco de preguntas nuevo desde la nube
function onBankUpdated(){
  rebuildSubjectIndex();
  rebuildIdIndex();
  searchIndex = null;
  const onHome = document.querySelector('.home-tabs') && !document.getElementById('accountScreen') && !document.getElementById('welcomeScreen');
  if(onHome){ if(currentSubjectId) renderSubject(currentSubjectId); else renderHome(); }
}
function findQuestionById(id){ return QUESTION_BY_ID.get(id); }

/* ---------------- HISTORIAL ---------------- */
function loadHistory(){ return safeGetJSON(HISTORY_KEY, []); }
function saveHistoryEntry(entry){
  const h = loadHistory();
  h.unshift(entry);
  safeSetJSON(HISTORY_KEY, h.slice(0,80));
}

/* ---------------- BANCO DE FALLADAS (persistente) ---------------- */
function loadFailedIds(){
  // Se descartan ids que ya no existen en el banco
  return safeGetJSON(FAILED_KEY, []).filter(id=>findQuestionById(id));
}
function saveFailedIds(ids){ safeSetJSON(FAILED_KEY, ids); }
function failedIdsOf(subjectId){
  const ids = loadFailedIds();
  if(!subjectId) return ids;
  return ids.filter(id=>{ const q = findQuestionById(id); return q && q.subject === subjectId; });
}
function updateFailedBank(){
  // Se parte de lo guardado sin filtrar: si el banco aún no ha cargado alguna pregunta, no se pierde su id
  const failed = new Set(safeGetJSON(FAILED_KEY, []));
  currentTest.questions.forEach((q,i)=>{
    const a = currentTest.answers[i];
    if(a === null) return;                 // sin responder: ni se guarda como fallada ni se borra
    if(a === q.correct) failed.delete(q.id);
    else failed.add(q.id);
  });
  saveFailedIds(Array.from(failed));
}

/* ---------------- REPASO ESPACIADO ----------------
   Cada fallada vuelve a salir al día siguiente; si se acierta ese día, a los 3 días; luego a los 7.
   Acertada en el tercer repaso, sale del plan. Fallarla en cualquier momento la devuelve al principio. */
function dayStartTs(offsetDays){ const d = todayStart(); d.setDate(d.getDate() + (offsetDays || 0)); return d.getTime(); }
function loadSrs(){
  let srs = safeGetJSON(SRS_KEY, null);
  if(!srs){
    // Primera vez: las falladas que ya tenía cada uno entran en el plan para hoy
    srs = {};
    safeGetJSON(FAILED_KEY, []).forEach(id=>{ srs[id] = { s: 0, d: dayStartTs(0) }; });
    safeSetJSON(SRS_KEY, srs);
  }
  return srs;
}
function updateSrs(){
  const srs = Object.assign({}, loadSrs());
  const now = Date.now();
  currentTest.questions.forEach((q,i)=>{
    const a = currentTest.answers[i];
    if(a === null) return;
    if(a !== q.correct){ srs[q.id] = { s: 0, d: dayStartTs(SRS_DAYS[0]) }; return; }
    const it = srs[q.id];
    if(!it || it.d > now) return;               // acertada antes de que le toque: no cambia
    const next = (it.s || 0) + 1;
    if(next >= SRS_DAYS.length) delete srs[q.id];
    else srs[q.id] = { s: next, d: dayStartTs(SRS_DAYS[next]) };
  });
  safeSetJSON(SRS_KEY, srs);
}
function srsDueIds(){
  const srs = loadSrs(), now = Date.now();
  return Object.keys(srs).filter(id=>srs[id].d <= now && findQuestionById(id));
}
function startSrsTest(){
  const ids = srsDueIds();
  if(!ids.length){ renderHome(); return; }
  startReviewTest(shuffle(ids).slice(0, 20), 'srs', null);
}
function srsCardHtml(){
  const n = srsDueIds().length;
  if(!n) return '';
  return `<div class="srs-card">
    <div class="srs-icon">${icon('clock',22)}</div>
    <div class="srs-body"><span class="ne-eyebrow">Repaso de hoy</span><b>${n} ${n === 1 ? 'pregunta' : 'preguntas'} que fallaste</b></div>
    <button class="btn-mini" data-action="startSrsTest">Repasar</button>
  </div>`;
}

/* ---------------- FAVORITAS ---------------- */
function loadFavIds(){ return safeGetJSON(FAV_KEY, []).filter(id=>findQuestionById(id)); }
function favIdsOf(subjectId){ return loadFavIds().filter(id=>!subjectId || findQuestionById(id).subject === subjectId); }
function favBtnHtml(id){
  const on = safeGetJSON(FAV_KEY, []).includes(id);
  return `<button type="button" class="fav-btn ${on?'on':''}" data-action="toggleFav" data-args="${argsAttr([id])}" data-fav="${escapeHtml(id)}" aria-pressed="${on}" aria-label="${on?'Quitar de favoritas':'Guardar en favoritas'}" title="Favorita">${icon('star',19)}</button>`;
}
function toggleFav(id){
  const favs = new Set(safeGetJSON(FAV_KEY, []));
  const on = !favs.has(id);
  if(on) favs.add(id); else favs.delete(id);
  safeSetJSON(FAV_KEY, Array.from(favs));
  document.querySelectorAll('.fav-btn').forEach(b=>{
    if(b.dataset.fav !== id) return;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'Quitar de favoritas' : 'Guardar en favoritas');
  });
  toast(on ? 'Guardada en favoritas' : 'Quitada de favoritas');
}
function startFavTest(subjectId){
  const ids = favIdsOf(subjectId);
  if(ids.length) startReviewTest(ids, 'fav', subjectId);
}

/* ---------------- AVISAR DE UN ERROR EN UNA PREGUNTA ---------------- */
async function reportQuestion(id){
  const note = prompt('¿Qué está mal en esta pregunta? (la respuesta, una errata, está repetida...)');
  if(note === null) return;
  try{ await Cloud.report(id, note.trim()); toast('¡Gracias! Aviso enviado.'); }
  catch(e){ toast('No se pudo enviar el aviso. Prueba más tarde.'); }
}
function reportBtnHtml(id){
  return `<button type="button" class="report-btn" data-action="reportQuestion" data-args="${argsAttr([id])}">${icon('warning',12)} Avisar de un error</button>`;
}

/* ---------------- DOMINIO TOTAL DEL BANCO ---------------- */
function loadMasteredIds(){ return safeGetJSON(MASTERY_KEY, []); }
// Una pregunta queda dominada al acertarla dos veces seguidas, y deja de estarlo si se falla.
function updateMasteredIds(){
  const mastered = new Set(loadMasteredIds());
  const half = Object.assign({}, safeGetJSON(STREAK_KEY, {}));
  currentTest.questions.forEach((q,i)=>{
    const a = currentTest.answers[i];
    if(a === null) return;
    if(a !== q.correct){ mastered.delete(q.id); delete half[q.id]; }
    else if(!mastered.has(q.id)){
      if(half[q.id]){ mastered.add(q.id); delete half[q.id]; }
      else half[q.id] = 1;
    }
  });
  safeSetJSON(MASTERY_KEY, Array.from(mastered));
  safeSetJSON(STREAK_KEY, half);
}
function isFullMastery(){
  const m = new Set(loadMasteredIds());
  return QUESTIONS.every(q=>m.has(q.id));
}

/* ---------------- MODO DEPURACIÓN ---------------- */
// Acceso oculto para probar pantallas especiales sin tocar datos guardados.
const DEBUG_PASSWORD_SHA256 = 'ebafc7f8530e495245bdfba503810ccef462ce7630766e7e1b9ec8dec07f160d';
async function sha256Hex(str){
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function openDebugMode(){
  const pass = prompt('Contraseña de depuración:');
  if(pass === null) return;
  let ok = false;
  try{ ok = (await sha256Hex(pass)) === DEBUG_PASSWORD_SHA256; }catch(e){}
  if(!ok){ alert('Contraseña incorrecta.'); return; }
  showDebugPanel();
}
function showDebugPanel(){
  clearTimer();
  document.getElementById('topbarSub').textContent = 'Modo depuración';
  document.getElementById('screen').innerHTML = `
    <div class="home">
      <div class="section-label">Modo depuración</div>
      <p class="empty-hint">Estas acciones solo simulan pantallas, sin tocar tu historial, logros ni progreso reales.</p>
      <button class="btn-primary" data-action="debugShowLegendary" style="margin-bottom:10px;">Simular logro legendario</button>
      <button class="btn-secondary" data-action="debugShowPass" style="margin-bottom:10px; width:100%;">Simular aprobado + récord</button>
      <button class="btn-secondary" data-action="debugShowFail" style="margin-bottom:10px; width:100%;">Simular suspenso</button>
      <button class="btn-secondary" data-action="renderHome" style="width:100%;">Salir del modo depuración</button>
    </div>
  `;
}
function debugShowLegendary(){
  currentTest = makeTestShell('review', null, null, []);
  renderResults(180, 180, false, false, [GRAND_MASTER_ACHIEVEMENT]);
}
function debugShowPass(){
  currentTest = makeTestShell('review', null, null, []);
  renderResults(30, 36, false, true, []);
}
function debugShowFail(){
  currentTest = makeTestShell('review', null, null, []);
  renderResults(11, 36, false, false, []);
}

/* ---------------- RÉCORD PERSONAL ---------------- */
// Solo cuentan simulacros y tests de al menos 10 preguntas (un repaso de 1 pregunta no es un récord)
function countsForRecord(h){ return h.mode === 'subject' || (h.total || 0) >= RECORD_MIN; }
function getBestPercent(history){
  const valid = history.filter(h=>countsForRecord(h) && h.total);
  if(!valid.length) return null;
  return Math.max(...valid.map(h=>Math.round(h.score/h.total*100)));
}

/* ---------------- LOGROS ---------------- */
const REGULAR_ACHIEVEMENTS = [
  {id:'primera_salida', icon:'siren', title:'Primera salida', desc:'Completa tu primer test.',
    check:h=>h.length>=1},
  {id:'aviso_resuelto', icon:'check', title:'Aviso resuelto', desc:'Aprueba un test por primera vez.',
    check:h=>h.some(e=>e.score>=passScoreFor(e.total||TEST_SIZE))},
  {id:'guardia_completa', icon:'clock', title:'Guardia completa', desc:'Completa 10 tests.',
    check:h=>h.length>=10},
  {id:'constantes_perfectas', icon:'heart', title:'Constantes perfectas', desc:'Saca un 100% en un test de al menos 12 preguntas.',
    check:h=>h.some(e=>(e.total||0)>=12 && e.score===e.total)},
  {id:'polivalente', icon:'route', title:'Polivalente', desc:'Haz un test de cada una de las asignaturas.',
    check:h=>{ const s=new Set(h.filter(e=>e.subject && (e.mode==='subject'||e.mode==='exam')).map(e=>e.subject)); return SUBJECTS.filter(x=>questionsOf(x.id).length).every(x=>s.has(x.id)); }},
  {id:'ritmo_sinusal', icon:'pulse', title:'Ritmo sinusal', desc:'Encadena 10 aciertos seguidos en un test.',
    check:h=>h.some(e=>(e.maxCombo||0)>=10)},
  {id:'simulacro_superado', icon:'siren', title:'Simulacro superado', desc:'Aprueba un simulacro de examen.',
    check:h=>h.some(e=>e.mode==='subject' && e.score>=passScoreFor(e.total||TEST_SIZE))},
  {id:'racha_3', icon:'flame', title:'Tres guardias seguidas', desc:'Estudia 3 días seguidos.',
    check:(h,st)=>Math.max(st.bestStreak, streakInfo(st.days).best)>=3},
  {id:'racha_7', icon:'flame', title:'Semana de guardia', desc:'Estudia 7 días seguidos.',
    check:(h,st)=>Math.max(st.bestStreak, streakInfo(st.days).best)>=7},
  {id:'racha_30', icon:'flame', title:'Un mes sin bajas', desc:'Estudia 30 días seguidos.',
    check:(h,st)=>Math.max(st.bestStreak, streakInfo(st.days).best)>=30},
  {id:'doble_turno', icon:'clock', title:'Doble turno', desc:'Haz 5 tests en un mismo día.',
    check:(h,st)=>Object.keys(st.days).some(k=>(st.days[k].t||0)>=5)},
  {id:'turno_noche', icon:'moon', title:'Turno de noche', desc:'Termina un test entre las 0:00 y las 6:00.',
    check:h=>h.some(e=>{ const hr = new Date(e.date).getHours(); return hr < 6; })},
  {id:'mil_aciertos', icon:'award', title:'Mil pacientes atendidos', desc:'Llega a 1.000 aciertos en total.',
    check:(h,st)=>Object.keys(st.days).reduce((n,k)=>n+(st.days[k].c||0),0)>=1000},
  {id:'especialista', icon:'shield', title:'Especialista', desc:'Domina el 100% de las preguntas de una asignatura.',
    check:()=>SUBJECTS.some(x=>questionsOf(x.id).length && subjectMastery(x.id)===100)},
  {id:'jefe_dotacion', icon:'truck', title:'Jefe de dotación', desc:'Alcanza el rango de Jefe de dotación.',
    check:(h,st)=>rankFor(st.xp).idx>=4},
  {id:'duelista', icon:'award', title:'Duelista', desc:'Gana un duelo contra un compañero.', social:true,
    check:(h,st)=>st.duelsWon.length>=1},
];
const GRAND_MASTER_ACHIEVEMENT = {
  id:'leyenda_112', icon:'medal', title:'Leyenda del 112',
  get desc(){ return `Consigue todos los demás logros (menos el de duelos) y domina las ${QUESTIONS.length} preguntas del banco.`; },
  legendary:true,
  check:(h,st) => REGULAR_ACHIEVEMENTS.filter(a=>!a.social).every(a=>a.check(h,st) || st.badges.includes(a.id)) && isFullMastery()
};
const ACHIEVEMENTS = [...REGULAR_ACHIEVEMENTS, GRAND_MASTER_ACHIEVEMENT];
function getAchievements(history){
  const st = loadStats();
  return ACHIEVEMENTS.map(a=>{ let earned = st.badges.includes(a.id); if(!earned){ try{ earned = !!a.check(history, st); }catch(e){} } return {...a, earned}; });
}
function computeMaxCombo(test){
  let maxCombo=0, run=0;
  test.questions.forEach((q,i)=>{
    if(test.answers[i]===q.correct){ run++; if(run>maxCombo) maxCombo=run; }
    else{ run=0; }
  });
  return maxCombo;
}
function currentCombo(){
  if(!currentTest) return 0;
  let idx = currentTest.answers.length-1;
  while(idx>=0 && currentTest.answers[idx]===null) idx--;
  let combo=0;
  while(idx>=0 && currentTest.answers[idx]!==null && currentTest.answers[idx]===currentTest.questions[idx].correct){
    combo++; idx--;
  }
  return combo;
}

/* ---------------- PROGRESO (continuar test) ---------------- */
let saveProgressTimer = null;
function writeProgressNow(){
  if(saveProgressTimer){ clearTimeout(saveProgressTimer); saveProgressTimer = null; }
  if(currentTest) safeSetJSON(PROGRESS_KEY, {currentTest, currentIndex, savedAt:Date.now()});
}
function saveProgress(){
  if(saveProgressTimer) clearTimeout(saveProgressTimer);
  saveProgressTimer = setTimeout(writeProgressNow, 400);
}
function loadProgress(){ return safeGetJSON(PROGRESS_KEY, null); }
function clearProgress(){
  if(saveProgressTimer){ clearTimeout(saveProgressTimer); saveProgressTimer = null; }
  safeRemove(PROGRESS_KEY);
}
window.addEventListener('pagehide', ()=>{ if(saveProgressTimer) writeProgressNow(); });
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'hidden' && saveProgressTimer) writeProgressNow(); });

/* ---------------- BARAJADO ---------------- */
// Opciones que hacen referencia a otras por letra/posición: no se barajan.
const NO_SHUFFLE_PATTERNS = [
  /\b[a-dA-D]\s+y\s+[a-dA-D]\b/,
  /\brespuestas?\s+[a-dA-D]\b/i,
  /anteriores/i,
  /todas\s+(las\s+)?(respuestas\s+)?son\s+correctas/i,
  /ninguna\s+(de\s+las\s+)?(es|son)\s+correcta/i,
  /solo\s+la\s+[a-dA-D]\b/i,
  /\bambas\b/i,
];
function needsFixedOrder(q){ return q.options.length <= 2 || q.options.some(opt => NO_SHUFFLE_PATTERNS.some(p=>p.test(opt))); }
function shuffleQuestionOptions(q){
  const base = { id:q.id, subject:q.subject, exam:q.exam, text:q.text, unverified:!!q.u };
  if(q.e) base.e = q.e;
  if(needsFixedOrder(q)) return { ...base, options:q.options.slice(), correct:q.correct };
  const shuffled = shuffle(q.options.map((_,i)=>i));
  return { ...base, options:shuffled.map(i=>q.options[i]), correct:shuffled.indexOf(q.correct) };
}
function modeLabel(test){
  const s = test.subject ? getSubject(test.subject) : null;
  if(test.mode === 'subject') return s.short + ' · Simulacro';
  if(test.mode === 'exam') return s.short + ' · ' + test.label;
  if(test.mode === 'review') return 'Repaso de falladas';
  if(test.mode === 'srs') return 'Repaso del día';
  if(test.mode === 'failed') return 'Falladas guardadas' + (s ? ' · ' + s.short : '');
  if(test.mode === 'unverified') return 'Preguntas no verificadas';
  if(test.mode === 'fav') return 'Favoritas' + (s ? ' · ' + s.short : '');
  if(test.mode === 'duel') return 'Duelo' + (s ? ' · ' + s.short : '');
  if(test.mode === 'uvas') return 'Las 12 uvas';
  return 'Test';
}
function historyTag(h){
  const s = h.subject ? getSubject(h.subject) : null;
  if(h.mode === 'subject') return 'Simulacro · ' + s.short;
  if(h.mode === 'exam') return s.short + ' · ' + h.label;
  if(h.mode === 'srs') return 'Repaso del día';
  if(h.mode === 'review' || h.mode === 'failed') return 'Repaso' + (s ? ' · ' + s.short : '');
  if(h.mode === 'unverified') return 'Revisión';
  if(h.mode === 'fav') return 'Favoritas' + (s ? ' · ' + s.short : '');
  if(h.mode === 'uvas') return 'Las 12 uvas';
  if(h.mode === 'duel') return 'Duelo' + (s ? ' · ' + s.short : '');
  return 'Test';
}

/* ---------------- CONSTRUCCIÓN DE TESTS ---------------- */
function makeTestShell(mode, subject, label, questions){
  return { mode, subject, label, questions, answers:new Array(questions.length).fill(null), phrases:new Array(questions.length).fill(null), timed:false, endTime:null };
}
/* ---------------- SELECCIÓN ALEATORIA SIN REPETICIONES ---------------- */
function normText(t){ return String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,' ').trim(); }
// Elimina duplicados: mismo id, o mismo enunciado con la misma respuesta correcta
// (por si una pregunta se repite en dos tests distintos de la plataforma).
function dedupe(pool){
  const seenIds = new Set(), seenKeys = new Set(), out = [];
  pool.forEach(q=>{
    const key = normText(q.text) + '|' + normText(q.options[q.correct]);
    if(seenIds.has(q.id) || seenKeys.has(key)) return;
    seenIds.add(q.id); seenKeys.add(key); out.push(q);
  });
  return out;
}
function loadSeen(){ const v = safeGetJSON(SEEN_KEY, null); return (v && v.last) ? v : {n:0, last:{}}; }
function loadRecent(){ return safeGetJSON(RECENT_KEY, {}); }
// Reparte "size" preguntas sin repetir ninguna dentro del test y evitando las
// que salieron en los tests aleatorios anteriores del mismo ámbito:
//   1º preguntas que no salieron en los 2 últimos tests,
//   2º las del penúltimo test, 3º (solo si no queda otra) las del último.
// Dentro de cada nivel se prioriza lo que lleva más tiempo sin salir y se
// reparte por turnos entre temas/asignaturas para que todos estén representados.
function pickFresh(pool, keyFn, size, scope){
  pool = dedupe(pool);
  const seen = loadSeen();
  const recent = loadRecent()[scope] || [];
  const last = new Set(recent[0] || []), prev = new Set(recent[1] || []);
  const tierOf = q => last.has(q.id) ? 2 : (prev.has(q.id) ? 1 : 0);
  const age = q => (q.id in seen.last) ? seen.last[q.id] : -1;
  const picked = [], used = new Set();
  for(let tier=0; tier<=2 && picked.length<size; tier++){
    const groups = {};
    pool.filter(q=>tierOf(q)===tier).forEach(q=>{ const k = keyFn(q); (groups[k] = groups[k] || []).push(q); });
    // orden: lo más antiguo primero; empates al azar
    const lists = shuffle(Object.keys(groups)).map(k=>shuffle(groups[k]).sort((x,y)=>age(x)-age(y)));
    let added = true;
    while(picked.length < size && added){
      added = false;
      for(const l of lists){
        if(picked.length >= size) break;
        const q = l.shift();
        if(q && !used.has(q.id)){ picked.push(q); used.add(q.id); added = true; }
      }
    }
  }
  return shuffle(picked);
}
// Guarda qué preguntas han salido, para que el siguiente test las evite.
function rememberTest(questions, scope){
  const seen = loadSeen();
  seen.n++;
  questions.forEach(q=>{ seen.last[q.id] = seen.n; });
  safeSetJSON(SEEN_KEY, seen);
  const recent = loadRecent();
  recent[scope] = [questions.map(q=>q.id), (recent[scope] && recent[scope][0]) || []];
  safeSetJSON(RECENT_KEY, recent);
}
function buildSubjectTest(subjectId, size){
  const scope = 'subject:' + subjectId;
  const picked = pickFresh(questionsOf(subjectId), q=>q.exam, size || TEST_SIZE, scope);
  rememberTest(picked, scope);
  return makeTestShell('subject', subjectId, null, picked.map(shuffleQuestionOptions));
}
const ALL_LABEL = 'Todas las preguntas';
function buildExamTest(subjectId, tema){
  const pool = tema === ALL_LABEL ? questionsOf(subjectId) : questionsOf(subjectId).filter(q=>q.exam === tema);
  const picked = shuffle(dedupe(pool));
  return makeTestShell('exam', subjectId, tema, picked.map(shuffleQuestionOptions));
}
function buildReviewTest(ids, mode, subjectId){
  const picked = shuffle(dedupe(ids.map(findQuestionById).filter(Boolean)));
  return makeTestShell(mode || 'review', subjectId || null, null, picked.map(shuffleQuestionOptions));
}

function applyTestPrefs(){
  if(testPrefs.timed){
    currentTest.timed = true;
    currentTest.endTime = Date.now() + TIMED_SECONDS*1000;
  }
  // Modo examen real: no se corrige nada hasta el final y se puede cambiar la respuesta
  if(testPrefs.blind) currentTest.blind = true;
}
function launch(test, allowTimed){
  if(!test.questions.length) return;
  currentTest = test;
  lastQuizIndex = -1;
  if(allowTimed) applyTestPrefs();
  currentIndex = 0;
  saveProgress();
  startTimerIfNeeded();
  window.scrollTo(0,0);
  renderQuiz();
}
function startSubjectTest(subjectId){ launch(buildSubjectTest(subjectId, simSizeFor(questionsOf(subjectId).length)), true); }
function startExamTest(subjectId, temaIdx){
  const tema = temasOf(subjectId)[temaIdx];
  if(tema === undefined) return;
  launch(buildExamTest(subjectId, tema), true);
}
function startAllTest(subjectId){ launch(buildExamTest(subjectId, ALL_LABEL), true); }
function startExamTestByName(subjectId, tema){ launch(buildExamTest(subjectId, tema), true); }
function startReviewTest(ids, mode, subjectId){
  if(!ids || !ids.length) return;
  launch(buildReviewTest(ids, mode, subjectId), false);
}
function reviewFailed(){ startReviewTest(lastWrongIds, 'review', currentTest && currentTest.subject); }
function startUnverifiedTest(subjectId){
  startReviewTest(QUESTIONS.filter(q=>q.u && (!subjectId || q.subject===subjectId)).map(q=>q.id), 'unverified', subjectId);
}
function startFailedTest(subjectId){
  const ids = failedIdsOf(subjectId);
  if(!ids.length) return;
  startReviewTest(shuffle(ids).slice(0, TEST_SIZE), 'failed', subjectId);
}
function repeatTest(){
  const t = currentTest;
  if(t.mode === 'exam') startExamTestByName(t.subject, t.label);
  else if(t.mode === 'subject') startSubjectTest(t.subject);
  else if(t.mode === 'review') startReviewTest(t.questions.map(q=>q.id), 'review', t.subject);
  else if(t.mode === 'unverified') startUnverifiedTest(t.subject);
  else if(t.mode === 'failed') startFailedTest(t.subject);
  else if(t.mode === 'srs') startSrsTest();
  else if(t.mode === 'fav') startFavTest(t.subject);
  else if(t.mode === 'uvas') startUvas();
  else if(t.mode === 'duel') openDuels();
  else renderHome();
}
function continueTest(){
  const p = loadProgress();
  if(!p || !p.currentTest){ renderHome(); return; }
  currentTest = p.currentTest;
  currentIndex = p.currentIndex;
  startTimerIfNeeded();
  renderQuiz();
}
function discardProgress(){
  clearProgress();
  if(currentSubjectId) renderSubject(currentSubjectId); else renderHome();
}
function backToMenu(){
  if(currentTest && currentTest.mode === 'duel'){ openDuels(); return; }
  if(currentTest && currentTest.subject) renderSubject(currentTest.subject);
  else renderHome();
}

/* ---------------- TEMPORIZADOR ---------------- */
function clearTimer(){ if(timerInterval){ clearInterval(timerInterval); timerInterval = null; } }
function startTimerIfNeeded(){
  clearTimer();
  if(currentTest && currentTest.timed) timerInterval = setInterval(updateTimerDisplay, 1000);
}
function updateTimerDisplay(){
  const el = document.getElementById('timerDisplay');
  if(!el || !currentTest || !currentTest.timed) return;
  const remaining = Math.max(0, currentTest.endTime - Date.now());
  const mins = Math.floor(remaining/60000);
  const secs = Math.floor((remaining%60000)/1000);
  el.innerHTML = `${icon('clock',13)} ${mins}:${secs.toString().padStart(2,'0')}`;
  el.classList.toggle('warn', remaining < 5*60*1000);
  if(remaining <= 0){ clearTimer(); finishTest(true); }
}

/* ---------------- COMPONENTES COMUNES ---------------- */
function continueBannerHtml(){
  const progress = loadProgress();
  if(!progress || !progress.currentTest || !progress.currentTest.questions) return '';
  const total = progress.currentTest.questions.length;
  return `
    <div class="continue-banner">
      <div class="cb-text">${icon('siren',15)} Tienes un test en curso: <b>${escapeHtml(modeLabel(progress.currentTest))}</b> · Pregunta ${progress.currentIndex+1} de ${total}</div>
      <div class="cb-actions">
        <button class="btn-secondary" data-action="discardProgress">Descartar</button>
        <button class="btn-primary" data-action="continueTest">Continuar</button>
      </div>
    </div>`;
}
function historyListHtml(history, emptyText){
  if(!history.length) return `<p class="empty-hint">${emptyText}</p>`;
  return '<div class="history">' + history.slice(0,8).map(h=>{
    const total = h.total || TEST_SIZE;
    const pass = h.score >= passScoreFor(total);
    const dateStr = new Date(h.date).toLocaleDateString('es-ES',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
    return `<div class="history-item">
      <span>${dateStr} <span style="color:var(--text-muted);font-size:12px;">· ${escapeHtml(historyTag(h))}</span></span>
      <span class="score ${pass?'pass':'fail'}">${h.score}/${total}</span>
    </div>`;
  }).join('') + '</div>';
}
function statsListHtml(agg, labelFn, emptyText){
  const keys = Object.keys(agg);
  if(!keys.length) return `<p class="empty-hint">${emptyText}</p>`;
  return '<div class="stats-list">' + keys.map(k=>{
    const s = agg[k];
    const pct = Math.round(s.correct/s.total*100);
    return `<div class="stats-item">
      <div class="si-top"><b>${escapeHtml(labelFn(k))}</b><span>${pct}% (${s.correct}/${s.total})</span></div>
      <div class="stats-bar"><div class="stats-bar-fill ${pct<50?'low':''}" style="width:${pct}%"></div></div>
    </div>`;
  }).join('') + '</div>';
}
function testOptionsHtml(){
  return `<label class="mode-toggle"><input type="checkbox" data-change="setTestPref" data-args='["timed"]' ${testPrefs.timed?'checked':''}> ${icon('clock',15)} Modo cronometrado (45 min)</label>
    <label class="mode-toggle"><input type="checkbox" data-change="setTestPref" data-args='["blind"]' ${testPrefs.blind?'checked':''}> ${icon('shield',15)} Modo examen real (corrección al final)</label>`;
}
function simSizes(n){ const out = [10, 20, 40].filter(s=>s < n); out.push(Math.min(TEST_SIZE, n)); return Array.from(new Set(out)); }
function simSizeFor(n){ const sizes = simSizes(n); return sizes.includes(testPrefs.size) ? testPrefs.size : sizes[sizes.length-1]; }
function simHintText(n){
  return `${Math.min(simSizeFor(n), n)} preguntas al azar de todos los temas, priorizando las que no salieron en el simulacro anterior.`;
}
function simSizeHtml(n){
  const sizes = simSizes(n);
  if(sizes.length < 2) return '';
  const cur = simSizeFor(n);
  return `<label class="sim-size">Preguntas del simulacro
    <select data-change="setTestPref" data-args='["size"]'>${sizes.map(s=>`<option value="${s}" ${s===cur?'selected':''}>${s}</option>`).join('')}</select></label>`;
}

/* ---------------- FECHAS DE EXAMEN Y PLAN DIARIO ---------------- */
function todayStart(){ const d = new Date(); d.setHours(0,0,0,0); return d; }
function parseDay(str){ const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || ''); return m ? new Date(+m[1], +m[2]-1, +m[3]) : null; }
function daysUntil(str){ const d = parseDay(str); return d ? Math.round((d - todayStart()) / 86400000) : null; }
function formatDay(str){ const d = parseDay(str); return d ? d.toLocaleDateString('es-ES', {weekday:'long', day:'numeric', month:'long'}) : ''; }
// Fecha del examen: la que ponga el alumno o, si no, la oficial de la asignatura (Supabase)
// Fecha oficial del examen, igual para todos (se gestiona en Supabase y no se puede cambiar desde la app)
function examDateOf(subjectId){ return getSubject(subjectId).exam_date || ''; }
// Plan: ver cada pregunta no dominada al menos dos veces antes del examen
function examPlan(subjectId){
  const date = examDateOf(subjectId);
  const days = daysUntil(date);
  if(days === null || days < 0) return null;
  const qs = questionsOf(subjectId);
  const mastered = new Set(loadMasteredIds());
  const pending = qs.filter(q=>!mastered.has(q.id)).length;
  const perTest = Math.max(1, Math.min(TEST_SIZE, qs.length));
  const testsNeeded = Math.ceil(pending * 2 / perTest);
  const perDay = days === 0 ? 1 : Math.min(5, Math.max(1, Math.ceil(testsNeeded / days)));
  const t0 = todayStart().getTime();
  const doneToday = loadHistory().filter(h=>h.subject === subjectId && h.date >= t0).length;
  return { date, days, pending, perDay, doneToday };
}
function examCountdownLabel(days){
  if(days === 0) return '¡Examen hoy!';
  if(days === 1) return 'Examen mañana';
  return 'Examen en ' + days + ' días';
}
function examChipHtml(subjectId){
  const plan = examPlan(subjectId);
  if(!plan) return '';
  const cls = plan.days <= 3 ? 'hot' : plan.days <= 7 ? 'warm' : '';
  return `<span class="exam-chip ${cls}">${icon('clock',12)} ${examCountdownLabel(plan.days)}</span>`;
}
function planDotsHtml(plan){
  let out = '';
  for(let i=0;i<plan.perDay;i++) out += `<i class="${i < plan.doneToday ? 'on' : ''}"></i>`;
  return `<span class="plan-dots" aria-label="${Math.min(plan.doneToday, plan.perDay)} de ${plan.perDay} tests hechos hoy">${out}</span>`;
}
function planText(plan){
  if(plan.days === 0) return '¡Hoy toca! Un último repaso tranquilo y a por ello.';
  if(plan.doneToday >= plan.perDay) return `Plan de hoy cumplido (${plan.doneToday}/${plan.perDay}). ¡Así se hace!`;
  return `Hoy: ${plan.doneToday}/${plan.perDay} tests · te quedan ${plan.pending} preguntas por dominar`;
}
// Tarjeta del examen más cercano en la portada
function nextExamCardHtml(){
  const plans = SUBJECTS.map(s=>({ s, plan: examPlan(s.id) })).filter(x=>x.plan && questionsOf(x.s.id).length);
  if(!plans.length) return '';
  plans.sort((a,b)=>a.plan.days - b.plan.days);
  const { s, plan } = plans[0];
  const done = plan.doneToday >= plan.perDay;
  return `<div class="next-exam ${plan.days <= 3 ? 'hot' : ''}" style="--sc:${s.color}">
    <div class="ne-count"><b>${plan.days}</b><span>${plan.days === 1 ? 'día' : 'días'}</span></div>
    <div class="ne-body">
      <span class="ne-eyebrow">Próximo examen · ${escapeHtml(formatDay(plan.date))}</span>
      <b>${escapeHtml(s.name)}</b>
      <div class="ne-plan">${planDotsHtml(plan)} <span>${escapeHtml(planText(plan))}</span></div>
    </div>
    <button class="btn-mini ne-btn ${done ? 'ghost' : ''}" data-action="startSubjectTest" data-args='["${s.id}"]'>${done ? 'Hacer otro test' : 'Hacer test de ' + escapeHtml(s.short)}</button>
  </div>`;
}
// Tema con peor porcentaje de aciertos (con un mínimo de respuestas para que sea fiable)
function weakPoint(){
  const agg = loadStats().agg;
  let worst = null;
  Object.keys(agg).forEach(k=>{
    if(k.indexOf('t:') !== 0 || agg[k].t < 8) return;
    const parts = k.slice(2).split('::'), subjectId = parts[0], tema = parts.slice(1).join('::');
    if(!temasOf(subjectId).includes(tema)) return;
    const pct = Math.round(agg[k].c / agg[k].t * 100);
    if(pct < 70 && (!worst || pct < worst.pct)) worst = { subjectId, tema, pct };
  });
  return worst;
}
function weakPointHtml(){
  const w = weakPoint();
  if(!w) return '';
  const s = getSubject(w.subjectId);
  return `<div class="weak-card" style="--sc:${s.color}">
    <div class="wk-icon">${icon('target',22)}</div>
    <div class="wk-body"><span class="ne-eyebrow">Tu punto débil · ${w.pct}% de aciertos</span><b>${escapeHtml(s.short)} · ${escapeHtml(w.tema)}</b></div>
    <button class="btn-mini" data-action="startExamTestByName" data-args="${argsAttr([w.subjectId, w.tema])}">Practicar</button>
  </div>`;
}

/* ---------------- BUSCADOR DE PREGUNTAS ---------------- */
let searchIndex = null;
function searchQuestions(value){
  const box = document.getElementById('searchResults');
  if(!box) return;
  const words = normText(value || '').split(' ').filter(w=>w.length >= 2);
  if(!words.length || words.join('').length < 3){ box.innerHTML = ''; return; }
  if(!searchIndex) searchIndex = QUESTIONS.map(q=>({ q, t: normText(q.text + ' ' + q.options.join(' ')) }));
  const hits = searchIndex.filter(x=>words.every(w=>x.t.includes(w))).map(x=>x.q);
  if(!hits.length){ box.innerHTML = '<p class="empty-hint">Ninguna pregunta coincide.</p>'; return; }
  box.innerHTML = `<p class="achv-count">${hits.length} ${hits.length===1?'pregunta':'preguntas'}${hits.length > 25 ? ' · se muestran 25' : ''}</p>` +
    hits.slice(0, 25).map(q=>{
      const s = getSubject(q.subject);
      return `<div class="review-item" style="--sc:${s.color}">
        <div class="review-tag">${escapeHtml(s.short)} · ${escapeHtml(q.exam)}${favBtnHtml(q.id)}</div>
        <div class="rq">${escapeHtml(q.text)}</div>
        <div class="ra correct-ans">Correcta: ${LETTERS[q.correct]}) ${escapeHtml(q.options[q.correct])}</div>
        ${q.e ? `<div class="explain">${icon('book',14)} <span>${escapeHtml(q.e)}</span></div>` : ''}
      </div>`;
    }).join('');
}
// Bloque de fecha de examen en la pantalla de la asignatura
function examDateBlockHtml(subjectId){
  const date = examDateOf(subjectId);
  if(!date) return '';
  const plan = examPlan(subjectId);
  return `<div class="section-label">Fecha del examen</div>
  <div class="exam-date-card">
    <div class="ed-field"><span>${icon('clock',15)} ${escapeHtml(formatDay(date))}</span></div>
    ${plan ? `<div class="ed-plan">
        <b>${examCountdownLabel(plan.days)}</b>
        <div class="ne-plan">${planDotsHtml(plan)} <span>${escapeHtml(planText(plan))}</span></div>
        <span class="ed-hint">Recomendación: ${plan.perDay} ${plan.perDay === 1 ? 'test' : 'tests'} al día para ver dos veces cada pregunta que aún no dominas.</span>
      </div>` : `<div class="ed-plan"><span class="ed-hint">Este examen ya se ha celebrado.</span></div>`}
  </div>`;
}

/* ---------------- INSTALAR LA APP (PWA) ---------------- */
let deferredInstallPrompt = null;
const INSTALL_DISMISSED_KEY = 'tes_install_dismissed_v1';
function isStandalone(){ return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; }
function isIOS(){ return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
window.addEventListener('beforeinstallprompt', e=>{ e.preventDefault(); deferredInstallPrompt = e; if(document.querySelector('.home-tabs') && !currentSubjectId) renderHome(); });
window.addEventListener('appinstalled', ()=>{ deferredInstallPrompt = null; Store.setRaw(INSTALL_DISMISSED_KEY, '1'); });
function installBannerHtml(){
  if(isStandalone() || Store.getRaw(INSTALL_DISMISSED_KEY)) return '';
  if(deferredInstallPrompt){
    return `<div class="install-banner">${icon('download',18)}<span><b>Instala TES Test</b> en tu móvil: icono propio y funciona sin cobertura.</span>
      <button class="btn-mini" data-action="installApp">Instalar</button><button class="ib-close" data-action="dismissInstall" aria-label="Cerrar">${icon('cross',14)}</button></div>`;
  }
  if(isIOS()){
    return `<div class="install-banner">${icon('download',18)}<span><b>Instala TES Test</b>: en Safari pulsa Compartir y luego "Añadir a pantalla de inicio".</span>
      <button class="ib-close" data-action="dismissInstall" aria-label="Cerrar">${icon('cross',14)}</button></div>`;
  }
  return '';
}
async function installApp(){
  if(!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  try{ await deferredInstallPrompt.userChoice; }catch(e){}
  deferredInstallPrompt = null;
  renderHome();
}
function dismissInstall(){ Store.setRaw(INSTALL_DISMISSED_KEY, '1'); renderHome(); }

/* ---------------- RENDER: HOME ---------------- */
function renderHome(){
  if(!Cloud.canUse()){ Cloud.renderGate(); return; }
  if(saveProgressTimer) writeProgressNow();
  clearTimer();
  currentSubjectId = null;
  document.getElementById('topbarSub').textContent = 'Técnico en Emergencias Sanitarias';
  const history = loadHistory();
  // Primero las asignaturas con el examen más cerca; las que ya pasaron o no tienen fecha, al final
  const examOrder = s=>{ const d = daysUntil(s.exam_date); return (d === null || d < 0) ? 1e9 : d; };
  const subjectsSorted = SUBJECTS.map((s,i)=>({ s, i })).sort((a,b)=>(examOrder(a.s) - examOrder(b.s)) || (a.i - b.i)).map(x=>x.s);

  const subjectsHtml = '<div class="subject-list">' + subjectsSorted.map(s=>{
    const n = questionsOf(s.id).length;
    const nt = temasOf(s.id).length;
    const m = subjectMastery(s.id);
    return `<button type="button" class="subject-card" style="--sc:${s.color}" data-action="openSubject" data-args='["${s.id}"]' ${n?'':'disabled'}>
      <div class="sc-ring" style="--p:${m}" aria-hidden="true"><div class="sc-icon">${icon(s.icon, 24)}</div></div>
      <div class="sc-body">
        <b>${escapeHtml(s.name)}</b>
        <span>${n ? `${n} preguntas · ${nt} ${nt===1?'tema':'temas'} · ${m}% dominado` : 'Próximamente'}</span>
        ${n ? examChipHtml(s.id) : ''}
        <div class="sc-meter"><div style="width:${m}%"></div></div>
      </div>
      <div class="sc-arrow">${icon('chevronRight',18)}</div>
    </button>`;
  }).join('') + '</div>';

  const bestPercent = getBestPercent(history);
  const achievements = getAchievements(history);
  const earnedCount = achievements.filter(a=>a.earned).length;
  const achvHtml = `<p class="achv-count">${earnedCount} de ${achievements.length} conseguidos</p>` + '<div class="achv-grid">' + achievements.map(a=>`
    <div class="achv-item ${a.earned?'':'locked'} ${a.legendary?'legendary':''}">
      <div class="achv-icon">${icon(a.icon || 'award', a.legendary?26:22)}</div>
      <b>${a.title}</b>
      <span>${a.desc}</span>
    </div>
  `).join('') + '</div>';

  const agg = loadStats().agg;
  const orderedAgg = {};
  SUBJECTS.forEach(s=>{ const a = agg['s:' + s.id]; if(a && a.t) orderedAgg[s.id] = { correct:a.c, total:a.t }; });

  document.getElementById('screen').innerHTML = `
    <div class="home">
      ${continueBannerHtml()}
      ${installBannerHtml()}
      ${xmasOn() ? xmasHeroHtml() : `<div class="hero">
        ${ecgSVG()}
        <div class="hero-top">
          <div class="hero-mascot mascot-idle">${mascotSVG('happy', 76)}</div>
          <div>
            <h2>Prepárate<br>para la <em>guardia</em></h2>
          </div>
        </div>
        <p>${QUESTIONS.length} preguntas de ${SUBJECTS.length} asignaturas. Entrena por temas o con simulacros de examen.</p>
        ${xmasPhase() ? `<button type="button" class="xmas-on" data-action="toggleXmas">${icon('star',13)} Poner adornos de Navidad</button>` : ''}
      </div>`}

      ${playerCardHtml()}

      <div class="home-tabs four">
        <button class="home-tab ${homeTab==='asignaturas'?'active':''}" data-action="switchHomeTab" data-args='["asignaturas"]'>Asignaturas</button>
        <button class="home-tab ${homeTab==='progreso'?'active':''}" data-action="switchHomeTab" data-args='["progreso"]'>Progreso</button>
        <button class="home-tab ${homeTab==='ranking'?'active':''}" data-action="switchHomeTab" data-args='["ranking"]'>Ranking</button>
        <button class="home-tab ${homeTab==='duelos'?'active':''}" data-action="switchHomeTab" data-args='["duelos"]'>Duelos${(Store.getRaw(PENDING_DUEL_KEY) || duelInbox.length) ? ' <i class="tab-dot"></i>' : ''}</button>
      </div>

      ${homeTab === 'asignaturas' ? `
      ${caminoBelenHtml()}
      ${uvasCardHtml()}
      ${srsCardHtml()}
      ${nextExamCardHtml()}
      ${weakPointHtml()}
      <div class="section-label">Elige asignatura</div>
      ${subjectsHtml}

      <div class="section-label">Buscar una pregunta</div>
      <label class="search-box">${icon('search',17)}<input type="search" id="qSearch" placeholder="Escribe una palabra: glasgow, ambulancia..." data-input="searchQuestions" autocomplete="off" aria-label="Buscar una pregunta"></label>
      <div id="searchResults"></div>
      ${coffeeCardHtml()}

      ` : homeTab === 'ranking' ? `
      <div id="rankingBox" class="ranking-box"><p class="empty-hint">Cargando ranking…</p></div>
      <div id="feedBox" class="feed-box"></div>
      ` : homeTab === 'duelos' ? `
      <div id="duelsBox" class="duels-box"></div>
      ` : `
      ${answeredCardHtml(null)}
      <div class="section-label">Calendario de estudio</div>
      ${calendarHtml()}

      <div class="section-label">Rangos</div>
      ${ranksListHtml()}

      ${bestPercent !== null ? `
      <div class="section-label">Récord personal</div>
      <div class="record-card">
        <div class="record-icon">${icon('award',24)}</div>
        <div><b>${bestPercent}%</b><span>Tu mejor resultado en tests de ${RECORD_MIN} preguntas o más. ¡A por más!</span></div>
      </div>` : ''}

      <div class="section-label">Logros</div>
      ${achvHtml}

      <div class="section-label">Rendimiento por asignatura</div>
      ${statsListHtml(orderedAgg, k=>getSubject(k).name, 'Haz al menos un test para ver tu rendimiento por asignatura.')}

      <div class="section-label">Últimos resultados</div>
      ${historyListHtml(history, 'Todavía no has hecho ningún test. ¡Primera salida cuando quieras!')}
      ${coffeeCardHtml()}
      `}
    </div>
    <footer class="note">Aprobado orientativo: 50% de aciertos. Contrasta siempre con tus apuntes y el material oficial del ciclo.</footer>
  `;
  if(homeTab === 'ranking'){ Cloud.renderRanking(document.getElementById('rankingBox')); renderFeed(document.getElementById('feedBox')); }
  if(homeTab === 'duelos') renderDuelsTab(document.getElementById('duelsBox'));
}
function switchHomeTab(tab){ homeTab = tab; renderHome(); }

/* ---------------- RENDER: ASIGNATURA ---------------- */
function openSubject(id){ subjectTab = 'practicar'; renderSubject(id); window.scrollTo(0,0); }
function renderSubject(id){
  clearTimer();
  currentSubjectId = id;
  const s = getSubject(id);
  document.getElementById('topbarSub').textContent = s.name;
  const qs = questionsOf(id);
  const temas = temasOf(id);
  const failedCount = failedIdsOf(id).length;
  const favCount = favIdsOf(id).length;
  const unvCount = qs.filter(q=>q.u).length;
  const history = loadHistory().filter(h=>h.subject === id);
  const m = subjectMastery(id);

  const agg = loadStats().agg;
  const temaOrdered = {};
  temas.forEach(t=>{ const k = id+'::'+t, a = agg['t:' + k]; if(a && a.t) temaOrdered[k] = { correct:a.c, total:a.t }; });

  document.getElementById('screen').innerHTML = `
    <div class="home" style="--sc:${s.color}">
      <button class="back-link" data-action="renderHome">${icon('chevronLeft',16)} Asignaturas</button>
      ${continueBannerHtml()}
      <div class="subject-hero">
        <div class="sh-top">
          <div class="sc-icon">${icon(s.icon, 26)}</div>
          <h2>${escapeHtml(s.name)}</h2>
        </div>
        <div class="stat-row">
          <div class="stat"><b>${qs.length}</b><span>preguntas</span></div>
          <div class="stat"><b>${temas.length}</b><span>${temas.length===1?'tema':'temas'}</span></div>
          <div class="stat"><b>${m}%</b><span>dominado</span></div>
        </div>
        ${testOptionsHtml()}
      </div>

      <button class="btn-primary" data-action="startSubjectTest" data-args='["${id}"]'>${icon('siren',20)} Simulacro de examen</button>
      ${simSizeHtml(qs.length)}
      <p class="sim-hint" id="simHint">${simHintText(qs.length)}</p>
      ${examDateBlockHtml(id)}

      <div class="home-tabs">
        <button class="home-tab ${subjectTab==='practicar'?'active':''}" data-action="switchSubjectTab" data-args='["practicar"]'>Practicar</button>
        <button class="home-tab ${subjectTab==='progreso'?'active':''}" data-action="switchSubjectTab" data-args='["progreso"]'>Progreso</button>
      </div>

      ${subjectTab === 'practicar' ? `
      <div class="section-label">Practicar por tema</div>
      <div class="exam-list">
        ${temas.map((t,i)=>`
          <div class="exam-practice-item">
            <div class="epi-info"><b>${escapeHtml(t)}</b><span>${qs.filter(q=>q.exam===t).length} preguntas</span></div>
            <button class="btn-mini" data-action="startExamTest" data-args='["${id}", ${i}]'>Practicar</button>
          </div>`).join('')}
        ${temas.length > 1 ? `
          <div class="exam-practice-item">
            <div class="epi-info"><b>${icon('book',15)} ${ALL_LABEL}</b><span>${dedupe(qs).length} preguntas de todos los temas, sin repetir</span></div>
            <button class="btn-mini" data-action="startAllTest" data-args='["${id}"]'>Practicar</button>
          </div>` : ''}
      </div>

      ${failedCount > 0 ? `
      <div class="section-label">Repaso</div>
      <div class="exam-practice-item">
        <div class="epi-info"><b>${icon('flame',15)} Falladas de la asignatura</b><span>${Math.min(failedCount, TEST_SIZE)}${failedCount > TEST_SIZE ? ' de '+failedCount : ''} preguntas guardadas</span></div>
        <button class="btn-mini" data-action="startFailedTest" data-args='["${id}"]'>Repasar</button>
      </div>` : ''}

      ${favCount > 0 ? `
      <div class="section-label">Favoritas</div>
      <div class="exam-practice-item">
        <div class="epi-info"><b>${icon('star',15)} Tus preguntas favoritas</b><span>${favCount} ${favCount===1?'pregunta guardada':'preguntas guardadas'}</span></div>
        <button class="btn-mini" data-action="startFavTest" data-args='["${id}"]'>Practicar</button>
      </div>` : ''}

      ${unvCount > 0 ? `
      <div class="section-label">Revisión</div>
      <div class="exam-practice-item">
        <div class="epi-info"><b>${icon('warning',15)} Preguntas no verificadas</b><span>${unvCount} ${unvCount===1?'pregunta':'preguntas'} sin confirmar oficialmente</span></div>
        <button class="btn-mini" data-action="startUnverifiedTest" data-args='["${id}"]'>Repasar</button>
      </div>` : ''}

      <div class="section-label">Para estudiar</div>
      <button class="btn-pdf" data-action="downloadAnswersPdf" data-args='["${id}"]'>${icon('download',18)} PDF con todas las respuestas</button>
      ` : `
      <p class="sim-hint mastery-hint">Una pregunta cuenta como dominada cuando la aciertas dos veces seguidas. Si la fallas, vuelve a estar pendiente.</p>
      ${answeredCardHtml(id)}
      <div class="section-label">Rendimiento por tema</div>
      ${statsListHtml(temaOrdered, k=>k.split('::').slice(1).join('::'), 'Haz algún test de esta asignatura para ver tu rendimiento por tema.')}

      <div class="section-label">Últimos resultados</div>
      ${historyListHtml(history, 'Aún no has hecho tests de esta asignatura.')}
      `}
    </div>
    <footer class="note">Aprobado orientativo: 50% de aciertos. Contrasta siempre con tus apuntes y el material oficial del ciclo.</footer>
  `;
}
function switchSubjectTab(tab){ subjectTab = tab; renderSubject(currentSubjectId); }

/* ---------------- RENDER: QUIZ ---------------- */
function renderQuiz(){
  const total = currentTest.questions.length;
  document.getElementById('topbarSub').textContent = `${modeLabel(currentTest)} · ${currentIndex+1}/${total}`;
  const q = currentTest.questions[currentIndex];
  const subj = getSubject(q.subject);
  const userAnswer = currentTest.answers[currentIndex];
  const answered = userAnswer !== null;
  // En los duelos no se enseña si aciertas hasta el final (si no, se podría repetir sabiendo las respuestas).
  // El modo examen real hace lo mismo, pero ahí sí se puede cambiar la respuesta.
  const blind = !!currentTest.blind && currentTest.mode !== 'duel';
  const isDuel = currentTest.mode === 'duel' || blind;

  const optionsHtml = q.options.map((opt,i)=>{
    let cls = 'option';
    let state = '';
    if(answered && isDuel){
      if(!blind) cls += ' disabled';
      if(i===userAnswer){ cls += ' selected'; state = ', tu respuesta'; }
    } else if(answered){
      cls += ' disabled';
      if(i===q.correct){ cls += ' correct'; state = ', correcta'; if(justAnswered) cls += ' just'; }
      else if(i===userAnswer){ cls += ' incorrect'; state = ', tu respuesta, incorrecta'; if(justAnswered) cls += ' just'; }
    } else if(i===userAnswer){
      cls += ' selected';
    }
    return `<button type="button" class="${cls}" data-action="selectAnswer" data-args='[${i}]' ${answered && !blind?'disabled':''} aria-label="Opción ${LETTERS[i]}: ${escapeHtml(opt)}${state}">
      <div class="letter">${LETTERS[i]}</div>
      <div>${escapeHtml(opt)}</div>
    </button>`;
  }).join('');

  let feedbackHtml = '';
  if(answered && isDuel){
    feedbackHtml = `<div class="feedback show duel">${icon('check',15)} <span>${blind ? 'Respuesta guardada. Puedes cambiarla; se corrige al terminar.' : 'Respuesta guardada. Verás los aciertos al terminar el duelo.'}</span></div>`;
  } else if(answered){
    const correct = userAnswer === q.correct;
    if(!currentTest.phrases) currentTest.phrases = new Array(total).fill(null);
    if(!currentTest.phrases[currentIndex]) currentTest.phrases[currentIndex] = pickPhrase(correct, LETTERS[q.correct]);
    feedbackHtml = `<div class="feedback show ${correct?'ok':'no'}">
      ${correct ? icon('check',15) : icon('cross',15)} <span>${currentTest.phrases[currentIndex]}</span>
    </div>`;
    if(q.e) feedbackHtml += `<div class="explain">${icon('book',14)} <span>${escapeHtml(q.e)}</span></div>`;
    let lastAnsweredIdx = currentTest.answers.length-1;
    while(lastAnsweredIdx>=0 && currentTest.answers[lastAnsweredIdx]===null) lastAnsweredIdx--;
    const combo = currentCombo();
    if(correct && combo >= 3 && currentIndex === lastAnsweredIdx){
      feedbackHtml += comboHtml(combo);
    }
  }
  const mascotState = (!answered || isDuel) ? 'neutral' : (userAnswer === q.correct ? 'happy' : 'sad');

  const dotsHtml = currentTest.questions.map((_,i)=>{
    let cls = 'dot';
    if(i===currentIndex) cls += ' current';
    const a = currentTest.answers[i];
    let stateLabel = 'sin responder';
    if(a !== null && isDuel){
      cls += ' answered-duel';
      stateLabel = 'respondida';
    } else if(a !== null){
      const isOk = a === currentTest.questions[i].correct;
      cls += isOk ? ' answered-ok' : ' answered-no';
      stateLabel = isOk ? 'respondida correctamente' : 'respondida incorrectamente';
    }
    const current = i===currentIndex ? ', pregunta actual' : '';
    return `<button type="button" class="${cls}" data-action="goToQuestion" data-args='[${i}]' aria-label="Pregunta ${i+1}, ${stateLabel}${current}" ${i===currentIndex?'aria-current="true"':''}>${i+1}</button>`;
  }).join('');

  const answeredCount = currentTest.answers.filter(a=>a!==null).length;
  const timerHtml = currentTest.timed ? ` · <span class="timer" id="timerDisplay">${icon('clock',13)} --:--</span>` : '';
  const progressPct = total > 0 ? (answeredCount/total*100) : 0;
  const liveCombo = isDuel ? 0 : currentCombo();
  const comboChip = liveCombo >= 3 ? ` <span class="combo-chip ${liveCombo>=10?'c10':liveCombo>=5?'c5':''}">${icon('flame',12)} x${liveCombo}</span>` : '';
  const entering = currentIndex !== lastQuizIndex;
  lastQuizIndex = currentIndex;

  document.getElementById('screen').innerHTML = `
    <div class="quiz ${currentTest.mode === 'uvas' ? 'uvas' : ''}" style="--sc:${subj.color}">
      <div class="progress-wrap">
        <div class="progress-bar"><div class="progress-fill" style="width:${progressPct}%"></div></div>
        <div class="progress-text"><span>Pregunta ${currentIndex+1}/${total}${comboChip}</span><span>${answeredCount} respondidas${timerHtml}</span></div>
      </div>

      <div class="q-card ${entering && !prefersReducedMotion() ? 'q-enter' : ''}">
        <div class="q-card-head">
          <div class="q-tag">${escapeHtml(subj.short)}<small>${escapeHtml(q.exam)}</small></div>
          <div class="q-head-right">${favBtnHtml(q.id)}<div class="mascot ${answered?'react':''}">${mascotSVG(mascotState, 46)}</div></div>
        </div>
        ${q.unverified ? '<div class="unverified-badge">'+icon('warning',12)+' Respuesta sin verificar oficialmente</div>' : ''}
        ${currentTest.mode === 'uvas' ? uvasBarHtml() : ''}
        <div class="q-text">${escapeHtml(q.text)}</div>
        <div class="options">${optionsHtml}</div>
        ${feedbackHtml}
        ${answered && !isDuel ? reportBtnHtml(q.id) : ''}
      </div>

      <div class="nav-buttons">
        <button class="btn-secondary" data-action="prevQuestion" ${currentIndex===0?'disabled':''}>${icon('chevronLeft',15)} Anterior</button>
        ${currentIndex===total-1
          ? `<button class="btn-primary" data-action="finishTest">Ver resultados</button>`
          : `<button class="btn-primary" data-action="nextQuestion">Siguiente ${icon('chevronRight',16)}</button>`}
      </div>

      <div class="dotnav">${dotsHtml}</div>
    </div>
  `;
  if(xmasOn()) xmasQuizSnow();
  if(currentTest.mode === 'uvas') uvasTick();
  // El Gordo: si aciertas la pregunta premiada del día
  if(answered && !isDuel && userAnswer === q.correct && isGordo(q)){
    const fb = document.querySelector('.q-card .feedback');
    if(fb) fb.insertAdjacentHTML('afterend', gordoHtml(q));
    if(justAnswered && claimGordo(q)){ if(typeof burstConfetti === 'function') burstConfetti(160); vibrate([30,40,30,40,80]); }
  }
  if(currentTest.timed) updateTimerDisplay();
  justAnswered = false;
  saveProgress();
}

function selectAnswer(i){
  const blind = !!currentTest.blind && currentTest.mode !== 'duel';
  if(currentTest.answers[currentIndex] !== null && !blind) return;
  if(i < 0 || i >= currentTest.questions[currentIndex].options.length) return;
  currentTest.answers[currentIndex] = i;
  if(!currentTest.phrases) currentTest.phrases = new Array(currentTest.questions.length).fill(null);
  const q = currentTest.questions[currentIndex];
  currentTest.phrases[currentIndex] = pickPhrase(i === q.correct, LETTERS[q.correct]);
  if(currentTest.mode === 'duel' || blind) vibrate(12);
  else if(i === q.correct) vibrate(currentCombo() >= 5 ? [12,40,12] : 12);
  else vibrate([70,50,70]);
  justAnswered = true;
  renderQuiz();
}
function nextQuestion(){ if(currentIndex < currentTest.questions.length-1){ currentIndex++; renderQuiz(); } }
function prevQuestion(){ if(currentIndex > 0){ currentIndex--; renderQuiz(); } }
function goToQuestion(i){ currentIndex = i; renderQuiz(); }

/* ---------------- RENDER: RESULTADOS ---------------- */
function finishTest(timeUp){
  if(timeUp !== true && timeUp !== 'auto'){
    const blanks = currentTest.answers.filter(a=>a === null).length;
    if(blanks && !confirm(`Te ${blanks === 1 ? 'queda 1 pregunta' : 'quedan ' + blanks + ' preguntas'} sin responder. ¿Terminar el test de todas formas?`)) return;
  }
  clearTimer();
  // Navidad: antes de ver la nota se sacude la tarjeta y se cae la nieve acumulada
  if(shakeOffSnow(()=>finishTest(timeUp === true ? true : 'auto'))) return;
  const total = currentTest.questions.length;
  let score = 0;
  const subjBreakdown = {};
  const temaBreakdown = {};
  currentTest.questions.forEach((q,i)=>{
    const tk = q.subject + '::' + q.exam;
    if(!subjBreakdown[q.subject]) subjBreakdown[q.subject] = {correct:0, total:0};
    if(!temaBreakdown[tk]) temaBreakdown[tk] = {correct:0, total:0};
    subjBreakdown[q.subject].total++;
    temaBreakdown[tk].total++;
    if(currentTest.answers[i] === q.correct){
      score++;
      subjBreakdown[q.subject].correct++;
      temaBreakdown[tk].correct++;
    }
  });
  const maxCombo = computeMaxCombo(currentTest);
  currentTest.finishedAt = Date.now();

  const historyBefore = loadHistory();
  const prevBest = getBestPercent(historyBefore);
  const achvBefore = getAchievements(historyBefore).filter(a=>a.earned).map(a=>a.id);

  const entry = {date:Date.now(), score, total, mode:currentTest.mode, subject:currentTest.subject, label:currentTest.label, subjBreakdown, temaBreakdown, maxCombo};
  saveHistoryEntry(entry);
  const xpInfo = recordTestStats(entry);
  // Puntos del ranking semanal: 1 por acierto (medio punto si la pregunta ya estaba dominada)
  // y +10 por aprobar un simulacro de al menos 20 preguntas
  const masteredBefore = new Set(loadMasteredIds());
  let fresh = 0, known = 0;
  currentTest.questions.forEach((q,i)=>{ if(currentTest.answers[i] === q.correct){ if(masteredBefore.has(q.id)) known++; else fresh++; } });
  const bonus = (currentTest.mode === 'subject' && total >= BONUS_MIN && score >= passScoreFor(total)) ? 10 : 0;
  if(total > 0) Cloud.recordScore({ subject: currentTest.subject, mode: currentTest.mode, correct: score, total,
    points: fresh + Math.floor(known / 2) + bonus });
  updateFailedBank();
  updateSrs();
  updateMasteredIds();
  clearProgress();

  const newPercent = Math.round(score/total*100);
  const isNewRecord = countsForRecord(entry) && prevBest !== null && newPercent > prevBest;
  const newlyUnlocked = getAchievements(loadHistory()).filter(a=>a.earned && !achvBefore.includes(a.id));
  persistBadges();
  announceProgress();

  renderResults(score, total, timeUp === true, isNewRecord, newlyUnlocked, xpInfo);
  if(currentTest.mode === 'duel' && currentTest.duel) submitAndShowDuel(currentTest, score);
}

function renderResults(score, total, timeUp, isNewRecord, newlyUnlocked, xpInfo){
  window.scrollTo(0,0);
  document.getElementById('topbarSub').textContent = 'Resultado · ' + modeLabel(currentTest);
  const passScore = passScoreFor(total);
  const pass = score >= passScore;
  const pct = total ? Math.round(score/total*100) : 0;
  newlyUnlocked = newlyUnlocked || [];

  const wrongItems = currentTest.questions.map((q,i)=>({q,i,ans:currentTest.answers[i]}))
    .filter(x=>x.ans !== x.q.correct);
  lastWrongIds = wrongItems.map(x=>x.q.id);

  let reviewHtml = '';
  if(wrongItems.length){
    reviewHtml = `<div class="section-label">Preguntas a repasar (${wrongItems.length})</div>` +
      wrongItems.map(x=>{
        const s = getSubject(x.q.subject);
        return `
        <div class="review-item" style="--sc:${s.color}">
          <div class="review-tag">${escapeHtml(s.short)} · ${escapeHtml(x.q.exam)} · Pregunta ${x.i+1}${x.q.unverified ? ' · '+icon('warning',10)+' sin verificar' : ''}${favBtnHtml(x.q.id)}</div>
          <div class="rq">${escapeHtml(x.q.text)}</div>
          <div class="ra user-wrong">${x.ans!==null ? 'Tu respuesta: '+LETTERS[x.ans]+') '+escapeHtml(x.q.options[x.ans]) : 'No respondida'}</div>
          <div class="ra correct-ans">Correcta: ${LETTERS[x.q.correct]}) ${escapeHtml(x.q.options[x.q.correct])}</div>
          ${x.q.e ? `<div class="explain">${icon('book',14)} <span>${escapeHtml(x.q.e)}</span></div>` : ''}
          ${reportBtnHtml(x.q.id)}
        </div>`;
      }).join('');
  } else if(total){
    reviewHtml = `<div class="section-label">Repaso</div><p class="empty-hint">Ninguna pregunta fallada. Todos los pacientes atendidos.</p>`;
  }

  const timeUpHtml = timeUp ? `<p class="empty-hint">${icon('clock',12)} Se acabó el tiempo asignado; el test se ha cerrado automáticamente.</p>` : '';
  const grandMasterEntry = newlyUnlocked.find(a=>a.id===GRAND_MASTER_ACHIEVEMENT.id);
  const otherNewlyUnlocked = newlyUnlocked.filter(a=>a.id!==GRAND_MASTER_ACHIEVEMENT.id);
  const recordHtml = (pass && isNewRecord) ? `<div class="celebrate-banner">${icon('award',17)} Nuevo récord personal: ${pct}%</div>` : '';
  const achvHtml = otherNewlyUnlocked.map(a=>`<div class="celebrate-banner pop">${icon(a.icon||'award',17)} Logro desbloqueado: ${a.title}</div>`).join('');
  let xpHtml = '', rankUp = false;
  if(xpInfo){
    const rb = rankFor(xpInfo.xpBefore), ra = rankFor(xpInfo.xpAfter);
    rankUp = ra.idx > rb.idx;
    const streakUp = xpInfo.firstToday && xpInfo.streakAfter > xpInfo.streakBefore;
    xpHtml = `
      ${rankUp ? `<div class="rankup-banner pop">
        <div class="pc-rank rank-${ra.idx}">${icon(ra.rank.icon, 30)}</div>
        <div><span>¡Ascenso!</span><b>${escapeHtml(ra.rank.name)}</b></div>
      </div>` : ''}
      <div class="xp-row">
        <div class="xp-gain">+${xpInfo.gained} XP</div>
        <div class="xp-rank"><div class="pc-bar"><div style="width:${ra.pct}%"></div></div><span>${escapeHtml(ra.rank.name)}${ra.next ? ' · ' + ra.toNext + ' XP para ' + escapeHtml(ra.next.name) : ''}</span></div>
      </div>
      ${streakUp ? `<div class="streak-banner pop">${icon('flame',18)} Racha de ${xpInfo.streakAfter} ${xpInfo.streakAfter===1?'día':'días'} · ¡vuelve mañana!</div>` : ''}`;
  }
  const isDuel = currentTest.mode === 'duel';
  const duelHtml = isDuel ? `<div id="duelResult" class="duel-result"><p class="empty-hint">Enviando tu resultado del duelo…</p></div>` : '';
  const legendaryHtml = grandMasterEntry ? `
    <div class="legendary-banner">
      ${confettiHtml(40)}
      <div class="legendary-icon">${icon('medal',32)}</div>
      <b>¡LEYENDA DEL 112!</b>
      <span>Te sabes las ${QUESTIONS.length} preguntas del banco y has desbloqueado todos los logros. Ya solo falta que el examen de verdad sea así de tranquilo...</span>
      <a class="reward-btn" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1" target="_blank" rel="noopener">${icon('award',15)} Reclamar recompensa</a>
    </div>
  ` : '';

  const backLabel = isDuel ? 'Volver a duelos' : (currentTest.subject ? 'Volver a la asignatura' : 'Ir al inicio');

  document.getElementById('screen').innerHTML = `
    <div class="results">
      ${timeUpHtml}
      <div class="result-hero ${pass?'pass':'fail'}">
        ${pass ? confettiHtml(26) : ''}
        <div class="rh-mascot mascot-idle">${mascotSVG(pass?'happy':'sad', 78)}</div>
        <div class="big-score"><span id="scoreCount">0</span>/${total}</div>
        <div class="big-label">${pct}% de aciertos</div>
        <div class="rh-msg">${resultMessage(pct)}</div>
        <div class="verdict">${pass ? icon('check',14)+' APTO (orientativo)' : icon('cross',14)+' NO APTO · A REFORZAR'}</div>
      </div>

      ${duelHtml}
      ${currentTest.mode === 'uvas' ? `<div class="uvas-result">${uvasSVG(26)} <span>${score === 12 ? '<b>¡Te has comido las 12 uvas!</b> Año de suerte asegurado.' : `Te has comido <b>${score} de 12 uvas</b>. ${score >= 9 ? '¡Casi!' : 'Hay que masticar más rápido.'}`}</span></div>` : ''}
      ${xmasCasillaHtml(xpInfo)}
      ${xpHtml}
      ${isDuel ? '' : xmasGiftHtml(pass)}

      ${total ? `<button class="btn-pdf" data-action="downloadResultPdf">${icon('download',18)} Descargar PDF corregido</button>` : ''}

      ${legendaryHtml}
      ${recordHtml}
      ${achvHtml}

      ${reviewHtml}

      <div class="bottom-actions">
        <button class="btn-secondary" data-action="backToMenu">${backLabel}</button>
        ${wrongItems.length ? `<button class="btn-secondary" data-action="reviewFailed">Repasar falladas</button>` : ''}
        ${isDuel ? '' : `<button class="btn-primary" data-action="repeatTest">Repetir test</button>`}
      </div>
    </div>
    <footer class="note">Aprobado orientativo: ${passScore}/${total} (50%). Contrasta siempre con el material oficial del ciclo.</footer>
  `;
  animateScoreCount(score);
  if(rankUp || grandMasterEntry || (pass && (currentTest.mode === 'subject' || pct === 100 || isNewRecord))){
    setTimeout(()=>burstConfetti(rankUp || grandMasterEntry ? 200 : 140), 250);
    if(rankUp) vibrate([30,40,30,40,60]);
  }
}
// Al hacer el primer test del día en el camino a Belén
function xmasCasillaHtml(xpInfo){
  if(!xmasOn() || !xmasInStudyPeriod() || !xpInfo || !xpInfo.firstToday) return '';
  const n = xmasStudyDays().length;
  const step = BELEN_STEPS.find(st=>st[0] === n);
  return `<div class="casilla-banner pop">${icon('star',18)} <span><b>Casilla del ${new Date().getDate()} abierta.</b> ${step ? step[2] : 'Los Reyes dan un paso más hacia el portal.'}</span></div>`;
}
function animateScoreCount(target){
  const el = document.getElementById('scoreCount');
  if(!el || typeof requestAnimationFrame === 'undefined'){ if(el) el.textContent = target; return; }
  const duration = 650;
  const start = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  function step(now){
    const t = Math.min(1, (now - start)/duration);
    const eased = 1 - Math.pow(1-t, 3);
    el.textContent = Math.round(eased*target);
    if(t < 1) requestAnimationFrame(step);
    else el.textContent = target;
  }
  requestAnimationFrame(step);
}

/* ---------------- EVENTOS (delegación, sin onclick en el HTML) ---------------- */
const ACTIONS = {
  toggleFav, startFavTest, reportQuestion, downloadAnswersPdf, setTestPref, startExamTestByName, searchQuestions,
  calGoTo, calMove,
  createDuel,
  joinDuelFromInput,
  acceptPendingDuel,
  playDuel,
  shareDuel,
  shareDuelWhatsApp,
  copyDuelLink,
  openDuels,
  installApp,
  dismissInstall,
  cloudSetRankName,
  openAccount,
  openAdmin,
  adminResolveReport,
  cloudRankView,
  rematchDuel,
  filterRivals,
  enablePush,
  startSrsTest,
  reloadApp,
  reactFeed,
  showRankInfo,
  challengeRival,
  adminDeleteFeed,
  adminSetAccess,
  cloudView,
  cloudSyncNow,
  cloudLogout,
  backToMenu,
  continueTest,
  debugShowFail,
  debugShowLegendary,
  debugShowPass,
  discardProgress,
  downloadResultPdf,
  finishTest,
  goToQuestion,
  nextQuestion,
  openDebugMode,
  openSubject,
  prevQuestion,
  renderHome,
  repeatTest,
  reviewFailed,
  selectAnswer,
  startAllTest,
  openAnswered,
  startUvas,
  openXmasGift,
  toggleXmas,
  startExamTest,
  startFailedTest,
  startSubjectTest,
  startUnverifiedTest,
  switchHomeTab,
  switchSubjectTab,
  toggleTheme
};
// Lo único que se puede hacer sin una cuenta con acceso
const GATE_FREE = new Set(['cloudView', 'cloudLogout', 'cloudSyncNow', 'openAccount', 'toggleTheme', 'renderHome']);
document.addEventListener('click', e=>{
  const el = e.target.closest('[data-action]');
  if(!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.action];
  if(!fn) return;
  if(!Cloud.canUse() && !GATE_FREE.has(el.dataset.action)){ Cloud.renderGate(); return; }
  let args = [];
  if(el.dataset.args){ try{ args = JSON.parse(el.dataset.args); }catch(err){ return; } }
  fn(...args);
});
// Campos que guardan al cambiar (fecha de examen, ranking...): reciben sus argumentos + el valor
document.addEventListener('change', e=>{
  const el = e.target.closest('[data-change]');
  if(!el || !Cloud.canUse()) return;
  const fn = ACTIONS[el.dataset.change];
  if(!fn) return;
  let args = [];
  if(el.dataset.args){ try{ args = JSON.parse(el.dataset.args); }catch(err){ return; } }
  fn(...args, el.type === 'checkbox' ? el.checked : el.value);
});

// Campos que actúan mientras se escribe (buscador)
document.addEventListener('input', e=>{
  const el = e.target.closest('[data-input]');
  if(!el || !Cloud.canUse()) return;
  const fn = ACTIONS[el.dataset.input];
  if(fn) fn(el.value);
});
// Teclado (ordenador): 1-4 o A-D responden, flechas cambian de pregunta, Intro avanza
document.addEventListener('keydown', e=>{
  if(e.ctrlKey || e.metaKey || e.altKey || !currentTest || !document.querySelector('.quiz')) return;
  const tag = (e.target && e.target.tagName) || '';
  if(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const k = e.key.toLowerCase();
  const n = currentTest.questions[currentIndex].options.length;
  let idx = -1;
  if(k >= '1' && k <= '9') idx = Number(k) - 1;
  else if(k.length === 1 && k >= 'a' && k <= 'd') idx = k.charCodeAt(0) - 97;
  if(idx >= 0 && idx < n){ e.preventDefault(); selectAnswer(idx); return; }
  const last = currentIndex === currentTest.questions.length - 1;
  if(k === 'arrowright'){ e.preventDefault(); nextQuestion(); }
  else if(k === 'arrowleft'){ e.preventDefault(); prevQuestion(); }
  else if(k === 'enter' && tag !== 'BUTTON'){ e.preventDefault(); if(last) finishTest(); else nextQuestion(); }
});

/* ---------------- INVÍTAME A UN CAFÉ ---------------- */
// Donación voluntaria para el mantenimiento de la app (Revolut). Se abre fuera de la app.
function coffeeCardHtml(compact){
  return `<a class="coffee-card${compact ? ' compact' : ''}" href="${DONATE_URL}" target="_blank" rel="noopener">
    <span class="coffee-icon" aria-hidden="true">☕</span>
    <span class="coffee-text"><b>Invítame a un café</b>${compact ? '' : '<span>La app es gratis. Si te ayuda a estudiar y quieres aportar algo para mantenerla, se agradece mucho.</span>'}</span>
    <span class="coffee-go">Revolut</span>
  </a>`;
}

/* ---------------- VERSIÓN NUEVA Y ENLACES DESDE NOTIFICACIONES ---------------- */
function showUpdateBanner(){
  if(document.getElementById('updateBanner')) return;
  const el = document.createElement('div');
  el.id = 'updateBanner'; el.className = 'update-banner'; el.setAttribute('role', 'status');
  el.innerHTML = `<span>${icon('star',16)} Hay una versión nueva de la app</span><button class="btn-mini" data-action="reloadApp">Actualizar</button>`;
  document.body.appendChild(el);
}
function reloadApp(){
  if(currentTest && saveProgressTimer) writeProgressNow();
  location.reload();
}
// ?tab=duelos (al tocar una notificación de duelo con la app cerrada)
function captureTabFromUrl(){
  try{
    const p = new URLSearchParams(location.search);
    const t = p.get('tab');
    if(t && ['asignaturas', 'progreso', 'ranking', 'duelos'].includes(t)) homeTab = t;
    if(t){ p.delete('tab'); const q = p.toString(); history.replaceState(null, '', location.pathname + (q ? '?' + q : '')); }
  }catch(e){}
}

/* ---------------- INIT ---------------- */
(function init(){
  // Descarta un test a medias guardado con un formato antiguo (sin asignatura)
  const p = loadProgress();
  if(p && p.currentTest && (!p.currentTest.questions || p.currentTest.questions.some(q=>!q.subject))) clearProgress();
  document.getElementById('brandLogo').innerHTML = starOfLifeSVG(28);
  applyThemeIcon();
  applyXmas();
  Cloud.loadSession();
  captureDuelFromUrl();
  captureTabFromUrl();
  renderHome();
  // Cuenta opcional en la nube: al traer datos, refresca la portada si el usuario está en ella
  Cloud.init(()=>{ if(document.querySelector('.home-tabs') && !document.getElementById('accountScreen')) renderHome(); });
  // Banco de preguntas: pide la versión más nueva a la nube sin bloquear la app
  Bank.refresh(onBankUpdated);
  // App instalable y sin conexión
  if('serviceWorker' in navigator && location.protocol === 'https:'){
    window.addEventListener('load', ()=>{
      navigator.serviceWorker.register('sw.js').then(reg=>{
        // Al volver a la app se mira si hay versión nueva
        document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'visible') reg.update().catch(()=>{}); });
      }).catch(()=>{});
    });
    navigator.serviceWorker.addEventListener('message', e=>{
      const m = e.data || {};
      if(m.type === 'sw-version' && m.v && m.v !== APP_VERSION) showUpdateBanner();
      if(m.type === 'open-duels' && Cloud.canUse()){ homeTab = 'duelos'; renderHome(); refreshDuelInbox(); }
    });
  }
})();
