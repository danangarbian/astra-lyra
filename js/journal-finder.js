/**
 * LYRA Smart Journal Finder — Hybrid Title & Abstract Recommendation Engine (Lecturer SSO Only).
 * Combines Layer 1 (OpenAlex Live Paper-Fingerprint Lookup, 0 API key, CORS *)
 * with Layer 2 (Local Bilingual ID<->EN Catalog Scorer across 78,137 LYRA journals).
 *
 * Strictly XSS-safe via escapeHtml() and safeHref(). Zero decorative emoji chrome.
 */

import { isDiscontinued, isInactiveScopus, isScopusJournal } from "./catalog.js";

export const JOURNAL_FINDER_PAGE_SIZE = 20;
export const OPENALEX_WORKS_ENDPOINT = "https://api.openalex.org/works";
const OPENALEX_TIMEOUT_MS = 10_000;
const MAX_CANDIDATE_POOL = 800;

const ICON_SEARCH =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
const ICON_LOCK =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
const ICON_ALERT =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
const ICON_GEM =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12l4 6-10 13L2 9z"/><path d="M2 9h20"/></svg>';
const ICON_CALENDAR =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
const ICON_EXTERNAL =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';
const ICON_FILE_TEXT =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
const ICON_SPARK =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const ICON_CHECK_SHIELD =
  '<svg class="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>';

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

export function formatJournalApc(journal) {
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

function fmtNum(val, decimals = null) {
  if (val === null || val === undefined || val === "") return "—";
  const num = Number(val);
  if (!Number.isFinite(num)) return escapeHtml(String(val));
  if (decimals !== null) return num.toFixed(decimals);
  return Number.isInteger(num)
    ? num.toLocaleString("id-ID")
    : num.toLocaleString("id-ID", { maximumFractionDigits: 3 });
}

function stripLeadingEmoji(text) {
  return String(text || "")
    .replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\s]+/gu, "")
    .trim();
}

export const JOURNAL_FINDER_DEMOS = {
  feb: {
    title:
      "Pengaruh Komitmen Organisasional dan Kepemimpinan Transformasional terhadap Kinerja Karyawan pada UMKM Sektor Jasa",
    abstract:
      "Penelitian ini menganalisis pengaruh komitmen organisasional, kepemimpinan transformasional, dan budaya organisasi terhadap kepuasan kerja serta kinerja karyawan pada usaha mikro, kecil, dan menengah (UMKM) di Indonesia. Pendekatan kuantitatif menggunakan survei terstruktur terhadap 240 responden karyawan dan dianalisis dengan Structural Equation Modeling (SEM-PLS). Hasil menunjukkan bahwa komitmen organisasional dan kepemimpinan transformasional berpengaruh positif signifikan terhadap kinerja karyawan melalui mediasi kepuasan kerja dan motivasi kerja.",
    keywords:
      "organizational commitment, transformational leadership, employee performance, job satisfaction, UMKM, human resource management",
    field: "feb",
  },
  ftd: {
    title:
      "Deteksi Dini Risiko Akademik Mahasiswa Menggunakan Machine Learning Berbasis Ensemble Gradient Boosting pada Sistem Informasi Kampus",
    abstract:
      "This study proposes an interpretable machine learning framework utilizing Gradient Boosting and Random Forest models integrated into a university academic information system to predict student retention and early academic risk. Features are extracted from learning management system (LMS) engagement logs, attendance trajectories, and semester GPA trends across 4,200 student records. Experimental evaluation demonstrates an F1-score of 0.91 and AUC-ROC of 0.95, providing actionable decision support for academic advisors.",
    keywords:
      "machine learning, gradient boosting, information systems, educational data mining, decision support system, classification",
    field: "ftd_cs",
  },
};

export function createDefaultFinderState() {
  return {
    input: {
      title: "",
      abstract: "",
      keywords: "",
      field: "all",
    },
    filters: {
      accessDiamond: true,
      accessPaidOa: true,
      accessSubscription: true,
      hideDiscontinued: true,
      tiers: [],
      maxApcIdr: "all",
      maxReviewWeeks: "all",
      publisherQuery: "",
      language: "all",
    },
    sortBy: "match_desc",
    loading: false,
    error: null,
    hasSearched: false,
    sourceMode: null,
    totalWorksFetched: 0,
    extractedKeywords: [],
    detectedLanguage: null,
    rawResults: [],
    filteredResults: [],
    visibleCount: JOURNAL_FINDER_PAGE_SIZE,
  };
}

const STOPWORDS_ID = new Set([
  "yang", "dan", "di", "ke", "dari", "untuk", "pada", "dengan", "adalah", "ialah", "dalam",
  "sebagai", "oleh", "ini", "itu", "tersebut", "serta", "atau", "dapat", "bisa", "akan",
  "telah", "sudah", "sedang", "masih", "merupakan", "bagi", "secara", "antara", "terhadap",
  "melalui", "selama", "sebelum", "sesudah", "karena", "sebab", "sehingga", "namun", "tetapi",
  "melainkan", "sedangkan", "walaupun", "meskipun", "agar", "supaya", "jika", "bila",
  "apabila", "ketika", "saat", "yaitu", "yakni", "seperti", "lain", "para", "semua",
  "seluruh", "setiap", "beberapa", "banyak", "lebih", "sangat", "paling", "hanya", "juga",
  "pun", "lagi", "tidak", "bukan", "belum", "tanpa", "penelitian", "riset", "artikel",
  "makalah", "tulisan", "kajian", "studi", "tujuan", "metode", "metodologi", "hasil",
  "simpulan", "kesimpulan", "sampel", "responden", "menggunakan", "digunakan", "berbasis",
  "pengaruh", "hubungan", "dampak", "analisis", "pendekatan", "kuantitatif", "kualitatif",
  "menunjukkan", "berpengaruh", "positif", "negatif", "signifikan", "signifikansi",
  "sektor", "kota", "kabupaten", "provinsi", "kasus", "objek", "subjek", "variabel",
  "faktor", "tingkat", "nilai", "jumlah", "persen", "tahun", "bulan", "data",
]);

const STOPWORDS_EN = new Set([
  "the", "and", "of", "in", "to", "for", "with", "on", "from", "by", "as", "an", "is", "are",
  "was", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did", "will",
  "would", "could", "should", "may", "might", "can", "this", "that", "these", "those", "it",
  "its", "we", "our", "they", "their", "which", "who", "whom", "what", "where", "when",
  "why", "how", "between", "among", "into", "through", "during", "before", "after", "above",
  "below", "over", "under", "such", "than", "more", "most", "some", "any", "all", "both",
  "each", "few", "many", "other", "another", "only", "also", "very", "well", "however",
  "therefore", "thus", "furthermore", "moreover", "although", "while", "because", "since",
  "despite", "due", "using", "used", "use", "study", "studies", "research", "paper",
  "article", "abstract", "purpose", "objective", "aims", "findings", "conclusion",
  "conclusions", "methodology", "method", "methods", "results", "result", "sample",
  "respondents", "analysis", "approach", "framework", "proposed", "proposes", "demonstrates",
  "shows", "significant", "significantly", "effect", "effects", "impact", "impacts", "based",
  "across", "toward", "towards", "providing", "extracted", "records", "experimental",
  "evaluation", "data", "model", "models",
]);

const ID_TO_EN_PAIRS = [
  ["manajemen organisasi", ["organizational management", "organization", "management"]],
  ["komitmen organisasional", ["organizational commitment", "human resource", "management"]],
  ["komitmen organisasi", ["organizational commitment", "human resource", "management"]],
  ["kepemimpinan transformasional", ["transformational leadership", "leadership", "management"]],
  ["kepemimpinan", ["leadership", "management", "organizational"]],
  ["kinerja karyawan", ["employee performance", "job performance", "human resource"]],
  ["kepuasan kerja", ["job satisfaction", "organizational behavior", "human resource"]],
  ["budaya organisasi", ["organizational culture", "organization", "management"]],
  ["sumber daya manusia", ["human resource management", "human resources", "hrm"]],
  ["motivasi kerja", ["work motivation", "motivation", "employee performance"]],
  ["manajemen strategis", ["strategic management", "strategy", "business"]],
  ["tata kelola", ["governance", "corporate governance", "management"]],
  ["rantai pasok", ["supply chain", "logistics", "operations management"]],
  ["kualitas layanan", ["service quality", "customer satisfaction", "marketing"]],
  ["kepuasan pelanggan", ["customer satisfaction", "customer loyalty", "marketing"]],
  ["manajemen", ["management", "business", "organization"]],
  ["organisasi", ["organization", "organizational", "management"]],
  ["kinerja", ["performance", "management"]],
  ["pemasaran digital", ["digital marketing", "social media marketing", "marketing"]],
  ["pemasaran", ["marketing", "consumer behavior", "business"]],
  ["media sosial", ["social media", "digital marketing", "communication"]],
  ["perilaku konsumen", ["consumer behavior", "marketing", "purchase intention"]],
  ["keputusan pembelian", ["purchase decision", "purchase intention", "consumer behavior"]],
  ["kewirausahaan", ["entrepreneurship", "entrepreneurial", "business"]],
  ["umkm", ["msme", "sme", "small business", "entrepreneurship"]],
  ["inovasi", ["innovation", "business", "technology management"]],
  ["akuntansi manajemen", ["management accounting", "accounting"]],
  ["akuntansi", ["accounting", "auditing", "finance"]],
  ["kualitas audit", ["audit quality", "auditing", "accounting"]],
  ["keuangan syariah", ["islamic finance", "islamic banking", "islamic economics"]],
  ["perbankan syariah", ["islamic banking", "islamic finance", "banking"]],
  ["ekonomi islam", ["islamic economics", "islamic finance"]],
  ["kinerja keuangan", ["financial performance", "finance", "accounting"]],
  ["keuangan", ["finance", "financial", "economics"]],
  ["perpajakan", ["taxation", "tax", "accounting"]],
  ["pajak", ["tax", "taxation", "accounting"]],
  ["fintech", ["fintech", "financial technology", "finance"]],
  ["inklusi keuangan", ["financial inclusion", "finance", "economics"]],
  ["ekonomi", ["economics", "economy", "economic"]],
  ["keberlanjutan", ["sustainability", "sustainable", "esg"]],
  ["pembelajaran mesin", ["machine learning", "artificial intelligence", "computer science"]],
  ["pembelajaran mendalam", ["deep learning", "neural network", "artificial intelligence"]],
  ["kecerdasan buatan", ["artificial intelligence", "machine learning", "computer science"]],
  ["sistem informasi", ["information systems", "information system", "informatics"]],
  ["rekayasa perangkat lunak", ["software engineering", "software", "computer science"]],
  ["ilmu komputer", ["computer science", "informatics", "computing"]],
  ["informatika", ["informatics", "computer science", "computing"]],
  ["keamanan siber", ["cybersecurity", "cyber security", "information security"]],
  ["keamanan jaringan", ["network security", "cybersecurity", "computer networks"]],
  ["internet of things", ["iot", "internet of things", "embedded systems"]],
  ["penambangan data", ["data mining", "data science", "machine learning"]],
  ["mahadata", ["big data", "data science", "analytics"]],
  ["analisis sentimen", ["sentiment analysis", "natural language processing", "text mining"]],
  ["pemrosesan bahasa alami", ["natural language processing", "nlp", "computational linguistics"]],
  ["pengolahan citra", ["image processing", "computer vision", "pattern recognition"]],
  ["komputasi awan", ["cloud computing", "distributed systems"]],
  ["sistem pendukung keputusan", ["decision support system", "information systems"]],
  ["jaringan komputer", ["computer networks", "networking", "telecommunications"]],
  ["klasifikasi", ["classification", "machine learning", "data mining"]],
  ["prediksi", ["prediction", "forecasting", "machine learning"]],
  ["desain komunikasi visual", ["visual communication", "graphic design", "design"]],
  ["pengalaman pengguna", ["user experience", "usability", "human computer interaction"]],
  ["antarmuka pengguna", ["user interface", "human computer interaction", "usability"]],
  ["identitas visual", ["visual identity", "graphic design", "branding"]],
  ["animasi", ["animation", "multimedia", "visual arts"]],
  ["multimedia", ["multimedia", "interactive media", "visual communication"]],
  ["gamifikasi", ["gamification", "serious games", "interactive"]],
  ["desain", ["design", "visual", "arts"]],
  ["pendidikan", ["education", "educational", "learning", "teaching"]],
  ["pembelajaran", ["learning", "education", "pedagogy"]],
  ["kesehatan masyarakat", ["public health", "health", "medicine"]],
  ["kesehatan", ["health", "healthcare", "medical"]],
  ["lingkungan", ["environment", "environmental", "sustainability"]],
  ["hukum", ["law", "legal", "jurisprudence"]],
  ["kebijakan publik", ["public policy", "administration", "governance"]],
];

const EN_TO_ID_PAIRS = [
  ["machine learning", ["pembelajaran mesin", "informatika", "ilmu komputer", "sistem informasi", "teknologi"]],
  ["deep learning", ["pembelajaran mendalam", "informatika", "kecerdasan buatan"]],
  ["artificial intelligence", ["kecerdasan buatan", "informatika", "sistem informasi"]],
  ["information systems", ["sistem informasi", "informatika", "teknologi informasi"]],
  ["information system", ["sistem informasi", "informatika", "teknologi informasi"]],
  ["data mining", ["penambangan data", "sistem informasi", "informatika"]],
  ["decision support", ["pendukung keputusan", "sistem informasi"]],
  ["organizational management", ["manajemen organisasi", "manajemen", "bisnis"]],
  ["organizational commitment", ["komitmen organisasi", "manajemen", "sumber daya manusia"]],
  ["employee performance", ["kinerja karyawan", "manajemen", "sumber daya manusia"]],
  ["human resource", ["sumber daya manusia", "manajemen"]],
  ["digital marketing", ["pemasaran digital", "pemasaran", "manajemen", "bisnis"]],
  ["accounting", ["akuntansi", "keuangan", "ekonomi"]],
  ["finance", ["keuangan", "ekonomi", "akuntansi"]],
  ["economics", ["ekonomi", "bisnis", "pembangunan"]],
  ["entrepreneurship", ["kewirausahaan", "bisnis", "umkm", "manajemen"]],
  ["visual communication", ["desain komunikasi visual", "desain", "seni", "media"]],
  ["user experience", ["pengalaman pengguna", "sistem informasi", "desain"]],
  ["cybersecurity", ["keamanan siber", "informatika", "jaringan"]],
  ["education", ["pendidikan", "pembelajaran", "pengajaran"]],
];

const FIELD_PROFILES = {
  all: {
    label: "Semua Bidang",
    boostTokens: [],
    demoteTokens: [],
  },
  feb: {
    label: "Ekonomi, Bisnis & Manajemen (FEB/Pasca)",
    boostTokens: [
      "business", "management", "accounting", "economics", "economy", "finance", "financial",
      "marketing", "entrepreneurship", "manajemen", "ekonomi", "akuntansi", "bisnis",
      "keuangan", "pemasaran", "kewirausahaan", "syariah", "perbankan", "umkm", "organizational",
      "organization", "commerce", "banking", "tax", "audit", "leadership", "human",
    ],
    demoteTokens: [
      "medicine", "clinical", "surgery", "oncology", "veterinary", "nursing", "dentistry",
      "pharmacology", "pathology", "cardiology", "pediatrics", "biochemistry", "molecular",
    ],
  },
  ftd_cs: {
    label: "Teknik Informatika & Komputer (FTD)",
    boostTokens: [
      "computer", "computing", "informatics", "informatika", "information", "software",
      "engineering", "teknik", "technology", "teknologi", "intelligence", "machine", "learning",
      "data", "network", "networks", "security", "cybersecurity", "telecommunications",
      "sistem", "komputer", "algoritma", "komputasi", "iot", "cloud", "robotics",
    ],
    demoteTokens: [
      "medicine", "clinical", "surgery", "oncology", "veterinary", "nursing", "dentistry",
      "theology", "literature", "history", "archaeology",
    ],
  },
  ftd_dkv: {
    label: "Desain & Komunikasi Visual (FTD)",
    boostTokens: [
      "design", "desain", "visual", "arts", "art", "seni", "communication", "komunikasi",
      "media", "multimedia", "graphic", "grafis", "humanities", "creative", "kreatif",
      "architecture", "interaction", "usability", "ux", "animation", "culture", "film",
    ],
    demoteTokens: [
      "medicine", "clinical", "surgery", "oncology", "veterinary", "pharmacology",
      "metallurgy", "chemical", "geology",
    ],
  },
  multi: {
    label: "Multidisiplin",
    boostTokens: ["multidisciplinary", "interdisciplinary", "science", "social", "applied", "sains"],
    demoteTokens: [],
  },
};

function normalizeWords(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, " ")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function countWords(text) {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

/**
 * Extract weighted core keywords + bilingual ID<->EN equivalents from Title, Abstract, and Keywords.
 */
export function extractAbstractTerms({ title = "", abstract = "", keywords = "", field = "all" } = {}) {
  const titleClean = normalizeWords(title);
  const absClean = normalizeWords(abstract);
  const kwRawList = String(keywords || "")
    .split(/[,;\n|]+/)
    .map((k) => normalizeWords(k))
    .filter((k) => k.length >= 2);

  const combinedRaw = `${titleClean} ${absClean} ${kwRawList.join(" ")}`.trim();
  const paddedCombined = ` ${combinedRaw} `;

  let idMarkers = 0;
  let enMarkers = 0;
  for (const w of ["yang", "dan", "untuk", "dengan", "pada", "terhadap", "penelitian", "menggunakan", "kinerja"]) {
    if (paddedCombined.includes(` ${w} `)) idMarkers += 1;
  }
  for (const w of ["the", "and", "with", "using", "this", "study", "for", "from", "results"]) {
    if (paddedCombined.includes(` ${w} `)) enMarkers += 1;
  }
  const detectedLanguage =
    idMarkers >= 2 && enMarkers >= 2 ? "mixed" : idMarkers > enMarkers ? "id" : "en";

  const termWeights = new Map();
  const addWeight = (term, weight, isPhrase = false, isTranslation = false) => {
    const clean = term.trim();
    if (!clean || clean.length < 2) return;
    if (!isPhrase && (STOPWORDS_ID.has(clean) || STOPWORDS_EN.has(clean))) return;
    if (/^\d+$/.test(clean)) return;
    const prev = termWeights.get(clean);
    if (prev) {
      prev.weight += weight;
      prev.isPhrase = prev.isPhrase || isPhrase;
      prev.isTranslation = prev.isTranslation && isTranslation;
    } else {
      termWeights.set(clean, { term: clean, weight, isPhrase, isTranslation });
    }
  };

  for (const kw of kwRawList) {
    const isPhrase = kw.includes(" ");
    addWeight(kw, isPhrase ? 4.2 : 3.2, isPhrase, false);
    if (isPhrase) {
      for (const part of kw.split(" ")) {
        if (part.length >= 3) addWeight(part, 1.4, false, false);
      }
    }
  }

  const titleTokens = titleClean
    .split(" ")
    .filter((t) => t.length >= 3 && !STOPWORDS_ID.has(t) && !STOPWORDS_EN.has(t));
  for (let i = 0; i < titleTokens.length; i += 1) {
    addWeight(titleTokens[i], 2.6, false, false);
    if (i + 1 < titleTokens.length) {
      addWeight(`${titleTokens[i]} ${titleTokens[i + 1]}`, 3.6, true, false);
    }
  }

  const absTokens = absClean
    .split(" ")
    .filter((t) => t.length >= 3 && !STOPWORDS_ID.has(t) && !STOPWORDS_EN.has(t));
  const absFreq = new Map();
  const absBigramFreq = new Map();
  for (let i = 0; i < absTokens.length; i += 1) {
    const tok = absTokens[i];
    absFreq.set(tok, (absFreq.get(tok) || 0) + 1);
    if (i + 1 < absTokens.length) {
      const bg = `${tok} ${absTokens[i + 1]}`;
      absBigramFreq.set(bg, (absBigramFreq.get(bg) || 0) + 1);
    }
  }
  for (const [tok, cnt] of absFreq.entries()) {
    addWeight(tok, Math.min(3.0, 1.0 + Math.log2(cnt) * 0.9), false, false);
  }
  for (const [bg, cnt] of absBigramFreq.entries()) {
    if (cnt >= 2 || titleClean.includes(bg)) {
      addWeight(bg, Math.min(3.8, 1.8 + cnt * 0.6), true, false);
    }
  }

  const englishOaEquivalents = [];
  for (const [src, targets] of ID_TO_EN_PAIRS) {
    if (paddedCombined.includes(` ${src} `)) {
      const srcWeight = termWeights.get(src)?.weight || 2.8;
      for (const tgt of targets) {
        const isPhrase = tgt.includes(" ");
        addWeight(tgt, Math.min(3.8, srcWeight * 0.85), isPhrase, true);
        englishOaEquivalents.push(tgt);
      }
    }
  }
  for (const [src, targets] of EN_TO_ID_PAIRS) {
    if (paddedCombined.includes(` ${src} `)) {
      const srcWeight = termWeights.get(src)?.weight || 2.8;
      for (const tgt of targets) {
        const isPhrase = tgt.includes(" ");
        addWeight(tgt, Math.min(3.6, srcWeight * 0.8), isPhrase, true);
      }
    }
  }

  const allWeighted = Array.from(termWeights.values()).sort((a, b) => b.weight - a.weight);

  const coreKeywords = [];
  const seenCore = new Set();
  for (const item of allWeighted) {
    if (item.isTranslation) continue;
    if (seenCore.has(item.term)) continue;
    seenCore.add(item.term);
    coreKeywords.push(item.term);
    if (coreKeywords.length >= 10) break;
  }

  // Construct concise English-enriched OpenAlex query (4-5 highest-signal tokens to avoid over-narrow AND queries)
  const oaTokens = [];
  const seenOa = new Set();
  const pushOaToken = (raw) => {
    for (const part of String(raw).split(/\s+/)) {
      if (part.length < 3 || STOPWORDS_EN.has(part) || STOPWORDS_ID.has(part)) continue;
      if (seenOa.has(part)) continue;
      seenOa.add(part);
      oaTokens.push(part);
      if (oaTokens.length >= 5) return;
    }
  };
  for (const eq of englishOaEquivalents) {
    pushOaToken(eq);
    if (oaTokens.length >= 4) break;
  }
  for (const item of allWeighted) {
    if (item.isTranslation) continue;
    if (oaTokens.length >= 5) break;
    pushOaToken(item.term);
  }
  const openAlexQuery = oaTokens.join(" ").slice(0, 90).trim();

  return {
    wordCount: countWords(abstract),
    detectedLanguage,
    field,
    coreKeywords,
    weightedTerms: allWeighted.slice(0, 26),
    openAlexQuery,
  };
}

function normalizeIssnCompact(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^0-9X]/g, "");
}

function normalizeJournalTitleKey(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/&amp;/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

let cachedIndexMeta = { key: null, index: null };

export function buildCatalogLookupIndex(journals) {
  const arr = Array.isArray(journals) ? journals : [];
  const cacheKey = `${arr.length}:${arr[0]?.id ?? ""}:${arr[arr.length - 1]?.id ?? ""}`;
  if (cachedIndexMeta.key === cacheKey && cachedIndexMeta.index) {
    return cachedIndexMeta.index;
  }

  const byIssn = new Map();
  const byTitle = new Map();
  const prepared = new Array(arr.length);

  for (let i = 0; i < arr.length; i += 1) {
    const j = arr[i];
    const issn1 = normalizeIssnCompact(j.issn);
    const issn2 = normalizeIssnCompact(j.eissn);
    if (issn1.length === 8 && !byIssn.has(issn1)) byIssn.set(issn1, j);
    if (issn2.length === 8 && !byIssn.has(issn2)) byIssn.set(issn2, j);

    const tKey = normalizeJournalTitleKey(j.title);
    if (tKey && !byTitle.has(tKey)) byTitle.set(tKey, j);

    const subjRaw = [j.subject_area, j.subject_category, j.subject].filter(Boolean).join(" ");
    const paddedTitle = ` ${tKey} `;
    const paddedSubject = ` ${normalizeWords(subjRaw)} `;
    const paddedPub = ` ${normalizeWords([j.publisher, j.institution].filter(Boolean).join(" "))} `;

    prepared[i] = {
      journal: j,
      paddedTitle,
      paddedSubject,
      paddedPub,
    };
  }

  const index = { byIssn, byTitle, prepared };
  cachedIndexMeta = { key: cacheKey, index };
  return index;
}

/**
 * Layer 1: Query OpenAlex Works (2021-2026, journals only) and cross-match to LYRA catalog.
 */
export async function fetchOpenAlexFingerprint(openAlexQuery, catalogIndex, { signal, fetchFn = globalThis.fetch } = {}) {
  if (!openAlexQuery || typeof fetchFn !== "function") {
    return { status: "fallback", sourceLabel: "Mode Katalog Lokal", matchesByJournalId: new Map(), totalWorksFetched: 0 };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OPENALEX_TIMEOUT_MS);
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new DOMException("Aborted", "AbortError");
    }
    signal.addEventListener("abort", onParentAbort, { once: true });
  }

  try {
    const url =
      `${OPENALEX_WORKS_ENDPOINT}?search=${encodeURIComponent(openAlexQuery)}` +
      `&filter=primary_location.source.type:journal,publication_year:2021-2026` +
      `&per-page=100&select=title,publication_year,doi,id,primary_location,relevance_score`;

    const resp = await fetchFn(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) {
      return { status: "fallback", sourceLabel: "Mode Katalog Lokal", matchesByJournalId: new Map(), totalWorksFetched: 0 };
    }
    const data = await resp.json();
    const works = Array.isArray(data?.results) ? data.results : [];
    if (works.length === 0) {
      return { status: "fallback", sourceLabel: "Mode Katalog Lokal", matchesByJournalId: new Map(), totalWorksFetched: 0 };
    }

    const matchesByJournalId = new Map();
    for (let i = 0; i < works.length; i += 1) {
      const w = works[i];
      const src = w?.primary_location?.source;
      if (!src) continue;

      let matchedJournal = null;
      const issnCandidates = [src.issn_l, ...(Array.isArray(src.issn) ? src.issn : [])];
      for (const rawIssn of issnCandidates) {
        const clean = normalizeIssnCompact(rawIssn);
        if (clean.length === 8 && catalogIndex.byIssn.has(clean)) {
          matchedJournal = catalogIndex.byIssn.get(clean);
          break;
        }
      }
      if (!matchedJournal && src.display_name) {
        const tKey = normalizeJournalTitleKey(src.display_name);
        if (tKey && catalogIndex.byTitle.has(tKey)) {
          matchedJournal = catalogIndex.byTitle.get(tKey);
        }
      }
      if (!matchedJournal) continue;

      let entry = matchesByJournalId.get(matchedJournal.id);
      if (!entry) {
        entry = {
          worksCount: 0,
          relevanceSum: 0,
          maxRelevance: 0,
          sampleArticles: [],
          seenTitles: new Set(),
        };
        matchesByJournalId.set(matchedJournal.id, entry);
      }

      entry.worksCount += 1;
      const rel = Number(w.relevance_score || 0);
      entry.relevanceSum += rel;
      if (rel > entry.maxRelevance) entry.maxRelevance = rel;

      const artTitle = String(w.title || "").trim();
      const artTitleKey = artTitle.toLowerCase();
      if (artTitle && entry.sampleArticles.length < 3 && !entry.seenTitles.has(artTitleKey)) {
        entry.seenTitles.add(artTitleKey);
        const rawHref = w.doi || w.id || null;
        entry.sampleArticles.push({
          title: artTitle,
          year: Number(w.publication_year) || null,
          url: safeHref(rawHref),
        });
      }
    }

    if (matchesByJournalId.size === 0) {
      return {
        status: "fallback",
        sourceLabel: "Mode Katalog Lokal",
        matchesByJournalId,
        totalWorksFetched: works.length,
      };
    }

    return {
      status: "ok",
      sourceLabel: "OpenAlex Live + Katalog 78.137 Jurnal LYRA",
      matchesByJournalId,
      totalWorksFetched: works.length,
    };
  } catch (err) {
    if (err?.name === "AbortError" && signal?.aborted) {
      throw err;
    }
    return { status: "fallback", sourceLabel: "Mode Katalog Lokal", matchesByJournalId: new Map(), totalWorksFetched: 0 };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }
}

/**
 * Layer 2 + Hybrid Fusion: Score all loaded LYRA journals & merge with OpenAlex hits.
 */
export function scoreHybridCandidates(journals, extracted, oaFingerprint = null) {
  const index = buildCatalogLookupIndex(journals);
  const terms = (extracted?.weightedTerms || []).slice(0, 20);
  const fieldKey = extracted?.field || "all";
  const fieldProfile = FIELD_PROFILES[fieldKey] || FIELD_PROFILES.all;
  const oaMap = oaFingerprint?.matchesByJournalId || new Map();

  const paddedTerms = terms.map((t) => ({
    ...t,
    needle: ` ${t.term} `,
  }));

  const scored = [];
  for (let i = 0; i < index.prepared.length; i += 1) {
    const rec = index.prepared[i];
    const j = rec.journal;
    const oaHit = oaMap.get(j.id) || null;

    let titleHits = 0;
    let subjectHits = 0;
    const matchedReasons = [];

    for (let t = 0; t < paddedTerms.length; t += 1) {
      const termObj = paddedTerms[t];
      const inTitle = rec.paddedTitle.includes(termObj.needle);
      const inSubj = rec.paddedSubject.includes(termObj.needle);
      if (inTitle || inSubj) {
        if (inTitle) titleHits += termObj.weight * (termObj.isPhrase ? 2.4 : 1.7);
        if (inSubj) subjectHits += termObj.weight * (termObj.isPhrase ? 1.8 : 1.35);
        if (matchedReasons.length < 4 && !matchedReasons.includes(termObj.term)) {
          matchedReasons.push(termObj.term);
        }
      }
    }

    const localRaw = titleHits + subjectHits;
    if (localRaw <= 0 && !oaHit) continue;

    let fieldAdj = 0;
    if (fieldKey !== "all") {
      const combinedFieldStr = `${rec.paddedTitle}${rec.paddedSubject}`;
      let boostHits = 0;
      for (const bt of fieldProfile.boostTokens) {
        if (combinedFieldStr.includes(` ${bt} `)) boostHits += 1;
      }
      let demoteHits = 0;
      for (const dt of fieldProfile.demoteTokens) {
        if (combinedFieldStr.includes(` ${dt} `)) demoteHits += 1;
      }
      if (boostHits > 0) fieldAdj += Math.min(12, boostHits * 4);
      if (demoteHits > 0) fieldAdj -= Math.min(28, demoteHits * 14);
    }

    const oaScore = oaHit
      ? Math.min(46, 20 + Math.log2(1 + oaHit.worksCount) * 8 + Math.min(14, oaHit.maxRelevance * 0.25))
      : 0;
    const localScore = Math.min(58, localRaw * 5.2);

    const isSinta = /^S[1-6]$/.test(j.sinta_rank || "");
    const sintaBalanceBonus = isSinta && localRaw >= 1.5 ? 11 : 0;

    let qualityTie = 0;
    if (j.ikp_score != null) qualityTie += 1.5;
    if (j.review_weeks != null) qualityTie += 1.5;
    if (j.diamond_oa) qualityTie += 1;
    if (isDiscontinued(j)) qualityTie -= 18;

    const totalRaw = oaScore + localScore + fieldAdj + sintaBalanceBonus + qualityTie;
    if (totalRaw < 14 && !oaHit) continue;

    const matchScore = Math.max(15, Math.min(99, Math.round(totalRaw)));

    scored.push({
      ...j,
      _matchScore: matchScore,
      _oaWorksCount: oaHit?.worksCount || 0,
      _sampleArticles: oaHit?.sampleArticles || [],
      _matchReasons: matchedReasons,
    });
  }

  scored.sort((a, b) => {
    if (b._matchScore !== a._matchScore) return b._matchScore - a._matchScore;
    if ((b._enrichScore || 0) !== (a._enrichScore || 0)) return (b._enrichScore || 0) - (a._enrichScore || 0);
    return (a._titleLower || "").localeCompare(b._titleLower || "");
  });

  if (scored.length <= MAX_CANDIDATE_POOL) return scored;

  const topAll = scored.slice(0, 620);
  const seenIds = new Set(topAll.map((x) => x.id));
  const extraSinta = [];
  for (let i = 620; i < scored.length && extraSinta.length < 180; i += 1) {
    const it = scored[i];
    if (/^S[1-6]$/.test(it.sinta_rank || "") && !seenIds.has(it.id)) {
      extraSinta.push(it);
      seenIds.add(it.id);
    }
  }
  return topAll.concat(extraSinta);
}

export function getJournalAccessCategory(j) {
  const hasConflictOrOther = Boolean(j?.apc_conflict) || j?.has_other_fees === "Yes";
  if (j?.diamond_oa && !hasConflictOrOther) return "diamond";
  const oaStr = String(j?.open_access || "").toLowerCase();
  if (
    j?.doaj ||
    hasConflictOrOther ||
    (j?.apc_idr != null && Number(j.apc_idr) > 0) ||
    (j?.apc_amount != null && Number(j.apc_amount) > 0) ||
    oaStr === "yes" ||
    oaStr.includes("open")
  ) {
    return "paid_oa";
  }
  return "subscription";
}

export function getEffectiveOaApcIdr(j) {
  const hasConflictOrOther = Boolean(j?.apc_conflict) || j?.has_other_fees === "Yes";
  if (j?.diamond_oa && !hasConflictOrOther) return 0;
  if (j?.apc_idr != null && Number.isFinite(Number(j.apc_idr)) && Number(j.apc_idr) > 0) {
    return Number(j.apc_idr);
  }
  if (j?.apc_amount != null && Number.isFinite(Number(j.apc_amount)) && Number(j.apc_amount) > 0) {
    const cur = String(j.apc_currency || "").toUpperCase();
    const mult = cur === "USD" || cur === "EUR" || cur === "GBP" ? 16_000 : 1;
    return Number(j.apc_amount) * mult;
  }
  return null;
}

function getRankPriority(j) {
  let score = 0;
  if (j.quartile === "Q1") score = Math.max(score, 100);
  else if (j.quartile === "Q2") score = Math.max(score, 88);
  else if (j.quartile === "Q3") score = Math.max(score, 76);
  else if (j.quartile === "Q4") score = Math.max(score, 64);

  if (j.sinta_rank === "S1") score = Math.max(score, 84);
  else if (j.sinta_rank === "S2") score = Math.max(score, 72);
  else if (j.sinta_rank === "S3") score = Math.max(score, 58);
  else if (j.sinta_rank === "S4") score = Math.max(score, 48);
  else if (j.sinta_rank === "S5") score = Math.max(score, 38);
  else if (j.sinta_rank === "S6") score = Math.max(score, 28);

  if (score === 0 && j.doaj) score = 20;
  if (isDiscontinued(j)) score -= 60;
  return score;
}

function matchesSelectedTiers(j, tiers) {
  if (!tiers || tiers.length === 0) return true;
  for (const tier of tiers) {
    if (tier === "Q1" && j.quartile === "Q1") return true;
    if (tier === "Q2" && j.quartile === "Q2") return true;
    if (tier === "Q3" && j.quartile === "Q3") return true;
    if (tier === "Q4" && j.quartile === "Q4") return true;
    if (tier === "S12" && (j.sinta_rank === "S1" || j.sinta_rank === "S2")) return true;
    if (tier === "S34" && (j.sinta_rank === "S3" || j.sinta_rank === "S4")) return true;
    if (tier === "S56" && (j.sinta_rank === "S5" || j.sinta_rank === "S6")) return true;
    if (tier === "DOAJ" && Boolean(j.doaj)) return true;
  }
  return false;
}

function matchesLanguageFilter(j, langFilter) {
  if (!langFilter || langFilter === "all") return true;
  const lang = String(j.language || "").toLowerCase();
  if (langFilter === "en") {
    return lang.includes("english") || (!lang && !j.sinta_rank && isScopusJournal(j));
  }
  if (langFilter === "id") {
    return (
      lang.includes("indonesian") ||
      lang.includes("indonesia") ||
      (!lang && (j.country === "Indonesia" || Boolean(j.sinta_rank)))
    );
  }
  return true;
}

/**
 * Instant (0 ms) in-memory filter and sort over scored finder results.
 */
export function filterAndSortFinderResults(results, filters = {}, sortBy = "match_desc") {
  const f = filters || {};
  const hideDisc = f.hideDiscontinued !== false;
  const allowDiamond = f.accessDiamond !== false;
  const allowPaidOa = f.accessPaidOa !== false;
  const allowSub = f.accessSubscription !== false;
  const tiers = Array.isArray(f.tiers) ? f.tiers : [];
  const maxApc = f.maxApcIdr && f.maxApcIdr !== "all" ? Number(f.maxApcIdr) : null;
  const maxRev = f.maxReviewWeeks && f.maxReviewWeeks !== "all" ? Number(f.maxReviewWeeks) : null;
  const pubQ = String(f.publisherQuery || "").trim().toLowerCase();
  const langFilter = f.language || "all";

  const out = [];
  for (let i = 0; i < (results || []).length; i += 1) {
    const j = results[i];
    if (hideDisc && isDiscontinued(j)) continue;

    const accCat = getJournalAccessCategory(j);
    if (accCat === "diamond" && !allowDiamond) continue;
    if (accCat === "paid_oa" && !allowPaidOa) continue;
    if (accCat === "subscription" && !allowSub) continue;

    if (!matchesSelectedTiers(j, tiers)) continue;

    if (maxApc !== null && Number.isFinite(maxApc)) {
      if (accCat === "subscription") continue;
      const apcIdr = getEffectiveOaApcIdr(j);
      if (apcIdr === null || apcIdr > maxApc) continue;
    }

    if (maxRev !== null && Number.isFinite(maxRev)) {
      if (j.review_weeks == null || Number(j.review_weeks) > maxRev) continue;
    }

    if (pubQ) {
      const pubText = `${j.publisher || ""} ${j.institution || ""}`.toLowerCase();
      if (!pubText.includes(pubQ)) continue;
    }

    if (!matchesLanguageFilter(j, langFilter)) continue;

    out.push(j);
  }

  out.sort((a, b) => {
    if (sortBy === "rank_desc") {
      const ra = getRankPriority(a);
      const rb = getRankPriority(b);
      if (rb !== ra) return rb - ra;
      return (b._matchScore || 0) - (a._matchScore || 0);
    }
    if (sortBy === "citescore_desc") {
      const ca = a.citescore != null ? Number(a.citescore) : a.sjr != null ? Number(a.sjr) * 10 : -1;
      const cb = b.citescore != null ? Number(b.citescore) : b.sjr != null ? Number(b.sjr) * 10 : -1;
      if (cb !== ca) return cb - ca;
      return (b._matchScore || 0) - (a._matchScore || 0);
    }
    if (sortBy === "apc_asc") {
      const rankApcTier = (j) => {
        const cat = getJournalAccessCategory(j);
        const hasConflict = Boolean(j.apc_conflict) || j.has_other_fees === "Yes";
        if (cat === "diamond" && !hasConflict) return 0;
        const apcVal = getEffectiveOaApcIdr(j);
        if (cat === "paid_oa" && !hasConflict && apcVal != null) return 1;
        if (hasConflict) return 2;
        if (cat === "paid_oa") return 3;
        return 4;
      };
      const ta = rankApcTier(a);
      const tb = rankApcTier(b);
      if (ta !== tb) return ta - tb;
      const va = getEffectiveOaApcIdr(a) ?? Number.POSITIVE_INFINITY;
      const vb = getEffectiveOaApcIdr(b) ?? Number.POSITIVE_INFINITY;
      if (va !== vb) return va - vb;
      return (b._matchScore || 0) - (a._matchScore || 0);
    }
    if (sortBy === "review_asc") {
      const ra = a.review_weeks != null ? Number(a.review_weeks) : Number.POSITIVE_INFINITY;
      const rb = b.review_weeks != null ? Number(b.review_weeks) : Number.POSITIVE_INFINITY;
      if (ra !== rb) return ra - rb;
      return (b._matchScore || 0) - (a._matchScore || 0);
    }
    if (sortBy === "ikp_desc") {
      const ia = a.ikp_score != null ? Number(a.ikp_score) : -1;
      const ib = b.ikp_score != null ? Number(b.ikp_score) : -1;
      if (ib !== ia) return ib - ia;
      return (b._matchScore || 0) - (a._matchScore || 0);
    }
    if ((b._matchScore || 0) !== (a._matchScore || 0)) return (b._matchScore || 0) - (a._matchScore || 0);
    return (b._enrichScore || 0) - (a._enrichScore || 0);
  });

  return out;
}

/**
 * Execute full 2-layer search pipeline. Strictly requires authenticated lecturer mode.
 */
export async function executeJournalFinderSearch({
  isLecturerMode,
  journals,
  input,
  signal,
  fetchFn = globalThis.fetch,
} = {}) {
  if (!isLecturerMode) {
    throw new Error(
      "Akses ditolak: fitur Pencari Jurnal (Abstrak) hanya tersedia untuk Dosen ITB Asia Malang yang telah login SSO ASTRA."
    );
  }

  const title = String(input?.title || "").trim();
  const abstract = String(input?.abstract || "").trim();
  const keywords = String(input?.keywords || "").trim();
  const field = input?.field || "all";

  if (!title && !abstract) {
    return {
      ok: false,
      error: "Masukkan minimal Judul Naskah atau Abstrak Naskah untuk mencari kecocokan jurnal.",
    };
  }

  const extracted = extractAbstractTerms({ title, abstract, keywords, field });
  const catalogIndex = buildCatalogLookupIndex(journals);
  const oaFingerprint = await fetchOpenAlexFingerprint(extracted.openAlexQuery, catalogIndex, {
    signal,
    fetchFn,
  });
  const rawResults = scoreHybridCandidates(journals, extracted, oaFingerprint);

  return {
    ok: true,
    extracted,
    sourceMode: oaFingerprint.sourceLabel,
    totalWorksFetched: oaFingerprint.totalWorksFetched || 0,
    rawResults,
  };
}

function buildFinderCardBadgesHtml(j) {
  const badges = [];
  if (isDiscontinued(j)) {
    badges.push(`<span class="badge badge-discontinued">${ICON_ALERT}<span>Scopus Discontinued</span></span>`);
  } else if (isInactiveScopus(j)) {
    badges.push(`<span class="badge badge-inactive">Scopus Inactive</span>`);
  }
  if (j.quartile && ["Q1", "Q2", "Q3", "Q4"].includes(j.quartile)) {
    badges.push(`<span class="badge badge-${escapeHtml(j.quartile.toLowerCase())}">Scopus ${escapeHtml(j.quartile)}</span>`);
  }
  if (j.sinta_rank && /^S[1-6]$/.test(j.sinta_rank)) {
    badges.push(`<span class="badge badge-${escapeHtml(j.sinta_rank.toLowerCase())}">SINTA ${escapeHtml(j.sinta_rank.slice(1))}</span>`);
  }

  const accCat = getJournalAccessCategory(j);
  if (j.apc_conflict || j.has_other_fees === "Yes") {
    badges.push(`<span class="badge badge-conflict">${ICON_ALERT}<span>Cek Biaya</span></span>`);
  } else if (accCat === "diamond") {
    badges.push(`<span class="badge badge-diamond">${ICON_GEM}<span>Tanpa APC (DOAJ)</span></span>`);
  } else if (accCat === "subscription") {
    badges.push(`<span class="badge badge-jf-sub">Subscription / Non-OA</span>`);
  } else if (j.doaj) {
    badges.push(`<span class="badge badge-doaj">DOAJ</span>`);
  }

  return badges.slice(0, 4).join("");
}

function matchToneClass(score) {
  if (score >= 75) return "jf-match-high";
  if (score >= 50) return "jf-match-mid";
  return "jf-match-base";
}

export function renderFinderAuthGateHtml() {
  return `
    <section class="jf-gate-card" aria-labelledby="jfGateTitle">
      <div class="jf-gate-badge">
        ${ICON_LOCK}
        <span>Fitur Khusus Dosen — Beta Version (Uji Coba)</span>
      </div>
      <h2 id="jfGateTitle" class="jf-gate-title">LYRA Smart Journal Finder (Berbasis Judul &amp; Abstrak) <span class="jf-beta-pill">Beta Version</span></h2>
      <p class="jf-gate-desc">
        Temukan jurnal tujuan publikasi yang paling relevan dengan naskah Anda menggunakan pencocokan hibrida
        <strong>OpenAlex Live + Katalog Penuh 78.137 Jurnal LYRA</strong> (Scopus Q1–Q4, SINTA 1–6, &amp; DOAJ)
        lengkap dengan estimasi biaya APC jujur, waktu review, dan pengaman otomatis <em>Scopus Discontinued</em>.
      </p>
      <div class="jf-beta-notice" role="note">
        <strong>Catatan Versi Beta (Trial):</strong> Fitur pencari jurnal berbasis abstrak ini masih dalam tahap uji coba sementara dan penyempurnaan. Gunakan hasil rekomendasi sebagai referensi awal serta tetap verifikasi ruang lingkup (<em>Aims &amp; Scope</em>), indeksasi, dan biaya pada situs resmi jurnal tujuan.
      </div>
      <ul class="jf-gate-list">
        <li>${ICON_CHECK_SHIELD}<span>Mendukung abstrak <strong>Bahasa Indonesia &amp; Bahasa Inggris</strong> dengan kamus padanan istilah akademik FTD &amp; FEB/Pascasarjana.</span></li>
        <li>${ICON_FILE_TEXT}<span>Menampilkan artikel pembanding nyata (2021–2026) beserta tautan DOI/OpenAlex dan estimasi bulan terbit resmi.</span></li>
        <li>${ICON_LOCK}<span>Akses katalog penuh Scopus Q1–Q4 &amp; SINTA 1–2 dilindungi autentikasi dosen ITB Asia Malang (NIDN / NUPTK).</span></li>
      </ul>
      <div class="jf-gate-actions">
        <button type="button" id="finderGateLoginBtn" class="btn btn-primary">
          ${ICON_LOCK}
          <span>Masuk sebagai Dosen (SSO ASTRA)</span>
        </button>
      </div>
    </section>
  `;
}

export function renderFinderResultsColumnHtml(finderState) {
  if (!finderState.hasSearched && !finderState.loading) {
    return `
      <div class="empty-state jf-empty-initial">
        <p class="empty-title">Masukkan Judul &amp; Abstrak Naskah Anda</p>
        <p class="empty-desc">
          Gunakan panel di atas atau pilih salah satu <strong>Contoh Cepat FEB / FTD</strong> untuk menguji pencocokan
          jurnal Scopus Q1–Q4, SINTA 1–6, dan DOAJ secara langsung.
        </p>
      </div>
    `;
  }

  if (finderState.loading) {
    return `
      <div class="empty-state" role="status" aria-live="polite">
        <p class="empty-title">Mencocokkan naskah dengan OpenAlex &amp; 78.137 jurnal LYRA...</p>
        <p class="empty-desc">Mengekstrak kata kunci akademik (ID/EN), mencari artikel pembanding, dan menghitung skor kecocokan.</p>
      </div>
    `;
  }

  if (finderState.error) {
    return `
      <div class="empty-state" role="alert">
        <p class="empty-title">Pencarian belum dapat dijalankan</p>
        <p class="empty-desc">${escapeHtml(finderState.error)}</p>
      </div>
    `;
  }

  const filtered = finderState.filteredResults || [];
  const totalMatched = filtered.length;
  const visibleLimit = Math.max(JOURNAL_FINDER_PAGE_SIZE, finderState.visibleCount || JOURNAL_FINDER_PAGE_SIZE);
  const shown = filtered.slice(0, visibleLimit);
  const remaining = Math.max(0, totalMatched - shown.length);

  const kwChipsHtml = (finderState.extractedKeywords || []).length
    ? `<div class="jf-kw-row" aria-label="Kata kunci inti yang diekstrak">
         <span class="jf-kw-label">Kata kunci inti:</span>
         ${finderState.extractedKeywords
           .slice(0, 8)
           .map((k) => `<span class="jf-kw-chip">${escapeHtml(k)}</span>`)
           .join("")}
       </div>`
    : "";

  const sortOpts = [
    ["match_desc", "Kecocokan Terbaik (Match Score)"],
    ["rank_desc", "Peringkat Tertinggi (Scopus Q1 → SINTA 1)"],
    ["citescore_desc", "CiteScore / SJR Tertinggi"],
    ["apc_asc", "APC Termurah"],
    ["review_asc", "Waktu Review Tercepat"],
    ["ikp_desc", "IKP / Peluang Terbit Tertinggi"],
  ];

  const sortBarHtml = `
    <div class="jf-sort-bar">
      <div class="jf-sort-meta">
        <p id="jfResultSummary" class="result-summary" aria-live="polite">
          ${
            totalMatched === 0
              ? "0 jurnal cocok dengan kombinasi filter saat ini."
              : `Menampilkan 1–${shown.length.toLocaleString("id-ID")} dari ${totalMatched.toLocaleString("id-ID")} jurnal cocok`
          }
        </p>
        <span class="jf-source-pill">${escapeHtml(finderState.sourceMode || "Mode Katalog Lokal")}</span>
      </div>
      <div class="jf-sort-control">
        <label for="jfSortSelect">Urutkan berdasarkan</label>
        <select id="jfSortSelect">
          ${sortOpts
            .map(
              ([val, label]) =>
                `<option value="${escapeHtml(val)}"${finderState.sortBy === val ? " selected" : ""}>${escapeHtml(label)}</option>`
            )
            .join("")}
        </select>
      </div>
    </div>
    ${kwChipsHtml}
  `;

  if (shown.length === 0) {
    return `
      ${sortBarHtml}
      <div class="empty-state">
        <p class="empty-title">Tidak ada jurnal yang memenuhi filter sidebar</p>
        <p class="empty-desc">
          Ditemukan ${finderState.rawResults.length.toLocaleString("id-ID")} kandidat sebelum filter.
          Longgarkan batas APC, waktu review, atau pilih kembali semua status akses &amp; indeksasi.
        </p>
        <div class="empty-actions">
          <button type="button" id="jfEmptyResetBtn" class="btn btn-secondary">Reset Semua Filter</button>
        </div>
      </div>
    `;
  }

  const cardsHtml = shown
    .map((j) => {
      const issns = [j.issn ? `P-ISSN: ${j.issn}` : null, j.eissn ? `E-ISSN: ${j.eissn}` : null]
        .filter(Boolean)
        .join(" • ");
      const publisherOrInst = j.institution || j.publisher || "Penerbit belum terdata";
      const apcLabel = formatJournalApc(j);
      const revLabel = j.review_weeks != null ? `${fmtNum(j.review_weeks)} minggu` : "—";
      const citeSjr =
        j.citescore != null || j.sjr != null
          ? `${fmtNum(j.citescore, 1)} / ${fmtNum(j.sjr, 3)}`
          : "—";
      const hIkp =
        j.h_index != null || j.ikp_score != null
          ? `${fmtNum(j.h_index)} / ${j.ikp_score != null ? `${fmtNum(j.ikp_score, 1)} (${stripLeadingEmoji(j.ease_category) || "Terukur"})` : "—"}`
          : "—";

      const reasonsText =
        j._matchReasons && j._matchReasons.length > 0
          ? `Kecocokan topik: ${j._matchReasons.join(", ")}`
          : `Kecocokan artikel pembanding OpenAlex (${j._oaWorksCount || 1} artikel relevan)`;
      const subjLine = j.subject_area || j.subject_category || j.subject || "Lintas Bidang";

      const articlesHtml =
        j._sampleArticles && j._sampleArticles.length > 0
          ? `<div class="jf-articles-box">
               <span class="jf-articles-heading">${ICON_FILE_TEXT}<span>Artikel Pembanding Nyata (OpenAlex 2021–2026):</span></span>
               <ul class="jf-articles-list">
                 ${j._sampleArticles
                   .slice(0, 3)
                   .map((art) => {
                     const yrBadge = art.year ? `<span class="jf-art-year">[${escapeHtml(String(art.year))}]</span> ` : "";
                     const titleSafe = escapeHtml(art.title);
                     return art.url
                       ? `<li>${yrBadge}<a href="${escapeHtml(art.url)}" target="_blank" rel="noopener noreferrer">${titleSafe}</a></li>`
                       : `<li>${yrBadge}<span>${titleSafe}</span></li>`;
                   })
                   .join("")}
               </ul>
             </div>`
          : `<p class="jf-local-match-note">Kecocokan berbasis katalog LYRA pada bidang <strong>${escapeHtml(subjLine)}</strong>.</p>`;

      const journalHref = safeHref(j.journal_url || j.sinta_url || j.doaj_url || j.scopus_url);
      const score = Number(j._matchScore || 0);
      const toneClass = matchToneClass(score);

      return `
        <article class="jf-result-card ${isDiscontinued(j) ? "journal-card-discontinued" : ""}">
          <div class="jf-card-head">
            <div class="jf-card-title-wrap">
              <div class="card-badges">${buildFinderCardBadgesHtml(j)}</div>
              <h3 class="jf-card-title">${escapeHtml(j.title)}</h3>
              <p class="jf-card-pub">${escapeHtml(publisherOrInst)}${j.country ? ` • ${escapeHtml(j.country)}` : ""}</p>
              <p class="card-meta">${escapeHtml(issns || "ISSN tidak tercantum")}</p>
            </div>
            <div class="jf-match-box ${toneClass}" aria-label="Skor kecocokan ${escapeHtml(String(score))} persen">
              <span class="jf-match-val">${escapeHtml(String(score))}% Cocok</span>
              <div class="jf-match-track" aria-hidden="true">
                <div class="jf-match-fill" style="width:${escapeHtml(String(score))}%"></div>
              </div>
            </div>
          </div>

          <div class="jf-metrics-grid">
            <div class="jf-metric-cell"><span>CiteScore / SJR</span><strong>${escapeHtml(citeSjr)}</strong></div>
            <div class="jf-metric-cell"><span>H-Index / IKP</span><strong>${escapeHtml(hIkp)}</strong></div>
            <div class="jf-metric-cell"><span>Estimasi Review</span><strong>${escapeHtml(revLabel)}</strong></div>
            <div class="jf-metric-cell"><span>Akses &amp; APC</span><strong>${escapeHtml(apcLabel)}</strong></div>
          </div>

          <div class="jf-match-explain">
            <p class="jf-reason-line"><strong>Alasan Kecocokan:</strong> ${escapeHtml(reasonsText)}</p>
            ${articlesHtml}
          </div>

          <div class="jf-card-actions">
            <button type="button" class="btn btn-primary btn-sm" data-jf-detail-id="${escapeHtml(String(j.id))}">
              ${ICON_CALENDAR}
              <span>Detail &amp; Cek Bulan Terbit</span>
            </button>
            ${
              journalHref
                ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(journalHref)}" target="_blank" rel="noopener noreferrer"><span>Laman Jurnal</span>${ICON_EXTERNAL}</a>`
                : ""
            }
          </div>
        </article>
      `;
    })
    .join("");

  const loadMoreHtml =
    remaining > 0
      ? `<div class="jf-load-more-wrap">
           <button type="button" id="jfLoadMoreBtn" class="btn btn-secondary">
             Muat ${Math.min(JOURNAL_FINDER_PAGE_SIZE, remaining)} Jurnal Berikutnya (Tersisa ${remaining.toLocaleString("id-ID")})
           </button>
         </div>`
      : "";

  return `
    ${sortBarHtml}
    <div class="jf-cards-list">${cardsHtml}</div>
    ${loadMoreHtml}
  `;
}

export function renderJournalFinderWorkspaceHtml(finderState, { catalogLoadedCount = 0, catalogTotalExpected = 78137 } = {}) {
  const inp = finderState?.input || {};
  const f = finderState?.filters || {};
  const words = countWords(inp.abstract || "");
  const tiers = new Set(Array.isArray(f.tiers) ? f.tiers : []);

  const fieldOpts = [
    ["all", "Semua Bidang"],
    ["feb", "Ekonomi, Bisnis & Manajemen (FEB/Pasca)"],
    ["ftd_cs", "Teknik Informatika & Komputer (FTD)"],
    ["ftd_dkv", "Desain & Komunikasi Visual (FTD)"],
    ["multi", "Multidisiplin"],
  ];

  const tierItems = [
    ["Q1", "Scopus Q1", "jfIdxQ1"],
    ["Q2", "Scopus Q2", "jfIdxQ2"],
    ["Q3", "Scopus Q3", "jfIdxQ3"],
    ["Q4", "Scopus Q4", "jfIdxQ4"],
    ["S12", "SINTA 1–2", "jfIdxS12"],
    ["S34", "SINTA 3–4", "jfIdxS34"],
    ["S56", "SINTA 5–6", "jfIdxS56"],
    ["DOAJ", "DOAJ", "jfIdxDoaj"],
  ];

  const apcOpts = [
    ["all", "Semua"],
    ["1000000", "<= Rp 1 Juta"],
    ["3000000", "<= Rp 3 Juta"],
    ["10000000", "<= Rp 10 Juta"],
    ["25000000", "<= Rp 25 Juta"],
  ];

  const revOpts = [
    ["all", "Semua"],
    ["8", "<= 8 Minggu"],
    ["16", "<= 16 Minggu"],
    ["26", "<= 26 Minggu"],
  ];

  const langOpts = [
    ["all", "Semua"],
    ["en", "Inggris"],
    ["id", "Indonesia"],
  ];

  const catalogReadyNote =
    catalogLoadedCount > 0 && catalogLoadedCount < catalogTotalExpected
      ? `Memuat katalog dosen: ${catalogLoadedCount.toLocaleString("id-ID")} / ${catalogTotalExpected.toLocaleString("id-ID")} jurnal...`
      : `Terhubung ke katalog penuh ${Math.max(catalogLoadedCount, catalogTotalExpected).toLocaleString("id-ID")} jurnal LYRA`;

  return `
    <section class="jf-hero-panel" aria-labelledby="jfHeroHeading">
      <div class="jf-hero-head">
        <div>
          <h2 id="jfHeroHeading" class="jf-hero-title">${ICON_SPARK}<span>Smart Journal Finder (Berbasis Judul &amp; Abstrak)</span> <span class="jf-beta-pill">Beta Version</span></h2>
          <p class="jf-hero-sub">Cocokkan naskah Anda dengan jurnal Scopus Q1–Q4, SINTA 1–6, dan DOAJ lintas penerbit dunia dalam satu pencarian.</p>
        </div>
        <span id="jfCatalogStatusBadge" class="jf-catalog-badge">${escapeHtml(catalogReadyNote)}</span>
      </div>

      <div class="jf-beta-notice" role="note">
        <strong>Versi Beta (Uji Coba Sementara):</strong> Fitur rekomendasi jurnal berbasis abstrak ini masih dalam tahap trial dan evaluasi berkala oleh LP2M. Hasil kecocokan bersifat referensi awal—tetap verifikasi kesesuaian <em>Aims &amp; Scope</em>, status indeksasi, serta ketentuan APC di laman resmi jurnal sebelum mengirim naskah.
      </div>

      <form id="jfSearchForm" class="jf-form" novalidate>
        <div class="jf-form-row">
          <div class="jf-field-group">
            <label for="jfTitleInput">Judul Naskah <span class="jf-req">*</span></label>
            <input
              type="text"
              id="jfTitleInput"
              value="${escapeHtml(inp.title || "")}"
              placeholder="Masukkan judul artikel ilmiah Anda (Bahasa Indonesia atau Bahasa Inggris)..."
              autocomplete="off"
            />
          </div>
        </div>

        <div class="jf-form-row">
          <div class="jf-field-group">
            <div class="jf-label-row">
              <label for="jfAbstractInput">Abstrak Naskah <span class="jf-req">*</span></label>
              <span id="jfWordCount" class="jf-word-counter" aria-live="polite">${words.toLocaleString("id-ID")} kata • Mendukung Bahasa Indonesia &amp; Inggris</span>
            </div>
            <textarea
              id="jfAbstractInput"
              rows="5"
              placeholder="Tempelkan abstrak naskah di sini (minimal 1–2 paragraf untuk akurasi optimal)..."
            >${escapeHtml(inp.abstract || "")}</textarea>
          </div>
        </div>

        <div class="jf-form-grid-2">
          <div class="jf-field-group">
            <label for="jfKeywordsInput">Kata Kunci (opsional)</label>
            <input
              type="text"
              id="jfKeywordsInput"
              value="${escapeHtml(inp.keywords || "")}"
              placeholder="Pisahkan dengan koma, mis. organizational commitment, employee performance"
              autocomplete="off"
            />
          </div>
          <div class="jf-field-group">
            <label for="jfFieldSelect">Bidang Ilmu</label>
            <select id="jfFieldSelect">
              ${fieldOpts
                .map(
                  ([val, label]) =>
                    `<option value="${escapeHtml(val)}"${inp.field === val ? " selected" : ""}>${escapeHtml(label)}</option>`
                )
                .join("")}
            </select>
          </div>
        </div>

        <div class="jf-form-toolbar">
          <div class="jf-demo-bar">
            <span class="jf-demo-label">Contoh Cepat:</span>
            <button type="button" id="jfDemoFebBtn" class="btn btn-secondary btn-sm">Contoh FEB (Organizational Management)</button>
            <button type="button" id="jfDemoFtdBtn" class="btn btn-secondary btn-sm">Contoh FTD (Machine Learning / Sistem Informasi)</button>
          </div>
          <div class="jf-submit-bar">
            <button type="button" id="jfResetFormBtn" class="btn btn-secondary">Reset</button>
            <button type="submit" id="jfSubmitBtn" class="btn btn-primary">
              ${ICON_SEARCH}
              <span>Temukan Jurnal Cocok</span>
            </button>
          </div>
        </div>
      </form>
    </section>

    <div class="jf-results-layout">
      <aside class="jf-sidebar" aria-label="Filter Hasil Pencari Jurnal">
        <div class="jf-sidebar-head">
          <h3>Saring Rekomendasi</h3>
          <button type="button" id="jfResetSidebarBtn" class="jf-link-reset">Reset Semua Filter</button>
        </div>

        <fieldset class="jf-filter-group">
          <legend>Akses &amp; Biaya</legend>
          <label class="jf-check-item" for="jfFilterDiamond">
            <input type="checkbox" id="jfFilterDiamond"${f.accessDiamond !== false ? " checked" : ""} />
            <span>Klaim Tanpa APC (DOAJ)</span>
          </label>
          <label class="jf-check-item" for="jfFilterPaidOa">
            <input type="checkbox" id="jfFilterPaidOa"${f.accessPaidOa !== false ? " checked" : ""} />
            <span>Open Access (Berbayar / Tercatat APC)</span>
          </label>
          <label class="jf-check-item" for="jfFilterSubscription">
            <input type="checkbox" id="jfFilterSubscription"${f.accessSubscription !== false ? " checked" : ""} />
            <span>Subscription / Non-OA</span>
          </label>
          <label class="jf-check-item jf-check-safety" for="jfFilterHideDisc">
            <input type="checkbox" id="jfFilterHideDisc"${f.hideDiscontinued !== false ? " checked" : ""} />
            <span>Sembunyikan Scopus Discontinued</span>
          </label>
        </fieldset>

        <fieldset class="jf-filter-group">
          <legend>Indeksasi &amp; Peringkat</legend>
          <div class="jf-tier-grid">
            ${tierItems
              .map(
                ([val, label, id]) => `
                <label class="jf-check-item" for="${id}">
                  <input type="checkbox" id="${id}" data-jf-tier="${escapeHtml(val)}"${tiers.has(val) ? " checked" : ""} />
                  <span>${escapeHtml(label)}</span>
                </label>`
              )
              .join("")}
          </div>
        </fieldset>

        <div class="jf-filter-group">
          <label for="jfMaxApcSelect">Batas Maksimal APC (IDR)</label>
          <select id="jfMaxApcSelect">
            ${apcOpts
              .map(
                ([val, label]) =>
                  `<option value="${escapeHtml(val)}"${String(f.maxApcIdr) === val ? " selected" : ""}>${escapeHtml(label)}</option>`
              )
              .join("")}
          </select>
        </div>

        <div class="jf-filter-group">
          <label for="jfMaxReviewSelect">Estimasi Waktu Review</label>
          <select id="jfMaxReviewSelect">
            ${revOpts
              .map(
                ([val, label]) =>
                  `<option value="${escapeHtml(val)}"${String(f.maxReviewWeeks) === val ? " selected" : ""}>${escapeHtml(label)}</option>`
              )
              .join("")}
          </select>
        </div>

        <div class="jf-filter-group">
          <label for="jfPublisherInput">Filter Penerbit</label>
          <input
            type="search"
            id="jfPublisherInput"
            value="${escapeHtml(f.publisherQuery || "")}"
            placeholder="Elsevier, Springer, IEEE, UGM..."
            autocomplete="off"
          />
        </div>

        <div class="jf-filter-group">
          <label for="jfLanguageSelect">Bahasa Publikasi</label>
          <select id="jfLanguageSelect">
            ${langOpts
              .map(
                ([val, label]) =>
                  `<option value="${escapeHtml(val)}"${String(f.language) === val ? " selected" : ""}>${escapeHtml(label)}</option>`
              )
              .join("")}
          </select>
        </div>

        <button type="button" id="jfResetSidebarBottomBtn" class="btn btn-secondary btn-block">Reset Semua Filter</button>
      </aside>

      <section id="jfResultsMount" class="jf-results-main" aria-label="Daftar Rekomendasi Jurnal">
        ${renderFinderResultsColumnHtml(finderState)}
      </section>
    </div>
  `;
}
