/* أُفُق التعليمي | المنهج الأردني الذكي — المنطق التفاعلي */
(function () {
  'use strict';

  const DATA = window.UFUQ_DATA;
  const $ = id => document.getElementById(id);

  // State
  const state = {
    view: 'curriculum',
    gradeId: 'g10',
    fieldId: 'all',
    subjectId: 'g10-phys',
    search: '',
    symbolMode: localStorage.getItem('ufuq_sym') || 'latin', // 'latin' | 'arabic'
    theme: localStorage.getItem('ufuq_theme') || 'light',
    activeDiagramId: 'linear-fn',
    activeStepIdx: 0,
    narrationTimer: null,
    linearM: 1,
    linearB: 1,
    ohmV: 12,
    ohmR: 4,
    chatHistory: [],
    pendingImg: null, // { dataUrl, mimeType, base64, name }
    geminiKey: localStorage.getItem('ufuq_gemini_key') || '',
    geminiModel: localStorage.getItem('ufuq_gemini_model') || 'gemini-2.5-flash',
    quiz: null,
    quizTimerId: null
  };

  // --- Utilities ---
  function escHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function showToast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._tm);
    t._tm = setTimeout(() => t.classList.remove('show'), 2400);
  }

  function getGrade(id = state.gradeId) {
    return DATA.grades.find(g => g.id === id) || DATA.grades[0];
  }

  function getSubject(gradeId = state.gradeId, subjectId = state.subjectId) {
    const g = getGrade(gradeId);
    return g.subjects.find(s => s.id === subjectId) || g.subjects[0];
  }

  // --- Accurate Jordanian Textbook Symbol Engine ---
  function findMatchingBrace(str, openIdx) {
    let depth = 0;
    for (let i = openIdx; i < str.length; i++) {
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function parseMathCore(raw, toArabic) {
    let s = String(raw ?? '').trim();
    // Clean escaped latex spaces
    s = s.replace(/\\,|\\;|\\!/g, ' ');
    // Replace known latex tokens with placeholders BEFORE escaping html
    const tokens = [];
    const stash = html => {
      const id = `\uE000${tokens.length}\uE001`;
      tokens.push(html);
      return id;
    };

    // Recursively process \frac{num}{den}
    let guard = 0;
    while (s.includes('\\frac{') && guard++ < 20) {
      const idx = s.indexOf('\\frac{');
      const nStart = idx + 5;
      const nEnd = findMatchingBrace(s, nStart);
      if (nEnd === -1 || s[nEnd + 1] !== '{') break;
      const dEnd = findMatchingBrace(s, nEnd + 1);
      if (dEnd === -1) break;
      const num = parseMathCore(s.slice(nStart + 1, nEnd), toArabic);
      const den = parseMathCore(s.slice(nEnd + 2, dEnd), toArabic);
      const html = `<span class="math-frac"><span class="num">${num}</span><span class="den">${den}</span></span>`;
      s = s.slice(0, idx) + stash(html) + s.slice(dEnd + 1);
    }

    // Recursively process \sqrt{val}
    guard = 0;
    while (s.includes('\\sqrt{') && guard++ < 20) {
      const idx = s.indexOf('\\sqrt{');
      const vStart = idx + 5;
      const vEnd = findMatchingBrace(s, vStart);
      if (vEnd === -1) break;
      const val = parseMathCore(s.slice(vStart + 1, vEnd), toArabic);
      const html = `<span class="math-sqrt"><span class="rad">√</span><span class="radicand">${val}</span></span>`;
      s = s.slice(0, idx) + stash(html) + s.slice(vEnd + 1);
    }

    // Symbolic replacements
    s = s
      .replace(/\\Delta/g, 'Δ')
      .replace(/\\Phi/g, 'Φ')
      .replace(/\\Omega/g, 'Ω')
      .replace(/\\theta/g, 'θ')
      .replace(/\\tau/g, 'τ')
      .replace(/\\varepsilon/g, 'ε')
      .replace(/\\sin/g, 'sin')
      .replace(/\\cos/g, 'cos')
      .replace(/\\tan/g, 'tan')
      .replace(/\\log/g, 'log')
      .replace(/\\int/g, '∫')
      .replace(/\\neq/g, '≠')
      .replace(/\\leq/g, '≤')
      .replace(/\\geq/g, '≥')
      .replace(/\\times/g, '×')
      .replace(/\\div/g, '÷')
      .replace(/\\pm/g, '±')
      .replace(/\\\%/g, '%')
      .replace(/<=>/g, '⇌')
      .replace(/->/g, '→')
      .replace(/\+-/g, '±')
      .replace(/\*/g, '×')
      .replace(/ - /g, ' − ');

    // Escape remaining HTML safely
    s = escHtml(s);

    // Superscripts ^{...} or ^x
    s = s.replace(/\^\{([^}]+)\}/g, (_, g) => `<sup>${g}</sup>`);
    s = s.replace(/\^([A-Za-z0-9+\-]+)/g, (_, g) => `<sup>${g}</sup>`);

    // Subscripts _{...} or _x (ensuring H_2O keeps O intact!)
    s = s.replace(/_\{([^}]+)\}/g, (_, g) => `<sub>${g}</sub>`);
    s = s.replace(/_([A-Za-z0-9]+)/g, (match, g) => {
      // Handle chemical formulas like H_2O -> sub(2) + O
      const m = g.match(/^(\d+)([A-Za-z]+)$/);
      if (m) return `<sub>${m[1]}</sub>${m[2]}`;
      return `<sub>${g}</sub>`;
    });

    // Optional Arabic illustrative variables toggle (x -> س, y -> ص) for pure algebra equations
    if (toArabic && !/[HCON]|log|sin|cos|tan|pH|DNA|RNA/.test(raw)) {
      s = s
        .replace(/(\d|\b)x\b/g, '$1س')
        .replace(/(\d|\b)y\b/g, '$1ص');
    }

    // Restore stashed HTML fragments
    tokens.forEach((html, i) => {
      s = s.replace(`\uE000${i}\uE001`, html);
    });
    return s;
  }

  function formatEquationHtml(raw) {
    const isArabic = state.symbolMode === 'arabic' && !/[HCON]|log|sin|cos|tan|pH|mol/.test(raw);
    const inner = parseMathCore(raw, state.symbolMode === 'arabic');
    return `<span class="math-iso${isArabic ? ' rtl-math' : ''}" dir="${isArabic ? 'rtl' : 'ltr'}">${inner}</span>`;
  }

  function formatMixedTextbook(text) {
    if (!text) return '';
    // Split on $...$ math segments safely
    const parts = String(text).split(/\$([^$]+)\$/g);
    return parts.map((part, idx) => {
      if (idx % 2 === 1) {
        return formatEquationHtml(part);
      }
      // Escape prose, then support **bold** and `code`
      let p = escHtml(part);
      p = p.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      p = p.replace(/`([^`]+)`/g, (_, code) => `<span class="math-iso" dir="ltr">${escHtml(code)}</span>`);
      p = p.replace(/\n/g, '<br>');
      return p;
    }).join('');
  }

  // Expose helper for quick verification if needed
  window.UFUQ_FORMAT = { formatMixedTextbook, formatEquationHtml };

  // --- Theme & Symbol Mode ---
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('ufuq_theme', theme);
    const btn = $('themeToggleBtn');
    if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
  }

  function applySymbolMode(mode) {
    state.symbolMode = mode;
    localStorage.setItem('ufuq_sym', mode);
    const lbl = $('symbolToggleLabel');
    const btn = $('symbolToggleBtn');
    if (lbl) lbl.textContent = mode === 'latin' ? 'x, y' : 'س، ص';
    if (btn) btn.title = mode === 'latin' ? 'الوضع الحالي: رموز الكتاب المطور (x, y)' : 'الوضع الحالي: المرادف العربي التوضيحي (س، ص)';
    renderLessonPanel();
    renderSymbolRef();
    renderSymbolCheck();
    if (state.quiz && state.quiz.active) renderQuizQuestion();
  }

  // --- Navigation ---
  function switchView(viewName) {
    state.view = viewName;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${viewName}`));
    document.querySelectorAll('.nav-tab').forEach(t => t.classList.toggle('active', t.dataset.view === viewName));
    if (viewName === 'studio') {
      renderStudio();
      drawExplainerCard();
    } else if (viewName === 'ai') {
      updateChatContextLabel();
      renderQuizHistory();
    } else if (viewName === 'teacher') {
      renderSymbolCheck();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // --- 1. Curriculum View ---
  function renderGrades() {
    const strip = $('gradeStrip');
    strip.innerHTML = DATA.grades.map(g => `
      <button class="grade-chip ${g.id === state.gradeId ? 'active' : ''}" data-grade="${g.id}" role="tab" aria-selected="${g.id === state.gradeId}">
        <span class="g-num">${escHtml(g.short)}</span>
        <span class="g-meta">${escHtml(g.stage)} • ${g.subjects.length} مواد</span>
      </button>
    `).join('');

    strip.querySelectorAll('.grade-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.gradeId = btn.dataset.grade;
        state.fieldId = 'all';
        state.subjectId = getGrade(state.gradeId).subjects[0].id;
        renderGrades();
        renderFields();
        renderSubjects();
        renderLessonPanel();
        updateChatContextLabel();
      });
    });

    const g = getGrade();
    const link = $('minhajiGradeLink');
    if (link) link.href = g.minhajiUrl || 'https://minhaji.net/';
    const note = $('gradeNote');
    if (note) {
      if (g.note) {
        note.style.display = 'block';
        note.innerHTML = `<strong>📌 ملاحظة المنهاج:</strong> ${escHtml(g.note)}`;
      } else {
        note.style.display = 'none';
      }
    }
  }

  function renderFields() {
    const strip = $('fieldStrip');
    if (state.gradeId !== 'g12') {
      strip.style.display = 'none';
      return;
    }
    strip.style.display = 'flex';
    strip.innerHTML = DATA.fields12.map(f => `
      <button class="field-chip ${f.id === state.fieldId ? 'active' : ''}" data-field="${f.id}">${escHtml(f.label)}</button>
    `).join('');
    strip.querySelectorAll('.field-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.fieldId = btn.dataset.field;
        renderFields();
        renderSubjects();
        renderLessonPanel();
      });
    });
  }

  function getFilteredSubjects() {
    const g = getGrade();
    const q = state.search.trim().toLowerCase();
    return g.subjects.filter(s => {
      if (state.gradeId === 'g12' && state.fieldId !== 'all') {
        if (!s.fields || !s.fields.includes(state.fieldId)) return false;
      }
      if (q) {
        const hay = [s.name, s.tag, ...s.sem1, ...s.sem2].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderSubjects() {
    const grid = $('subjectsGrid');
    const subs = getFilteredSubjects();
    if (!subs.length) {
      grid.innerHTML = `<div class="card" style="grid-column:1/-1"><p class="muted" style="margin:0">لا توجد مواد تطابق البحث الحالي.</p></div>`;
      return;
    }
    if (!subs.some(s => s.id === state.subjectId)) {
      state.subjectId = subs[0].id;
    }
    grid.innerHTML = subs.map(s => `
      <button class="subject-card ${s.id === state.subjectId ? 'active' : ''}" data-sub="${s.id}">
        <div class="subject-top">
          <h4 class="subject-name">${escHtml(s.name)}</h4>
          <span class="badge ${s.category === 'وزاري' ? 'badge-accent' : s.category === 'مهني' ? 'badge-info' : 'badge-primary'}">${escHtml(s.tag)}</span>
        </div>
        <div class="subject-meta">الفصل الأول: ${s.sem1.length} وحدات • الفصل الثاني: ${s.sem2.length} وحدات</div>
      </button>
    `).join('');

    grid.querySelectorAll('.subject-card').forEach(btn => {
      btn.addEventListener('click', () => {
        state.subjectId = btn.dataset.sub;
        renderSubjects();
        renderLessonPanel();
        updateChatContextLabel();
        $('lessonPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  }

  function renderLessonPanel() {
    const panel = $('lessonPanel');
    const g = getGrade();
    const s = getSubject();
    if (!s) return;

    panel.innerHTML = `
      <div class="lesson-header">
        <div>
          <span class="badge badge-primary mb-1">${escHtml(g.name)} • ${escHtml(s.tag)}</span>
          <h3 class="lesson-title">${escHtml(s.name)}</h3>
        </div>
        <div class="lesson-actions">
          <button class="btn btn-primary btn-sm" id="askAiSubjectBtn">🤖 اسأل المساعد</button>
          <button class="btn btn-sm" id="startQuizSubjectBtn">📝 اختبار المادة</button>
          <button class="btn btn-sm" id="openStudioSubjectBtn">🎙️ صورة ناطقة</button>
          <a class="btn btn-sm" href="${escHtml(g.minhajiUrl || 'https://minhaji.net/')}" target="_blank" rel="noopener">↗ منهاجي</a>
        </div>
      </div>

      <div class="sem-grid">
        <div class="sem-box">
          <h4>الفصل الدراسي الأول</h4>
          <ul>${s.sem1.map(u => `<li>${escHtml(u)}</li>`).join('')}</ul>
        </div>
        <div class="sem-box">
          <h4>الفصل الدراسي الثاني</h4>
          <ul>${s.sem2.map(u => `<li>${escHtml(u)}</li>`).join('')}</ul>
        </div>
      </div>

      <div class="callout callout-explain">
        <h4>💡 شرح مفصّل محلول (برموز الكتاب الدقيقة)</h4>
        <div>${formatMixedTextbook(s.explain)}</div>
      </div>

      <div class="callout callout-summary">
        <h4>📌 ملخص جاهز للامتحان</h4>
        <div>${formatMixedTextbook(s.summary)}</div>
      </div>

      <div class="callout callout-warn">
        <h4>⚠️ خطأ شائع يجب تجنّبه</h4>
        <div>${formatMixedTextbook(s.mistake)}</div>
      </div>
    `;

    $('askAiSubjectBtn').addEventListener('click', () => {
      switchView('ai');
      activateAiTab('assistant');
      $('chatInput').value = `اشرح لي أهم قاعدة في مادة ${s.name} لصف ${g.name} مع مثال محلول`;
      $('chatInput').focus();
    });
    $('startQuizSubjectBtn').addEventListener('click', () => {
      switchView('ai');
      activateAiTab('quiz');
      $('quizGrade').value = g.id;
      populateSubjectSelect($('quizSubject'), g.id);
      $('quizSubject').value = s.id;
      startQuiz();
    });
    $('openStudioSubjectBtn').addEventListener('click', () => {
      switchView('studio');
      if (s.name.includes('فيزياء')) selectDiagram('ohm-law');
      else if (s.name.includes('كيمياء')) selectDiagram('water-eq');
      else if (s.name.includes('حياتية') || s.name.includes('العلوم')) selectDiagram('cell-plant');
      else if (s.name.includes('عربية')) selectDiagram('arabic-vowels');
      else selectDiagram('linear-fn');
    });
  }

  // --- 2. Talking SVG Studio ---
  function renderDiagramList() {
    const list = $('diagramList');
    list.innerHTML = DATA.diagrams.map(d => `
      <button class="diagram-chip ${d.id === state.activeDiagramId ? 'active' : ''}" data-diag="${d.id}">
        ${escHtml(d.title)}
      </button>
    `).join('');
    list.querySelectorAll('.diagram-chip').forEach(btn => {
      btn.addEventListener('click', () => selectDiagram(btn.dataset.diag));
    });
  }

  function selectDiagram(id) {
    stopNarration();
    state.activeDiagramId = id;
    state.activeStepIdx = 0;
    renderStudio();
  }

  function getDiagram() {
    return DATA.diagrams.find(d => d.id === state.activeDiagramId) || DATA.diagrams[0];
  }

  function buildDiagramSvg(d) {
    const active = state.activeStepIdx + 1;
    const hs = (n, cx, cy) => `
      <g class="hotspot-btn" data-step="${n - 1}" role="button" aria-label="خطوة ${n}">
        <circle cx="${cx}" cy="${cy}" r="14" fill="${active === n ? '#b77f1a' : '#0f5c4d'}" stroke="#fff" stroke-width="2.5"/>
        <text x="${cx}" y="${cy + 5}" text-anchor="middle" fill="#fff" font-size="13" font-weight="700" font-family="sans-serif">${n}</text>
      </g>`;

    if (d.type === 'interactive-linear') {
      const m = state.linearM;
      const b = state.linearB;
      // Map math [-5,5] to SVG [40..360] x [20..240]
      const mx = x => 200 + x * 28;
      const my = y => 130 - y * 20;
      const x1 = -5.5, x2 = 5.5;
      const y1 = m * x1 + b, y2 = m * x2 + b;
      return `
      <svg viewBox="0 0 400 260" xmlns="http://www.w3.org/2000/svg">
        <rect width="400" height="260" rx="14" fill="#f9fbf9"/>
        <g stroke="#dce4dd" stroke-width="1">
          ${[-4,-2,2,4].map(k => `<line x1="${mx(k)}" y1="15" x2="${mx(k)}" y2="245"/>`).join('')}
          ${[-4,-2,2,4].map(k => `<line x1="30" y1="${my(k)}" x2="370" y2="${my(k)}"/>`).join('')}
        </g>
        <line x1="30" y1="130" x2="370" y2="130" stroke="#30423d" stroke-width="2"/>
        <line x1="200" y1="15" x2="200" y2="245" stroke="#30423d" stroke-width="2"/>
        <text x="368" y="122" font-size="13" font-weight="700" fill="#172320">x</text>
        <text x="208" y="25" font-size="13" font-weight="700" fill="#172320">y</text>
        <line x1="${mx(x1)}" y1="${my(y1)}" x2="${mx(x2)}" y2="${my(y2)}" stroke="#0f5c4d" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="${mx(0)}" cy="${my(b)}" r="6" fill="#b77f1a" stroke="#fff" stroke-width="2"/>
        <rect x="14" y="12" width="146" height="32" rx="8" fill="#0f5c4d"/>
        <text x="87" y="33" text-anchor="middle" fill="#fff" font-size="14" font-weight="700" font-family="serif">y = ${m}x ${b >= 0 ? '+ ' + b : '− ' + Math.abs(b)}</text>
        ${hs(1, mx(2), Math.max(30, Math.min(230, my(m * 2 + b))))}
        ${hs(2, mx(0) + 22, Math.max(30, Math.min(230, my(b))))}
        ${hs(3, 345, 225)}
      </svg>`;
    }

    if (d.type === 'interactive-ohm') {
      const I = (state.ohmV / state.ohmR).toFixed(2);
      return `
      <svg viewBox="0 0 400 260" xmlns="http://www.w3.org/2000/svg">
        <rect width="400" height="260" rx="14" fill="#f9fbf9"/>
        <rect x="65" y="55" width="270" height="150" rx="18" fill="none" stroke="#0f5c4d" stroke-width="5"/>
        <!-- Battery -->
        <rect x="155" y="185" width="90" height="38" rx="8" fill="#f9fbf9"/>
        <line x1="185" y1="186" x2="185" y2="222" stroke="#b77f1a" stroke-width="7"/>
        <line x1="210" y1="195" x2="210" y2="213" stroke="#172320" stroke-width="4"/>
        <text x="198" y="242" text-anchor="middle" font-size="13" font-weight="700" fill="#172320">V = ${state.ohmV} V</text>
        <!-- Resistor -->
        <rect x="145" y="36" width="110" height="38" rx="8" fill="#e0f0ec" stroke="#0f5c4d" stroke-width="2.5"/>
        <text x="200" y="60" text-anchor="middle" font-size="14" font-weight="700" fill="#0f5c4d">R = ${state.ohmR} Ω</text>
        <!-- Current pill -->
        <rect x="275" y="112" width="104" height="34" rx="17" fill="#b77f1a"/>
        <text x="327" y="134" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">I = ${I} A</text>
        ${hs(1, 138, 205)}
        ${hs(2, 128, 55)}
        ${hs(3, 65, 130)}
      </svg>`;
    }

    if (d.type === 'svg-chem') {
      return `
      <svg viewBox="0 0 400 260" xmlns="http://www.w3.org/2000/svg">
        <rect width="400" height="260" rx="14" fill="#f9fbf9"/>
        <rect x="24" y="88" width="136" height="84" rx="14" fill="#e6f1f8" stroke="#1f5c85" stroke-width="2"/>
        <text x="92" y="134" text-anchor="middle" font-size="20" font-weight="700" fill="#1f5c85" font-family="serif">CO₂ + H₂O</text>
        <text x="200" y="137" text-anchor="middle" font-size="30" font-weight="700" fill="#0f5c4d">⇌</text>
        <rect x="240" y="88" width="136" height="84" rx="14" fill="#e0f0ec" stroke="#0f5c4d" stroke-width="2"/>
        <text x="308" y="134" text-anchor="middle" font-size="21" font-weight="700" fill="#0f5c4d" font-family="serif">H₂CO₃</text>
        <text x="200" y="210" text-anchor="middle" font-size="13" fill="#4c5f5a">تفاعل متزن: عدد الذرات متساوٍ في الطرفين (C=1, H=2, O=3)</text>
        ${hs(1, 92, 74)}
        ${hs(2, 200, 74)}
        ${hs(3, 308, 74)}
      </svg>`;
    }

    if (d.type === 'svg-quadratic') {
      return `
      <svg viewBox="0 0 400 260" xmlns="http://www.w3.org/2000/svg">
        <rect width="400" height="260" rx="14" fill="#f9fbf9"/>
        <rect x="45" y="26" width="310" height="52" rx="12" fill="#0f5c4d"/>
        <text x="200" y="59" text-anchor="middle" font-size="20" font-weight="700" fill="#fff" font-family="serif">ax² + bx + c = 0</text>
        <rect x="45" y="102" width="310" height="52" rx="12" fill="#faf1de" stroke="#b77f1a" stroke-width="2"/>
        <text x="200" y="135" text-anchor="middle" font-size="19" font-weight="700" fill="#7a530d" font-family="serif">Δ = b² − 4ac</text>
        <rect x="45" y="178" width="310" height="56" rx="12" fill="#e0f0ec" stroke="#0f5c4d" stroke-width="2"/>
        <text x="200" y="213" text-anchor="middle" font-size="19" font-weight="700" fill="#0f5c4d" font-family="serif">x = (−b ± √Δ) / 2a</text>
        ${hs(1, 355, 52)}
        ${hs(2, 355, 128)}
        ${hs(3, 355, 206)}
      </svg>`;
    }

    if (d.type === 'svg-cell') {
      return `
      <svg viewBox="0 0 400 260" xmlns="http://www.w3.org/2000/svg">
        <rect width="400" height="260" rx="14" fill="#f9fbf9"/>
        <rect x="60" y="34" width="280" height="192" rx="44" fill="#d9efe3" stroke="#0f5c4d" stroke-width="9"/>
        <rect x="76" y="50" width="248" height="160" rx="34" fill="#eef8f2" stroke="#35b493" stroke-width="3" stroke-dasharray="6 4"/>
        <circle cx="165" cy="130" r="36" fill="#e8d8f0" stroke="#5b3a70" stroke-width="3"/>
        <circle cx="165" cy="130" r="13" fill="#5b3a70"/>
        <text x="165" y="185" text-anchor="middle" font-size="12" font-weight="700" fill="#172320">النواة</text>
        <ellipse cx="268" cy="100" rx="30" ry="16" fill="#2e8b57"/>
        <ellipse cx="260" cy="158" rx="28" ry="15" fill="#2e8b57"/>
        <text x="268" y="132" text-anchor="middle" font-size="11.5" font-weight="700" fill="#0f5c4d">بلاستيدات خضراء</text>
        ${hs(1, 72, 60)}
        ${hs(2, 165, 92)}
        ${hs(3, 300, 100)}
      </svg>`;
    }

    if (d.type === 'svg-pythagoras') {
      return `
      <svg viewBox="0 0 400 260" xmlns="http://www.w3.org/2000/svg">
        <rect width="400" height="260" rx="14" fill="#f9fbf9"/>
        <polygon points="100,200 100,60 290,200" fill="#e0f0ec" stroke="#0f5c4d" stroke-width="4"/>
        <rect x="100" y="182" width="18" height="18" fill="none" stroke="#b77f1a" stroke-width="3"/>
        <text x="74" y="135" text-anchor="middle" font-size="16" font-weight="700" fill="#0f5c4d">a = 3</text>
        <text x="195" y="226" text-anchor="middle" font-size="16" font-weight="700" fill="#0f5c4d">b = 4</text>
        <text x="215" y="114" text-anchor="middle" font-size="17" font-weight="700" fill="#b77f1a">c = 5</text>
        <text x="290" y="54" text-anchor="middle" font-size="16" font-weight="700" fill="#172320" font-family="serif">c² = a² + b²</text>
        ${hs(1, 118, 182)}
        ${hs(2, 200, 130)}
        ${hs(3, 290, 84)}
      </svg>`;
    }

    if (d.type === 'svg-tawjihi') {
      return `
      <svg viewBox="0 0 400 260" xmlns="http://www.w3.org/2000/svg">
        <rect width="400" height="260" rx="14" fill="#f9fbf9"/>
        <text x="200" y="34" text-anchor="middle" font-size="15" font-weight="700" fill="#172320">مجموع التوجيهي الكلي: 1000 علامة</text>
        <rect x="35" y="64" width="99" height="84" rx="12" fill="#b77f1a"/>
        <text x="84" y="102" text-anchor="middle" font-size="22" font-weight="700" fill="#fff">30%</text>
        <text x="84" y="126" text-anchor="middle" font-size="12" fill="#fff">300 علامة</text>
        <rect x="142" y="64" width="223" height="84" rx="12" fill="#0f5c4d"/>
        <text x="253" y="102" text-anchor="middle" font-size="22" font-weight="700" fill="#fff">70%</text>
        <text x="253" y="126" text-anchor="middle" font-size="12" fill="#fff">700 علامة (4 × 175)</text>
        <text x="84" y="176" text-anchor="middle" font-size="12.5" font-weight="700" fill="#7a530d">الحادي عشر</text>
        <text x="253" y="176" text-anchor="middle" font-size="12.5" font-weight="700" fill="#0f5c4d">الثاني عشر (4 حقول)</text>
        <text x="200" y="218" text-anchor="middle" font-size="12" fill="#4c5f5a">الصحي • العلوم والهندسة • الإنسانية • الأعمال + مسار BTEC</text>
        ${hs(1, 84, 54)}
        ${hs(2, 253, 54)}
        ${hs(3, 200, 198)}
      </svg>`;
    }

    // Arabic vowels ladder
    return `
    <svg viewBox="0 0 400 260" xmlns="http://www.w3.org/2000/svg">
      <rect width="400" height="260" rx="14" fill="#f9fbf9"/>
      <rect x="40" y="28" width="320" height="44" rx="10" fill="#0f5c4d"/>
      <text x="200" y="56" text-anchor="middle" font-size="15" font-weight="700" fill="#fff">1. الكسرة (الأقوى) ← نبرة (ئـ) مثل: بِئْر</text>
      <rect x="65" y="86" width="270" height="44" rx="10" fill="#1f5c85"/>
      <text x="200" y="114" text-anchor="middle" font-size="15" font-weight="700" fill="#fff">2. الضمة ← واو (ؤ) مثل: مُؤْمِن</text>
      <rect x="90" y="144" width="220" height="44" rx="10" fill="#b77f1a"/>
      <text x="200" y="172" text-anchor="middle" font-size="15" font-weight="700" fill="#fff">3. الفتحة ← ألف (أ) مثل: سَأَلَ</text>
      <rect x="115" y="202" width="170" height="38" rx="10" fill="#6c7e79"/>
      <text x="200" y="226" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">4. السكون (الأضعف)</text>
      ${hs(1, 360, 50)}
      ${hs(2, 335, 108)}
      ${hs(3, 285, 221)}
    </svg>`;
  }

  function renderStudio() {
    renderDiagramList();
    const d = getDiagram();
    $('diagramTitle').textContent = d.title;
    $('diagramMeta').textContent = d.subject;
    const svgStage = $('svgStage');
    svgStage.innerHTML = buildDiagramSvg(d);
    svgStage.querySelectorAll('.hotspot-btn').forEach(el => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.step);
        state.activeStepIdx = idx;
        renderStudio();
        speakText(d.steps[idx].text);
      });
    });

    // Interactive Sliders
    const sp = $('sliderControls');
    if (d.type === 'interactive-linear') {
      sp.style.display = 'grid';
      sp.innerHTML = `
        <div class="slider-row">
          <span style="min-width:68px">الميل m: <strong>${state.linearM}</strong></span>
          <input id="slM" type="range" min="-3" max="3" step="0.5" value="${state.linearM}">
        </div>
        <div class="slider-row">
          <span style="min-width:68px">المقطع b: <strong>${state.linearB}</strong></span>
          <input id="slB" type="range" min="-4" max="4" step="0.5" value="${state.linearB}">
        </div>`;
      $('slM').addEventListener('input', e => { state.linearM = Number(e.target.value); svgStage.innerHTML = buildDiagramSvg(d); });
      $('slB').addEventListener('input', e => { state.linearB = Number(e.target.value); svgStage.innerHTML = buildDiagramSvg(d); });
    } else if (d.type === 'interactive-ohm') {
      sp.style.display = 'grid';
      sp.innerHTML = `
        <div class="slider-row">
          <span style="min-width:86px">الجهد V: <strong>${state.ohmV}V</strong></span>
          <input id="slV" type="range" min="3" max="24" step="1" value="${state.ohmV}">
        </div>
        <div class="slider-row">
          <span style="min-width:86px">المقاومة R: <strong>${state.ohmR}Ω</strong></span>
          <input id="slR" type="range" min="1" max="12" step="1" value="${state.ohmR}">
        </div>`;
      $('slV').addEventListener('input', e => { state.ohmV = Number(e.target.value); svgStage.innerHTML = buildDiagramSvg(d); });
      $('slR').addEventListener('input', e => { state.ohmR = Number(e.target.value); svgStage.innerHTML = buildDiagramSvg(d); });
    } else {
      sp.style.display = 'none';
    }

    const stepsList = $('stepsList');
    stepsList.innerHTML = d.steps.map((st, idx) => `
      <div class="step-card ${idx === state.activeStepIdx ? 'active' : ''}" data-step="${idx}">
        <span class="step-num">${st.n}</span>
        <div>
          <strong style="font-size:14px">${escHtml(st.title)}</strong>
          <p class="muted" style="margin:3px 0 0">${escHtml(st.text)}</p>
        </div>
      </div>
    `).join('');
    stepsList.querySelectorAll('.step-card').forEach(card => {
      card.addEventListener('click', () => {
        const idx = Number(card.dataset.step);
        state.activeStepIdx = idx;
        renderStudio();
        speakText(d.steps[idx].text);
      });
    });
  }

  function speakText(text, onDone) {
    stopNarration();
    const badge = $('voiceStatusBadge');
    const clean = String(text || '').replace(/\$/g, '').replace(/\\[a-zA-Z]+/g, ' ');
    if ('speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = 'ar-JO';
      utter.rate = Number($('voiceRate')?.value || 1);
      const voices = speechSynthesis.getVoices();
      const arVoice = voices.find(v => v.lang && v.lang.startsWith('ar'));
      if (arVoice) {
        utter.voice = arVoice;
        if (badge) badge.textContent = '🔊 جاري القراءة الصوتية...';
      } else {
        if (badge) badge.textContent = '👁 عرض بصري متزامن (لا يوجد صوت عربي في الجهاز)';
      }
      utter.onend = () => {
        if (badge) badge.textContent = 'جاهز للنطق الصوتي';
        if (onDone) onDone();
      };
      utter.onerror = () => {
        if (badge) badge.textContent = 'عرض بصري متزامن';
        if (onDone) onDone();
      };
      try {
        speechSynthesis.speak(utter);
      } catch {
        if (onDone) state.narrationTimer = setTimeout(onDone, 3200);
      }
      if (!arVoice && onDone) {
        clearTimeout(state.narrationTimer);
        state.narrationTimer = setTimeout(onDone, 3600);
      }
    } else {
      if (badge) badge.textContent = '👁 عرض بصري متزامن';
      if (onDone) state.narrationTimer = setTimeout(onDone, 3200);
    }
  }

  function stopNarration() {
    clearTimeout(state.narrationTimer);
    if ('speechSynthesis' in window) {
      try { speechSynthesis.cancel(); } catch {}
    }
    const badge = $('voiceStatusBadge');
    if (badge) badge.textContent = 'جاهز للنطق الصوتي';
  }

  function playAllSteps() {
    const d = getDiagram();
    let idx = 0;
    const run = () => {
      if (idx >= d.steps.length) {
        showToast('انتهى شرح المخطط');
        return;
      }
      state.activeStepIdx = idx;
      renderStudio();
      const current = d.steps[idx].text;
      idx++;
      speakText(current, () => {
        state.narrationTimer = setTimeout(run, 450);
      });
    };
    run();
  }

  // Custom Explainer Card PNG Generator
  function drawExplainerCard() {
    const canvas = $('explainerCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const title = $('cardTitle')?.value || 'درس تعليمي';
    const subject = $('cardSubject')?.value || 'المنهج الأردني';
    const formula = $('cardFormula')?.value || '';
    const theme = $('cardTheme')?.value || 'emerald';
    const points = ($('cardPoints')?.value || '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 5);

    const palettes = {
      emerald: ['#0f5c4d', '#08362e', '#f2c96b'],
      navy: ['#1b3f6b', '#0d223c', '#7ec4f2'],
      amber: ['#8f5d10', '#4f3206', '#f7d589']
    };
    const [c1, c2, acc] = palettes[theme] || palettes.emerald;

    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle decorative circle
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.arc(120, 110, 190, 0, Math.PI * 2);
    ctx.fill();

    // Inner sheet
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.beginPath();
    ctx.roundRect(48, 48, canvas.width - 96, canvas.height - 96, 28);
    ctx.fill();

    // Accent bar
    ctx.fillStyle = acc;
    ctx.fillRect(48, 48, canvas.width - 96, 14);

    // Header text (RTL)
    ctx.textAlign = 'right';
    ctx.fillStyle = c1;
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(subject, canvas.width - 88, 116);

    ctx.fillStyle = '#172320';
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(title, canvas.width - 88, 174);

    // Formula box
    let yStart = 230;
    if (formula.trim()) {
      ctx.fillStyle = '#eef3ef';
      ctx.beginPath();
      ctx.roundRect(88, 206, canvas.width - 176, 86, 18);
      ctx.fill();
      ctx.strokeStyle = c1;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = c1;
      ctx.font = 'bold 40px serif';
      const cleanF = formula.replace(/\*/g, '×').replace(/<=>/g, '⇌').replace(/->/g, '→');
      ctx.fillText(cleanF, canvas.width / 2, 262);
      yStart = 342;
    }

    // Bullet points
    ctx.textAlign = 'right';
    points.forEach((pt, idx) => {
      const y = yStart + idx * 58;
      if (y > 590) return;
      ctx.fillStyle = c1;
      ctx.beginPath();
      ctx.arc(canvas.width - 102, y - 9, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(String(idx + 1), canvas.width - 102, y - 3);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#1f2e2a';
      ctx.font = '600 25px sans-serif';
      ctx.fillText(pt.slice(0, 62), canvas.width - 134, y - 2);
    });

    // Footer
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6c7e79';
    ctx.font = '600 18px sans-serif';
    ctx.fillText('أُفُق التعليمي | المنهج الأردني الذكي', 88, canvas.height - 68);
  }

  // --- 3. AI Assistant ---
  function updateChatContextLabel() {
    const g = getGrade();
    const s = getSubject();
    const lbl = $('chatContextLabel');
    if (lbl) lbl.textContent = `${g.short} • ${s.name}`;
    const badge = $('aiModeBadge');
    if (badge) {
      if (state.geminiKey) {
        badge.textContent = `Gemini حي (${state.geminiModel})`;
        badge.className = 'badge badge-success';
      } else {
        badge.textContent = 'قاعدة معرفية محلية موثّقة';
        badge.className = 'badge badge-info';
      }
    }
    const qp = $('quickPrompts');
    if (qp) {
      qp.innerHTML = [
        `اشرح ملخص ${s.name}`,
        `ما الخطأ الشائع في ${s.name}؟`,
        `أعطني مثالاً محلولاً`,
        `خطتي الدراسية لهذا الفصل`
      ].map(txt => `<button class="btn btn-sm" data-qp="${escHtml(txt)}">${escHtml(txt)}</button>`).join('');
      qp.querySelectorAll('[data-qp]').forEach(b => {
        b.addEventListener('click', () => {
          $('chatInput').value = b.dataset.qp;
          sendChat();
        });
      });
    }
  }

  function appendChatMsg(role, text, imgUrl) {
    const log = $('chatLog');
    const div = document.createElement('div');
    div.className = `chat-msg ${role}`;
    if (role === 'user') {
      div.innerHTML = `<div>${escHtml(text)}</div>${imgUrl ? `<img src="${imgUrl}" class="chat-img-preview" alt="صورة السؤال">` : ''}`;
    } else {
      div.innerHTML = `
        <div>${formatMixedTextbook(text)}</div>
        <div class="chat-msg-actions">
          <button class="btn btn-sm speak-ai-btn">🔊 استماع</button>
          <button class="btn btn-sm copy-ai-btn">📋 نسخ</button>
          <button class="btn btn-sm studio-ai-btn">🎙️ فتح صورة ناطقة</button>
        </div>`;
      div.querySelector('.speak-ai-btn').addEventListener('click', () => speakText(text));
      div.querySelector('.copy-ai-btn').addEventListener('click', () => {
        navigator.clipboard?.writeText(text);
        showToast('تم نسخ الإجابة');
      });
      div.querySelector('.studio-ai-btn').addEventListener('click', () => switchView('studio'));
    }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function localAiReply(question) {
    const g = getGrade();
    const s = getSubject();
    const q = question.toLowerCase();

    if (/ملخص|تلخيص|راجع/.test(q)) {
      return `**ملخص ${s.name} – ${g.name}**\n${s.summary}\n\n**الوحدات الأساسية:**\n• الفصل الأول: ${s.sem1.slice(0, 2).join('، ')}.\n• الفصل الثاني: ${s.sem2.slice(0, 2).join('، ')}.`;
    }
    if (/خطأ|أخطاء|انتبه/.test(q)) {
      return `**أبرز خطأ شائع في ${s.name} (${g.name}):**\n${s.mistake}\n\n**النصيحة:**\n${s.summary}`;
    }
    if (/خطة|جدول|دراسة/.test(q)) {
      return `**خطة دراسة مقترحة لمادة ${s.name} (${g.name}):**\n1. اقرأ وحدات الفصل الأول بالترتيب: ${s.sem1.join(' ← ')}.\n2. خصص 20 دقيقة يومياً للشرح وحل مثال واحد بيدك.\n3. اختبر نفسك أسبوعياً من تبويب **الاختبارات التفاعلية** وراجع أخطاءك فقط.`;
    }
    if (/أوم|مقاومة|تيار|جهد/.test(q)) {
      return `**قانون أوم (الفيزياء):**\nيربط الجهد بالتيار والمقاومة: $V = I * R$.\nمثال: إذا كان $R = 4\\,\\Omega$ و $I = 3\\,A$ فإن $V = 3 * 4 = 12\\,V$.\nيمكنك تحريك القيم مباشرةً في **أستوديو الصور** ← قانون أوم.`;
    }
    if (/تربيعية|معادلة|مميز|تحليل/.test(q)) {
      return `**حل المعادلة التربيعية:**\nالصورة القياسية $ax^2 + bx + c = 0$.\nالقانون العام: $x = \\frac{-b +- \\sqrt{b^2 - 4ac}}{2a}$.\nمثال: $x^2 - 5x + 6 = 0$ ← $(x - 2)(x - 3) = 0$ ← الحلان $x = 2$ أو $x = 3$.`;
    }
    if (/توجيهي|30|70|حقول|btec|حادي|أول ثانوي|رياضيات|إنجليزي|انجليزي/.test(q)) {
      return `**آخر تحديث رسمي للتوجيهي الأردني (جيل 2010+ • 2026/2027):**\n• **الحادي عشر (30% = 300 علامة):** العربية (**90**)، الرياضيات (**80**) بدل الإنجليزية، التربية الإسلامية (**70**)، تاريخ الأردن (**60**). (أما الإنجليزية والعلوم والمهارات الرقمية والثقافة المالية فمواد مدرسية غير وزارية في الحادي عشر).\n• **الثاني عشر (70% = 700 علامة):** 3 مواد وزارية ثابتة + 1 اختيارية × 175 علامة لكل مادة، و**الإنجليزية المتقدمة ثابتة في الحقول الأربعة جميعها**.\n• **الحقول الأربعة:**\n  1) الصحي: الكيمياء + الأحياء + الإنجليزية المتقدمة (+ اختياري).\n  2) العلوم والتكنولوجيا والهندسة: الرياضيات + الفيزياء + الإنجليزية المتقدمة (+ اختياري).\n  3) اللغات والعلوم الإنسانية: العربية تخصص + الإسلامية تخصص + الإنجليزية المتقدمة (+ اختياري).\n  4) الأعمال: رياضيات الأعمال + الثقافة المالية + الإنجليزية المتقدمة (+ اختياري).`;
    }
    return `**إجابة منهجية (${g.name} – ${s.name}):**\n${s.explain}\n\n**ملخص سريع:** ${s.summary}\n\n**تنبيه:** ${s.mistake}\n\n*لتفعيل إجابات ذكاء اصطناعي حيّة لأي سؤال مفتوح أو صورة دفتر، أضف مفتاح Gemini من زر الإعدادات (⚙️) بالأعلى.*`;
  }

  async function callLiveGemini(question, imgObj) {
    const g = getGrade();
    const s = getSubject();
    const sys = `أنت معلم خبير متخصص في المنهاج الأردني (السادس – الثاني ثانوي 2026/2027). السياق الحالي: ${g.name} - ${s.name}.
قواعد إلزامية:
1. أجب بالعربية الفصحى المبسطة خطوة بخطوة.
2. ضع كل معادلة أو صيغة رياضية/كيميائية بين علامتي دولار $...$ باستخدام رموز الكتاب الدقيقة (مثل $x^2 - 5x + 6 = 0$ أو $H_2O$ أو $\\frac{a}{b}$ أو $V = I * R$).
3. لا تختلق أرقام صفحات؛ إن لم تكن متأكداً اذكر ذلك بصراحة.
4. اختم بملخص قصير وتنبيه حول خطأ شائع.`;

    const parts = [{ text: question }];
    if (imgObj) {
      parts.push({ inline_data: { mime_type: imgObj.mimeType, data: imgObj.base64 } });
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(state.geminiModel)}:generateContent?key=${encodeURIComponent(state.geminiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: sys }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0.3 }
      })
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 120)}`);
    }
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || 'لم أتمكن من قراءة الإجابة.';
  }

  async function sendChat() {
    const inp = $('chatInput');
    const q = inp.value.trim();
    if (!q && !state.pendingImg) return;
    inp.value = '';
    const img = state.pendingImg;
    state.pendingImg = null;
    $('pendingImgBar').style.display = 'none';

    appendChatMsg('user', q || 'اشرح لي السؤال في الصورة', img?.dataUrl);

    if (state.geminiKey) {
      const temp = document.createElement('div');
      temp.className = 'chat-msg ai';
      temp.textContent = 'جاري التفكير والتحقق من الرموز...';
      $('chatLog').appendChild(temp);
      $('chatLog').scrollTop = $('chatLog').scrollHeight;
      try {
        const reply = await callLiveGemini(q || 'حل هذا السؤال خطوة بخطوة', img);
        temp.remove();
        appendChatMsg('ai', reply);
      } catch (err) {
        temp.remove();
        appendChatMsg('ai', `تعذّر الاتصال بالنموذج الحي (${err.message}).\n\nإليك الإجابة المحلية الموثّقة:\n\n${localAiReply(q)}`);
      }
    } else {
      appendChatMsg('ai', localAiReply(q));
    }
  }

  function activateAiTab(tab) {
    document.querySelectorAll('[data-ai-tab]').forEach(b => b.classList.toggle('active', b.dataset.aiTab === tab));
    $('panelAssistant').style.display = tab === 'assistant' ? 'block' : 'none';
    $('panelQuiz').style.display = tab === 'quiz' ? 'block' : 'none';
  }

  // --- 4. Interactive Quiz Engine ---
  function populateGradeSelect(sel) {
    sel.innerHTML = DATA.grades.map(g => `<option value="${g.id}">${escHtml(g.name)}</option>`).join('');
  }

  function populateSubjectSelect(sel, gradeId) {
    const g = getGrade(gradeId);
    sel.innerHTML = `<option value="all">جميع مواد الصف</option>` +
      g.subjects.map(s => `<option value="${s.id}">${escHtml(s.name)}</option>`).join('');
  }

  function buildQuizPool(gradeId, subjectId) {
    let pool = DATA.quizzes.filter(q => q.grade === gradeId && (subjectId === 'all' || q.subject === subjectId));
    if (pool.length < 3) {
      const extra = DATA.quizzes.filter(q => q.grade === gradeId && !pool.includes(q));
      pool = pool.concat(extra);
    }
    if (pool.length < 3) {
      const more = DATA.quizzes.filter(q => !pool.includes(q)).slice(0, 5 - pool.length);
      pool = pool.concat(more);
    }
    return pool.slice(0, 6);
  }

  function startQuiz(customQuestions) {
    clearInterval(state.quizTimerId);
    const gradeId = $('quizGrade').value;
    const subjectId = $('quizSubject').value;
    const mode = $('quizMode').value;
    const questions = customQuestions || buildQuizPool(gradeId, subjectId);

    state.quiz = {
      active: true,
      gradeId,
      subjectId,
      mode,
      questions,
      idx: 0,
      answers: {}, // idx -> chosen option
      timeLeft: mode === 'timed' ? 240 : 0
    };

    $('quizSetupCard').style.display = 'none';
    $('quizResultCard').style.display = 'none';
    $('quizActiveCard').style.display = 'block';

    if (mode === 'timed') {
      state.quizTimerId = setInterval(() => {
        if (!state.quiz || !state.quiz.active) { clearInterval(state.quizTimerId); return; }
        state.quiz.timeLeft--;
        const tp = $('quizTimerPill');
        if (tp) {
          const m = Math.floor(state.quiz.timeLeft / 60);
          const s = String(state.quiz.timeLeft % 60).padStart(2, '0');
          tp.textContent = `⏱ ${m}:${s}`;
        }
        if (state.quiz.timeLeft <= 0) {
          clearInterval(state.quizTimerId);
          finishQuiz();
        }
      }, 1000);
    }
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    const qz = state.quiz;
    const q = qz.questions[qz.idx];
    const chosen = qz.answers[qz.idx];
    const answered = chosen !== undefined;
    const letters = ['أ', 'ب', 'ج', 'د'];
    const pct = Math.round(((qz.idx + 1) / qz.questions.length) * 100);

    $('quizActiveCard').innerHTML = `
      <div class="flex-wrap" style="justify-content:space-between">
        <span class="badge badge-primary">سؤال ${qz.idx + 1} من ${qz.questions.length} • ${escHtml(q.topic)}</span>
        ${qz.mode === 'timed' ? `<span id="quizTimerPill" class="timer-pill">⏱ ${Math.floor(qz.timeLeft/60)}:${String(qz.timeLeft%60).padStart(2,'0')}</span>` : '<span class="badge badge-info">نمط فوري</span>'}
      </div>
      <div class="quiz-progress"><div class="quiz-progress-bar" style="width:${pct}%"></div></div>
      <h3 style="margin:0 0 14px;font-size:17px">${formatMixedTextbook(q.q)}</h3>
      <div>
        ${q.opts.map((opt, i) => {
          let cls = 'quiz-opt';
          if (qz.mode === 'instant' && answered) {
            if (i === q.ans) cls += ' correct';
            else if (i === chosen) cls += ' wrong';
          } else if (i === chosen) {
            cls += ' selected';
          }
          return `<button class="${cls}" data-opt="${i}" ${qz.mode === 'instant' && answered ? 'disabled' : ''}>
            <span class="quiz-opt-letter">${letters[i]}</span>
            <span>${formatMixedTextbook(opt)}</span>
          </button>`;
        }).join('')}
      </div>
      ${qz.mode === 'instant' && answered ? `
        <div class="callout ${chosen === q.ans ? 'callout-explain' : 'callout-warn'}">
          <h4>${chosen === q.ans ? '✅ إجابة صحيحة!' : '❌ إجابة غير دقيقة'}</h4>
          <div>${formatMixedTextbook(q.exp)}</div>
        </div>` : ''}
      <div class="flex-wrap" style="justify-content:space-between;margin-top:14px">
        <button id="quitQuizBtn" class="btn btn-sm">إلغاء</button>
        <div class="flex-wrap">
          ${qz.idx > 0 ? '<button id="prevQBtn" class="btn btn-sm">السابق</button>' : ''}
          ${qz.idx < qz.questions.length - 1
            ? '<button id="nextQBtn" class="btn btn-primary btn-sm">التالي</button>'
            : '<button id="finishQBtn" class="btn btn-primary btn-sm">إنهاء وعرض النتيجة</button>'}
        </div>
      </div>
    `;

    $('quizActiveCard').querySelectorAll('.quiz-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        qz.answers[qz.idx] = Number(btn.dataset.opt);
        renderQuizQuestion();
      });
    });
    $('quitQuizBtn').addEventListener('click', () => {
      clearInterval(state.quizTimerId);
      state.quiz = null;
      $('quizActiveCard').style.display = 'none';
      $('quizSetupCard').style.display = 'block';
    });
    $('prevQBtn')?.addEventListener('click', () => { qz.idx--; renderQuizQuestion(); });
    $('nextQBtn')?.addEventListener('click', () => { qz.idx++; renderQuizQuestion(); });
    $('finishQBtn')?.addEventListener('click', finishQuiz);
  }

  function finishQuiz() {
    clearInterval(state.quizTimerId);
    const qz = state.quiz;
    qz.active = false;
    let correct = 0;
    const wrongQuestions = [];
    const weakTopics = {};
    qz.questions.forEach((q, i) => {
      if (qz.answers[i] === q.ans) correct++;
      else {
        wrongQuestions.push(q);
        weakTopics[q.topic] = (weakTopics[q.topic] || 0) + 1;
      }
    });
    const total = qz.questions.length;
    const pct = Math.round((correct / total) * 100);

    // Save history locally
    const hist = JSON.parse(localStorage.getItem('ufuq_quiz_history') || '[]');
    hist.unshift({
      date: new Date().toLocaleDateString('ar-JO'),
      grade: getGrade(qz.gradeId).short,
      score: `${correct}/${total}`,
      pct,
      weak: Object.keys(weakTopics)
    });
    localStorage.setItem('ufuq_quiz_history', JSON.stringify(hist.slice(0, 15)));

    $('quizActiveCard').style.display = 'none';
    const rc = $('quizResultCard');
    rc.style.display = 'block';
    rc.innerHTML = `
      <h3 style="margin:0 0 6px">نتيجتك: ${correct} من ${total} (${pct}%)</h3>
      <div class="quiz-progress"><div class="quiz-progress-bar" style="width:${pct}%"></div></div>
      ${Object.keys(weakTopics).length
        ? `<div class="callout callout-warn"><h4>🎯 تشخيص المواضيع التي تحتاج مراجعة</h4><div>${Object.keys(weakTopics).map(t => `<span class="badge badge-danger" style="margin:2px">${escHtml(t)}</span>`).join(' ')}</div></div>`
        : `<div class="callout callout-explain"><h4>🌟 أداء ممتاز!</h4><div>أجبت على جميع الأسئلة بشكل صحيح دون أخطاء.</div></div>`}
      <div class="mt-2">
        ${qz.questions.map((q, i) => `
          <div class="callout ${qz.answers[i] === q.ans ? 'callout-explain' : 'callout-warn'}" style="margin-top:8px">
            <strong>${i + 1}. ${formatMixedTextbook(q.q)}</strong>
            <div class="muted mt-1">الإجابة الصحيحة: ${formatMixedTextbook(q.opts[q.ans])} — ${formatMixedTextbook(q.exp)}</div>
          </div>`).join('')}
      </div>
      <div class="flex-wrap mt-3">
        ${wrongQuestions.length ? '<button id="retryWrongBtn" class="btn btn-accent btn-sm">🔁 إعادة الأسئلة الخاطئة فقط</button>' : ''}
        <button id="newQuizBtn" class="btn btn-primary btn-sm">اختبار جديد</button>
      </div>
    `;
    $('retryWrongBtn')?.addEventListener('click', () => startQuiz(wrongQuestions));
    $('newQuizBtn').addEventListener('click', () => {
      rc.style.display = 'none';
      $('quizSetupCard').style.display = 'block';
    });
    renderQuizHistory();
  }

  function renderQuizHistory() {
    const list = $('quizHistoryList');
    const hist = JSON.parse(localStorage.getItem('ufuq_quiz_history') || '[]');
    if (!hist.length) {
      list.innerHTML = `<p class="muted" style="margin:0">لا توجد نتائج محفوظة بعد.</p>`;
      return;
    }
    list.innerHTML = `<table class="ref-table">
      <thead><tr><th>التاريخ</th><th>الصف</th><th>النتيجة</th><th>مواضيع للمراجعة</th></tr></thead>
      <tbody>${hist.map(h => `
        <tr>
          <td>${escHtml(h.date)}</td>
          <td>${escHtml(h.grade)}</td>
          <td><strong>${escHtml(h.score)}</strong> (${h.pct}%)</td>
          <td>${h.weak?.length ? h.weak.map(escHtml).join('، ') : '—'}</td>
        </tr>`).join('')}
      </tbody></table>`;
  }

  // --- 5. Teacher Tools ---
  function generateLessonPlan() {
    const g = getGrade($('planGrade').value);
    const s = getSubject(g.id, $('planSubject').value === 'all' ? g.subjects[0].id : $('planSubject').value);
    const dur = Number($('planDuration').value) || 45;
    const topic = $('planTopic').value.trim() || s.sem1[0];
    const teacher = $('planTeacher').value.trim() || '........................';
    const out = $('planOutput');
    out.style.display = 'block';
    out.innerHTML = `
      <h3 style="margin:0 0 8px">خطة درس يومية رسمية — وزارة التربية والتعليم الأردنية</h3>
      <table class="ref-table">
        <tr><th>الصف</th><td>${escHtml(g.name)}</td><th>المبحث</th><td>${escHtml(s.name)}</td></tr>
        <tr><th>عنوان الدرس</th><td>${escHtml(topic)}</td><th>زمن الحصة</th><td>${dur} دقيقة</td></tr>
        <tr><th>المعلم/ة والمدرسة</th><td colspan="3">${escHtml(teacher)}</td></tr>
      </table>
      <h4 class="mt-2 mb-1">1. النتاجات الخاصة:</h4>
      <ul style="margin:0;padding-inline-start:20px">
        <li>أن يشرح الطالب المفهوم الأساسي في درس «${escHtml(topic)}» بدقة وباستخدام رموز الكتاب الصحيحة.</li>
        <li>أن يطبّق القاعدة أو القانون في حل تمرينين متدرجَي الصعوبة.</li>
        <li>أن يميّز الطالب الخطأ الشائع المرتبط بالدرس ويتجنّبه.</li>
      </ul>
      <h4 class="mt-2 mb-1">2. التوزيع الزمني وإجراءات التنفيذ (${dur} دقيقة):</h4>
      <ul style="margin:0;padding-inline-start:20px">
        <li><strong>التمهيد (5 د):</strong> سؤال تحفيزي مرتبط بحياة الطالب ومراجعة التعلم القبلي.</li>
        <li><strong>العرض والشرح (${Math.max(15, dur - 25)} د):</strong> عرض المثال النموذجي بالرموز المعزولة: ${formatMixedTextbook(s.explain)}</li>
        <li><strong>النشاط التطبيقي (10 د):</strong> عمل ثنائي أو مجموعات صغيرة على مسألة مشابهة.</li>
        <li><strong>التقويم الختامي والغلق (10 د):</strong> بطاقة خروج (سؤال سريع) + التأكد من معالجة الخطأ الشائع.</li>
      </ul>
      <h4 class="mt-2 mb-1">3. أدوات التقويم والاستراتيجيات:</h4>
      <p style="margin:0">التدريس المباشر، التعلم التعاوني، التفكير الناقد • سلم التقدير، قائمة الرصد، الملاحظة المنظمة.</p>
    `;
  }

  function generateExam() {
    const g = getGrade($('examGrade').value);
    const s = getSubject(g.id, $('examSubject').value === 'all' ? g.subjects[0].id : $('examSubject').value);
    const total = Number($('examTotal').value) || 40;
    const title = $('examTitle').value.trim() || 'ورقة عمل تقويمية';
    const showKey = $('examShowKey').value === 'yes';
    const pool = buildQuizPool(g.id, s.id).slice(0, 4);
    const qMark = Math.round(total / pool.length);

    const out = $('examOutput');
    out.style.display = 'block';
    out.innerHTML = `
      <h3 style="margin:0 0 6px">${escHtml(title)}</h3>
      <p class="muted" style="margin:0 0 10px">الصف: <strong>${escHtml(g.name)}</strong> • المادة: <strong>${escHtml(s.name)}</strong> • العلامة الكلية: <strong>${total}</strong> • اسم الطالب: ........................</p>
      <ol style="margin:0;padding-inline-start:20px">
        ${pool.map((q, i) => `
          <li style="margin-bottom:10px">
            <strong>${formatMixedTextbook(q.q)}</strong> <span class="muted">(${i === pool.length - 1 ? total - qMark * (pool.length - 1) : qMark} علامات)</span>
            <div class="mt-1" style="display:flex;flex-wrap:wrap;gap:14px">
              ${q.opts.map((o, oi) => `<span>(${['أ','ب','ج','د'][oi]}) ${formatMixedTextbook(o)}</span>`).join('')}
            </div>
          </li>`).join('')}
      </ol>
      ${showKey ? `
        <div class="callout callout-explain mt-2">
          <h4>🔑 نموذج الإجابة (للمعلم فقط)</h4>
          <ol style="margin:0;padding-inline-start:20px">
            ${pool.map(q => `<li>${formatMixedTextbook(q.opts[q.ans])} — <span class="muted">${formatMixedTextbook(q.exp)}</span></li>`).join('')}
          </ol>
        </div>` : ''}
    `;
  }

  function renderSymbolCheck() {
    const inp = $('rawSymbolInput');
    const out = $('symbolCheckOutput');
    if (!inp || !out) return;
    const raw = inp.value;
    // Automatically wrap raw equation snippets if user didn't put $
    const processed = raw.includes('$')
      ? raw
      : raw.replace(/((?:\\frac\{[^}]+\}\{[^}]+\}|\\sqrt\{[^}]+\}|[A-Za-z][A-Za-z0-9_^+\-*=<>\\/{}()\s]{1,}[0-9A-Za-z)]))/g, m => `$${m.trim()}$`);
    out.innerHTML = `<div class="muted mb-1"><strong>المعاينة النظيفة المطابقة للكتاب المدرسي:</strong></div><div>${formatMixedTextbook(processed)}</div>`;
  }

  function renderSymbolRef() {
    const c = $('symbolRefContainer');
    if (!c) return;
    c.innerHTML = `<table class="ref-table">
      <thead><tr><th>الفئة</th><th>الإدخال الخام / LaTeX</th><th>العرض الدقيق بالكتاب</th><th>ملاحظة</th></tr></thead>
      <tbody>${DATA.symbolRef.map(r => `
        <tr>
          <td><strong>${escHtml(r.cat)}</strong></td>
          <td dir="ltr" style="text-align:left;font-family:monospace;font-size:12.5px">${escHtml(r.raw)}</td>
          <td>${formatMixedTextbook(r.book)}</td>
          <td class="muted">${escHtml(r.note)}</td>
        </tr>`).join('')}
      </tbody></table>`;
  }

  // --- Initialization ---
  function init() {
    applyTheme(state.theme);
    applySymbolMode(state.symbolMode);

    // Nav tabs (desktop & mobile)
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Header actions
    $('themeToggleBtn').addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));
    $('symbolToggleBtn').addEventListener('click', () => {
      applySymbolMode(state.symbolMode === 'latin' ? 'arabic' : 'latin');
      showToast(state.symbolMode === 'latin' ? 'تم التبديل لرموز الكتاب المطور (x, y)' : 'تم التبديل للمرادف العربي التوضيحي (س، ص)');
    });

    // AI Settings Modal
    const dlg = $('aiSettingsDialog');
    $('openAiSettingsBtn').addEventListener('click', () => {
      $('geminiKeyInput').value = state.geminiKey;
      $('geminiModelInput').value = state.geminiModel;
      dlg.showModal();
    });
    $('closeAiDialogBtn').addEventListener('click', () => dlg.close());
    $('saveGeminiKeyBtn').addEventListener('click', () => {
      state.geminiKey = $('geminiKeyInput').value.trim();
      state.geminiModel = $('geminiModelInput').value;
      localStorage.setItem('ufuq_gemini_key', state.geminiKey);
      localStorage.setItem('ufuq_gemini_model', state.geminiModel);
      dlg.close();
      updateChatContextLabel();
      showToast(state.geminiKey ? 'تم تفعيل Gemini الحي (محفوظ محلياً)' : 'تم الحفظ في الوضع المحلي');
    });
    $('clearGeminiKeyBtn').addEventListener('click', () => {
      state.geminiKey = '';
      localStorage.removeItem('ufuq_gemini_key');
      $('geminiKeyInput').value = '';
      dlg.close();
      updateChatContextLabel();
      showToast('تم إزالة المفتاح والعودة للوضع المحلي');
    });

    // Curriculum search
    $('subjectSearch').addEventListener('input', e => {
      state.search = e.target.value;
      renderSubjects();
    });

    // Studio sub-tabs
    document.querySelectorAll('[data-studio-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.studioTab;
        document.querySelectorAll('[data-studio-tab]').forEach(b => b.classList.toggle('active', b === btn));
        $('studioInteractive').style.display = t === 'interactive' ? 'block' : 'none';
        $('studioGenerator').style.display = t === 'generator' ? 'block' : 'none';
        if (t === 'generator') drawExplainerCard();
      });
    });
    $('playAllBtn').addEventListener('click', playAllSteps);
    $('stopVoiceBtn').addEventListener('click', stopNarration);
    $('renderCardBtn').addEventListener('click', () => { drawExplainerCard(); showToast('تم تحديث البطاقة'); });
    $('speakCardBtn').addEventListener('click', () => {
      speakText(`${$('cardTitle').value}. ${$('cardPoints').value.replace(/\n/g, '. ')}`);
    });
    $('downloadCardBtn').addEventListener('click', () => {
      drawExplainerCard();
      const url = $('explainerCanvas').toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ufuq-explainer-card.png';
      a.click();
      showToast('تم تنزيل صورة الشرح PNG');
    });

    // AI sub-tabs
    document.querySelectorAll('[data-ai-tab]').forEach(btn => {
      btn.addEventListener('click', () => activateAiTab(btn.dataset.aiTab));
    });
    $('sendChatBtn').addEventListener('click', sendChat);
    $('chatInput').addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
    });
    $('clearChatBtn').addEventListener('click', () => {
      $('chatLog').innerHTML = '';
      appendChatMsg('ai', 'أهلاً بك في **مساعد أُفُق التعليمي**! اسألني عن أي درس أو قانون أو ملخص للصف المختار.');
    });
    $('attachImgBtn').addEventListener('click', () => $('chatImgInput').click());
    $('chatImgInput').addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result;
        const base64 = String(dataUrl).split(',')[1];
        state.pendingImg = { dataUrl, mimeType: file.type || 'image/jpeg', base64, name: file.name };
        const bar = $('pendingImgBar');
        bar.style.display = 'block';
        bar.textContent = `📎 تم إرفاق صورة: ${file.name}`;
      };
      reader.readAsDataURL(file);
    });

    // Teacher sub-tabs
    document.querySelectorAll('[data-teacher-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.teacherTab;
        document.querySelectorAll('[data-teacher-tab]').forEach(b => b.classList.toggle('active', b === btn));
        $('teacherPlan').style.display = t === 'plan' ? 'block' : 'none';
        $('teacherExam').style.display = t === 'exam' ? 'block' : 'none';
        $('teacherSymbols').style.display = t === 'symbols' ? 'block' : 'none';
        if (t === 'symbols') renderSymbolCheck();
      });
    });

    // Populate grade/subject dropdowns
    ['quizGrade', 'planGrade', 'examGrade'].forEach((gid, i) => {
      const sid = ['quizSubject', 'planSubject', 'examSubject'][i];
      populateGradeSelect($(gid));
      $(gid).value = state.gradeId;
      populateSubjectSelect($(sid), state.gradeId);
      $(gid).addEventListener('change', () => populateSubjectSelect($(sid), $(gid).value));
    });

    // Quiz buttons
    $('startQuizBtn').addEventListener('click', () => startQuiz());
    $('clearHistoryBtn').addEventListener('click', () => {
      localStorage.removeItem('ufuq_quiz_history');
      renderQuizHistory();
      showToast('تم مسح سجل الاختبارات');
    });

    // Teacher actions
    $('genPlanBtn').addEventListener('click', generateLessonPlan);
    $('copyPlanBtn').addEventListener('click', () => {
      navigator.clipboard?.writeText($('planOutput').innerText || '');
      showToast('تم نسخ خطة الدرس');
    });
    $('printPlanBtn').addEventListener('click', () => window.print());

    $('genExamBtn').addEventListener('click', generateExam);
    $('copyExamBtn').addEventListener('click', () => {
      navigator.clipboard?.writeText($('examOutput').innerText || '');
      showToast('تم نسخ الامتحان');
    });
    $('printExamBtn').addEventListener('click', () => window.print());

    $('checkSymbolsBtn').addEventListener('click', renderSymbolCheck);
    $('rawSymbolInput').addEventListener('input', renderSymbolCheck);
    $('sampleChemBtn').addEventListener('click', () => {
      $('rawSymbolInput').value = 'اتزان حمض الكربونيك: $CO_2 + H_2O <=> H_2CO_3$ وعدد المولات: $n = \\frac{m}{M}$';
      renderSymbolCheck();
    });
    $('samplePhysBtn').addEventListener('click', () => {
      $('rawSymbolInput').value = 'قانون أوم: $V = I * R$ والقدرة: $P = \\frac{W}{t}$ وحث فارادي: $\\varepsilon = -N * \\frac{\\Delta\\Phi}{\\Delta t}$';
      renderSymbolCheck();
    });
    $('sampleMathBtn').addEventListener('click', () => {
      $('rawSymbolInput').value = 'القانون العام: $x = \\frac{-b +- \\sqrt{b^2 - 4ac}}{2a}$ والتكامل: $\\int x^n dx = \\frac{x^{n+1}}{n+1} + C$';
      renderSymbolCheck();
    });

    // Guide copy system prompt
    $('copySysPromptBtn').addEventListener('click', () => {
      navigator.clipboard?.writeText($('sysPromptBox').textContent || '');
      showToast('تم نسخ تعليمات النظام الصارمة');
    });

    // Initial render
    renderGrades();
    renderFields();
    renderSubjects();
    renderLessonPanel();
    renderStudio();
    renderSymbolRef();
    updateChatContextLabel();
    appendChatMsg('ai', 'أهلاً بك في **أُفُق التعليمي | المنهج الأردني الذكي**! أنا مربوط بالصف والمادة المختارة حالياً. اسألني عن ملخص، خطأ شائع، معادلة، أو أضف مفتاح Gemini من (⚙️) للمحادثة الحية وقراءة صور الأسئلة.');

    // Register Service Worker for offline PWA
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
