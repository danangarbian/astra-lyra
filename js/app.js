/**
 * Main UI controller for LYRA Portal (ITB Asia Malang — ASTRA Ecosystem).
 * Strictly XSS-safe via escapeHtml() and safeHref() on every dynamic DOM insertion.
 */

import { AstraAuthAdapter } from "./auth-adapter.js";
import {
  extractFilterFacets,
  filterJournals,
  isDiscontinued,
  isInactiveScopus,
  loadLecturerCatalog,
  loadPublicSinta34,
  paginate,
  sortJournals,
} from "./catalog.js";
import { calculateTimeline, resolveJournalTimings, todayIsoDate } from "./timeline.js";
import { lookupJournalSchedule } from "./schedule-lookup.js";
import {
  CONFERENCES_PAGE_SIZE,
  filterConferences,
  loadConferences,
  renderConferencesResultsHtml,
  renderConferencesSection,
} from "./conferences.js";
import {
  JOURNAL_FINDER_DEMOS,
  JOURNAL_FINDER_PAGE_SIZE,
  countWords,
  createDefaultFinderState,
  executeJournalFinderSearch,
  filterAndSortFinderResults,
  renderFinderAuthGateHtml,
  renderFinderResultsColumnHtml,
  renderJournalFinderWorkspaceHtml,
} from "./journal-finder.js";

const PAGE_SIZE = 24;

const ICON_ALERT =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
const ICON_INFO =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
const ICON_GEM =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12l4 6-10 13L2 9z"/><path d="M2 9h20"/></svg>';
const ICON_CALENDAR =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
const ICON_EXTERNAL =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';
const ICON_CHEVRON_RIGHT =
  '<svg class="icon-svg icon-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';
const ICON_CHEVRON_LEFT =
  '<svg class="icon-svg icon-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>';

export function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}

export function safeHref(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function fmtNum(val, decimals = null) {
  if (val === null || val === undefined || val === "") return "—";
  const num = Number(val);
  if (!Number.isFinite(num)) return escapeHtml(String(val));
  if (decimals !== null) return num.toFixed(decimals);
  return Number.isInteger(num) ? num.toLocaleString("id-ID") : num.toLocaleString("id-ID", { maximumFractionDigits: 3 });
}

export function fmtApc(journal) {
  if (!journal) return "Belum terdata";
  const hasConflictOrOther = Boolean(journal.apc_conflict) || journal.has_other_fees === "Yes";
  if (hasConflictOrOther) {
    return journal.apc_info || "Periksa biaya resmi (Konflik DOAJ)";
  }
  if (journal.diamond_oa) {
    return journal.doaj_review_year
      ? `Klaim Tanpa APC (DOAJ ${journal.doaj_review_year})`
      : "Klaim Tanpa APC (DOAJ)";
  }
  if (journal.apc_info) return journal.apc_info;
  if (journal.apc_idr != null) {
    const val = Number(journal.apc_idr);
    if (val === 0) {
      return String(journal.open_access || "").toLowerCase() === "no"
        ? "Subscription / Non-OA"
        : "Belum terdata";
    }
    return `Rp ${val.toLocaleString("id-ID")}`;
  }
  return "Belum terdata";
}

function buildBadgesHtml(j, { maxBadges = 3 } = {}) {
  const badges = [];
  if (isDiscontinued(j)) {
    badges.push(`<span class="badge badge-discontinued">${ICON_ALERT}<span>Discontinued</span></span>`);
  } else if (isInactiveScopus(j)) {
    badges.push(`<span class="badge badge-inactive">Scopus Inactive</span>`);
  }
  if (j.quartile && ["Q1", "Q2", "Q3", "Q4"].includes(j.quartile)) {
    badges.push(`<span class="badge badge-${escapeHtml(j.quartile.toLowerCase())}">${escapeHtml(j.quartile)}</span>`);
  }
  if (j.sinta_rank && /^S[1-6]$/.test(j.sinta_rank)) {
    badges.push(`<span class="badge badge-${escapeHtml(j.sinta_rank.toLowerCase())}">SINTA ${escapeHtml(j.sinta_rank.slice(1))}</span>`);
  }
  if (j.apc_conflict || j.has_other_fees === "Yes") {
    badges.push(`<span class="badge badge-conflict">${ICON_ALERT}<span>Cek Biaya</span></span>`);
  } else if (j.diamond_oa) {
    badges.push(`<span class="badge badge-diamond">${ICON_GEM}<span>Tanpa APC (DOAJ)</span></span>`);
  } else if (j.doaj) {
    badges.push(`<span class="badge badge-doaj">DOAJ</span>`);
  }
  return Number.isFinite(maxBadges) ? badges.slice(0, maxBadges).join("") : badges.join("");
}

const auth = new AstraAuthAdapter({
  mode: "local_hash",
  directoryUrl: "data/auth_directory.json",
});

const state = {
  activeTab: "journals",
  isLecturerMode: false,
  allItems: [],
  filteredItems: [],
  page: 1,
  searchTimer: null,
  loadAbort: null,
  scheduleAbort: null,
  finderAbort: null,
  meta: null,
  activeJournal: null,
  lastFocusedElement: null,
  filters: {
    query: "",
    // Student filters
    sintaTier: "all",
    diamondOnly: false,
    doajOnly: false,
    discontinuedOnly: false,
    studentSort: "rank_title",
    // Lecturer filters
    indexScope: "all",
    quartile: "all",
    sintaRank: "all",
    subject: "all",
    country: "all",
    lecturerSort: "enriched",
  },
  conferences: {
    loaded: false,
    loading: false,
    error: null,
    data: null,
    items: [],
    filteredItems: [],
    page: 1,
    pageSize: CONFERENCES_PAGE_SIZE,
    searchTimer: null,
    filters: {
      query: "",
      facultyFit: "all",
      region: "all",
      deadlineWindow: "all",
      sourceOrPublisher: "all",
      sortBy: "deadline_asc",
    },
  },
  finder: createDefaultFinderState(),
  finderFilterTimer: null,
};

const els = {};

function cacheDom() {
  const ids = [
    "tabJournalsBtn",
    "tabConferencesBtn",
    "tabFinderBtn",
    "tabJournalCount",
    "tabConferenceCount",
    "journalsTabPanel",
    "conferencesTabPanel",
    "finderTabPanel",
    "modeBadge",
    "authControls",
    "openLoginBtn",
    "logoutBtn",
    "lecturerIdentity",
    "lecturerName",
    "lecturerMeta",
    "heroStats",
    "shardProgressWrap",
    "shardProgressBar",
    "shardProgressText",
    "searchInput",
    "clearSearchBtn",
    "quickDiscontinuedChip",
    "quickDiscontinuedCount",
    "quickDiscontinuedHint",
    "studentFilters",
    "lecturerFilters",
    "filterSintaTier",
    "filterDiamondOnly",
    "filterDoajOnly",
    "sortStudent",
    "filterIndexScope",
    "filterQuartile",
    "filterSintaRank",
    "filterSubject",
    "filterCountry",
    "sortLecturer",
    "resetFiltersBtn",
    "resultSummary",
    "catalogGrid",
    "paginationBar",
    "loginModal",
    "closeLoginModalBtn",
    "loginForm",
    "loginNuptk",
    "loginPassword",
    "togglePasswordBtn",
    "loginErrorBox",
    "loginSubmitBtn",
    "detailModal",
    "closeDetailModalBtn",
    "detailModalBody",
  ];
  for (const id of ids) {
    els[id] = document.getElementById(id);
  }
}

function updateHeaderUi() {
  const session = auth.getSession();
  state.isLecturerMode = Boolean(session && auth.isAuthenticated());

  if (state.isLecturerMode) {
    els.modeBadge.className = "mode-pill mode-pill-lecturer";
    els.modeBadge.textContent = "Mode Dosen Terverifikasi (Katalog Lengkap)";
    els.openLoginBtn.hidden = true;
    els.lecturerIdentity.hidden = false;
    els.logoutBtn.hidden = false;
    els.lecturerName.textContent = session.name;
    els.lecturerMeta.textContent = [session.prodi, session.fakultas].filter(Boolean).join(" • ");
    els.studentFilters.hidden = true;
    els.lecturerFilters.hidden = false;
  } else {
    els.modeBadge.className = "mode-pill mode-pill-public";
    els.modeBadge.textContent = "Mode Terbuka Mahasiswa (SINTA 3 & SINTA 4)";
    els.openLoginBtn.hidden = false;
    els.lecturerIdentity.hidden = true;
    els.logoutBtn.hidden = true;
    els.studentFilters.hidden = false;
    els.lecturerFilters.hidden = true;
  }
}

function syncDiscontinuedChipUi() {
  if (!els.quickDiscontinuedChip) return;
  const isActive = state.isLecturerMode
    ? state.filters.indexScope === "scopus_discontinued"
    : Boolean(state.filters.discontinuedOnly);

  const metaDisc = state.meta?.stats?.scopus_discontinued_count;
  const loadedDisc = state.allItems.filter(isDiscontinued).length;
  const discCount = state.isLecturerMode ? (metaDisc ?? loadedDisc) : loadedDisc;

  els.quickDiscontinuedChip.classList.toggle("is-active", isActive);
  els.quickDiscontinuedChip.setAttribute("aria-pressed", isActive ? "true" : "false");
  if (els.quickDiscontinuedCount) {
    els.quickDiscontinuedCount.textContent = Number(discCount).toLocaleString("id-ID");
  }

  if (!els.quickDiscontinuedHint) return;
  if (state.isLecturerMode) {
    els.quickDiscontinuedHint.textContent = isActive
      ? "Filter aktif (sinkron dengan Cakupan Indeks: Scopus Discontinued)."
      : "Klik untuk menyaring daftar peringatan Scopus Discontinued secara cepat.";
    return;
  }

  if (discCount === 0) {
    if (isActive) {
      els.quickDiscontinuedHint.innerHTML =
        '0 jurnal SINTA 3–4 berstatus Scopus Discontinued. Untuk mengakses 1.194 daftar Discontinued penuh, silakan <button type="button" id="hintLoginBtn" class="inline-link-btn">Login Dosen (SSO ASTRA)</button>.';
    } else {
      els.quickDiscontinuedHint.textContent =
        "Mode publik (SINTA 3–4): 0 jurnal berstatus Scopus Discontinued. Daftar penuh 1.194 jurnal Discontinued tersedia setelah Login Dosen.";
    }
  } else {
    els.quickDiscontinuedHint.textContent = isActive
      ? `Menampilkan ${discCount.toLocaleString("id-ID")} jurnal SINTA 3–4 berstatus Scopus Discontinued.`
      : `Tercatat ${discCount.toLocaleString("id-ID")} jurnal SINTA 3–4 berstatus Scopus Discontinued.`;
  }
}

function renderHeroStats() {
  if (!state.isLecturerMode) {
    const total = state.allItems.length;
    const s3 = state.allItems.filter((j) => j.sinta_rank === "S3").length;
    const s4 = state.allItems.filter((j) => j.sinta_rank === "S4").length;
    const diamond = state.allItems.filter((j) => j.diamond_oa).length;
    els.heroStats.innerHTML = `
      <div class="stat-chip"><span class="stat-val">${total.toLocaleString("id-ID")}</span><span class="stat-lbl">Jurnal SINTA 3 & 4</span></div>
      <div class="stat-chip"><span class="stat-val">${s3.toLocaleString("id-ID")}</span><span class="stat-lbl">SINTA 3</span></div>
      <div class="stat-chip"><span class="stat-val">${s4.toLocaleString("id-ID")}</span><span class="stat-lbl">SINTA 4</span></div>
      <div class="stat-chip"><span class="stat-val">${diamond.toLocaleString("id-ID")}</span><span class="stat-lbl">Tanpa APC (DOAJ)</span></div>
    `;
    syncDiscontinuedChipUi();
    return;
  }

  const metaStats = state.meta?.stats;
  const total = metaStats?.total_journals ?? state.allItems.length;
  const scopus = metaStats?.scopus_count ?? state.allItems.filter((j) => j.scopus_source_id || j.quartile).length;
  const disc = metaStats?.scopus_discontinued_count ?? state.allItems.filter(isDiscontinued).length;
  const sinta = metaStats?.sinta_count ?? state.allItems.filter((j) => j.sinta_rank).length;
  const diamond = metaStats?.diamond_oa_count ?? state.allItems.filter((j) => j.diamond_oa).length;

  els.heroStats.innerHTML = `
    <div class="stat-chip"><span class="stat-val">${Number(total).toLocaleString("id-ID")}</span><span class="stat-lbl">Total Jurnal</span></div>
    <div class="stat-chip"><span class="stat-val">${Number(scopus).toLocaleString("id-ID")}</span><span class="stat-lbl">Scopus</span></div>
    <div class="stat-chip stat-chip-danger"><span class="stat-val">${Number(disc).toLocaleString("id-ID")}</span><span class="stat-lbl">Discontinued</span></div>
    <div class="stat-chip"><span class="stat-val">${Number(sinta).toLocaleString("id-ID")}</span><span class="stat-lbl">SINTA 1–6</span></div>
    <div class="stat-chip"><span class="stat-val">${Number(diamond).toLocaleString("id-ID")}</span><span class="stat-lbl">Tanpa APC (DOAJ)</span></div>
  `;
  syncDiscontinuedChipUi();
}

function populateDynamicFacets() {
  if (!state.isLecturerMode) return;
  const { countries, subjects } = extractFilterFacets(state.allItems);
  const curSubject = state.filters.subject;
  const curCountry = state.filters.country;

  els.filterSubject.innerHTML =
    `<option value="all">Semua Bidang Ilmu</option>` +
    subjects.map((s) => `<option value="${escapeHtml(s.toLowerCase())}">${escapeHtml(s)}</option>`).join("");
  if (curSubject !== "all") els.filterSubject.value = curSubject;

  els.filterCountry.innerHTML =
    `<option value="all">Semua Negara</option>` +
    countries.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  if (curCountry !== "all") els.filterCountry.value = curCountry;
}

function applyFiltersAndRender({ resetPage = false } = {}) {
  if (resetPage) state.page = 1;
  const sortKey = state.isLecturerMode ? state.filters.lecturerSort : state.filters.studentSort;
  const filtered = filterJournals(state.allItems, state.filters, state.isLecturerMode);
  state.filteredItems = sortJournals(filtered, sortKey, state.isLecturerMode);
  renderCatalogView();
}

function renderCatalogView() {
  const paged = paginate(state.filteredItems, state.page, PAGE_SIZE);
  state.page = paged.page;

  const startIdx = paged.total === 0 ? 0 : (paged.page - 1) * paged.pageSize + 1;
  const endIdx = Math.min(paged.page * paged.pageSize, paged.total);
  els.resultSummary.textContent =
    paged.total === 0
      ? "Tidak ada jurnal yang sesuai dengan kriteria pencarian."
      : `Menampilkan ${startIdx.toLocaleString("id-ID")}–${endIdx.toLocaleString("id-ID")} dari ${paged.total.toLocaleString("id-ID")} jurnal (Halaman ${paged.page} / ${paged.totalPages})`;

  if (paged.items.length === 0) {
    if (!state.isLecturerMode && state.filters.discontinuedOnly) {
      const publicTotal = state.allItems.length.toLocaleString("id-ID");
      els.catalogGrid.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">0 jurnal berstatus Scopus Discontinued di katalog publik SINTA 3–4</p>
          <p class="empty-desc">Seluruh ${publicTotal} jurnal pada mode terbuka SINTA 3 &amp; 4 tidak tercatat dalam daftar Scopus Discontinued. Masuk sebagai Dosen (SSO ASTRA) untuk memeriksa daftar lengkap 1.194 jurnal Scopus Discontinued.</p>
          <div class="empty-actions">
            <button type="button" class="btn btn-outline" data-action="reset-journal-filters">Reset Filter</button>
            <button type="button" class="btn btn-primary" data-action="open-login">Login Dosen (SSO ASTRA)</button>
          </div>
        </div>
      `;
    } else {
      els.catalogGrid.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">Tidak ditemukan jurnal yang cocok</p>
          <p class="empty-desc">Coba ubah kata kunci pencarian, hapus sebagian filter, atau periksa ejaan ISSN.</p>
          <div class="empty-actions">
            <button type="button" class="btn btn-outline" data-action="reset-journal-filters">Reset Filter</button>
          </div>
        </div>
      `;
    }
    els.paginationBar.innerHTML = "";
    return;
  }

  els.catalogGrid.innerHTML = paged.items
    .map((j) => {
      const issns = [j.issn ? `P-ISSN: ${j.issn}` : null, j.eissn ? `E-ISSN: ${j.eissn}` : null]
        .filter(Boolean)
        .join(" • ");
      const publisherOrInst = j.institution || j.publisher || "Penerbit belum terdata";
      const subj = j.subject_area || j.subject || "Lintas Bidang";
      const apcLabel = fmtApc(j);
      const revLabel = j.review_weeks != null ? `${fmtNum(j.review_weeks)} mgg` : "—";
      const metricsMini = state.isLecturerMode
        ? `
          <div class="card-metrics card-metrics-3">
            <div class="card-metric"><span class="card-metric-label">SJR</span><strong class="card-metric-val">${fmtNum(j.sjr, 3)}</strong></div>
            <div class="card-metric"><span class="card-metric-label">CiteScore</span><strong class="card-metric-val">${fmtNum(j.citescore, 1)}</strong></div>
            <div class="card-metric"><span class="card-metric-label">Review</span><strong class="card-metric-val">${escapeHtml(revLabel)}</strong></div>
          </div>`
        : `
          <div class="card-metrics card-metrics-2">
            <div class="card-metric"><span class="card-metric-label">APC</span><strong class="card-metric-val">${escapeHtml(apcLabel)}</strong></div>
            <div class="card-metric"><span class="card-metric-label">Review</span><strong class="card-metric-val">${escapeHtml(revLabel)}</strong></div>
          </div>`;

      return `
        <article class="journal-card ${j._isDisc ? "journal-card-discontinued" : ""}" data-journal-id="${escapeHtml(String(j.id))}" tabindex="0" role="button" aria-label="Lihat detail ${escapeHtml(j.title)}">
          <div class="card-badges">${buildBadgesHtml(j, { maxBadges: 3 })}</div>
          <h3 class="card-title journal-title">${escapeHtml(j.title)}</h3>
          <p class="card-org">${escapeHtml(publisherOrInst)}</p>
          <p class="card-meta">${escapeHtml(issns || "ISSN tidak tercantum")}</p>
          <p class="card-subject" title="${escapeHtml(subj)}">${escapeHtml(subj)}</p>
          ${metricsMini}
          <div class="card-footer">
            <span class="card-apc">${state.isLecturerMode ? `APC: ${escapeHtml(apcLabel)}` : escapeHtml(j.country || "Indonesia")}</span>
            <span class="card-cta"><span>Lihat Detail</span>${ICON_CHEVRON_RIGHT}</span>
          </div>
        </article>
      `;
    })
    .join("");

  renderPagination(paged.page, paged.totalPages);
}

function renderPagination(current, totalPages) {
  if (totalPages <= 1) {
    els.paginationBar.innerHTML = "";
    return;
  }
  const buttons = [];
  buttons.push(`<button type="button" class="page-btn" data-page="${current - 1}" ${current <= 1 ? "disabled" : ""}>${ICON_CHEVRON_LEFT}<span>Sebelumnya</span></button>`);

  const windowPages = new Set([1, totalPages, current - 1, current, current + 1].filter((p) => p >= 1 && p <= totalPages));
  const sorted = Array.from(windowPages).sort((a, b) => a - b);
  let prev = 0;
  for (const p of sorted) {
    if (p - prev > 1) {
      buttons.push(`<span class="page-ellipsis">…</span>`);
    }
    buttons.push(`<button type="button" class="page-btn ${p === current ? "is-active" : ""}" data-page="${p}">${p}</button>`);
    prev = p;
  }

  buttons.push(`<button type="button" class="page-btn" data-page="${current + 1}" ${current >= totalPages ? "disabled" : ""}><span>Berikutnya</span>${ICON_CHEVRON_RIGHT}</button>`);
  els.paginationBar.innerHTML = buttons.join("");
}

function getFocusableElements(container) {
  if (!container) return [];
  const selector =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return Array.from(container.querySelectorAll(selector)).filter((el) => {
    return !el.hidden && el.offsetParent !== null;
  });
}

function trapModalFocus(modalEl, e) {
  if (e.key !== "Tab" || !modalEl || modalEl.hidden) return;
  const focusables = getFocusableElements(modalEl);
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey) {
    if (document.activeElement === first || !modalEl.contains(document.activeElement)) {
      e.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last || !modalEl.contains(document.activeElement)) {
    e.preventDefault();
    first.focus();
  }
}

const MONTHS_PILL_ID = [
  "",
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

function renderScheduleCardHtml(journal, res, { loading = false } = {}) {
  const catalogFreqHtml = journal.frequency
    ? `<p class="schedule-catalog-ref">Referensi katalog: <strong>${escapeHtml(journal.frequency)}</strong></p>`
    : "";

  if (loading) {
    return `
      <div class="schedule-head">
        <h3>${ICON_CALENDAR}<span>Jadwal &amp; Frekuensi Terbit</span></h3>
        <span class="schedule-source-tag">Memuat live...</span>
      </div>
      ${catalogFreqHtml}
      <p class="schedule-loading">Memeriksa arsip terbitan 2–3 tahun terakhir dari OpenAlex / Crossref...</p>
    `;
  }

  const fallbackUrl = safeHref(journal.journal_url || journal.sinta_url || journal.doaj_url);
  const archiveLinkHtml = fallbackUrl
    ? `<a class="schedule-archive-link" href="${escapeHtml(fallbackUrl)}" target="_blank" rel="noopener noreferrer"><span>Buka Situs / Arsip Jurnal</span>${ICON_EXTERNAL}</a>`
    : "";

  if (!res || res.status !== "ok") {
    const emptyMsg =
      res?.status === "no_issn"
        ? "Jurnal belum memiliki ISSN/E-ISSN untuk pencarian arsip otomatis."
        : res?.status === "error"
          ? "Gagal menjangkau API OpenAlex/Crossref saat ini. Silakan cek langsung di situs jurnal."
          : "Jadwal terbit belum terdeteksi di arsip OpenAlex/Crossref.";
    return `
      <div class="schedule-head">
        <h3>${ICON_CALENDAR}<span>Jadwal &amp; Frekuensi Terbit</span></h3>
        <span class="schedule-source-tag">${escapeHtml(res?.source || "Arsip DOI")}</span>
      </div>
      ${catalogFreqHtml}
      <div class="schedule-empty">
        <p>${escapeHtml(emptyMsg)}</p>
        ${archiveLinkHtml}
      </div>
    `;
  }

  const yearsText =
    res.sampleYears && res.sampleYears.length > 0
      ? res.sampleYears.length > 1
        ? `${res.sampleYears[0]}–${res.sampleYears[res.sampleYears.length - 1]}`
        : String(res.sampleYears[0])
      : "";
  const sourceBadge = [res.source, yearsText].filter(Boolean).join(" • ") + (res.fromCache ? " (cache)" : "");

  let monthsHtml = "";
  if (res.scheduleType === "continuous") {
    monthsHtml = `<span class="month-chip month-chip-continuous">Sepanjang tahun (Jan–Des)</span>`;
  } else if (res.yearOnlyDates) {
    monthsHtml = `<span class="month-chip month-chip-muted">Bulan terbit tidak tercatat di DOI (hanya tahun)</span>`;
  } else if (res.months && res.months.length > 0) {
    monthsHtml = res.months
      .map((m) => `<span class="month-chip">${escapeHtml(MONTHS_PILL_ID[m] || String(m))}</span>`)
      .join("");
  } else {
    monthsHtml = `<span class="month-chip month-chip-muted">Pola bulan belum cukup konsisten</span>`;
  }

  const warnings = [];
  if (res.staleWarning) warnings.push(res.staleWarning);
  if (res.hasMonthDrift) warnings.push("Bulan terbit cenderung bergeser antar-volume");
  const warningHtml = warnings.length
    ? `<div class="schedule-warn">${ICON_INFO}<span>${escapeHtml(warnings.join(" • "))}</span></div>`
    : "";

  const monthsSummary = res.monthsLabel ? ` (${res.monthsLabel})` : "";

  return `
    <div class="schedule-head">
      <h3>${ICON_CALENDAR}<span>Jadwal &amp; Frekuensi Terbit</span></h3>
      <span class="schedule-source-tag">${escapeHtml(sourceBadge)}</span>
    </div>
    ${catalogFreqHtml}
    <div class="schedule-main-row">
      <div class="schedule-freq-pill">${escapeHtml(res.frequencyLabel || "—")}${escapeHtml(monthsSummary)}</div>
      <span class="schedule-sample-count">${escapeHtml(String(res.worksCount || 0))} artikel sampel</span>
    </div>
    <div class="schedule-chips" aria-label="Perkiraan bulan terbit">${monthsHtml}</div>
    ${warningHtml}
    <div class="schedule-foot">
      <p class="schedule-note">Estimasi otomatis dari pola volume/issue &amp; tanggal terbit arsip DOI 2–3 tahun terakhir. Konfirmasikan jadwal terbaru di situs jurnal.</p>
      ${archiveLinkHtml}
    </div>
  `;
}

function openDetailModal(journalId) {
  const j = state.allItems.find((item) => String(item.id) === String(journalId));
  if (!j) return;
  state.scheduleAbort?.abort();
  state.scheduleAbort = new AbortController();
  state.lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state.activeJournal = j;

  const discBanner = isDiscontinued(j)
    ? `<div class="alert-discontinued" role="alert">
         <strong>${ICON_ALERT}<span>PERINGATAN: JURNAL DISCONTINUED DI SCOPUS</span></strong>
         <p>Status tercatat: <code>${escapeHtml(j.scopus_status)}</code>. Jangan gunakan jurnal ini untuk target pemenuhan syarat publikasi Scopus aktif sebelum verifikasi resmi Elsevier.</p>
       </div>`
    : isInactiveScopus(j)
      ? `<div class="alert-inactive" role="status">
           <strong>${ICON_INFO}<span>Catatan Status Scopus Inactive</span></strong>
           <p>Status tercatat: <code>${escapeHtml(j.scopus_status)}</code>${j.scopus_coverage ? ` (Coverage: ${escapeHtml(j.scopus_coverage)})` : ""}.</p>
         </div>`
      : "";

  const safeApcUrl = safeHref(j.apc_url);
  const apcLinkHtml = safeApcUrl
    ? ` <a class="inline-ext-link" href="${escapeHtml(safeApcUrl)}" target="_blank" rel="noopener noreferrer">Cek Halaman Author Fees ${ICON_EXTERNAL}</a>`
    : "";

  const apcVerifyBox =
    j.apc_conflict || j.has_other_fees === "Yes"
      ? `<div class="alert-apc-conflict" role="status">
           <strong>${ICON_ALERT}<span>Catatan Verifikasi Biaya Publikasi</span></strong>
           <p>Terdapat perbedaan klaim DOAJ dengan data biaya / biaya tambahan lain (<code>${escapeHtml(fmtApc(j))}</code>). Pastikan memeriksa tarif resmi terbaru di situs jurnal.${apcLinkHtml}</p>
         </div>`
      : j.diamond_oa
        ? `<div class="apc-verify-note">
             <strong>${ICON_INFO}<span>Catatan Klaim Tanpa APC (DOAJ${j.doaj_review_year ? ` ${escapeHtml(String(j.doaj_review_year))}` : ""})</span></strong>
             <p>Data dari DOAJ — verifikasi ulang di halaman Author Fees resmi jurnal sebelum submit.${apcLinkHtml}</p>
           </div>`
        : "";

  const linksList = [
    { label: "Scopus", url: safeHref(j.scopus_url), cls: "link-scopus" },
    { label: "ScimagoJR", url: safeHref(j.scimago_url), cls: "link-scimago" },
    { label: "SINTA", url: safeHref(j.sinta_url), cls: "link-sinta" },
    { label: "DOAJ", url: safeHref(j.doaj_url), cls: "link-doaj" },
    { label: "Author Fees", url: safeApcUrl, cls: "link-apc" },
    { label: "Website Jurnal", url: safeHref(j.journal_url), cls: "link-web" },
  ].filter((l) => l.url !== null);

  const linksHtml = linksList.length
    ? `<div class="detail-links">${linksList
        .map(
          (l) =>
            `<a class="ext-link ${l.cls}" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer"><span>${escapeHtml(l.label)}</span>${ICON_EXTERNAL}</a>`
        )
        .join("")}</div>`
    : `<p class="muted-note">Belum ada tautan eksternal terverifikasi untuk jurnal ini.</p>`;

  const timings = resolveJournalTimings(j);
  const defaultSubmit = todayIsoDate();

  els.detailModalBody.innerHTML = `
    ${discBanner}
    <div class="detail-header">
      <div class="card-badges">${buildBadgesHtml(j, { maxBadges: Infinity })}</div>
      <h2 id="detailModalTitle" class="detail-title">${escapeHtml(j.title)}</h2>
      <p class="detail-subtitle">${escapeHtml(j.institution || j.publisher || "Penerbit belum terdata")}${j.country ? ` • ${escapeHtml(j.country)}` : ""}</p>
    </div>

    ${apcVerifyBox}

    <div class="detail-grid">
      <div class="detail-kv"><span>P-ISSN</span><strong>${escapeHtml(j.issn || "—")}</strong></div>
      <div class="detail-kv"><span>E-ISSN</span><strong>${escapeHtml(j.eissn || "—")}</strong></div>
      <div class="detail-kv"><span>Status Scopus</span><strong>${escapeHtml(j.scopus_status || "—")}</strong></div>
      <div class="detail-kv"><span>Scopus Coverage</span><strong>${escapeHtml(j.scopus_coverage || "—")}</strong></div>
      <div class="detail-kv"><span>Quartile / SINTA</span><strong>${escapeHtml([j.quartile, j.sinta_rank].filter(Boolean).join(" / ") || "—")}</strong></div>
      <div class="detail-kv"><span>APC / Biaya Terbit</span><strong>${escapeHtml(fmtApc(j))}</strong></div>
      <div class="detail-kv"><span>SJR / CiteScore</span><strong>${fmtNum(j.sjr, 3)} / ${fmtNum(j.citescore, 1)}</strong></div>
      <div class="detail-kv"><span>H-Index / IF</span><strong>${fmtNum(j.h_index)} / ${fmtNum(j.impact_factor, 2)}</strong></div>
      <div class="detail-kv"><span>Acceptance Rate</span><strong>${j.acceptance_rate_pct != null ? `${fmtNum(j.acceptance_rate_pct)}%` : "—"}</strong></div>
      <div class="detail-kv"><span>Skor IKP & Kemudahan</span><strong>${j.ikp_score != null ? `${fmtNum(j.ikp_score, 1)} (${escapeHtml(j.ease_category || "—")})` : "—"}</strong></div>
      <div class="detail-kv"><span>Bahasa</span><strong>${escapeHtml(j.language || "—")}</strong></div>
      <div class="detail-kv"><span>Frekuensi Terbit</span><strong>${escapeHtml(j.frequency || "—")}</strong></div>
    </div>

    <div class="detail-section">
      <h3>Bidang Ilmu &amp; Subjek</h3>
      <p>${escapeHtml([j.subject_area || j.subject, j.subject_category].filter(Boolean).join(" — ") || "Belum terdata")}</p>
    </div>

    <div class="detail-section">
      <h3>Tautan Resmi Terverifikasi</h3>
      ${linksHtml}
    </div>

    <div id="scheduleLookupCard" class="schedule-box" aria-live="polite">
      ${renderScheduleCardHtml(j, null, { loading: true })}
    </div>

    <div class="timeline-box">
      <div class="timeline-head">
        <h3>Kalkulator Estimasi Timeline Publikasi</h3>
        <span class="timeline-source-tag">${escapeHtml(timings.sourceLabel)}</span>
      </div>
      <div class="timeline-inputs">
        <label for="calcSubmitDate">
          <span>Tanggal Rencana Submit</span>
          <input type="date" id="calcSubmitDate" value="${escapeHtml(defaultSubmit)}" />
        </label>
        <label for="calcReviewWeeks">
          <span>Lama Review (minggu)</span>
          <input type="number" id="calcReviewWeeks" min="0" step="0.5" value="${escapeHtml(String(timings.reviewWeeks))}" />
        </label>
        <label for="calcProdWeeks">
          <span>Accepted → Terbit (minggu)</span>
          <input type="number" id="calcProdWeeks" min="0" step="0.5" value="${escapeHtml(String(timings.acceptToPubWeeks))}" />
        </label>
      </div>
      <div id="timelineOutputs" class="timeline-outputs"></div>
    </div>
  `;

  const updateTimelinePreview = () => {
    const submitDateStr = document.getElementById("calcSubmitDate").value;
    const reviewWeeks = document.getElementById("calcReviewWeeks").value;
    const acceptToPubWeeks = document.getElementById("calcProdWeeks").value;
    const calc = calculateTimeline({ submitDateStr, reviewWeeks, acceptToPubWeeks });
    const outBox = document.getElementById("timelineOutputs");
    if (!calc.valid) {
      outBox.innerHTML = `<p class="muted-note">${escapeHtml(calc.error)}</p>`;
      return;
    }
    outBox.innerHTML = `
      <div class="tl-step"><span>Estimasi Review Selesai</span><strong>${escapeHtml(calc.reviewDoneFormatted)}</strong><small>+${escapeHtml(String(calc.reviewWeeks))} minggu</small></div>
      <div class="tl-step"><span>Estimasi LoA / Accepted</span><strong>${escapeHtml(calc.loaFormatted)}</strong><small>Pasca revisi (+2 mgg)</small></div>
      <div class="tl-step tl-step-final"><span>Estimasi Terbit</span><strong>${escapeHtml(calc.publishFormatted)}</strong><small>Total ${escapeHtml(String(calc.totalWeeks))} minggu</small></div>
    `;
  };

  updateTimelinePreview();
  document.getElementById("calcSubmitDate").addEventListener("input", updateTimelinePreview);
  document.getElementById("calcReviewWeeks").addEventListener("input", updateTimelinePreview);
  document.getElementById("calcProdWeeks").addEventListener("input", updateTimelinePreview);

  const scheduleController = state.scheduleAbort;
  lookupJournalSchedule(j, { signal: scheduleController.signal })
    .then((res) => {
      if (scheduleController.signal.aborted || state.activeJournal?.id !== j.id) return;
      const cardEl = document.getElementById("scheduleLookupCard");
      if (cardEl) {
        cardEl.innerHTML = renderScheduleCardHtml(j, res, { loading: false });
      }
    })
    .catch((err) => {
      if (err?.name === "AbortError" || scheduleController.signal.aborted) return;
      const cardEl = document.getElementById("scheduleLookupCard");
      if (cardEl) {
        cardEl.innerHTML = renderScheduleCardHtml(
          j,
          { status: "error", source: "OpenAlex / Crossref" },
          { loading: false }
        );
      }
    });

  els.detailModal.hidden = false;
  document.body.classList.add("modal-open");
  els.closeDetailModalBtn?.focus();
}

function closeDetailModal() {
  state.scheduleAbort?.abort();
  state.scheduleAbort = null;
  els.detailModal.hidden = true;
  document.body.classList.remove("modal-open");
  const target = state.lastFocusedElement;
  state.lastFocusedElement = null;
  if (target && typeof target.focus === "function" && target.isConnected) {
    target.focus();
  }
}

function openLoginModal() {
  state.lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  els.loginErrorBox.hidden = true;
  els.loginErrorBox.textContent = "";
  els.loginForm.reset();
  els.loginPassword.type = "password";
  els.togglePasswordBtn.textContent = "Tampilkan";
  els.loginModal.hidden = false;
  document.body.classList.add("modal-open");
  els.loginNuptk.focus();
}

function closeLoginModal() {
  els.loginModal.hidden = true;
  document.body.classList.remove("modal-open");
  const target = state.lastFocusedElement;
  state.lastFocusedElement = null;
  if (target && typeof target.focus === "function" && target.isConnected) {
    target.focus();
  }
}

async function enterPublicStudentMode() {
  state.loadAbort?.abort();
  state.loadAbort = null;
  state.finderAbort?.abort();
  state.finderAbort = null;
  state.finder = createDefaultFinderState();
  els.shardProgressWrap.hidden = true;
  updateHeaderUi();
  if (state.activeTab === "finder") {
    renderFinderPanelFull();
  }
  els.resultSummary.textContent = "Memuat katalog terbuka SINTA 3 & SINTA 4...";

  try {
    const res = await loadPublicSinta34();
    state.allItems = res.journals;
    state.meta = null;
    renderHeroStats();
    applyFiltersAndRender({ resetPage: true });
  } catch (err) {
    els.catalogGrid.innerHTML = `
      <div class="empty-state" role="alert">
        <p class="empty-title">Gagal memuat katalog</p>
        <p class="empty-desc">${escapeHtml(err?.message || "Periksa server HTTP lokal.")}</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-secondary" data-action="retry-load-journals">Muat Ulang Katalog</button>
        </div>
      </div>
    `;
  }
}

async function enterLecturerMode() {
  state.loadAbort?.abort();
  const controller = new AbortController();
  state.loadAbort = controller;

  updateHeaderUi();
  if (state.activeTab === "finder") {
    renderFinderPanelFull();
  }
  state.allItems = [];
  state.filteredItems = [];
  els.shardProgressWrap.hidden = false;
  els.shardProgressBar.style.width = "4%";
  els.shardProgressText.textContent = "Menyiapkan katalog lengkap dosen (78.137 jurnal)...";

  let firstBatchRendered = false;
  try {
    const res = await loadLecturerCatalog({
      signal: controller.signal,
      onProgress: ({ loadedShards, totalShards, loadedCount, totalCount }) => {
        const pct = totalShards > 0 ? Math.round((loadedShards / totalShards) * 100) : 100;
        els.shardProgressBar.style.width = `${pct}%`;
        els.shardProgressText.textContent = `Memuat katalog dosen: ${loadedCount.toLocaleString("id-ID")} / ${totalCount.toLocaleString("id-ID")} jurnal (${loadedShards}/${totalShards} shard)`;
        syncFinderCatalogStatusBadge(loadedCount, totalCount);
      },
      onBatch: (batch) => {
        state.allItems.push(...batch);
        if (!firstBatchRendered) {
          firstBatchRendered = true;
          renderHeroStats();
          populateDynamicFacets();
          applyFiltersAndRender({ resetPage: true });
        } else {
          // Keep current search & page responsive as background shards stream in
          applyFiltersAndRender({ resetPage: false });
        }
      },
    });
    state.meta = res.meta;
    if (els.tabJournalCount && state.meta?.stats?.total_journals) {
      els.tabJournalCount.textContent = Number(state.meta.stats.total_journals).toLocaleString("id-ID");
    }
    renderHeroStats();
    populateDynamicFacets();
    applyFiltersAndRender({ resetPage: false });
    syncFinderCatalogStatusBadge(state.allItems.length, state.meta?.stats?.total_journals || state.allItems.length);
    els.shardProgressText.textContent = `Katalog lengkap siap: ${state.allItems.length.toLocaleString("id-ID")} jurnal termuat.`;
    setTimeout(() => {
      if (state.isLecturerMode) els.shardProgressWrap.hidden = true;
    }, 1800);
  } catch (err) {
    if (err?.name === "AbortError") return;
    els.shardProgressText.textContent = `Kesalahan memuat shard: ${err?.message || "Unknown error"}`;
  }
}

function bindEvents() {
  els.openLoginBtn.addEventListener("click", openLoginModal);
  els.closeLoginModalBtn.addEventListener("click", closeLoginModal);
  els.closeDetailModalBtn.addEventListener("click", closeDetailModal);

  els.loginModal.addEventListener("click", (e) => {
    if (e.target === els.loginModal) closeLoginModal();
  });
  els.detailModal.addEventListener("click", (e) => {
    if (e.target === els.detailModal) closeDetailModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!els.detailModal.hidden) closeDetailModal();
      else if (!els.loginModal.hidden) closeLoginModal();
      return;
    }
    if (e.key === "Tab") {
      if (!els.detailModal.hidden) trapModalFocus(els.detailModal, e);
      else if (!els.loginModal.hidden) trapModalFocus(els.loginModal, e);
    }
  });

  els.togglePasswordBtn.addEventListener("click", () => {
    const isHidden = els.loginPassword.type === "password";
    els.loginPassword.type = isHidden ? "text" : "password";
    els.togglePasswordBtn.textContent = isHidden ? "Sembunyikan" : "Tampilkan";
  });

  els.loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    els.loginErrorBox.hidden = true;
    els.loginSubmitBtn.disabled = true;
    els.loginSubmitBtn.textContent = "Memverifikasi...";

    const result = await auth.login(els.loginNuptk.value, els.loginPassword.value);
    els.loginSubmitBtn.disabled = false;
    els.loginSubmitBtn.textContent = "Masuk ke Katalog Dosen";

    if (!result.ok) {
      els.loginErrorBox.textContent = result.error;
      els.loginErrorBox.hidden = false;
      return;
    }
    closeLoginModal();
    await enterLecturerMode();
  });

  els.logoutBtn.addEventListener("click", async () => {
    auth.logout();
    resetAllFilters();
    await enterPublicStudentMode();
  });

  els.searchInput.addEventListener("input", () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      state.filters.query = els.searchInput.value;
      applyFiltersAndRender({ resetPage: true });
    }, 140);
  });

  els.clearSearchBtn.addEventListener("click", () => {
    els.searchInput.value = "";
    state.filters.query = "";
    applyFiltersAndRender({ resetPage: true });
    els.searchInput.focus();
  });

  // Quick-filter chip: Scopus Discontinued (works in both modes)
  els.quickDiscontinuedChip?.addEventListener("click", () => {
    if (state.isLecturerMode) {
      state.filters.indexScope =
        state.filters.indexScope === "scopus_discontinued" ? "all" : "scopus_discontinued";
      els.filterIndexScope.value = state.filters.indexScope;
    } else {
      state.filters.discontinuedOnly = !state.filters.discontinuedOnly;
    }
    syncDiscontinuedChipUi();
    applyFiltersAndRender({ resetPage: true });
  });

  els.quickDiscontinuedHint?.addEventListener("click", (e) => {
    if (e.target.closest("#hintLoginBtn")) {
      openLoginModal();
    }
  });

  // Student filter events
  els.filterSintaTier.addEventListener("change", () => {
    state.filters.sintaTier = els.filterSintaTier.value;
    applyFiltersAndRender({ resetPage: true });
  });
  els.filterDiamondOnly.addEventListener("change", () => {
    state.filters.diamondOnly = els.filterDiamondOnly.checked;
    applyFiltersAndRender({ resetPage: true });
  });
  els.filterDoajOnly.addEventListener("change", () => {
    state.filters.doajOnly = els.filterDoajOnly.checked;
    applyFiltersAndRender({ resetPage: true });
  });
  els.sortStudent.addEventListener("change", () => {
    state.filters.studentSort = els.sortStudent.value;
    applyFiltersAndRender({ resetPage: true });
  });

  // Lecturer filter events
  els.filterIndexScope.addEventListener("change", () => {
    state.filters.indexScope = els.filterIndexScope.value;
    syncDiscontinuedChipUi();
    applyFiltersAndRender({ resetPage: true });
  });
  els.filterQuartile.addEventListener("change", () => {
    state.filters.quartile = els.filterQuartile.value;
    applyFiltersAndRender({ resetPage: true });
  });
  els.filterSintaRank.addEventListener("change", () => {
    state.filters.sintaRank = els.filterSintaRank.value;
    applyFiltersAndRender({ resetPage: true });
  });
  els.filterSubject.addEventListener("change", () => {
    state.filters.subject = els.filterSubject.value;
    applyFiltersAndRender({ resetPage: true });
  });
  els.filterCountry.addEventListener("change", () => {
    state.filters.country = els.filterCountry.value;
    applyFiltersAndRender({ resetPage: true });
  });
  els.sortLecturer.addEventListener("change", () => {
    state.filters.lecturerSort = els.sortLecturer.value;
    applyFiltersAndRender({ resetPage: true });
  });

  els.resetFiltersBtn.addEventListener("click", () => {
    resetAllFilters();
    applyFiltersAndRender({ resetPage: true });
  });

  els.catalogGrid.addEventListener("click", (e) => {
    const actionBtn = e.target.closest("[data-action]");
    if (actionBtn) {
      const action = actionBtn.dataset.action;
      if (action === "reset-journal-filters") {
        resetAllFilters();
        applyFiltersAndRender({ resetPage: true });
        els.searchInput?.focus();
      } else if (action === "open-login") {
        openLoginModal();
      } else if (action === "retry-load-journals") {
        enterPublicStudentMode();
      }
      return;
    }
    const card = e.target.closest("[data-journal-id]");
    if (card) openDetailModal(card.dataset.journalId);
  });
  els.catalogGrid.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      const card = e.target.closest("[data-journal-id]");
      if (card) {
        e.preventDefault();
        openDetailModal(card.dataset.journalId);
      }
    }
  });

  els.paginationBar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-page]");
    if (!btn || btn.disabled) return;
    const next = Number(btn.dataset.page);
    if (Number.isFinite(next) && next >= 1) {
      state.page = next;
      renderCatalogView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  // Main tab switcher (Journals vs Conferences / CFP vs Smart Journal Finder)
  els.tabJournalsBtn?.addEventListener("click", () => switchMainTab("journals"));
  els.tabConferencesBtn?.addEventListener("click", () => switchMainTab("conferences"));
  els.tabFinderBtn?.addEventListener("click", () => switchMainTab("finder"));

  // Delegated listeners for Smart Journal Finder tab
  els.finderTabPanel?.addEventListener("submit", (e) => {
    if (e.target.id === "jfSearchForm") {
      e.preventDefault();
      syncFinderInputsFromDom();
      runFinderSearch();
    }
  });

  els.finderTabPanel?.addEventListener("input", (e) => {
    const id = e.target.id;
    if (id === "jfTitleInput") {
      state.finder.input.title = e.target.value;
    } else if (id === "jfAbstractInput") {
      state.finder.input.abstract = e.target.value;
      const wcEl = document.getElementById("jfWordCount");
      if (wcEl) {
        const w = countWords(e.target.value);
        wcEl.textContent = `${w.toLocaleString("id-ID")} kata • Mendukung Bahasa Indonesia & Inggris`;
      }
    } else if (id === "jfKeywordsInput") {
      state.finder.input.keywords = e.target.value;
    } else if (id === "jfPublisherInput") {
      clearTimeout(state.finderFilterTimer);
      const val = e.target.value;
      state.finderFilterTimer = setTimeout(() => {
        state.finder.filters.publisherQuery = val;
        applyFinderFiltersAndSort({ resetVisible: true });
      }, 120);
    }
  });

  els.finderTabPanel?.addEventListener("change", (e) => {
    const target = e.target;
    const id = target.id;
    if (id === "jfFieldSelect") {
      state.finder.input.field = target.value;
      return;
    }
    if (id === "jfFilterDiamond") state.finder.filters.accessDiamond = target.checked;
    else if (id === "jfFilterPaidOa") state.finder.filters.accessPaidOa = target.checked;
    else if (id === "jfFilterSubscription") state.finder.filters.accessSubscription = target.checked;
    else if (id === "jfFilterHideDisc") state.finder.filters.hideDiscontinued = target.checked;
    else if (target.dataset?.jfTier) {
      const tier = target.dataset.jfTier;
      const next = new Set(state.finder.filters.tiers);
      if (target.checked) next.add(tier);
      else next.delete(tier);
      state.finder.filters.tiers = Array.from(next);
    } else if (id === "jfMaxApcSelect") state.finder.filters.maxApcIdr = target.value;
    else if (id === "jfMaxReviewSelect") state.finder.filters.maxReviewWeeks = target.value;
    else if (id === "jfLanguageSelect") state.finder.filters.language = target.value;
    else if (id === "jfSortSelect") state.finder.sortBy = target.value;
    else return;

    applyFinderFiltersAndSort({ resetVisible: true });
  });

  els.finderTabPanel?.addEventListener("click", (e) => {
    if (e.target.closest("#finderGateLoginBtn")) {
      openLoginModal();
      return;
    }
    if (e.target.closest("#jfDemoFebBtn")) {
      loadFinderDemo("feb");
      return;
    }
    if (e.target.closest("#jfDemoFtdBtn")) {
      loadFinderDemo("ftd");
      return;
    }
    if (e.target.closest("#jfResetFormBtn")) {
      resetFinderFormAndResults();
      return;
    }
    if (
      e.target.closest("#jfResetSidebarBtn") ||
      e.target.closest("#jfResetSidebarBottomBtn") ||
      e.target.closest("#jfEmptyResetBtn")
    ) {
      resetFinderSidebarFilters();
      return;
    }
    if (e.target.closest("#jfLoadMoreBtn")) {
      state.finder.visibleCount =
        (state.finder.visibleCount || JOURNAL_FINDER_PAGE_SIZE) + JOURNAL_FINDER_PAGE_SIZE;
      renderFinderResultsOnly();
      return;
    }
    const detailBtn = e.target.closest("[data-jf-detail-id]");
    if (detailBtn) {
      openDetailModal(detailBtn.dataset.jfDetailId);
    }
  });

  // Delegated listeners for Conferences tab (preserves search input focus)
  els.conferencesTabPanel?.addEventListener("input", (e) => {
    if (e.target.id === "cfpSearchInput") {
      clearTimeout(state.conferences.searchTimer);
      const val = e.target.value;
      state.conferences.searchTimer = setTimeout(() => {
        state.conferences.filters.query = val;
        applyConferencesFiltersAndRender({ resetPage: true });
      }, 140);
    }
  });

  els.conferencesTabPanel?.addEventListener("change", (e) => {
    const id = e.target.id;
    const val = e.target.value;
    if (id === "cfpFilterFaculty") state.conferences.filters.facultyFit = val;
    else if (id === "cfpFilterRegion") state.conferences.filters.region = val;
    else if (id === "cfpFilterDeadline") state.conferences.filters.deadlineWindow = val;
    else if (id === "cfpFilterSourcePub") state.conferences.filters.sourceOrPublisher = val;
    else if (id === "cfpSortBy") state.conferences.filters.sortBy = val;
    else return;
    applyConferencesFiltersAndRender({ resetPage: true });
  });

  els.conferencesTabPanel?.addEventListener("click", (e) => {
    if (e.target.closest("#cfpClearSearchBtn")) {
      state.conferences.filters.query = "";
      const inp = document.getElementById("cfpSearchInput");
      if (inp) {
        inp.value = "";
        inp.focus();
      }
      applyConferencesFiltersAndRender({ resetPage: true });
      return;
    }
    if (e.target.closest("#cfpResetFiltersBtn") || e.target.closest('[data-action="reset-cfp-filters"]')) {
      resetConferencesFilters();
      document.getElementById("cfpSearchInput")?.focus();
      return;
    }
    if (e.target.closest("#cfpRetryBtn")) {
      state.conferences.loaded = false;
      ensureConferencesLoaded();
      return;
    }
    const pageBtn = e.target.closest("[data-cfp-page]");
    if (pageBtn && !pageBtn.disabled) {
      const next = Number(pageBtn.dataset.cfpPage);
      if (Number.isFinite(next) && next >= 1) {
        state.conferences.page = next;
        renderConferencesResultsOnly();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    }
  });
}

function renderConferencesFull() {
  if (!els.conferencesTabPanel) return;
  els.conferencesTabPanel.innerHTML = renderConferencesSection(state.conferences);
}

function renderConferencesResultsOnly() {
  const mount = document.getElementById("cfpResultsMount");
  if (!mount) {
    renderConferencesFull();
    return;
  }
  mount.innerHTML = renderConferencesResultsHtml(state.conferences);
}

function applyConferencesFiltersAndRender({ resetPage = false, fullRender = false } = {}) {
  if (resetPage) state.conferences.page = 1;
  state.conferences.filteredItems = filterConferences(
    state.conferences.items,
    state.conferences.filters
  );
  if (fullRender) {
    renderConferencesFull();
  } else {
    renderConferencesResultsOnly();
  }
}

function resetConferencesFilters() {
  state.conferences.filters = {
    query: "",
    facultyFit: "all",
    region: "all",
    deadlineWindow: "all",
    sourceOrPublisher: "all",
    sortBy: "deadline_asc",
  };
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };
  setVal("cfpSearchInput", "");
  setVal("cfpFilterFaculty", "all");
  setVal("cfpFilterRegion", "all");
  setVal("cfpFilterDeadline", "all");
  setVal("cfpFilterSourcePub", "all");
  setVal("cfpSortBy", "deadline_asc");
  applyConferencesFiltersAndRender({ resetPage: true });
}

async function ensureConferencesLoaded() {
  if (state.conferences.loaded || state.conferences.loading) return;
  state.conferences.loading = true;
  state.conferences.error = null;
  renderConferencesFull();
  try {
    const payload = await loadConferences();
    state.conferences.data = payload;
    state.conferences.items = payload.items;
    state.conferences.loaded = true;
    state.conferences.loading = false;
    const totalActive = Number(payload.stats?.total_active ?? payload.items.length);
    if (els.tabConferenceCount) {
      els.tabConferenceCount.textContent = `${totalActive.toLocaleString("id-ID")} Aktif`;
    }
    applyConferencesFiltersAndRender({ resetPage: true, fullRender: true });
  } catch (err) {
    state.conferences.loading = false;
    state.conferences.error = err?.message || "Gagal memuat data konferensi CFP.";
    renderConferencesFull();
  }
}

function syncFinderInputsFromDom() {
  const t = document.getElementById("jfTitleInput");
  const a = document.getElementById("jfAbstractInput");
  const k = document.getElementById("jfKeywordsInput");
  const f = document.getElementById("jfFieldSelect");
  if (t) state.finder.input.title = t.value;
  if (a) state.finder.input.abstract = a.value;
  if (k) state.finder.input.keywords = k.value;
  if (f) state.finder.input.field = f.value;
}

function syncFinderCatalogStatusBadge(loadedCount, totalCount) {
  const badge = document.getElementById("jfCatalogStatusBadge");
  if (!badge) return;
  const expected = Number(totalCount || state.meta?.stats?.total_journals || 78137);
  if (loadedCount > 0 && loadedCount < expected) {
    badge.textContent = `Memuat katalog dosen: ${loadedCount.toLocaleString("id-ID")} / ${expected.toLocaleString("id-ID")} jurnal...`;
  } else {
    badge.textContent = `Terhubung ke katalog penuh ${Math.max(loadedCount, expected).toLocaleString("id-ID")} jurnal LYRA`;
  }
}

function renderFinderPanelFull() {
  if (!els.finderTabPanel) return;
  if (!state.isLecturerMode) {
    els.finderTabPanel.innerHTML = renderFinderAuthGateHtml();
    return;
  }
  const totalExpected = state.meta?.stats?.total_journals || 78137;
  els.finderTabPanel.innerHTML = renderJournalFinderWorkspaceHtml(state.finder, {
    catalogLoadedCount: state.allItems.length,
    catalogTotalExpected: totalExpected,
  });
}

function renderFinderResultsOnly() {
  if (!state.isLecturerMode) {
    renderFinderPanelFull();
    return;
  }
  const mount = document.getElementById("jfResultsMount");
  if (!mount) {
    renderFinderPanelFull();
    return;
  }
  mount.innerHTML = renderFinderResultsColumnHtml(state.finder);
}

function applyFinderFiltersAndSort({ resetVisible = false } = {}) {
  if (resetVisible) {
    state.finder.visibleCount = JOURNAL_FINDER_PAGE_SIZE;
  }
  state.finder.filteredResults = filterAndSortFinderResults(
    state.finder.rawResults,
    state.finder.filters,
    state.finder.sortBy
  );
  renderFinderResultsOnly();
}

function resetFinderSidebarFilters() {
  state.finder.filters = {
    accessDiamond: true,
    accessPaidOa: true,
    accessSubscription: true,
    hideDiscontinued: true,
    tiers: [],
    maxApcIdr: "all",
    maxReviewWeeks: "all",
    publisherQuery: "",
    language: "all",
  };
  state.finder.sortBy = "match_desc";

  const setCheck = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.checked = val;
  };
  setCheck("jfFilterDiamond", true);
  setCheck("jfFilterPaidOa", true);
  setCheck("jfFilterSubscription", true);
  setCheck("jfFilterHideDisc", true);
  els.finderTabPanel?.querySelectorAll("[data-jf-tier]").forEach((cb) => {
    cb.checked = false;
  });
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  setVal("jfMaxApcSelect", "all");
  setVal("jfMaxReviewSelect", "all");
  setVal("jfPublisherInput", "");
  setVal("jfLanguageSelect", "all");

  applyFinderFiltersAndSort({ resetVisible: true });
}

function resetFinderFormAndResults() {
  state.finderAbort?.abort();
  state.finderAbort = null;
  const keepFilters = state.finder.filters;
  const keepSort = state.finder.sortBy;
  state.finder = createDefaultFinderState();
  state.finder.filters = keepFilters;
  state.finder.sortBy = keepSort;
  renderFinderPanelFull();
  document.getElementById("jfTitleInput")?.focus();
}

function loadFinderDemo(demoKey) {
  if (!state.isLecturerMode) {
    openLoginModal();
    return;
  }
  const demo = JOURNAL_FINDER_DEMOS[demoKey];
  if (!demo) return;
  state.finder.input = { ...demo };
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  setVal("jfTitleInput", demo.title);
  setVal("jfAbstractInput", demo.abstract);
  setVal("jfKeywordsInput", demo.keywords);
  setVal("jfFieldSelect", demo.field);
  const wcEl = document.getElementById("jfWordCount");
  if (wcEl) {
    wcEl.textContent = `${countWords(demo.abstract).toLocaleString("id-ID")} kata • Mendukung Bahasa Indonesia & Inggris`;
  }
  runFinderSearch();
}

async function runFinderSearch() {
  if (!state.isLecturerMode) {
    renderFinderPanelFull();
    return;
  }
  state.finderAbort?.abort();
  const controller = new AbortController();
  state.finderAbort = controller;

  state.finder.loading = true;
  state.finder.error = null;
  state.finder.hasSearched = true;
  state.finder.visibleCount = JOURNAL_FINDER_PAGE_SIZE;
  renderFinderResultsOnly();

  const submitBtn = document.getElementById("jfSubmitBtn");
  if (submitBtn) submitBtn.disabled = true;

  try {
    const res = await executeJournalFinderSearch({
      isLecturerMode: state.isLecturerMode,
      journals: state.allItems,
      input: state.finder.input,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;

    state.finder.loading = false;
    if (!res.ok) {
      state.finder.error = res.error;
      state.finder.rawResults = [];
      state.finder.filteredResults = [];
      renderFinderResultsOnly();
      return;
    }

    state.finder.sourceMode = res.sourceMode;
    state.finder.totalWorksFetched = res.totalWorksFetched;
    state.finder.extractedKeywords = res.extracted.coreKeywords;
    state.finder.detectedLanguage = res.extracted.detectedLanguage;
    state.finder.rawResults = res.rawResults;
    applyFinderFiltersAndSort({ resetVisible: true });
  } catch (err) {
    if (err?.name === "AbortError") return;
    state.finder.loading = false;
    state.finder.error = err?.message || "Terjadi kesalahan saat mencocokkan jurnal.";
    renderFinderResultsOnly();
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function switchMainTab(tabName) {
  const validTab = tabName === "conferences" || tabName === "finder" ? tabName : "journals";
  state.activeTab = validTab;

  const isJournals = validTab === "journals";
  const isConferences = validTab === "conferences";
  const isFinder = validTab === "finder";

  els.tabJournalsBtn?.classList.toggle("is-active", isJournals);
  els.tabJournalsBtn?.setAttribute("aria-selected", isJournals ? "true" : "false");
  els.tabConferencesBtn?.classList.toggle("is-active", isConferences);
  els.tabConferencesBtn?.setAttribute("aria-selected", isConferences ? "true" : "false");
  els.tabFinderBtn?.classList.toggle("is-active", isFinder);
  els.tabFinderBtn?.setAttribute("aria-selected", isFinder ? "true" : "false");

  if (els.journalsTabPanel) els.journalsTabPanel.hidden = !isJournals;
  if (els.conferencesTabPanel) els.conferencesTabPanel.hidden = !isConferences;
  if (els.finderTabPanel) els.finderTabPanel.hidden = !isFinder;

  if (isConferences) {
    await ensureConferencesLoaded();
  } else if (isFinder) {
    renderFinderPanelFull();
  }
}

function resetAllFilters() {
  state.filters.query = "";
  state.filters.sintaTier = "all";
  state.filters.diamondOnly = false;
  state.filters.doajOnly = false;
  state.filters.discontinuedOnly = false;
  state.filters.studentSort = "rank_title";
  state.filters.indexScope = "all";
  state.filters.quartile = "all";
  state.filters.sintaRank = "all";
  state.filters.subject = "all";
  state.filters.country = "all";
  state.filters.lecturerSort = "enriched";

  els.searchInput.value = "";
  els.filterSintaTier.value = "all";
  els.filterDiamondOnly.checked = false;
  els.filterDoajOnly.checked = false;
  els.sortStudent.value = "rank_title";
  els.filterIndexScope.value = "all";
  els.filterQuartile.value = "all";
  els.filterSintaRank.value = "all";
  els.filterSubject.value = "all";
  els.filterCountry.value = "all";
  els.sortLecturer.value = "enriched";
  syncDiscontinuedChipUi();
}

async function init() {
  cacheDom();
  bindEvents();
  if (auth.isAuthenticated()) {
    await enterLecturerMode();
  } else {
    await enterPublicStudentMode();
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", init);
}
