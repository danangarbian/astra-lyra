/**
 * Catalog loader, progressive sharded fetcher, fast search/filter/sort/pagination engine for LYRA.
 */

const PUBLIC_SINTA34_URL = "data/public_sinta34.json";
const CATALOG_META_URL = "data/catalog_meta.json";
const LECTURER_INDEX_URL = "data/lecturer_catalog_index.json";
const LECTURER_MONO_URL = "data/lecturer_catalog.json";
const SHARD_BATCH_SIZE = 4;

export function isDiscontinued(journal) {
  return String(journal?.scopus_status || "").toLowerCase().includes("discontinued");
}

export function isInactiveScopus(journal) {
  return String(journal?.scopus_status || "").toLowerCase().includes("inactive");
}

export function isScopusJournal(journal) {
  return Boolean(journal?.scopus_source_id || journal?.quartile || journal?.scopus_status);
}

export function enrichRecord(raw) {
  const searchParts = [
    raw.title,
    raw.issn,
    raw.eissn,
    raw.publisher,
    raw.institution,
    raw.subject,
    raw.subject_area,
    raw.subject_category,
    raw.country,
    raw.scopus_source_id,
  ];
  const _searchText = searchParts.filter(Boolean).join(" ").toLowerCase();
  const _isDisc = isDiscontinued(raw);
  const _isInact = isInactiveScopus(raw);

  // Precompute quality enrichment score for default "Kualitas / Enriched" sort
  let _enrichScore = 0;
  if (raw.quartile === "Q1") _enrichScore += 60;
  else if (raw.quartile === "Q2") _enrichScore += 50;
  else if (raw.quartile === "Q3") _enrichScore += 40;
  else if (raw.quartile === "Q4") _enrichScore += 30;
  if (raw.sinta_rank === "S1") _enrichScore += 45;
  else if (raw.sinta_rank === "S2") _enrichScore += 38;
  else if (raw.sinta_rank === "S3") _enrichScore += 30;
  else if (raw.sinta_rank === "S4") _enrichScore += 24;
  else if (raw.sinta_rank === "S5") _enrichScore += 16;
  else if (raw.sinta_rank === "S6") _enrichScore += 12;
  if (raw.ikp_score != null) _enrichScore += 25;
  if (raw.review_weeks != null) _enrichScore += 12;
  if (raw.diamond_oa) _enrichScore += 10;
  else if (raw.doaj) _enrichScore += 6;
  if (raw.sjr != null) _enrichScore += Math.min(20, Number(raw.sjr) * 2);
  if (_isDisc) _enrichScore -= 35;

  // Normalized numeric APC proxy for sorting (0 only for verified non-conflicting DOAJ no-APC; Subscription Non-OA excluded from cheapest)
  let _apcSortVal = Number.POSITIVE_INFINITY;
  const hasConflictOrOther = Boolean(raw.apc_conflict) || raw.has_other_fees === "Yes";
  if (raw.diamond_oa && !hasConflictOrOther) {
    _apcSortVal = 0;
  } else if (raw.apc_idr != null && Number.isFinite(Number(raw.apc_idr)) && Number(raw.apc_idr) > 0) {
    _apcSortVal = Number(raw.apc_idr);
  } else if (raw.apc_amount != null && Number.isFinite(Number(raw.apc_amount)) && Number(raw.apc_amount) > 0) {
    const cur = String(raw.apc_currency || "").toUpperCase();
    const mult = cur === "USD" || cur === "EUR" || cur === "GBP" ? 16000 : 1;
    _apcSortVal = Number(raw.apc_amount) * mult;
  }

  return {
    ...raw,
    _searchText,
    _isDisc,
    _isInact,
    _enrichScore,
    _apcSortVal,
    _titleLower: String(raw.title || "").toLowerCase(),
  };
}

export async function loadPublicSinta34() {
  const resp = await fetch(PUBLIC_SINTA34_URL, { cache: "default" });
  if (!resp.ok) {
    throw new Error(`Gagal memuat katalog publik SINTA 3-4 (HTTP ${resp.status}).`);
  }
  const data = await resp.json();
  const journals = Array.isArray(data.journals) ? data.journals.map(enrichRecord) : [];
  return {
    generatedAt: data.generated_at || null,
    total: journals.length,
    journals,
  };
}

export async function loadCatalogMeta() {
  const resp = await fetch(CATALOG_META_URL, { cache: "default" });
  if (!resp.ok) {
    return null;
  }
  return resp.json();
}

export async function loadLecturerCatalog({ onProgress, onBatch, signal } = {}) {
  const metaPromise = loadCatalogMeta().catch(() => null);
  const idxResp = await fetch(LECTURER_INDEX_URL, { cache: "default", signal });

  let shardFiles = [];
  let totalExpected = 0;
  let generatedAt = null;

  if (idxResp.ok) {
    const idxData = await idxResp.json();
    shardFiles = (idxData.shards || []).map((s) => `data/${s.file}`);
    totalExpected = Number(idxData.total) || 0;
    generatedAt = idxData.generated_at || null;
  } else {
    // Fallback to monolithic catalog if unsharded
    const monoResp = await fetch(LECTURER_MONO_URL, { cache: "default", signal });
    if (!monoResp.ok) {
      throw new Error(`Gagal memuat katalog dosen (HTTP ${monoResp.status}).`);
    }
    const monoData = await monoResp.json();
    const items = (monoData.journals || []).map(enrichRecord);
    const meta = await metaPromise;
    onProgress?.({ loadedShards: 1, totalShards: 1, loadedCount: items.length, totalCount: items.length });
    onBatch?.(items);
    return { meta, generatedAt: monoData.generated_at || null, total: items.length };
  }

  const meta = await metaPromise;
  const totalShards = shardFiles.length;
  let loadedShards = 0;
  let loadedCount = 0;

  for (let i = 0; i < totalShards; i += SHARD_BATCH_SIZE) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const slice = shardFiles.slice(i, i + SHARD_BATCH_SIZE);
    const batchArrays = await Promise.all(
      slice.map(async (url) => {
        const r = await fetch(url, { cache: "default", signal });
        if (!r.ok) {
          throw new Error(`Gagal memuat shard ${url} (HTTP ${r.status}).`);
        }
        return r.json();
      })
    );

    const enrichedBatch = [];
    for (const arr of batchArrays) {
      for (let j = 0; j < arr.length; j += 1) {
        enrichedBatch.push(enrichRecord(arr[j]));
      }
      loadedShards += 1;
    }
    loadedCount += enrichedBatch.length;
    onBatch?.(enrichedBatch);
    onProgress?.({
      loadedShards,
      totalShards,
      loadedCount,
      totalCount: totalExpected || loadedCount,
    });
  }

  return { meta, generatedAt, total: loadedCount };
}

export function extractFilterFacets(items) {
  const countrySet = new Set();
  const subjectCounts = new Map();

  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    if (it.country) {
      countrySet.add(it.country);
    }
    const subjRaw = it.subject_area || it.subject;
    if (subjRaw) {
      const parts = String(subjRaw).split(/[;,|]/);
      for (let k = 0; k < parts.length; k += 1) {
        const token = parts[k].trim();
        if (token.length >= 3 && token.length <= 48) {
          subjectCounts.set(token, (subjectCounts.get(token) || 0) + 1);
        }
      }
    }
  }

  const countries = Array.from(countrySet).sort((a, b) => a.localeCompare(b));
  const subjects = Array.from(subjectCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 45)
    .map(([name]) => name)
    .sort((a, b) => a.localeCompare(b));

  return { countries, subjects };
}

export function filterJournals(items, filters, isLecturerMode) {
  const qRaw = String(filters.query || "").trim().toLowerCase();
  const qTokens = qRaw ? qRaw.split(/\s+/).filter(Boolean) : [];
  const qCompactIssn = qRaw.replace(/[^0-9x]/g, "");

  if (!isLecturerMode) {
    const tier = filters.sintaTier || "all";
    const diamondOnly = Boolean(filters.diamondOnly);
    const doajOnly = Boolean(filters.doajOnly);
    const discontinuedOnly = Boolean(filters.discontinuedOnly);

    const out = [];
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (tier !== "all" && it.sinta_rank !== tier) continue;
      if (diamondOnly && !it.diamond_oa) continue;
      if (doajOnly && !it.doaj) continue;
      if (discontinuedOnly && !it._isDisc) continue;
      if (qTokens.length > 0) {
        let matched = true;
        for (let t = 0; t < qTokens.length; t += 1) {
          if (!it._searchText.includes(qTokens[t])) {
            matched = false;
            break;
          }
        }
        if (!matched && qCompactIssn.length >= 4) {
          const issnClean = `${it.issn || ""}${it.eissn || ""}`.toLowerCase().replace(/[^0-9x]/g, "");
          if (issnClean.includes(qCompactIssn)) matched = true;
        }
        if (!matched) continue;
      }
      out.push(it);
    }
    return out;
  }

  // Lecturer mode filters
  const scope = filters.indexScope || "all";
  const quartile = filters.quartile || "all";
  const sintaRank = filters.sintaRank || "all";
  const subject = String(filters.subject || "all").toLowerCase();
  const country = filters.country || "all";

  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];

    if (scope === "scopus_active") {
      if (!isScopusJournal(it) || it._isDisc || it._isInact) continue;
    } else if (scope === "scopus_q1_q4") {
      if (!["Q1", "Q2", "Q3", "Q4"].includes(it.quartile)) continue;
    } else if (scope === "scopus_discontinued") {
      if (!it._isDisc) continue;
    } else if (scope === "sinta_1_6") {
      if (!/^S[1-6]$/.test(it.sinta_rank || "")) continue;
    } else if (scope === "doaj") {
      if (!it.doaj) continue;
    } else if (scope === "diamond_oa") {
      if (!it.diamond_oa) continue;
    } else if (scope === "has_apc_review") {
      if ((it.apc_info == null && it.apc_idr == null) || it.review_weeks == null) continue;
    }

    if (quartile !== "all" && it.quartile !== quartile) continue;
    if (sintaRank !== "all" && it.sinta_rank !== sintaRank) continue;
    if (country !== "all" && it.country !== country) continue;
    if (subject !== "all") {
      const subjStr = `${it.subject_area || ""} ${it.subject_category || ""}`.toLowerCase();
      if (!subjStr.includes(subject)) continue;
    }

    if (qTokens.length > 0) {
      let matched = true;
      for (let t = 0; t < qTokens.length; t += 1) {
        if (!it._searchText.includes(qTokens[t])) {
          matched = false;
          break;
        }
      }
      if (!matched && qCompactIssn.length >= 4) {
        const issnClean = `${it.issn || ""}${it.eissn || ""}`.toLowerCase().replace(/[^0-9x]/g, "");
        if (issnClean.includes(qCompactIssn)) matched = true;
      }
      if (!matched) continue;
    }

    out.push(it);
  }
  return out;
}

export function sortJournals(items, sortKey, isLecturerMode) {
  const arr = items.slice();
  if (sortKey === "title_az") {
    arr.sort((a, b) => a._titleLower.localeCompare(b._titleLower));
    return arr;
  }
  if (sortKey === "review_fastest" || sortKey === "review_asc") {
    arr.sort((a, b) => {
      const av = a.review_weeks != null ? Number(a.review_weeks) : 999999;
      const bv = b.review_weeks != null ? Number(b.review_weeks) : 999999;
      return av !== bv ? av - bv : a._titleLower.localeCompare(b._titleLower);
    });
    return arr;
  }
  if (!isLecturerMode) {
    // Student default: S3 before S4, Diamond OA prioritized, then title
    arr.sort((a, b) => {
      if (a.sinta_rank !== b.sinta_rank) {
        return (a.sinta_rank || "Z").localeCompare(b.sinta_rank || "Z");
      }
      if (Boolean(a.diamond_oa) !== Boolean(b.diamond_oa)) {
        return a.diamond_oa ? -1 : 1;
      }
      return a._titleLower.localeCompare(b._titleLower);
    });
    return arr;
  }

  if (sortKey === "sjr_desc") {
    arr.sort((a, b) => (Number(b.sjr ?? -1) - Number(a.sjr ?? -1)) || a._titleLower.localeCompare(b._titleLower));
  } else if (sortKey === "citescore_desc") {
    arr.sort((a, b) => (Number(b.citescore ?? -1) - Number(a.citescore ?? -1)) || a._titleLower.localeCompare(b._titleLower));
  } else if (sortKey === "hindex_desc") {
    arr.sort((a, b) => (Number(b.h_index ?? -1) - Number(a.h_index ?? -1)) || a._titleLower.localeCompare(b._titleLower));
  } else if (sortKey === "apc_asc") {
    arr.sort((a, b) => (a._apcSortVal - b._apcSortVal) || a._titleLower.localeCompare(b._titleLower));
  } else {
    // Default "enriched"
    arr.sort((a, b) => (b._enrichScore - a._enrichScore) || a._titleLower.localeCompare(b._titleLower));
  }
  return arr;
}

export function paginate(items, page = 1, pageSize = 24) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    page: safePage,
    pageSize,
    total,
    totalPages,
    items: items.slice(start, start + pageSize),
  };
}
