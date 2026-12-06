/**
 * On-demand live publication frequency & issue-month inference for LYRA Detail Modal.
 * Queries OpenAlex API (primary, CORS *) with Crossref API fallback, cached in localStorage (7-day TTL).
 * Strictly zero fabrication: reports continuous/rolling, shifted schedules, and stale DOI archives honestly.
 */

const CACHE_PREFIX = "lyra_schedule_v1:";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10000;

const MONTHS_FULL_ID = [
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

const MONTHS_SHORT_ID = [
  "",
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

function safeGetCache(key) {
  try {
    if (typeof globalThis.localStorage === "undefined") return null;
    const raw = globalThis.localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.cachedAt !== "number" || Date.now() - parsed.cachedAt > CACHE_TTL_MS) {
      globalThis.localStorage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    return parsed.data || null;
  } catch {
    return null;
  }
}

function safeSetCache(key, data) {
  try {
    if (typeof globalThis.localStorage === "undefined") return;
    globalThis.localStorage.setItem(
      CACHE_PREFIX + key,
      JSON.stringify({ cachedAt: Date.now(), data })
    );
  } catch {
    // Ignore storage quota or private-mode errors safely
  }
}

export function formatMonthsId(monthNums) {
  const sorted = Array.from(new Set(monthNums.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12))).sort(
    (a, b) => a - b
  );
  if (sorted.length === 0) return "";
  if (sorted.length === 1) return MONTHS_FULL_ID[sorted[0]];
  if (sorted.length === 2) return `${MONTHS_FULL_ID[sorted[0]]} & ${MONTHS_FULL_ID[sorted[1]]}`;
  return sorted.map((m) => MONTHS_SHORT_ID[m]).join(", ");
}

function median(nums) {
  if (!nums.length) return 0;
  const s = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function normalizeOpenAlexWorks(results) {
  const out = [];
  for (const w of results || []) {
    const pd = typeof w?.publication_date === "string" ? w.publication_date : "";
    const yr = Number(w?.publication_year || (pd.length >= 4 ? pd.slice(0, 4) : NaN));
    if (!Number.isInteger(yr) || yr < 1900 || yr > 2100) continue;
    let month = null;
    let day = null;
    if (/^\d{4}-\d{2}/.test(pd)) {
      const m = Number(pd.slice(5, 7));
      if (m >= 1 && m <= 12) month = m;
      if (/^\d{4}-\d{2}-\d{2}/.test(pd)) {
        day = Number(pd.slice(8, 10));
      }
    }
    const bib = w?.biblio || {};
    out.push({
      year: yr,
      month,
      day,
      volume: bib.volume != null ? String(bib.volume).trim() : "",
      issue: bib.issue != null ? String(bib.issue).trim() : "",
    });
  }
  return out;
}

function normalizeCrossrefWorks(items) {
  const out = [];
  for (const it of items || []) {
    const parts =
      it?.["published-print"]?.["date-parts"]?.[0] ||
      it?.published?.["date-parts"]?.[0] ||
      it?.issued?.["date-parts"]?.[0] ||
      it?.["published-online"]?.["date-parts"]?.[0] ||
      [];
    const yr = Number(parts[0]);
    if (!Number.isInteger(yr) || yr < 1900 || yr > 2100) continue;
    const m = parts.length >= 2 ? Number(parts[1]) : null;
    const d = parts.length >= 3 ? Number(parts[2]) : null;
    out.push({
      year: yr,
      month: m >= 1 && m <= 12 ? m : null,
      day: d >= 1 && d <= 31 ? d : null,
      volume: it?.volume != null ? String(it.volume).trim() : "",
      issue: it?.issue != null ? String(it.issue).trim() : "",
    });
  }
  return out;
}

/**
 * Infer publication frequency (x/year) and dominant publication months from normalized works.
 */
export function analyzePublicationSchedule(works, { currentYear = new Date().getFullYear(), source = "OpenAlex" } = {}) {
  if (!Array.isArray(works) || works.length === 0) {
    return {
      status: "not_found",
      source,
      worksCount: 0,
      sampleYears: [],
      latestYear: null,
      scheduleType: "unknown",
      frequencyPerYear: null,
      frequencyLabel: null,
      months: [],
      monthsLabel: "",
      hasMonthDrift: false,
      yearOnlyDates: false,
      staleWarning: null,
    };
  }

  const yearsPresent = Array.from(new Set(works.map((w) => w.year))).sort((a, b) => b - a);
  const latestYear = yearsPresent[0];
  const sampleYears = yearsPresent.slice(0, 3).sort((a, b) => a - b);
  const recentWorks = works.filter((w) => sampleYears.includes(w.year));

  // Detect synthetic YYYY-01-01 dates (publishers depositing year-only DOIs)
  const datedWorks = recentWorks.filter((w) => w.month != null);
  const janFirstCount = datedWorks.filter((w) => w.month === 1 && w.day === 1).length;
  const distinctIssuesAll = new Set(recentWorks.filter((w) => w.issue).map((w) => `${w.year}|${w.volume}|${w.issue}`));
  const yearOnlyDates =
    datedWorks.length >= 4 &&
    janFirstCount / datedWorks.length >= 0.8 &&
    distinctIssuesAll.size >= 2;

  const issuesPerYear = [];
  const monthsPerYear = [];
  const issueKeyMonthCounts = new Map();
  const rawMonthYearPresence = new Map();
  const rawMonthWorkCounts = new Map();

  let worksWithIssue = 0;
  for (const w of recentWorks) {
    if (w.issue) worksWithIssue += 1;
    if (w.month != null && !yearOnlyDates) {
      if (!rawMonthYearPresence.has(w.month)) rawMonthYearPresence.set(w.month, new Set());
      rawMonthYearPresence.get(w.month).add(w.year);
      rawMonthWorkCounts.set(w.month, (rawMonthWorkCounts.get(w.month) || 0) + 1);
    }
    if (w.issue) {
      const ikey = `${w.year}|${w.volume || "-"}|${w.issue}`;
      if (!issueKeyMonthCounts.has(ikey)) issueKeyMonthCounts.set(ikey, new Map());
      if (w.month != null && !yearOnlyDates) {
        const mm = issueKeyMonthCounts.get(ikey);
        mm.set(w.month, (mm.get(w.month) || 0) + 1);
      }
    }
  }

  for (const yr of sampleYears) {
    const yrWorks = recentWorks.filter((w) => w.year === yr);
    const yrIssues = new Set(yrWorks.filter((w) => w.issue).map((w) => `${w.volume || "-"}|${w.issue}`));
    if (yrIssues.size > 0) issuesPerYear.push(yrIssues.size);
    const yrMonths = new Set(yrWorks.filter((w) => w.month != null).map((w) => w.month));
    if (yrMonths.size > 0 && !yearOnlyDates) monthsPerYear.push(yrMonths.size);
  }

  const issueCoverage = recentWorks.length > 0 ? worksWithIssue / recentWorks.length : 0;
  const medianIssues = issuesPerYear.length > 0 ? median(issuesPerYear) : 0;
  const medianMonths = monthsPerYear.length > 0 ? median(monthsPerYear) : 0;
  const staleWarning = currentYear - latestYear >= 2 ? `Arsip DOI terakhir tahun ${latestYear}` : null;

  // Continuous / Rolling check (>8 distinct publication months per year)
  if (!yearOnlyDates && medianMonths > 8) {
    return {
      status: "ok",
      source,
      worksCount: recentWorks.length,
      sampleYears,
      latestYear,
      scheduleType: "continuous",
      frequencyPerYear: medianMonths >= 11 ? 12 : medianMonths,
      frequencyLabel: medianMonths >= 11 ? "Continuous / Bulanan (12× / tahun)" : "Continuous / Rolling (>8 bulan/tahun)",
      months: Array.from({ length: 12 }, (_, i) => i + 1),
      monthsLabel: "Sepanjang tahun (rolling / bulanan)",
      hasMonthDrift: false,
      yearOnlyDates: false,
      staleWarning,
    };
  }

  // Discrete periodic schedule
  const useIssueCount = issueCoverage >= 0.55 && medianIssues > 0;
  const freqRaw = useIssueCount ? medianIssues : medianMonths;
  const freq = Math.max(1, Math.min(12, freqRaw || 1));

  // Modal month per (year, volume, issue) suppresses online-first date noise
  const issueModalMonths = new Map();
  const distinctObservedIssueMonths = new Set();

  if (useIssueCount && !yearOnlyDates) {
    for (const [, monthMap] of issueKeyMonthCounts.entries()) {
      if (monthMap.size === 0) continue;
      const topMonth = Array.from(monthMap.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
      issueModalMonths.set(topMonth, (issueModalMonths.get(topMonth) || 0) + 1);
      distinctObservedIssueMonths.add(topMonth);
    }
  }

  let chosenMonths = [];
  let hasMonthDrift = false;
  if (!yearOnlyDates) {
    if (issueModalMonths.size > 0) {
      const sortedModal = Array.from(issueModalMonths.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      const multiYear = sampleYears.length >= 2;
      const reliable = sortedModal.filter(([, cnt]) => (multiYear ? cnt >= 2 : cnt >= 1));
      const pool = reliable.length > 0 ? reliable : sortedModal;
      chosenMonths = pool
        .slice(0, freq)
        .map(([m]) => m)
        .sort((a, b) => a - b);
      if (distinctObservedIssueMonths.size > Math.max(chosenMonths.length, freq) + 1) {
        hasMonthDrift = true;
      }
    } else if (rawMonthYearPresence.size > 0) {
      const multiYear = sampleYears.length >= 2;
      const sortedMonths = Array.from(rawMonthYearPresence.entries()).sort(
        (a, b) => b[1].size - a[1].size || (rawMonthWorkCounts.get(b[0]) || 0) - (rawMonthWorkCounts.get(a[0]) || 0)
      );
      const consistent = sortedMonths.filter(([, yrs]) => (multiYear ? yrs.size >= 2 : yrs.size >= 1));
      const pool = consistent.length > 0 ? consistent : sortedMonths;
      chosenMonths = pool
        .slice(0, freq)
        .map(([m]) => m)
        .sort((a, b) => a - b);
      if (rawMonthYearPresence.size > freq + 2) {
        hasMonthDrift = true;
      }
    }
  }

  return {
    status: "ok",
    source,
    worksCount: recentWorks.length,
    sampleYears,
    latestYear,
    scheduleType: "periodic",
    frequencyPerYear: freq,
    frequencyLabel: `${freq}× / tahun`,
    months: chosenMonths,
    monthsLabel: yearOnlyDates ? "" : formatMonthsId(chosenMonths),
    hasMonthDrift,
    yearOnlyDates,
    staleWarning,
  };
}

async function fetchJsonWithTimeout(url, { signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new DOMException("Aborted", "AbortError");
    }
    signal.addEventListener("abort", onParentAbort, { once: true });
  }
  try {
    const resp = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }
}

async function fetchOpenAlexWorksForIssn(issn, currentYear, { signal } = {}) {
  const yStart = currentYear - 2;
  const base = `https://api.openalex.org/works?filter=primary_location.source.issn:${encodeURIComponent(issn)}`;
  const recentUrl = `${base},publication_year:${yStart}-${currentYear}&sort=publication_date:desc&per-page=200&select=publication_date,publication_year,biblio`;
  const data = await fetchJsonWithTimeout(recentUrl, { signal });
  const total3Yr = Number(data?.meta?.count || 0);
  let results = Array.isArray(data?.results) ? data.results : [];

  // High-volume journals (>200 works in 3 years) saturate recent months; take uniform sample across 3-year window
  if (total3Yr > 200) {
    const sampleUrl = `${base},publication_year:${yStart}-${currentYear}&sample=200&seed=${currentYear}&per-page=200&select=publication_date,publication_year,biblio`;
    try {
      const sampleData = await fetchJsonWithTimeout(sampleUrl, { signal });
      if (Array.isArray(sampleData?.results) && sampleData.results.length > 0) {
        results = sampleData.results;
      }
    } catch {
      // Keep initial 200 results if sample request fails
    }
  }

  // Fallback to historical works if journal stopped depositing DOIs in the last 3 years
  if (results.length === 0) {
    const histUrl = `${base}&sort=publication_date:desc&per-page=100&select=publication_date,publication_year,biblio`;
    const histData = await fetchJsonWithTimeout(histUrl, { signal });
    results = Array.isArray(histData?.results) ? histData.results : [];
  }

  return normalizeOpenAlexWorks(results);
}

async function fetchCrossrefWorksForIssn(issn, currentYear, { signal } = {}) {
  const yStart = currentYear - 2;
  const base = `https://api.crossref.org/journals/${encodeURIComponent(issn)}/works`;
  const select = "volume,issue,published,published-print,published-online,issued";
  const recentUrl = `${base}?filter=from-pub-date:${yStart}-01-01,until-pub-date:${currentYear}-12-31&rows=200&sort=published&order=desc&select=${select}`;
  const data = await fetchJsonWithTimeout(recentUrl, { signal });
  let items = Array.isArray(data?.message?.items) ? data.message.items : [];
  const total3Yr = Number(data?.message?.["total-results"] || 0);

  if (total3Yr > 200) {
    const sampleUrl = `${base}?filter=from-pub-date:${yStart}-01-01,until-pub-date:${currentYear}-12-31&sample=180&select=${select}`;
    try {
      const sampleData = await fetchJsonWithTimeout(sampleUrl, { signal });
      if (Array.isArray(sampleData?.message?.items) && sampleData.message.items.length > 0) {
        items = sampleData.message.items;
      }
    } catch {
      // Keep initial 200 items
    }
  }

  if (items.length === 0) {
    const histUrl = `${base}?rows=100&sort=published&order=desc&select=${select}`;
    const histData = await fetchJsonWithTimeout(histUrl, { signal });
    items = Array.isArray(histData?.message?.items) ? histData.message.items : [];
  }

  return normalizeCrossrefWorks(items);
}

/**
 * Lookup live publication schedule for a journal record (uses eissn then issn, cached 7 days).
 */
export async function lookupJournalSchedule(journal, { signal } = {}) {
  const issns = Array.from(
    new Set([journal?.eissn, journal?.issn].map((x) => String(x || "").trim()).filter(Boolean))
  );
  if (issns.length === 0) {
    return {
      status: "no_issn",
      source: null,
      worksCount: 0,
      sampleYears: [],
      latestYear: null,
      scheduleType: "unknown",
      frequencyPerYear: null,
      frequencyLabel: null,
      months: [],
      monthsLabel: "",
      hasMonthDrift: false,
      yearOnlyDates: false,
      staleWarning: null,
    };
  }

  const cacheKey = issns.join("|");
  const cached = safeGetCache(cacheKey);
  if (cached) {
    return { ...cached, fromCache: true };
  }

  const currentYear = new Date().getFullYear();
  let lastError = null;

  // 1. Primary: OpenAlex API
  for (const issn of issns) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const works = await fetchOpenAlexWorksForIssn(issn, currentYear, { signal });
      if (works.length > 0) {
        const result = {
          ...analyzePublicationSchedule(works, { currentYear, source: "OpenAlex" }),
          queriedIssn: issn,
          fromCache: false,
        };
        safeSetCache(cacheKey, result);
        return result;
      }
    } catch (err) {
      if (err?.name === "AbortError" && signal?.aborted) throw err;
      lastError = err;
    }
  }

  // 2. Fallback: Crossref API
  for (const issn of issns) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const works = await fetchCrossrefWorksForIssn(issn, currentYear, { signal });
      if (works.length > 0) {
        const result = {
          ...analyzePublicationSchedule(works, { currentYear, source: "Crossref" }),
          queriedIssn: issn,
          fromCache: false,
        };
        safeSetCache(cacheKey, result);
        return result;
      }
    } catch (err) {
      if (err?.name === "AbortError" && signal?.aborted) throw err;
      lastError = err;
    }
  }

  const emptyResult = {
    status: lastError ? "error" : "not_found",
    source: "OpenAlex / Crossref",
    errorMessage: lastError?.message || null,
    worksCount: 0,
    sampleYears: [],
    latestYear: null,
    scheduleType: "unknown",
    frequencyPerYear: null,
    frequencyLabel: null,
    months: [],
    monthsLabel: "",
    hasMonthDrift: false,
    yearOnlyDates: false,
    staleWarning: null,
    fromCache: false,
  };
  if (!lastError) {
    safeSetCache(cacheKey, emptyResult);
  }
  return emptyResult;
}
