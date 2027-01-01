import { CATEGORIES, DEFAULT_RATES, clone, round2 } from './constants.js';
import { calculateSession, computeAggregate } from './calculations.js';


    // =========================================================================
    // 1. CONSTANTS & DEFAULT RATES
    // =========================================================================
    // Format Czech koruna cleanly
    const formatKcz = (val) => {
      const num = round2(val || 0);
      return num.toLocaleString('cs-CZ', {
        minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
        maximumFractionDigits: 2,
      }) + ' Kč';
    };

    const getTodayISO = () => {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    const getCurrentMonthISO = () => getTodayISO().slice(0, 7);

    // =========================================================================
    // 2. APPLICATION STATE
    // =========================================================================
    let state = {
      sessions: [],
      rates: clone(DEFAULT_RATES),
      lastSeNumber: '',
      activeTab: 'sessions',
      filterMonth: getCurrentMonthISO(),
      filterSE: 'ALL',
      editingSessionId: null,
      editingRatesSnapshot: null,
      modalSessionType: 'in_person',
      deletingSessionId: null,
      cloudEnabled: false,
    };

    // Firebase references (populated only if environment provides config)
    let db = null;
    let auth = null;
    let currentUser = null;
    let appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
    let fbModules = null;

    function getFilteredSessions() {
      return state.sessions
        .filter((s) => {
          const matchMonth = state.filterMonth === 'ALL' || (s.date && s.date.startsWith(state.filterMonth));
          const matchSE = state.filterSE === 'ALL' || s.seNumber === state.filterSE;
          return matchMonth && matchSE;
        })
        .sort((a, b) => {
          if (a.date !== b.date) return b.date.localeCompare(a.date);
          return (b.createdAt || 0) - (a.createdAt || 0);
        });
    }

    // =========================================================================
    // 4. FIREBASE INITIALIZATION & SYNC
    // =========================================================================
    function updateSyncBadge(status, label) {
      const badge = document.getElementById('syncBadge');
      if (!badge) return;
      const colors = {
        synced: 'bg-emerald-50 text-emerald-700',
        syncing: 'bg-amber-50 text-amber-700',
        local: 'bg-slate-100 text-slate-600',
      };
      const dotColors = {
        synced: 'bg-emerald-500',
        syncing: 'bg-amber-500',
        local: 'bg-slate-400',
      };
      badge.className = `inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium ${colors[status] || colors.local}`;
      badge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full ${dotColors[status] || dotColors.local}"></span> ${label}`;
    }

    async function initFirebase() {
      if (typeof __firebase_config === 'undefined') {
        updateSyncBadge('local', 'Local session');
        return;
      }
      try {
        updateSyncBadge('syncing', 'Connecting...');
        const appMod = await import('https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js');
        const authMod = await import('https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js');
        const fsMod = await import('https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js');
        fbModules = { ...appMod, ...authMod, ...fsMod };

        const firebaseConfig = JSON.parse(__firebase_config);
        const app = fbModules.initializeApp(firebaseConfig);
        db = fbModules.getFirestore(app);
        auth = fbModules.getAuth(app);

        // RULE 3: Authenticate FIRST before any Firestore queries
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await fbModules.signInWithCustomToken(auth, __initial_auth_token);
        } else {
          await fbModules.signInAnonymously(auth);
        }

        currentUser = auth.currentUser;
        if (!currentUser) {
          updateSyncBadge('local', 'Local session');
          return;
        }

        state.cloudEnabled = true;
        updateSyncBadge('synced', 'Synced');
        attachFirestoreListeners();
      } catch (err) {
        console.warn('Cloud sync unavailable, using in-memory mode:', err);
        state.cloudEnabled = false;
        updateSyncBadge('local', 'Local session');
      }
    }

    function attachFirestoreListeners() {
      if (!currentUser || !db || !fbModules) return;
      const uid = currentUser.uid;

      // Listen to sessions (RULE 1 strict path, RULE 2 no complex queries)
      const sessionsCol = fbModules.collection(db, 'artifacts', appId, 'users', uid, 'sessions');
      fbModules.onSnapshot(
        sessionsCol,
        (snapshot) => {
          state.sessions = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
          renderAll();
        },
        (error) => {
          console.error('Sessions snapshot error:', error);
          showToast('Sync error loading sessions');
        }
      );

      // Listen to settings/config document
      const settingsDoc = fbModules.doc(db, 'artifacts', appId, 'users', uid, 'settings', 'config');
      fbModules.onSnapshot(
        settingsDoc,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            if (data.rates) state.rates = data.rates;
            if (typeof data.lastSeNumber === 'string') state.lastSeNumber = data.lastSeNumber;
            renderRatesForm();
            renderAll();
          }
        },
        (error) => {
          console.error('Settings snapshot error:', error);
        }
      );
    }

    async function saveSessionToStore(sessionObj) {
      if (state.cloudEnabled && currentUser && db && fbModules) {
        const ref = fbModules.doc(db, 'artifacts', appId, 'users', currentUser.uid, 'sessions', sessionObj.id);
        await fbModules.setDoc(ref, sessionObj);
      } else {
        const idx = state.sessions.findIndex((s) => s.id === sessionObj.id);
        if (idx >= 0) state.sessions[idx] = sessionObj;
        else state.sessions.push(sessionObj);
        renderAll();
      }
    }

    async function deleteSessionFromStore(id) {
      if (state.cloudEnabled && currentUser && db && fbModules) {
        const ref = fbModules.doc(db, 'artifacts', appId, 'users', currentUser.uid, 'sessions', id);
        await fbModules.deleteDoc(ref);
      } else {
        state.sessions = state.sessions.filter((s) => s.id !== id);
        renderAll();
      }
    }

    async function saveSettingsToStore() {
      if (state.cloudEnabled && currentUser && db && fbModules) {
        const ref = fbModules.doc(db, 'artifacts', appId, 'users', currentUser.uid, 'settings', 'config');
        await fbModules.setDoc(ref, {
          rates: state.rates,
          lastSeNumber: state.lastSeNumber,
        }, { merge: true });
      }
    }

    // =========================================================================
    // 5. UI HELPERS & RENDERING
    // =========================================================================
    let toastTimer = null;
    function showToast(msg) {
      const toast = document.getElementById('toast');
      document.getElementById('toastText').textContent = msg;
      toast.classList.remove('hidden');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.add('hidden'), 2800);
    }

    function setActiveTab(tab) {
      state.activeTab = tab;
      ['sessions', 'summary', 'settings'].forEach((t) => {
        document.getElementById(`view-${t}`).classList.toggle('hidden', t !== tab);
      });
      document.getElementById('filterBar').classList.toggle('hidden', tab === 'settings');

      document.querySelectorAll('.tab-btn').forEach((btn) => {
        const active = btn.dataset.tab === tab;
        btn.className = `tab-btn px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all flex items-center gap-1.5 ${
          active ? 'bg-white text-cambridge-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
        }`;
      });
      document.querySelectorAll('.tab-btn-mobile').forEach((btn) => {
        const active = btn.dataset.tab === tab;
        btn.className = `tab-btn-mobile flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${
          active ? 'text-cambridge-700' : 'text-slate-400 hover:text-slate-600'
        }`;
      });

      if (tab === 'summary') renderSummary();
      if (tab === 'settings') renderRatesForm();
    }

    function renderFilters() {
      const monthSelect = document.getElementById('filterMonth');
      const currentMonth = getCurrentMonthISO();
      const monthsSet = new Set([currentMonth]);
      state.sessions.forEach((s) => {
        if (s.date && s.date.length >= 7) monthsSet.add(s.date.slice(0, 7));
      });
      const months = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));

      monthSelect.innerHTML = `<option value="ALL">All months</option>` + months.map((m) => {
        const [y, mo] = m.split('-');
        const label = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        return `<option value="${m}">${label} (${m})</option>`;
      }).join('');
      if (state.filterMonth !== 'ALL' && !monthsSet.has(state.filterMonth)) {
        state.filterMonth = currentMonth;
      }
      monthSelect.value = state.filterMonth;

      // SE Number Filter & Datalist
      const seSelect = document.getElementById('filterSE');
      const seSet = new Set();
      state.sessions.forEach((s) => { if (s.seNumber) seSet.add(s.seNumber); });
      const seList = Array.from(seSet).sort();

      seSelect.innerHTML = `<option value="ALL">All SE numbers</option>` + seList.map((se) => `<option value="${se}">${se}</option>`).join('');
      if (state.filterSE !== 'ALL' && !seSet.has(state.filterSE)) state.filterSE = 'ALL';
      seSelect.value = state.filterSE;

      const datalist = document.getElementById('seSuggestions');
      if (datalist) {
        datalist.innerHTML = seList.map((se) => `<option value="${se}"></option>`).join('');
      }
    }

    function renderSessionsView() {
      const filtered = getFilteredSessions();
      const agg = computeAggregate(filtered, state.rates);

      document.getElementById('kpiTotalInvoice').textContent = formatKcz(agg.grandTotal);
      document.getElementById('kpiTotalSessions').textContent = agg.totalSessions;
      document.getElementById('kpiSessionsSplit').textContent = `${agg.inPersonCount} in person · ${agg.remoteCount} remote`;
      document.getElementById('kpiTotalCandidates').textContent = agg.totalCandidates;
      document.getElementById('kpiCandidateFees').textContent = formatKcz(agg.totalCandidateFees);
      document.getElementById('kpiTravelFees').textContent = formatKcz(agg.totalTravelFees);
      document.getElementById('sessionsCountLabel').textContent = `${filtered.length} ${filtered.length === 1 ? 'record' : 'records'}`;

      const listEl = document.getElementById('sessionsList');
      const emptyEl = document.getElementById('emptySessionsState');

      if (filtered.length === 0) {
        listEl.innerHTML = '';
        emptyEl.classList.remove('hidden');
        return;
      }
      emptyEl.classList.add('hidden');

      listEl.innerHTML = filtered.map((s) => {
        const calc = calculateSession(s, null, state.rates);
        const isInPerson = s.type === 'in_person';
        const badgeClass = isInPerson
          ? 'bg-cambridge-50 text-cambridge-800 border-cambridge-200'
          : 'bg-indigo-50 text-indigo-700 border-indigo-200';
        const typeLabel = isInPerson ? 'In person' : 'Remote';

        return `
          <article class="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm hover:border-slate-300 transition">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div class="space-y-1 min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-sm font-bold text-slate-900">${s.date}</span>
                  <span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">${escapeHtml(s.seNumber)}</span>
                  <span class="text-xs font-semibold px-2 py-0.5 rounded-full border ${badgeClass}">${typeLabel}</span>
                </div>
                ${isInPerson && s.venue ? `<p class="text-xs text-slate-600 truncate"><span class="font-medium text-slate-500">Venue:</span> ${escapeHtml(s.venue)}</p>` : ''}
                <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 pt-1">
                  <span>Categories: <strong class="text-slate-700">${calc.distinctCategories}</strong></span>
                  <span>Candidates: <strong class="text-slate-700">${calc.totalCandidates}</strong></span>
                  <span>Fees: <strong class="text-slate-700">${formatKcz(calc.totalCandidateFees)}</strong></span>
                  <span>Travel: <strong class="text-slate-700">${formatKcz(calc.totalTravelFee)}</strong></span>
                </div>
              </div>

              <div class="flex items-center justify-between sm:justify-end gap-4 border-t sm:border-t-0 border-slate-100 pt-3 sm:pt-0 shrink-0">
                <div class="sm:text-right">
                  <p class="text-[11px] uppercase tracking-wide text-slate-400 font-semibold">Total</p>
                  <p class="text-lg font-bold text-cambridge-800">${formatKcz(calc.sessionTotal)}</p>
                </div>
                <div class="flex items-center gap-1.5">
                  <button onclick="window.editSession('${s.id}')" class="p-2.5 rounded-xl bg-slate-100 hover:bg-cambridge-50 hover:text-cambridge-700 text-slate-600 transition" title="Edit session">
                    <i data-lucide="pencil" class="w-4 h-4"></i>
                  </button>
                  <button onclick="window.promptDeleteSession('${s.id}')" class="p-2.5 rounded-xl bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-600 transition" title="Delete session">
                    <i data-lucide="trash-2" class="w-4 h-4"></i>
                  </button>
                </div>
              </div>
            </div>
          </article>
        `;
      }).join('');

      lucide.createIcons();
    }

    function renderSummary() {
      const filtered = getFilteredSessions();
      const agg = computeAggregate(filtered, state.rates);

      const monthText = state.filterMonth === 'ALL' ? 'All Months' : state.filterMonth;
      document.getElementById('summaryTitle').textContent = `Invoice Period: ${monthText}`;
      document.getElementById('summarySubtitle').textContent = state.filterSE === 'ALL' ? 'All SE numbers' : `SE Number: ${state.filterSE}`;

      document.getElementById('sumTotalSessions').textContent = agg.totalSessions;
      document.getElementById('sumSessionSplit').textContent = `${agg.inPersonCount} / ${agg.remoteCount}`;
      document.getElementById('sumTotalCandidates').textContent = agg.totalCandidates;
      document.getElementById('sumActiveCategories').textContent = agg.activeCategories;

      const tbody = document.getElementById('summaryCategoryTable');
      tbody.innerHTML = CATEGORIES.map((c) => {
        const cnt = agg.catCounts[c.key];
        const fee = agg.catFees[c.key];
        return `
          <tr class="${cnt > 0 ? 'bg-white' : 'bg-slate-50/40 text-slate-400'}">
            <td class="py-2.5 px-4 font-medium">${c.label}</td>
            <td class="py-2.5 px-4 text-right font-semibold">${cnt}</td>
            <td class="py-2.5 px-4 text-right font-semibold">${formatKcz(fee)}</td>
          </tr>
        `;
      }).join('');

      document.getElementById('sumFootCandidates').textContent = agg.totalCandidates;
      document.getElementById('sumFootCandidateFees').textContent = formatKcz(agg.totalCandidateFees);

      document.getElementById('sumMileageKm').textContent = `${agg.totalDistanceKm} km`;
      document.getElementById('sumMileageFee').textContent = formatKcz(agg.totalMileageFee);
      document.getElementById('sumTravelTimeText').textContent = `${agg.totalJourneyMinutes} min / ${agg.totalBillableMinutes} min`;
      document.getElementById('sumTravelTimeFee').textContent = formatKcz(agg.totalTravelTimeFee);

      document.getElementById('grandCandidateFees').textContent = formatKcz(agg.totalCandidateFees);
      document.getElementById('grandTravelFees').textContent = formatKcz(agg.totalTravelFees);
      document.getElementById('grandTotalInvoice').textContent = formatKcz(agg.grandTotal);
    }

    function renderRatesForm() {
      const container = document.getElementById('ratesCategoryInputs');
      container.innerHTML = CATEGORIES.map((c) => `
        <div>
          <label for="rate_${c.key}" class="block text-sm font-medium text-slate-700 mb-1">${c.label}</label>
          <div class="relative">
            <input id="rate_${c.key}" type="number" step="1" min="0" value="${state.rates.categories[c.key]}" required
              class="w-full bg-slate-50 border border-slate-200 rounded-xl pl-3.5 pr-10 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-cambridge-500/30 focus:border-cambridge-500" />
            <span class="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-medium">Kč</span>
          </div>
        </div>
      `).join('');

      document.getElementById('rateMileage').value = state.rates.mileageRatePerKm;
      document.getElementById('rateTravelTime').value = state.rates.travelTimeRatePerHour;
      document.getElementById('rateUnpaidDeduction').value = state.rates.unpaidDeductionMinutes;
    }

    function renderAll() {
      renderFilters();
      renderSessionsView();
      renderSummary();
    }

    function escapeHtml(str) {
      return String(str || '').replace(/[&<>"']/g, (m) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      })[m]);
    }

    // =========================================================================
    // 6. SESSION MODAL (ADD / EDIT)
    // =========================================================================
    function openSessionModal(sessionToEdit = null) {
      state.editingSessionId = sessionToEdit ? sessionToEdit.id : null;
      state.editingRatesSnapshot = sessionToEdit ? clone(sessionToEdit.ratesSnapshot) : clone(state.rates);
      state.modalSessionType = sessionToEdit ? sessionToEdit.type : 'in_person';

      document.getElementById('formErrorBanner').classList.add('hidden');
      document.getElementById('modalTitle').textContent = sessionToEdit ? 'Edit Session' : 'Record Session';
      document.getElementById('modalRateNotice').textContent = sessionToEdit
        ? 'Using this session’s original saved rate snapshot.'
        : 'Using current active payment rates.';

      document.getElementById('inputDate').value = sessionToEdit ? sessionToEdit.date : getTodayISO();
      document.getElementById('inputSE').value = sessionToEdit ? sessionToEdit.seNumber : (state.lastSeNumber || '');
      document.getElementById('inputVenue').value = sessionToEdit ? (sessionToEdit.venue || '') : '';
      document.getElementById('inputDistance').value = sessionToEdit ? (sessionToEdit.distanceKm || 0) : 0;
      document.getElementById('inputJourneyTime').value = sessionToEdit ? (sessionToEdit.returnJourneyMinutes || 0) : 0;

      // Render category inputs with active/snapshot rates
      const grid = document.getElementById('candidateInputsGrid');
      grid.innerHTML = CATEGORIES.map((c) => {
        const rate = state.editingRatesSnapshot.categories[c.key];
        const val = sessionToEdit ? (sessionToEdit.counts?.[c.key] || 0) : 0;
        return `
          <div class="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
            <div class="min-w-0">
              <p class="text-sm font-semibold text-slate-800 truncate">${c.label}</p>
              <p class="text-[11px] text-slate-500">${rate} Kč/cand · <span id="lineFee_${c.key}" class="font-semibold text-cambridge-700">0 Kč</span></p>
            </div>
            <input id="count_${c.key}" data-cat="${c.key}" type="number" min="0" step="1" value="${val}"
              class="cat-count-input w-20 bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-center text-sm font-bold focus:outline-none focus:ring-2 focus:ring-cambridge-500/30 focus:border-cambridge-500" />
          </div>
        `;
      }).join('');

      document.querySelectorAll('.cat-count-input').forEach((inp) => {
        inp.addEventListener('input', updateModalLiveTotals);
      });

      updateModalTypeUI();
      updateModalLiveTotals();
      document.getElementById('sessionModal').classList.remove('hidden');
      lucide.createIcons();
    }

    function closeSessionModal() {
      document.getElementById('sessionModal').classList.add('hidden');
    }

    function updateModalTypeUI() {
      const isInPerson = state.modalSessionType === 'in_person';
      const inBtn = document.getElementById('typeInPersonBtn');
      const remBtn = document.getElementById('typeRemoteBtn');

      inBtn.className = `py-2.5 px-3 rounded-lg text-sm font-semibold transition flex items-center justify-center gap-1.5 ${
        isInPerson ? 'bg-white text-cambridge-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
      }`;
      remBtn.className = `py-2.5 px-3 rounded-lg text-sm font-semibold transition flex items-center justify-center gap-1.5 ${
        !isInPerson ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
      }`;

      document.getElementById('venueFieldWrap').classList.toggle('hidden', !isInPerson);
      document.getElementById('travelFieldWrap').classList.toggle('hidden', !isInPerson);
      document.getElementById('inputVenue').required = isInPerson;
      updateModalLiveTotals();
    }

    function readModalCounts() {
      const counts = {};
      CATEGORIES.forEach((c) => {
        const el = document.getElementById(`count_${c.key}`);
        counts[c.key] = Math.max(0, Math.floor(Number(el?.value) || 0));
      });
      return counts;
    }

    function updateModalLiveTotals() {
      const draft = {
        type: state.modalSessionType,
        counts: readModalCounts(),
        distanceKm: Number(document.getElementById('inputDistance').value) || 0,
        returnJourneyMinutes: Number(document.getElementById('inputJourneyTime').value) || 0,
      };
      const calc = calculateSession(draft, state.editingRatesSnapshot);

      CATEGORIES.forEach((c) => {
        const feeEl = document.getElementById(`lineFee_${c.key}`);
        if (feeEl) feeEl.textContent = formatKcz(calc.catFees[c.key]);
      });

      document.getElementById('previewMileageFee').textContent = formatKcz(calc.mileageFee);
      document.getElementById('previewBillableTime').textContent = `${calc.billableMinutes} min`;
      document.getElementById('previewTravelTimeFee').textContent = formatKcz(calc.travelTimeFee);

      document.getElementById('liveCategories').textContent = calc.distinctCategories;
      document.getElementById('liveCandidates').textContent = calc.totalCandidates;
      document.getElementById('liveCandidateFees').textContent = formatKcz(calc.totalCandidateFees);
      document.getElementById('liveMileageFee').textContent = formatKcz(calc.mileageFee);
      document.getElementById('liveTravelTimeFee').textContent = formatKcz(calc.travelTimeFee);
      document.getElementById('liveSessionTotal').textContent = formatKcz(calc.sessionTotal);
    }

    function showFormError(msg) {
      document.getElementById('formErrorText').textContent = msg;
      document.getElementById('formErrorBanner').classList.remove('hidden');
    }

    // Expose edit/delete helpers globally for rendered cards
    window.editSession = (id) => {
      const s = state.sessions.find((item) => item.id === id);
      if (s) openSessionModal(s);
    };

    window.promptDeleteSession = (id) => {
      const s = state.sessions.find((item) => item.id === id);
      if (!s) return;
      state.deletingSessionId = id;
      document.getElementById('deleteModalText').textContent =
        `Delete the ${s.type === 'in_person' ? 'In person' : 'Remote'} session on ${s.date} (${s.seNumber})?`;
      document.getElementById('deleteModal').classList.remove('hidden');
    };

    // =========================================================================
    // 7. EXCEL EXPORT (.xlsx) — 3 SHEETS VIA SHEETJS
    // =========================================================================
    let activeExcelSheet = 'sessions';

    function openExcelPreviewModal(initialSheet = 'sessions') {
      const periodLabel = state.filterMonth === 'ALL' ? 'All months' : state.filterMonth;
      const seLabel = state.filterSE === 'ALL' ? 'All SE numbers' : state.filterSE;
      document.getElementById('excelPreviewSubtitle').textContent = `Period: ${periodLabel} · ${seLabel}`;

      renderExcelPreviewContent();
      setExcelPreviewTab(initialSheet);
      document.getElementById('excelPreviewModal').classList.remove('hidden');
      lucide.createIcons();
    }

    function closeExcelPreviewModal() {
      document.getElementById('excelPreviewModal').classList.add('hidden');
    }

    function setExcelPreviewTab(sheetKey) {
      activeExcelSheet = sheetKey;
      document.querySelectorAll('.excel-tab-btn').forEach((btn) => {
        const isActive = btn.dataset.sheet === sheetKey;
        btn.className = `excel-tab-btn px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-semibold border border-b-0 transition whitespace-nowrap ${
          isActive
            ? 'bg-white text-emerald-700 border-slate-200 shadow-sm -mb-px'
            : 'bg-slate-100 text-slate-500 border-transparent hover:text-slate-800 hover:bg-slate-200/70'
        }`;
      });

      document.getElementById('excelSheetSessions').classList.toggle('hidden', sheetKey !== 'sessions');
      document.getElementById('excelSheetSummary').classList.toggle('hidden', sheetKey !== 'summary');
      document.getElementById('excelSheetRates').classList.toggle('hidden', sheetKey !== 'rates');
    }

    function renderExcelPreviewContent() {
      const filtered = getFilteredSessions();
      const agg = computeAggregate(filtered, state.rates);
      const periodLabel = state.filterMonth === 'ALL' ? 'All months' : state.filterMonth;
      const seLabel = state.filterSE === 'ALL' ? 'All SE numbers' : state.filterSE;

      // --- Tab 1: Individual sessions ---
      const sessionsPane = document.getElementById('excelSheetSessions');
      if (filtered.length === 0) {
        sessionsPane.innerHTML = `
          <div class="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500 text-sm">
            No sessions found for the selected Month and SE Number filter.
          </div>`;
      } else {
        const catHeaders = CATEGORIES.map((c) => `
          <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">${c.label} (qty)</th>
          <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">${c.label} (Kč)</th>
        `).join('');

        const rowsHtml = filtered.map((s) => {
          const calc = calculateSession(s, null, state.rates);
          const venueOrRemote = s.type === 'in_person' ? escapeHtml(s.venue || '') : 'Remote';
          const catCells = CATEGORIES.map((c) => `
            <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap">${Number(s.counts?.[c.key] || 0)}</td>
            <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap">${calc.catFees[c.key]}</td>
          `).join('');

          return `
            <tr class="hover:bg-emerald-50/40 bg-white">
              <td class="px-2.5 py-1.5 border border-slate-200 whitespace-nowrap font-medium">${s.date}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 whitespace-nowrap">${escapeHtml(s.seNumber)}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 whitespace-nowrap">${s.type === 'in_person' ? 'In person' : 'Remote'}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 whitespace-nowrap font-medium text-slate-800">${venueOrRemote}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap">${calc.distinctCategories}</td>
              ${catCells}
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap font-semibold">${calc.totalCandidates}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap font-semibold">${calc.totalCandidateFees}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap">${calc.distanceKm}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap">${calc.mileageFee}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap">${calc.returnJourneyMinutes}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap">${calc.billableMinutes}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap">${calc.travelTimeFee}</td>
              <td class="px-2.5 py-1.5 border border-slate-200 text-right whitespace-nowrap font-bold text-emerald-800 bg-emerald-50/50">${calc.sessionTotal}</td>
            </tr>
          `;
        }).join('');

        const totalCatCells = CATEGORIES.map((c) => `
          <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap font-bold">${agg.catCounts[c.key]}</td>
          <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap font-bold">${agg.catFees[c.key]}</td>
        `).join('');

        sessionsPane.innerHTML = `
          <div class="bg-white border border-slate-300 rounded-xl shadow-sm overflow-x-auto">
            <table class="w-full text-xs border-collapse text-slate-800">
              <thead>
                <tr class="bg-slate-200 text-slate-800">
                  <th class="px-2.5 py-2 border border-slate-300 text-left font-semibold whitespace-nowrap bg-slate-100">Date</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-left font-semibold whitespace-nowrap bg-slate-100">SE Number</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-left font-semibold whitespace-nowrap bg-slate-100">Session Type</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-left font-semibold whitespace-nowrap bg-slate-100">Venue / Location</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">Categories Examined</th>
                  ${catHeaders}
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">Total Candidates</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">Candidate Fees (Kč)</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">Mileage (km)</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">Mileage Fee (Kč)</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">Return Travel (min)</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">Billable Time (min)</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-semibold whitespace-nowrap bg-slate-100">Travel Time Fee (Kč)</th>
                  <th class="px-2.5 py-2 border border-slate-300 text-right font-bold whitespace-nowrap bg-emerald-100 text-emerald-900">Session Total (Kč)</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
              <tfoot>
                <tr class="bg-slate-100 font-bold text-slate-900">
                  <td class="px-2.5 py-2 border border-slate-300 whitespace-nowrap">TOTAL</td>
                  <td class="px-2.5 py-2 border border-slate-300 whitespace-nowrap">${agg.totalSessions} ${agg.totalSessions === 1 ? 'session' : 'sessions'}</td>
                  <td class="px-2.5 py-2 border border-slate-300 whitespace-nowrap">${agg.inPersonCount} in person / ${agg.remoteCount} remote</td>
                  <td class="px-2.5 py-2 border border-slate-300 whitespace-nowrap"></td>
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap">${agg.activeCategories}</td>
                  ${totalCatCells}
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap">${agg.totalCandidates}</td>
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap">${agg.totalCandidateFees}</td>
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap">${agg.totalDistanceKm}</td>
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap">${agg.totalMileageFee}</td>
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap">${agg.totalJourneyMinutes}</td>
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap">${agg.totalBillableMinutes}</td>
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap">${agg.totalTravelTimeFee}</td>
                  <td class="px-2.5 py-2 border border-slate-300 text-right whitespace-nowrap bg-emerald-200 text-emerald-950">${agg.grandTotal}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      }

      // --- Tab 2: Monthly summary ---
      const summaryPane = document.getElementById('excelSheetSummary');
      summaryPane.innerHTML = `
        <div class="bg-white border border-slate-300 rounded-xl shadow-sm overflow-x-auto max-w-2xl">
          <table class="w-full text-xs sm:text-sm border-collapse text-slate-800">
            <tbody>
              <tr class="bg-emerald-800 text-white font-bold">
                <td colspan="3" class="px-3 py-2.5 border border-slate-300">Examiner Tracker — Monthly Invoice Summary</td>
              </tr>
              <tr>
                <td class="px-3 py-1.5 border border-slate-200 font-medium bg-slate-50">Report Period</td>
                <td colspan="2" class="px-3 py-1.5 border border-slate-200 font-semibold">${periodLabel}</td>
              </tr>
              <tr>
                <td class="px-3 py-1.5 border border-slate-200 font-medium bg-slate-50">SE Number Filter</td>
                <td colspan="2" class="px-3 py-1.5 border border-slate-200 font-semibold">${escapeHtml(seLabel)}</td>
              </tr>
              <tr class="bg-slate-100 font-bold">
                <td class="px-3 py-2 border border-slate-300">Sessions Overview</td>
                <td colspan="2" class="px-3 py-2 border border-slate-300 text-right">Value</td>
              </tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Total Sessions</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${agg.totalSessions}</td></tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">In Person Sessions</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${agg.inPersonCount}</td></tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Remote Sessions</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${agg.remoteCount}</td></tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Total Candidates Examined</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${agg.totalCandidates}</td></tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Active Categories</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${agg.activeCategories}</td></tr>
              <tr class="bg-slate-100 font-bold">
                <td class="px-3 py-2 border border-slate-300">Category</td>
                <td class="px-3 py-2 border border-slate-300 text-right">Candidates</td>
                <td class="px-3 py-2 border border-slate-300 text-right">Fee Total (Kč)</td>
              </tr>
              ${CATEGORIES.map((c) => `
                <tr>
                  <td class="px-3 py-1.5 border border-slate-200">${c.label}</td>
                  <td class="px-3 py-1.5 border border-slate-200 text-right">${agg.catCounts[c.key]}</td>
                  <td class="px-3 py-1.5 border border-slate-200 text-right">${agg.catFees[c.key]}</td>
                </tr>
              `).join('')}
              <tr class="bg-slate-50 font-bold">
                <td class="px-3 py-2 border border-slate-300">Total Candidate Fees</td>
                <td class="px-3 py-2 border border-slate-300 text-right">${agg.totalCandidates}</td>
                <td class="px-3 py-2 border border-slate-300 text-right">${agg.totalCandidateFees}</td>
              </tr>
              <tr class="bg-slate-100 font-bold">
                <td class="px-3 py-2 border border-slate-300">Travel Expenses</td>
                <td colspan="2" class="px-3 py-2 border border-slate-300 text-right">Value</td>
              </tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Total Mileage (km)</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right">${agg.totalDistanceKm}</td></tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Mileage Reimbursement (Kč)</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right">${agg.totalMileageFee}</td></tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Total Journey Time (min)</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right">${agg.totalJourneyMinutes}</td></tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Billable Travel Time (min)</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right">${agg.totalBillableMinutes}</td></tr>
              <tr><td class="px-3 py-1.5 border border-slate-200">Travel Time Payment (Kč)</td><td colspan="2" class="px-3 py-1.5 border border-slate-200 text-right">${agg.totalTravelTimeFee}</td></tr>
              <tr class="bg-slate-50 font-bold">
                <td class="px-3 py-2 border border-slate-300">Total Travel Payments (Kč)</td>
                <td colspan="2" class="px-3 py-2 border border-slate-300 text-right">${agg.totalTravelFees}</td>
              </tr>
              <tr class="bg-emerald-100 font-bold text-emerald-950">
                <td class="px-3 py-2.5 border border-slate-300">FINAL INVOICE TOTAL (Kč)</td>
                <td colspan="2" class="px-3 py-2.5 border border-slate-300 text-right text-base">${agg.grandTotal} Kč</td>
              </tr>
            </tbody>
          </table>
        </div>
      `;

      // --- Tab 3: Rates ---
      const ratesPane = document.getElementById('excelSheetRates');
      ratesPane.innerHTML = `
        <div class="bg-white border border-slate-300 rounded-xl shadow-sm overflow-x-auto max-w-2xl">
          <table class="w-full text-xs sm:text-sm border-collapse text-slate-800">
            <thead>
              <tr class="bg-slate-100 text-slate-800">
                <th class="px-3 py-2 border border-slate-300 text-left font-bold">Item</th>
                <th class="px-3 py-2 border border-slate-300 text-right font-bold">Rate / Value</th>
                <th class="px-3 py-2 border border-slate-300 text-left font-bold">Unit / Rule</th>
              </tr>
            </thead>
            <tbody>
              ${CATEGORIES.map((c) => `
                <tr>
                  <td class="px-3 py-1.5 border border-slate-200 font-medium">${c.label}</td>
                  <td class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${state.rates.categories[c.key]}</td>
                  <td class="px-3 py-1.5 border border-slate-200 text-slate-600">Kč / candidate</td>
                </tr>
              `).join('')}
              <tr>
                <td class="px-3 py-1.5 border border-slate-200 font-medium">Mileage Reimbursement</td>
                <td class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${state.rates.mileageRatePerKm}</td>
                <td class="px-3 py-1.5 border border-slate-200 text-slate-600">Kč / km</td>
              </tr>
              <tr>
                <td class="px-3 py-1.5 border border-slate-200 font-medium">Travel Time Rate</td>
                <td class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${state.rates.travelTimeRatePerHour}</td>
                <td class="px-3 py-1.5 border border-slate-200 text-slate-600">Kč / hour (proportional, rounded up to whole Kč)</td>
              </tr>
              <tr>
                <td class="px-3 py-1.5 border border-slate-200 font-medium">Unpaid Travel-Time Deduction</td>
                <td class="px-3 py-1.5 border border-slate-200 text-right font-semibold">${state.rates.unpaidDeductionMinutes}</td>
                <td class="px-3 py-1.5 border border-slate-200 text-slate-600">minutes</td>
              </tr>
            </tbody>
          </table>
        </div>
      `;
    }

    function exportExcelWorkbook() {
      if (typeof XLSX === 'undefined') {
        showToast('Excel library not loaded. Check connection.');
        return;
      }

      const filtered = getFilteredSessions();
      const agg = computeAggregate(filtered, state.rates);
      const wb = XLSX.utils.book_new();

      // Sheet 1: Individual sessions
      const s1Rows = filtered.map((s) => {
        const calc = calculateSession(s, null, state.rates);
        const row = {
          'Date': s.date,
          'SE Number': s.seNumber,
          'Session Type': s.type === 'in_person' ? 'In person' : 'Remote',
          'Venue / Location': s.type === 'in_person' ? (s.venue || '') : 'Remote',
          'Categories Examined': calc.distinctCategories,
        };
        CATEGORIES.forEach((c) => {
          row[`${c.label} (qty)`] = Number(s.counts?.[c.key] || 0);
          row[`${c.label} (Kč)`] = calc.catFees[c.key];
        });
        row['Total Candidates'] = calc.totalCandidates;
        row['Candidate Fees (Kč)'] = calc.totalCandidateFees;
        row['Mileage (km)'] = calc.distanceKm;
        row['Mileage Fee (Kč)'] = calc.mileageFee;
        row['Return Travel (min)'] = calc.returnJourneyMinutes;
        row['Billable Time (min)'] = calc.billableMinutes;
        row['Travel Time Fee (Kč)'] = calc.travelTimeFee;
        row['Session Total (Kč)'] = calc.sessionTotal;
        return row;
      });

      if (s1Rows.length > 0) {
        const totalRow = {
          'Date': 'TOTAL',
          'SE Number': `${agg.totalSessions} ${agg.totalSessions === 1 ? 'session' : 'sessions'}`,
          'Session Type': `${agg.inPersonCount} in person / ${agg.remoteCount} remote`,
          'Venue / Location': '',
          'Categories Examined': agg.activeCategories,
        };
        CATEGORIES.forEach((c) => {
          totalRow[`${c.label} (qty)`] = agg.catCounts[c.key];
          totalRow[`${c.label} (Kč)`] = agg.catFees[c.key];
        });
        totalRow['Total Candidates'] = agg.totalCandidates;
        totalRow['Candidate Fees (Kč)'] = agg.totalCandidateFees;
        totalRow['Mileage (km)'] = agg.totalDistanceKm;
        totalRow['Mileage Fee (Kč)'] = agg.totalMileageFee;
        totalRow['Return Travel (min)'] = agg.totalJourneyMinutes;
        totalRow['Billable Time (min)'] = agg.totalBillableMinutes;
        totalRow['Travel Time Fee (Kč)'] = agg.totalTravelTimeFee;
        totalRow['Session Total (Kč)'] = agg.grandTotal;
        s1Rows.push(totalRow);
      }

      const ws1 = XLSX.utils.json_to_sheet(s1Rows.length ? s1Rows : [{ 'Info': 'No sessions in selected filter' }]);
      ws1['!cols'] = [
        { wch: 12 }, // Date
        { wch: 12 }, // SE Number
        { wch: 20 }, // Session Type
        { wch: 24 }, // Venue / Location
        { wch: 18 }, // Categories Examined
        // 8 categories x (qty, Kč)
        ...CATEGORIES.flatMap(() => [{ wch: 12 }, { wch: 12 }]),
        { wch: 16 }, // Total Candidates
        { wch: 18 }, // Candidate Fees (Kč)
        { wch: 13 }, // Mileage (km)
        { wch: 16 }, // Mileage Fee (Kč)
        { wch: 17 }, // Return Travel (min)
        { wch: 17 }, // Billable Time (min)
        { wch: 18 }, // Travel Time Fee (Kč)
        { wch: 18 }, // Session Total (Kč)
      ];
      XLSX.utils.book_append_sheet(wb, ws1, 'Individual sessions');

      // Sheet 2: Monthly summary
      const periodLabel = state.filterMonth === 'ALL' ? 'All months' : state.filterMonth;
      const seLabel = state.filterSE === 'ALL' ? 'All SE numbers' : state.filterSE;
      const s2Data = [
        ['Examiner Tracker — Monthly Invoice Summary'],
        ['Report Period', periodLabel],
        ['SE Number Filter', seLabel],
        [],
        ['Sessions Overview', 'Value'],
        ['Total Sessions', agg.totalSessions],
        ['In Person Sessions', agg.inPersonCount],
        ['Remote Sessions', agg.remoteCount],
        ['Total Candidates Examined', agg.totalCandidates],
        ['Active Categories', agg.activeCategories],
        [],
        ['Category', 'Candidates', 'Fee Total (Kč)'],
        ...CATEGORIES.map((c) => [c.label, agg.catCounts[c.key], agg.catFees[c.key]]),
        ['Total Candidate Fees', agg.totalCandidates, agg.totalCandidateFees],
        [],
        ['Travel Expenses', 'Value'],
        ['Total Mileage (km)', agg.totalDistanceKm],
        ['Mileage Reimbursement (Kč)', agg.totalMileageFee],
        ['Total Journey Time (min)', agg.totalJourneyMinutes],
        ['Billable Travel Time (min)', agg.totalBillableMinutes],
        ['Travel Time Payment (Kč)', agg.totalTravelTimeFee],
        ['Total Travel Payments (Kč)', agg.totalTravelFees],
        [],
        ['GRAND TOTALS', 'Kč'],
        ['Total Candidate Fees (Kč)', agg.totalCandidateFees],
        ['Total Travel Payments (Kč)', agg.totalTravelFees],
        ['FINAL INVOICE TOTAL (Kč)', agg.grandTotal],
      ];
      const ws2 = XLSX.utils.aoa_to_sheet(s2Data);
      ws2['!cols'] = [{ wch: 30 }, { wch: 16 }, { wch: 16 }];
      XLSX.utils.book_append_sheet(wb, ws2, 'Monthly summary');

      // Sheet 3: Rates
      const s3Data = [
        ['Item', 'Rate / Value', 'Unit'],
        ...CATEGORIES.map((c) => [c.label, state.rates.categories[c.key], 'Kč / candidate']),
        ['Mileage Reimbursement', state.rates.mileageRatePerKm, 'Kč / km'],
        ['Travel Time Rate', state.rates.travelTimeRatePerHour, 'Kč / hour (proportional, rounded up to whole Kč)'],
        ['Unpaid Travel-Time Deduction', state.rates.unpaidDeductionMinutes, 'minutes'],
      ];
      const ws3 = XLSX.utils.aoa_to_sheet(s3Data);
      ws3['!cols'] = [{ wch: 30 }, { wch: 14 }, { wch: 48 }];
      XLSX.utils.book_append_sheet(wb, ws3, 'Rates');

      const seSuffix = state.filterSE !== 'ALL' ? `_${state.filterSE.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
      const fileName = `Examiner_Invoice_${state.filterMonth === 'ALL' ? 'ALL' : state.filterMonth}${seSuffix}.xlsx`;
      XLSX.writeFile(wb, fileName);
      showToast(`Exported ${fileName}`);
    }

    // =========================================================================
    // 8. BACKUP, RESTORE & DEMO DATA
    // =========================================================================
    function exportJsonBackup() {
      const payload = {
        app: 'Examiner Tracker',
        exportedAt: new Date().toISOString(),
        rates: state.rates,
        lastSeNumber: state.lastSeNumber,
        sessions: state.sessions,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Examiner_Tracker_Backup_${getTodayISO()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('JSON backup downloaded');
    }

    async function loadSampleData() {
      const today = getTodayISO();
      const month = today.slice(0, 7);
      const se = state.lastSeNumber || 'SE1042';
      state.lastSeNumber = se;

      const samples = [
        {
          id: 'sample-' + Date.now() + '-1',
          date: `${month}-04`,
          seNumber: se,
          type: 'in_person',
          venue: 'Gymnázium Jičín',
          counts: { starters: 0, movers: 4, flyers: 4, a2_key: 0, b1_preliminary: 6, b2_first: 8, c1_advanced: 0, c2_proficiency: 0 },
          distanceKm: 64,
          returnJourneyMinutes: 90,
          ratesSnapshot: clone(state.rates),
          createdAt: Date.now() - 2000,
        },
        {
          id: 'sample-' + Date.now() + '-2',
          date: `${month}-11`,
          seNumber: se,
          type: 'remote',
          venue: '',
          counts: { starters: 0, movers: 0, flyers: 0, a2_key: 0, b1_preliminary: 0, b2_first: 6, c1_advanced: 6, c2_proficiency: 2 },
          distanceKm: 0,
          returnJourneyMinutes: 0,
          ratesSnapshot: clone(state.rates),
          createdAt: Date.now() - 1000,
        },
      ];

      for (const s of samples) {
        await saveSessionToStore(s);
      }
      await saveSettingsToStore();
      showToast('Sample sessions loaded');
    }

    // =========================================================================
    // 9. EVENT LISTENERS
    // =========================================================================
    function bindEvents() {
      // Tab navigation
      document.querySelectorAll('.tab-btn, .tab-btn-mobile').forEach((btn) => {
        btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
      });

      // Filters
      document.getElementById('filterMonth').addEventListener('change', (e) => {
        state.filterMonth = e.target.value;
        renderSessionsView();
        renderSummary();
      });
      document.getElementById('filterSE').addEventListener('change', (e) => {
        state.filterSE = e.target.value;
        renderSessionsView();
        renderSummary();
      });

      // Excel Exports
      document.getElementById('exportExcelQuickBtn').addEventListener('click', exportExcelWorkbook);
      document.getElementById('exportExcelMainBtn').addEventListener('click', exportExcelWorkbook);
      document.getElementById('previewExcelQuickBtn').addEventListener('click', () => openExcelPreviewModal('sessions'));
      document.getElementById('previewExcelMainBtn').addEventListener('click', () => openExcelPreviewModal('summary'));
      document.getElementById('closeExcelPreviewBtn').addEventListener('click', closeExcelPreviewModal);
      document.getElementById('footerCloseExcelPreviewBtn').addEventListener('click', closeExcelPreviewModal);
      document.getElementById('excelPreviewDownloadBtn').addEventListener('click', exportExcelWorkbook);
      document.querySelectorAll('.excel-tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => setExcelPreviewTab(btn.dataset.sheet));
      });

      // Modal open/close
      document.getElementById('openAddModalBtn').addEventListener('click', () => openSessionModal(null));
      document.getElementById('emptyAddBtn').addEventListener('click', () => openSessionModal(null));
      document.getElementById('closeModalBtn').addEventListener('click', closeSessionModal);
      document.getElementById('cancelModalBtn').addEventListener('click', closeSessionModal);

      // Type toggle
      document.getElementById('typeInPersonBtn').addEventListener('click', () => {
        state.modalSessionType = 'in_person';
        updateModalTypeUI();
      });
      document.getElementById('typeRemoteBtn').addEventListener('click', () => {
        state.modalSessionType = 'remote';
        updateModalTypeUI();
      });

      // Travel live preview listeners
      document.getElementById('inputDistance').addEventListener('input', updateModalLiveTotals);
      document.getElementById('inputJourneyTime').addEventListener('input', updateModalLiveTotals);

      // Submit Session Form
      document.getElementById('sessionForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const date = document.getElementById('inputDate').value;
        const seNumber = document.getElementById('inputSE').value.trim();
        const venue = document.getElementById('inputVenue').value.trim();
        const type = state.modalSessionType;

        if (!date || !seNumber) {
          showFormError('Please enter both Date and SE Number.');
          return;
        }
        if (type === 'in_person' && !venue) {
          showFormError('Venue name is required for In person sessions.');
          return;
        }

        // Enforce: Only ONE In person session per travel day
        if (type === 'in_person') {
          const conflict = state.sessions.find((s) =>
            s.type === 'in_person' && s.date === date && s.id !== state.editingSessionId
          );
          if (conflict) {
            showFormError(`An "In person" session is already recorded on ${date} (${conflict.venue || conflict.seNumber}). Only one in-person session is allowed per travel day.`);
            return;
          }
        }

        const counts = readModalCounts();
        const distanceKm = type === 'in_person' ? Math.max(0, Number(document.getElementById('inputDistance').value) || 0) : 0;
        const returnJourneyMinutes = type === 'in_person' ? Math.max(0, Number(document.getElementById('inputJourneyTime').value) || 0) : 0;

        const sessionObj = {
          id: state.editingSessionId || ('sess-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
          date,
          seNumber,
          type,
          venue: type === 'in_person' ? venue : '',
          counts,
          distanceKm,
          returnJourneyMinutes,
          ratesSnapshot: clone(state.editingRatesSnapshot),
          createdAt: Date.now(),
        };

        state.lastSeNumber = seNumber;
        await saveSessionToStore(sessionObj);
        await saveSettingsToStore();
        closeSessionModal();
        showToast(state.editingSessionId ? 'Session updated' : 'Session recorded');
      });

      // Delete modal
      document.getElementById('cancelDeleteBtn').addEventListener('click', () => {
        state.deletingSessionId = null;
        document.getElementById('deleteModal').classList.add('hidden');
      });
      document.getElementById('confirmDeleteBtn').addEventListener('click', async () => {
        if (state.deletingSessionId) {
          await deleteSessionFromStore(state.deletingSessionId);
          state.deletingSessionId = null;
          showToast('Session deleted');
        }
        document.getElementById('deleteModal').classList.add('hidden');
      });

      // Rates form save
      document.getElementById('ratesForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const newCats = {};
        CATEGORIES.forEach((c) => {
          newCats[c.key] = Math.max(0, Number(document.getElementById(`rate_${c.key}`).value) || 0);
        });
        state.rates = {
          categories: newCats,
          mileageRatePerKm: Math.max(0, Number(document.getElementById('rateMileage').value) || 0),
          travelTimeRatePerHour: Math.max(0, Number(document.getElementById('rateTravelTime').value) || 0),
          unpaidDeductionMinutes: Math.max(0, Number(document.getElementById('rateUnpaidDeduction').value) || 0),
        };
        await saveSettingsToStore();
        showToast('Rates updated for new sessions');
      });

      document.getElementById('resetDefaultRatesBtn').addEventListener('click', () => {
        state.rates = clone(DEFAULT_RATES);
        renderRatesForm();
        showToast('Defaults loaded — click Save Rates to apply');
      });

      // Backup & Restore
      document.getElementById('exportJsonBtn').addEventListener('click', exportJsonBackup);
      document.getElementById('loadDemoDataBtn').addEventListener('click', loadSampleData);
      document.getElementById('emptyDemoBtn').addEventListener('click', loadSampleData);

      document.getElementById('importJsonInput').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const data = JSON.parse(text);
          if (data.rates) state.rates = data.rates;
          if (typeof data.lastSeNumber === 'string') state.lastSeNumber = data.lastSeNumber;
          if (Array.isArray(data.sessions)) {
            for (const s of data.sessions) {
              if (s && s.id) await saveSessionToStore(s);
            }
          }
          await saveSettingsToStore();
          renderRatesForm();
          renderAll();
          showToast('Backup restored successfully');
        } catch (err) {
          showToast('Invalid JSON backup file');
        }
        e.target.value = '';
      });
    }

    // =========================================================================
    // 10. BOOTSTRAP
    // =========================================================================
    window.addEventListener('DOMContentLoaded', () => {
      bindEvents();
      setActiveTab('sessions');
      renderRatesForm();
      renderAll();
      lucide.createIcons();
      initFirebase();
    });
  