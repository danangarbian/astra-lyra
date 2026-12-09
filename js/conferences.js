/**
 * Conferences / Call for Papers (CFP) module for LYRA Portal (ITB Asia Malang).
 * Pure ESM, zero external CDN dependencies, strictly XSS-safe.
 */

export const CONFERENCES_URL = "data/conferences.json";
export const CONFERENCES_PAGE_SIZE = 24;

const DAY_MS = 86_400_000;

const ICON_MAP_PIN =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const ICON_INFO =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
const ICON_INBOX =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>';
const ICON_EXTERNAL =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';
const ICON_CHEVRON_LEFT =
  '<svg class="icon-svg icon-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>';
const ICON_CHEVRON_RIGHT =
  '<svg class="icon-svg icon-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';

function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}

function safeHref(rawUrl) {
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

function parseIsoUtcMs(isoStr) {
  if (!isoStr || typeof isoStr !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoStr.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt.getTime();
}

function resolveNowUtcMs(nowDate) {
  if (typeof nowDate === "string") {
    const parsed = parseIsoUtcMs(nowDate);
    if (parsed !== null) return parsed;
  }
  if (nowDate instanceof Date && !Number.isNaN(nowDate.getTime())) {
    return Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
  }
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Compute calendar days from nowDate until an ISO YYYY-MM-DD date.
 * Returns null if isoDate is empty or invalid.
 */
export function daysUntilDate(isoDate, nowDate = undefined) {
  const targetMs = parseIsoUtcMs(isoDate);
  if (targetMs === null) return null;
  const baseMs = resolveNowUtcMs(nowDate);
  return Math.round((targetMs - baseMs) / DAY_MS);
}

/**
 * Return urgency badge descriptor for a conference submission deadline.
 */
export function getDeadlineBadge(isoDate, nowDate = undefined) {
  const days = daysUntilDate(isoDate, nowDate);
  if (days === null) {
    return {
      days: null,
      level: "tba",
      text: "Deadline TBA",
      cssClass: "badge-cfp-tba",
    };
  }
  if (days < 0) {
    return {
      days,
      level: "closed",
      text: "Sudah lewat",
      cssClass: "badge-cfp-closed",
    };
  }
  if (days <= 14) {
    return {
      days,
      level: "urgent",
      text: `Sisa ${days} hari`,
      cssClass: "badge-cfp-urgent",
    };
  }
  if (days <= 30) {
    return {
      days,
      level: "soon",
      text: `Sisa ${days} hari`,
      cssClass: "badge-cfp-soon",
    };
  }
  return {
    days,
    level: "open",
    text: `Sisa ${days} hari`,
    cssClass: "badge-cfp-open",
  };
}

export function formatIsoDateId(isoDate) {
  const ms = parseIsoUtcMs(isoDate);
  if (ms === null) return "TBA";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(ms));
}

export async function loadConferences() {
  const resp = await fetch(CONFERENCES_URL, { cache: "default" });
  if (!resp.ok) {
    throw new Error(`Gagal memuat data konferensi CFP (HTTP ${resp.status}).`);
  }
  const data = await resp.json();
  return {
    schema_version: data.schema_version || "1.0",
    generated_at: data.generated_at || null,
    today: data.today || null,
    stats: data.stats || {},
    edas_local_note: data.edas_local_note || "",
    items: Array.isArray(data.items) ? data.items : [],
  };
}

function buildSearchText(item) {
  return [
    item.acronym,
    item.name,
    item.location,
    item.faculty_fit,
    item.region_group,
    ...(Array.isArray(item.topics) ? item.topics : []),
    ...(Array.isArray(item.publisher_tags) ? item.publisher_tags : []),
    ...(Array.isArray(item.sources) ? item.sources : []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/**
 * Filter and sort conference CFP entries.
 */
export function filterConferences(items, filters = {}, nowDate = undefined) {
  const qRaw = String(filters.query || "").trim().toLowerCase();
  const qTokens = qRaw ? qRaw.split(/\s+/).filter(Boolean) : [];
  const facultyFit = filters.facultyFit || "all";
  const region = filters.region || "all";
  const deadlineWindow = filters.deadlineWindow || "all";
  const sourceOrPub = String(filters.sourceOrPublisher || "all").toLowerCase();
  const sortBy = filters.sortBy || "deadline_asc";

  const out = [];
  for (let i = 0; i < (items || []).length; i += 1) {
    const it = items[i];
    if (facultyFit !== "all" && it.faculty_fit !== facultyFit) continue;
    if (region !== "all" && it.region_group !== region) continue;

    if (deadlineWindow !== "all") {
      const days = daysUntilDate(it.submission_deadline, nowDate);
      if (days === null || days < 0) continue;
      if (deadlineWindow === "14d" && days > 14) continue;
      if (deadlineWindow === "30d" && days > 30) continue;
      if (deadlineWindow === "gt30d" && days <= 30) continue;
    }

    if (sourceOrPub !== "all") {
      const sources = Array.isArray(it.sources) ? it.sources : it.source ? [it.source] : [];
      const pubs = Array.isArray(it.publisher_tags) ? it.publisher_tags : [];
      const combined = [...sources, ...pubs].map((s) => String(s).toLowerCase());
      if (!combined.includes(sourceOrPub)) continue;
    }

    if (qTokens.length > 0) {
      const text = buildSearchText(it);
      let ok = true;
      for (let t = 0; t < qTokens.length; t += 1) {
        if (!text.includes(qTokens[t])) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }

    out.push(it);
  }

  out.sort((a, b) => {
    if (sortBy === "name_asc") {
      return String(a.name || a.acronym || "").localeCompare(String(b.name || b.acronym || ""));
    }
    if (sortBy === "start_asc") {
      const sa = a.start_date || "9999-12-31";
      const sb = b.start_date || "9999-12-31";
      if (sa !== sb) return sa.localeCompare(sb);
      return String(a.acronym || "").localeCompare(String(b.acronym || ""));
    }
    // Default: deadline_asc (dated deadlines first, TBA last)
    const da = a.submission_deadline || "9999-12-31";
    const db = b.submission_deadline || "9999-12-31";
    if (da !== db) return da.localeCompare(db);
    const sa = a.start_date || "9999-12-31";
    const sb = b.start_date || "9999-12-31";
    if (sa !== sb) return sa.localeCompare(sb);
    return String(a.acronym || "").localeCompare(String(b.acronym || ""));
  });

  return out;
}

export function paginateConferences(items, page = 1, pageSize = CONFERENCES_PAGE_SIZE) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    page: safePage,
    pageSize,
    total,
    totalPages,
    items: items.slice(start, start + pageSize),
  };
}

function sourceLabel(src) {
  if (src === "easychair") return "EasyChair";
  if (src === "wikicfp") return "WikiCFP";
  if (src === "edas_local") return "EDAS Lokal";
  return src;
}

function facultyBadgeClass(fit) {
  if (fit === "FTD") return "badge-cfp-ftd";
  if (fit === "FEB") return "badge-cfp-feb";
  return "badge-cfp-multi";
}

function regionBadgeClass(reg) {
  if (reg === "Indonesia") return "badge-cfp-id";
  if (reg === "ASEAN") return "badge-cfp-asean";
  if (reg === "Online") return "badge-cfp-online";
  return "badge-cfp-intl";
}

function renderPaginationHtml(current, totalPages) {
  if (totalPages <= 1) return "";
  const buttons = [];
  buttons.push(
    `<button type="button" class="page-btn cfp-page-btn" data-cfp-page="${current - 1}" ${current <= 1 ? "disabled" : ""}>${ICON_CHEVRON_LEFT}<span>Sebelumnya</span></button>`
  );
  const windowPages = new Set([1, totalPages, current - 1, current, current + 1].filter((p) => p >= 1 && p <= totalPages));
  const sorted = Array.from(windowPages).sort((a, b) => a - b);
  let prev = 0;
  for (const p of sorted) {
    if (p - prev > 1) buttons.push(`<span class="page-ellipsis">…</span>`);
    buttons.push(
      `<button type="button" class="page-btn cfp-page-btn ${p === current ? "is-active" : ""}" data-cfp-page="${p}">${p}</button>`
    );
    prev = p;
  }
  buttons.push(
    `<button type="button" class="page-btn cfp-page-btn" data-cfp-page="${current + 1}" ${current >= totalPages ? "disabled" : ""}><span>Berikutnya</span>${ICON_CHEVRON_RIGHT}</button>`
  );
  return buttons.join("");
}

export function renderConferencesKpisHtml(state) {
  const stats = state?.data?.stats || {};
  const allItems = state?.items || [];
  const totalActive = stats.total_active ?? allItems.length;
  const urgent14 = stats.urgent_14d ?? allItems.filter((it) => {
    const d = daysUntilDate(it.submission_deadline, state?.nowDate);
    return d !== null && d >= 0 && d <= 14;
  }).length;
  const byReg = stats.by_region || {};
  const idCount = byReg.Indonesia ?? allItems.filter((it) => it.region_group === "Indonesia").length;
  const aseanCount = byReg.ASEAN ?? allItems.filter((it) => it.region_group === "ASEAN").length;
  const byFac = stats.by_faculty_fit || {};
  const ftdCount = byFac.FTD ?? allItems.filter((it) => it.faculty_fit === "FTD").length;
  const febCount = byFac.FEB ?? allItems.filter((it) => it.faculty_fit === "FEB").length;

  return `
    <div class="cfp-kpi-grid" aria-label="Ringkasan Call for Papers">
      <div class="cfp-kpi-card">
        <span class="cfp-kpi-label">Total CFP Aktif</span>
        <strong class="cfp-kpi-val">${Number(totalActive).toLocaleString("id-ID")}</strong>
      </div>
      <div class="cfp-kpi-card cfp-kpi-urgent">
        <span class="cfp-kpi-label">Urgent (≤ 14 Hari)</span>
        <strong class="cfp-kpi-val">${Number(urgent14).toLocaleString("id-ID")}</strong>
      </div>
      <div class="cfp-kpi-card">
        <span class="cfp-kpi-label">Indonesia / ASEAN</span>
        <strong class="cfp-kpi-val">${Number(idCount).toLocaleString("id-ID")} / ${Number(aseanCount).toLocaleString("id-ID")}</strong>
      </div>
      <div class="cfp-kpi-card">
        <span class="cfp-kpi-label">Fit FTD / FEB</span>
        <strong class="cfp-kpi-val">${Number(ftdCount).toLocaleString("id-ID")} / ${Number(febCount).toLocaleString("id-ID")}</strong>
      </div>
    </div>
  `;
}

export function renderConferencesResultsHtml(state) {
  if (state?.loading) {
    return `
      <div class="empty-state">
        <p class="empty-title">Memuat Call for Papers aktif...</p>
        <p class="empty-desc">Mengambil data konferensi terkurasi dari EasyChair &amp; WikiCFP.</p>
      </div>
    `;
  }
  if (state?.error) {
    return `
      <div class="empty-state" role="alert">
        <p class="empty-title">Gagal memuat data konferensi</p>
        <p class="empty-desc">${escapeHtml(state.error)}</p>
        <div class="empty-actions">
          <button type="button" id="cfpRetryBtn" class="btn btn-secondary">Muat Ulang Data</button>
        </div>
      </div>
    `;
  }

  const filtered = state?.filteredItems || [];
  const pageSize = state?.pageSize || CONFERENCES_PAGE_SIZE;
  const paged = paginateConferences(filtered, state?.page || 1, pageSize);
  const startIdx = paged.total === 0 ? 0 : (paged.page - 1) * paged.pageSize + 1;
  const endIdx = Math.min(paged.page * paged.pageSize, paged.total);

  const summaryHtml = `
    <div class="cfp-summary-row">
      <p class="result-summary" aria-live="polite">
        ${
          paged.total === 0
            ? "Tidak ada konferensi yang sesuai dengan filter."
            : `Menampilkan ${startIdx.toLocaleString("id-ID")}–${endIdx.toLocaleString("id-ID")} dari ${paged.total.toLocaleString("id-ID")} konferensi aktif (Halaman ${paged.page} / ${paged.totalPages})`
        }
      </p>
      ${
        state?.data?.generated_at
          ? `<span class="cfp-updated-at">Diperbarui: ${escapeHtml(String(state.data.generated_at).slice(0, 10))}</span>`
          : ""
      }
    </div>
  `;

  let cardsHtml = "";
  if (paged.items.length === 0) {
    cardsHtml = `
      <div class="empty-state">
        <p class="empty-title">Tidak ditemukan konferensi yang cocok</p>
        <p class="empty-desc">Coba ubah kata kunci pencarian atau reset filter wilayah, bidang, dan batas submit.</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-secondary" data-action="reset-cfp-filters">Reset Filter</button>
        </div>
      </div>
    `;
  } else {
    cardsHtml = paged.items
      .map((item) => {
        const badge = getDeadlineBadge(item.submission_deadline, state?.nowDate);
        const pubTags = Array.isArray(item.publisher_tags) ? item.publisher_tags : [];
        const topics = Array.isArray(item.topics) ? item.topics : [];
        const sources = Array.isArray(item.sources) && item.sources.length > 0 ? item.sources : [item.source].filter(Boolean);
        const href = safeHref(item.cfp_url);

        const shownTopics = topics.slice(0, 3);
        const extraTopics = Math.max(0, topics.length - shownTopics.length);
        const topicsText = shownTopics.length
          ? `<p class="cfp-topics-text" title="${escapeHtml(topics.join(", "))}"><strong>Topik:</strong> ${shownTopics
              .map((t) => escapeHtml(t))
              .join(", ")}${extraTopics > 0 ? ` (+${extraTopics} lainnya)` : ""}</p>`
          : "";
        const pubLineHtml = pubTags.length
          ? `<p class="cfp-meta-line"><strong>Penerbit/Indeks:</strong> ${pubTags.map((t) => escapeHtml(t)).join(" • ")}</p>`
          : "";

        return `
          <article class="journal-card cfp-card ${badge.level === "urgent" ? "cfp-card-urgent" : ""}">
            <div class="card-badges">
              <span class="badge ${escapeHtml(badge.cssClass)}">${escapeHtml(badge.text)}</span>
              <span class="badge ${facultyBadgeClass(item.faculty_fit)}">${escapeHtml(item.faculty_fit || "Multidisiplin")}</span>
              <span class="badge ${regionBadgeClass(item.region_group)}">${escapeHtml(item.region_group || "Internasional")}</span>
            </div>
            <div class="cfp-acronym-row">
              <span class="cfp-acronym">${escapeHtml(item.acronym || "CFP")}</span>
              <span class="cfp-sources">${sources.map((s) => escapeHtml(sourceLabel(s))).join(" + ")}</span>
            </div>
            <h3 class="card-title journal-title">${escapeHtml(item.name || item.acronym)}</h3>
            <p class="card-org">${ICON_MAP_PIN}<span>${escapeHtml(item.location || "TBA")}</span></p>
            ${pubLineHtml}
            <div class="card-metrics card-metrics-2 cfp-dates-box">
              <div class="card-metric"><span class="card-metric-label">Deadline</span><strong class="card-metric-val">${escapeHtml(formatIsoDateId(item.submission_deadline))}</strong></div>
              <div class="card-metric"><span class="card-metric-label">Pelaksanaan</span><strong class="card-metric-val">${escapeHtml(item.start_date ? formatIsoDateId(item.start_date) : item.when || "TBA")}</strong></div>
            </div>
            ${topicsText}
            <div class="card-footer">
              <span class="card-apc">${escapeHtml(item.when && item.start_date ? item.when : "")}</span>
              ${
                href
                  ? `<a class="cfp-ext-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"><span>Lihat CFP Resmi</span>${ICON_EXTERNAL}</a>`
                  : `<span class="muted-note">Tautan tidak tersedia</span>`
              }
            </div>
          </article>
        `;
      })
      .join("");
  }

  const paginationHtml = renderPaginationHtml(paged.page, paged.totalPages);
  const edasCount = Number(state?.data?.stats?.edas_local_count ?? 0);
  const edasNote = state?.data?.edas_local_note || "Opsional: simpan halaman EDAS listConferencesSubmit.php ke data/raw/edas_conferences.html";

  const footerNotesHtml = `
    <aside class="cfp-notes-wrap" aria-label="Catatan dan Disclaimer Konferensi">
      <div class="cfp-disclaimer-box">
        <strong>${ICON_INFO}<span>Verifikasi Indeksasi Resmi:</span></strong>
        Daftar Call for Papers dihimpun otomatis dari EasyChair Smart CFP &amp; WikiCFP sebagai referensi awal (terbuka bagi Mahasiswa &amp; Dosen). Sebelum melakukan submit atau pembayaran biaya registrasi, pastikan untuk memverifikasi status indeksasi resmi (Scopus/IEEE/Springer/SINTA) dan kredibilitas penyelenggara pada situs resmi konferensi terkait.
      </div>
      <div class="cfp-edas-note">
        <strong>${ICON_INBOX}<span>Impor EDAS Lokal (${edasCount.toLocaleString("id-ID")} entri aktif):</span></strong>
        ${escapeHtml(edasNote)}
      </div>
    </aside>
  `;

  return `
    ${summaryHtml}
    <section class="catalog-grid cfp-grid" aria-live="polite">${cardsHtml}</section>
    <nav id="cfpPaginationBar" class="pagination-bar" aria-label="Navigasi Halaman Konferensi">${paginationHtml}</nav>
    ${footerNotesHtml}
  `;
}

export function renderConferencesSection(state) {
  const f = state?.filters || {};
  const qVal = f.query || "";
  const facultyVal = f.facultyFit || "all";
  const regionVal = f.region || "all";
  const deadlineVal = f.deadlineWindow || "all";
  const srcPubVal = f.sourceOrPublisher || "all";
  const sortVal = f.sortBy || "deadline_asc";

  const opt = (val, label, cur) =>
    `<option value="${escapeHtml(val)}"${String(cur) === String(val) ? " selected" : ""}>${escapeHtml(label)}</option>`;

  return `
    <div id="cfpKpisMount">${renderConferencesKpisHtml(state)}</div>

    <section class="filter-panel" aria-label="Pencarian dan Filter Call for Papers">
      <div class="search-row">
        <label for="cfpSearchInput" class="sr-only">Cari konferensi berdasarkan akronim, nama, lokasi, topik, atau penerbit</label>
        <input
          type="search"
          id="cfpSearchInput"
          class="search-input"
          value="${escapeHtml(qVal)}"
          placeholder="Cari akronim, nama konferensi, kota/negara, topik (AI, IoT, Fintech, Manajemen), atau penerbit..."
          aria-label="Cari konferensi berdasarkan akronim, nama, lokasi, topik, atau penerbit"
          autocomplete="off"
        />
        <button type="button" id="cfpClearSearchBtn" class="btn btn-outline">Bersihkan</button>
      </div>

      <div class="filter-grid">
        <label class="filter-field" for="cfpFilterFaculty">
          <span>Bidang ITB Asia</span>
          <select id="cfpFilterFaculty">
            ${opt("all", "Semua Bidang", facultyVal)}
            ${opt("FTD", "FTD (Teknologi & Desain)", facultyVal)}
            ${opt("FEB", "FEB (Ekonomi & Bisnis)", facultyVal)}
            ${opt("Multidisiplin", "Multidisiplin", facultyVal)}
          </select>
        </label>

        <label class="filter-field" for="cfpFilterRegion">
          <span>Wilayah</span>
          <select id="cfpFilterRegion">
            ${opt("all", "Semua Wilayah", regionVal)}
            ${opt("Indonesia", "Indonesia", regionVal)}
            ${opt("ASEAN", "ASEAN", regionVal)}
            ${opt("Online", "Online / Virtual / Hybrid", regionVal)}
            ${opt("Internasional", "Internasional", regionVal)}
          </select>
        </label>

        <label class="filter-field" for="cfpFilterDeadline">
          <span>Batas Submit</span>
          <select id="cfpFilterDeadline">
            ${opt("all", "Semua Deadline Aktif", deadlineVal)}
            ${opt("14d", "Urgent (≤ 14 Hari)", deadlineVal)}
            ${opt("30d", "Segera (≤ 30 Hari)", deadlineVal)}
            ${opt("gt30d", "> 30 Hari", deadlineVal)}
          </select>
        </label>

        <label class="filter-field" for="cfpFilterSourcePub">
          <span>Sumber / Penerbit</span>
          <select id="cfpFilterSourcePub">
            ${opt("all", "Semua Sumber & Penerbit", srcPubVal)}
            ${opt("easychair", "Sumber: EasyChair", srcPubVal)}
            ${opt("wikicfp", "Sumber: WikiCFP", srcPubVal)}
            ${opt("edas_local", "Sumber: EDAS Lokal", srcPubVal)}
            ${opt("IEEE", "Tag: IEEE", srcPubVal)}
            ${opt("ACM", "Tag: ACM", srcPubVal)}
            ${opt("Springer", "Tag: Springer", srcPubVal)}
            ${opt("Elsevier", "Tag: Elsevier", srcPubVal)}
            ${opt("IOP", "Tag: IOP", srcPubVal)}
            ${opt("AIP", "Tag: AIP", srcPubVal)}
            ${opt("Scopus", "Tag: Scopus", srcPubVal)}
          </select>
        </label>

        <label class="filter-field" for="cfpSortBy">
          <span>Urutkan</span>
          <select id="cfpSortBy">
            ${opt("deadline_asc", "Deadline Terdekat", sortVal)}
            ${opt("start_asc", "Tanggal Acara Terdekat", sortVal)}
            ${opt("name_asc", "Nama Konferensi A–Z", sortVal)}
          </select>
        </label>
      </div>

      <div class="filter-footer">
        <span class="muted-note">Terbuka untuk Mahasiswa &amp; Dosen tanpa perlu login.</span>
        <button type="button" id="cfpResetFiltersBtn" class="btn btn-outline btn-sm">Reset Filter</button>
      </div>
    </section>

    <div id="cfpResultsMount">${renderConferencesResultsHtml(state)}</div>
  `;
}

