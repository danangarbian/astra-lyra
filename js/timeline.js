/**
 * Publication Timeline Estimator for LYRA.
 *
 * Aligns with LPPM Database_Scopus_2026.xlsx formulas:
 * - Review Selesai   = submitDate + reviewWeeks * 7 days
 * - Estimasi LoA     = submitDate + reviewWeeks * 7 + 14 days (capped <= publishDate if turnaround known)
 * - Estimasi Terbit  = submitDate + turnaroundWeeks * 7 days
 *
 * Also handles DOAJ-only journals (which report total submission-to-publication weeks)
 * and allows manual week overrides when a journal has no recorded timing metrics.
 */

const DAY_MS = 86_400_000;

export function todayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseIsoDate(isoStr) {
  if (!isoStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoStr)) {
    return null;
  }
  const [y, m, d] = isoStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt;
}

export function addDaysUtc(dateObj, days) {
  return new Date(dateObj.getTime() + Math.round(days) * DAY_MS);
}

export function formatDateId(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(dateObj);
}

/**
 * Derive default review & production weeks from journal metadata.
 */
export function resolveJournalTimings(journal) {
  const rev = Number(journal?.review_weeks);
  const accPub = Number(journal?.accepted_to_publish_weeks);
  const turn = Number(journal?.turnaround_weeks);

  const hasRev = Number.isFinite(rev) && rev > 0;
  const hasAccPub = Number.isFinite(accPub) && accPub >= 0;
  const hasTurn = Number.isFinite(turn) && turn > 0;

  if (hasRev && (hasAccPub || hasTurn)) {
    const prodWeeks = hasAccPub ? accPub : Math.max(0, turn - rev);
    const totalWeeks = hasTurn ? turn : rev + prodWeeks;
    return {
      sourceLabel: "Data LPPM Scopus",
      hasNativeData: true,
      reviewWeeks: rev,
      acceptToPubWeeks: prodWeeks,
      totalWeeks,
    };
  }

  if (hasRev) {
    // DOAJ reports average total weeks between submission and publication
    const estReview = Math.max(1, Math.round(rev * 0.7 * 10) / 10);
    const estProd = Math.max(0, Math.round((rev - estReview) * 10) / 10);
    return {
      sourceLabel: "Data DOAJ (submission-to-publication)",
      hasNativeData: true,
      reviewWeeks: estReview,
      acceptToPubWeeks: estProd,
      totalWeeks: rev,
    };
  }

  return {
    sourceLabel: "Simulasi Manual (belum ada data waktu review)",
    hasNativeData: false,
    reviewWeeks: 8,
    acceptToPubWeeks: 4,
    totalWeeks: 12,
  };
}

/**
 * Calculate timeline milestones from submit date + review/production weeks.
 */
export function calculateTimeline({ submitDateStr, reviewWeeks, acceptToPubWeeks, totalWeeksOverride = null }) {
  const submitDate = parseIsoDate(submitDateStr);
  if (!submitDate) {
    return { valid: false, error: "Tanggal submit tidak valid." };
  }

  const rWeeks = Math.max(0, Number(reviewWeeks) || 0);
  const pWeeks = Math.max(0, Number(acceptToPubWeeks) || 0);
  const tWeeks =
    totalWeeksOverride !== null && Number.isFinite(Number(totalWeeksOverride)) && Number(totalWeeksOverride) > 0
      ? Number(totalWeeksOverride)
      : rWeeks + pWeeks;

  const reviewDays = rWeeks * 7;
  const totalDays = tWeeks * 7;
  // LPPM Excel formula: submit + (reviewWeeks * 7) + 14 days, capped at totalDays
  const loaDays = Math.min(totalDays, reviewDays + 14);

  const reviewDoneDate = addDaysUtc(submitDate, reviewDays);
  const loaDate = addDaysUtc(submitDate, loaDays);
  const publishDate = addDaysUtc(submitDate, totalDays);

  return {
    valid: true,
    submitDate,
    reviewDoneDate,
    loaDate,
    publishDate,
    reviewWeeks: rWeeks,
    acceptToPubWeeks: pWeeks,
    totalWeeks: tWeeks,
    submitFormatted: formatDateId(submitDate),
    reviewDoneFormatted: formatDateId(reviewDoneDate),
    loaFormatted: formatDateId(loaDate),
    publishFormatted: formatDateId(publishDate),
  };
}
