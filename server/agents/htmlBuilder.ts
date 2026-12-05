import type { ArtifactVersion, AudioAnchor, ContradictionItem, SessionState } from '../../shared/types.js';
import { generateTextWithTimeout, getModels, isGeminiConfigured } from './geminiClient.js';

export interface HtmlBuildOutput {
  html: string;
  sections: Record<string, string>;
  summary: string;
  patchNote: string;
  designTokens?: string;
  engine: 'gemini' | 'fallback';
}

export const SECTION_IDS = ['topbar', 'banner', 'kpis', 'main', 'drawer', 'modal', 'script'] as const;

export const DEFAULT_TOKENS = `
  --bg-canvas: #F8FAFC;
  --surface: #FFFFFF;
  --accent: #4F46E5;
  --accent-soft: #EEF2FF;
  --text-primary: #0F172A;
  --border-subtle: #E2E8F0;
`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Assemble a complete, self-contained HTML prototype from named sections
 * plus a locked design-token shell so incremental patches never randomly redesign.
 */
export function assembleHtmlShell(
  title: string,
  designTokensCss: string,
  sections: Record<string, string>,
): string {
  const safeTitle = escapeHtml(title || 'Live Prototype');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
    :root {
      ${designTokensCss}
    }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      background: var(--bg-canvas, #F8FAFC);
      color: var(--text-primary, #0F172A);
      margin: 0;
    }
    .section-flash {
      animation: patchGlow 1.1s ease-out;
    }
    @keyframes patchGlow {
      0% { box-shadow: 0 0 0 2px rgba(79, 70, 229, 0.45); background-color: rgba(238, 242, 255, 0.55); }
      100% { box-shadow: 0 0 0 0 rgba(79, 70, 229, 0); }
    }
    #globalToast {
      background: #09090B;
      color: #FAFAFA;
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 12px 32px rgba(9, 9, 11, 0.35);
      opacity: 0;
      transform: translateY(10px);
      pointer-events: none;
      transition: opacity 0.22s ease, transform 0.22s ease;
    }
    #globalToast.toast-visible {
      opacity: 1;
      transform: translateY(0);
      pointer-events: auto;
    }
  </style>
</head>
<body class="min-h-screen flex flex-col antialiased">
  <!-- SECTION:topbar -->
  <div id="sec-topbar">${sections.topbar || ''}</div>
  <!-- /SECTION:topbar -->

  <!-- SECTION:banner -->
  <div id="sec-banner">${sections.banner || ''}</div>
  <!-- /SECTION:banner -->

  <main class="flex-1 max-w-[1440px] w-full mx-auto px-5 py-5 space-y-5">
    <!-- SECTION:kpis -->
    <div id="sec-kpis">${sections.kpis || ''}</div>
    <!-- /SECTION:kpis -->

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <!-- SECTION:main -->
      <div id="sec-main" class="${sections.drawer ? 'lg:col-span-7' : 'lg:col-span-12'}">${sections.main || ''}</div>
      <!-- /SECTION:main -->

      <!-- SECTION:drawer -->
      <div id="sec-drawer" class="${sections.drawer ? 'lg:col-span-5' : 'hidden'}">${sections.drawer || ''}</div>
      <!-- /SECTION:drawer -->
    </div>
  </main>

  <!-- SECTION:modal -->
  <div id="sec-modal">${sections.modal || ''}</div>
  <!-- /SECTION:modal -->

  <div id="globalToast" role="status" aria-live="polite" class="fixed bottom-5 right-5 z-50 max-w-md rounded-xl px-4 py-3 text-xs font-medium flex items-center gap-2.5">
    <span class="w-2 h-2 rounded-full shrink-0" style="background:#A3E635;box-shadow:0 0 8px rgba(163,230,53,0.75);"></span>
    <span id="globalToastText"></span>
  </div>

  <!-- SECTION:script -->
  <script>
    window.showToast = function(msg) {
      const el = document.getElementById('globalToast');
      const txt = document.getElementById('globalToastText');
      if (!el) return;
      if (txt) {
        txt.textContent = msg;
      } else {
        el.textContent = msg;
      }
      el.classList.remove('toast-visible');
      void el.offsetWidth;
      el.classList.add('toast-visible');
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(function() {
        el.classList.remove('toast-visible');
      }, 3000);
    };
    ${sections.script || ''}
  </script>
  <!-- /SECTION:script -->
</body>
</html>`;
}

// ============================================================================
// Domain Detection & Shared Contradiction Banner Helper
// ============================================================================

type DomainKind = 'kestrel' | 'chillpath' | 'northpoint' | 'generic';

function detectDomain(session: SessionState): DomainKind {
  if (session.callId === 'kestrel' || session.callId === 'chillpath' || session.callId === 'northpoint') {
    return session.callId;
  }
  const haystack = `${session.title} ${session.companyName || ''}`.toLowerCase();
  if (haystack.includes('kestrel') || haystack.includes('claim') || haystack.includes('insurance')) {
    return 'kestrel';
  }
  if (haystack.includes('chillpath') || haystack.includes('cold chain') || haystack.includes('vaccine') || haystack.includes('fridge')) {
    return 'chillpath';
  }
  if (haystack.includes('northpoint') || haystack.includes('clinic') || haystack.includes('patient') || haystack.includes('intake')) {
    return 'northpoint';
  }
  return 'generic';
}

export function buildContradictionBannerHtml(contradictions: ContradictionItem[]): string {
  const active = contradictions.filter((c) => !c.resolved);
  if (active.length === 0) return '';
  const c = active[active.length - 1];
  return `
    <!-- INTERNAL_ONLY_START -->
    <div data-internal-only="true" class="bg-rose-50 border-b border-rose-200 px-5 py-2.5 section-flash">
      <div class="max-w-[1440px] mx-auto flex items-center justify-between gap-4 flex-wrap text-xs">
        <div class="flex items-center gap-2.5 text-rose-900">
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 font-semibold">
            ⚑ Contradiction Held Back
          </span>
          <span class="font-semibold">${escapeHtml(c.title)}:</span>
          <span class="text-rose-800">${escapeHtml(c.explanation)}</span>
        </div>
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/80 text-rose-700 border border-rose-200 font-medium">
          Human-in-the-loop guardrail active
        </span>
      </div>
    </div>
    <!-- INTERNAL_ONLY_END -->
  `;
}

// ============================================================================
// CALL A: Kestrel General Insurance — Claims Copilot
// ============================================================================

function kestrelStage1(): Record<string, string> {
  return {
    topbar: `
      <header class="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between sticky top-0 z-20">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-indigo-600 text-white font-bold flex items-center justify-center text-sm shadow-xs">KG</div>
          <div>
            <div class="font-semibold text-slate-900 text-sm leading-tight">Kestrel General Insurance — Claims Copilot</div>
            <div class="text-xs text-slate-500">Motor Claims Triage · Shared Mailbox to Queue</div>
          </div>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> 1 Agent Active · Intake Agent
          </span>
          <button onclick="setClaimFilter('all')" id="flt-all" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white transition cursor-pointer">All Claims (8)</button>
          <button onclick="setClaimFilter('pending')" id="flt-pending" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition cursor-pointer">Needs Review</button>
        </div>
      </header>
    `,
    banner: '',
    kpis: `
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Weekly Motor Claims</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">408</div>
          <div class="mt-1 text-xs text-emerald-600 font-medium">Auto-ingested from shared mailbox</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Documents Extracted</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">21</div>
          <div class="mt-1 text-xs text-slate-500">Policies, photos &amp; workshop PDFs</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Awaiting Adjuster Review</div>
          <div id="kpiPendingCount" class="mt-1 text-2xl font-bold text-indigo-600">6</div>
          <div class="mt-1 text-xs text-slate-500">Ready for adjuster triage</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Avg. Intake Time</div>
          <div class="mt-1 text-2xl font-bold text-emerald-600">0.4s</div>
          <div class="mt-1 text-xs text-slate-500">Shared mailbox to structured row</div>
        </div>
      </div>
    `,
    main: `
      <div class="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 class="text-sm font-semibold text-slate-900">Triaged Motor Claims Inbox</h2>
            <p class="text-xs text-slate-500">Extracted policy numbers, claimants, claim amounts, documents, and one-line AI summaries</p>
          </div>
          <input id="claimSearch" oninput="renderClaims()" placeholder="Search claim ID, claimant, or policy..." class="px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 w-64" />
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-slate-50/90 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <th class="py-2.5 px-4 font-semibold">Claim / Claimant</th>
                <th class="py-2.5 px-4 font-semibold">Amount &amp; Docs</th>
                <th class="py-2.5 px-4 font-semibold">AI One-Line Summary</th>
                <th class="py-2.5 px-4 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody id="claimRows" class="divide-y divide-slate-100 text-xs"></tbody>
          </table>
        </div>
      </div>
    `,
    drawer: `
      <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3 sticky top-20">
        <div class="flex items-center justify-between">
          <div>
            <div class="text-[11px] font-semibold uppercase tracking-wider text-indigo-600">Live Agent Trace</div>
            <h3 class="text-sm font-bold text-slate-900">Intake Agent Run Log</h3>
          </div>
          <span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">Intake Agent</span>
        </div>
        <div id="agentTraceList" class="space-y-2.5 text-xs"></div>
      </div>
    `,
    modal: '',
    script: `
      window.__STAGE = 1;
      window.__CLAIMS = [
        { id: 'CLM-4081', policy: 'KGI-992104', claimant: 'Tan Wei Ming', vehicle: '2022 Honda Civic', adjuster: 'Rachel Lim', workshop: 'Apex Motor Works', quote: 6850, aiEst: 4100, docs: 3, fraudScore: 93, slaDaysLeft: 1, status: 'pending', intakeSummary: 'Rear-end collision reported; policy KGI-992104 verified with 3 damage photos and workshop PDF quote.', summary: 'Rear-end collision; workshop quote is +67% above AI photo estimate.', photos: ['Rear bumper scuff (minor dent)', 'Boot lid alignment intact', 'Workshop invoice lists full frame replacement'] },
        { id: 'CLM-4082', policy: 'KGI-884319', claimant: 'Siti Nurhaliza', vehicle: '2021 Toyota Corolla Altis', adjuster: 'Marcus Tan', workshop: 'Star Auto Pte Ltd', quote: 2940, aiEst: 2780, docs: 4, fraudScore: 14, slaDaysLeft: 4, status: 'pending', intakeSummary: 'Side mirror and front left fender scrape in carpark; police report and 4 photos attached.', summary: 'Side mirror and front left fender scrape; police report and 4 photos verified within normal quote range.', photos: ['Front left fender paint transfer', 'Side mirror housing cracked', 'Carpark incident diagram'] },
        { id: 'CLM-4083', policy: 'KGI-773012', claimant: 'Arjun Subramaniam', vehicle: '2023 BYD Atto 3', adjuster: 'Rachel Lim', workshop: 'Premier EV Care', quote: 5420, aiEst: 3750, docs: 3, fraudScore: 48, slaDaysLeft: 2, status: 'pending', intakeSummary: 'Front bumper sensor impact submitted via shared mailbox with 3 photos and calibration quote.', summary: 'Front bumper sensor impact; workshop quote exceeds multimodal estimate by +45%.', photos: ['Front grille & radar bracket', 'Left LED headlamp scratch', 'Sensor calibration quote'] },
        { id: 'CLM-4084', policy: 'KGI-612098', claimant: 'Chloe Koh', vehicle: '2020 Mazda 3', adjuster: 'Kenneth Goh', workshop: 'East Coast Motors', quote: 1620, aiEst: 1580, docs: 2, fraudScore: 9, slaDaysLeft: 4, status: 'approved', intakeSummary: 'Windscreen stone chip crack; 2 documents extracted (photo + OEM glass quotation).', summary: 'Windscreen stone chip crack; clear photo match and quote within 3% of estimate.', photos: ['Windscreen crack 18cm', 'OEM glass quotation'] },
        { id: 'CLM-4085', policy: 'KGI-554820', claimant: 'David Lim', vehicle: '2021 BMW 318i', adjuster: 'Marcus Tan', workshop: 'Apex Motor Works', quote: 9100, aiEst: 5400, docs: 3, fraudScore: 91, slaDaysLeft: 1, status: 'pending', intakeSummary: 'Right door panel dent reported; 3 attachments parsed including itemized paint blend quote.', summary: 'Right door panel dent at same workshop; quote +69% above AI damage estimate.', photos: ['Right door panel dent', 'Prior claim photo overlap detected', 'High-cost paint blend line item'] },
        { id: 'CLM-4086', policy: 'KGI-498211', claimant: 'Nurul Aini', vehicle: '2022 Hyundai Avante', adjuster: 'Priya Menon', workshop: 'Jurong Auto Hub', quote: 2150, aiEst: 2050, docs: 3, fraudScore: 12, slaDaysLeft: 3, status: 'pending', intakeSummary: 'Minor rear bumper tap at traffic junction; all 3 required documents attached.', summary: 'Minor rear bumper tap at traffic junction; all 3 required documents verified.', photos: ['Rear bumper scratch', 'Third-party driver particulars'] },
        { id: 'CLM-4087', policy: 'KGI-319402', claimant: 'Benjamin Teo', vehicle: '2023 Tesla Model Y', adjuster: 'Kenneth Goh', workshop: 'Volt Bodyshop', quote: 4300, aiEst: 4120, docs: 2, fraudScore: 18, slaDaysLeft: 3, status: 'pending', intakeSummary: 'Right quarter panel dent from kerb; 2 photos and workshop estimate extracted.', summary: 'Right quarter panel dent from kerb; quote within 5% of AI multimodal estimate.', photos: ['Quarter panel dent', 'Wheel rim scuff'] },
        { id: 'CLM-4088', policy: 'KGI-204918', claimant: 'Mei Ling Chua', vehicle: '2019 Nissan Qashqai', adjuster: 'Priya Menon', workshop: 'Bukit Timah Auto', quote: 1480, aiEst: 1450, docs: 2, fraudScore: 8, slaDaysLeft: 5, status: 'approved', intakeSummary: 'Headlamp replacement after carpark pillar scrape; receipt and quote attached.', summary: 'Headlamp replacement after carpark pillar scrape; clean photo & quote match.', photos: ['Right headlamp crack', 'Receipt & workshop quote'] }
      ];
      window.__TRACES = [
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.4s', tools: ['read_mailbox', 'extract_fields', 'write_claim'], detail: 'Parsed CLM-4081: policy KGI-992104, 3 damage photos, and PDF quote ($6,850).' },
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.3s', tools: ['read_mailbox', 'extract_fields', 'write_claim'], detail: 'Parsed CLM-4082: policy KGI-884319, police report + 4 photos, quote ($2,940).' },
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.4s', tools: ['read_mailbox', 'extract_fields', 'write_claim'], detail: 'Parsed CLM-4083: policy KGI-773012, 3 bumper photos, and calibration quote ($5,420).' }
      ];
      window.__CLAIM_FILTER = 'all';
      window.__SELECTED_CLAIM = 'CLM-4081';

      window.setClaimFilter = function(f) {
        window.__CLAIM_FILTER = f;
        renderClaims();
      };

      window.selectClaim = function(id) {
        window.__SELECTED_CLAIM = id;
        renderClaims();
        if (window.renderClaimDetail) window.renderClaimDetail();
      };

      window.renderTraces = function() {
        const el = document.getElementById('agentTraceList');
        if (!el) return;
        el.innerHTML = window.__TRACES.map(t => {
          const pill = t.status === 'Waiting for human'
            ? '<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[10px]">Waiting for human</span>'
            : '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[10px]">✓ ' + t.status + '</span>';
          const tools = t.tools.map(fn => '<code class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-mono">' + fn + '</code>').join(' ');
          return '<div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">' +
            '<div class="flex items-center justify-between gap-2">' +
              '<div class="font-semibold text-slate-900">' + t.agent + ' <span class="text-[11px] font-medium text-indigo-600">· ' + t.model + '</span></div>' +
              '<div class="flex items-center gap-1.5">' + pill + '<span class="text-[10px] text-slate-400 font-mono">' + t.duration + '</span></div>' +
            '</div>' +
            '<div class="text-[11px] text-slate-600 leading-relaxed">' + t.detail + '</div>' +
            '<div class="flex flex-wrap gap-1 pt-0.5">' + tools + '</div>' +
          '</div>';
        }).join('');
      };

      window.claimStatusBadge = function(status) {
        if (status === 'approved') return '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">Approved ✓</span>';
        if (status === 'denied') return '<span class="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-[11px]">Denied ✕</span>';
        if (status === 'info_requested') return '<span class="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-semibold text-[11px]">Info Requested ?</span>';
        if (status === 'likely_fraud') return '<span class="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-[11px]">⚑ Likely Fraud</span>';
        return '<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[11px]">Needs Review</span>';
      };

      window.renderClaims = function() {
        const tbody = document.getElementById('claimRows');
        if (!tbody) return;
        const q = (document.getElementById('claimSearch')?.value || '').toLowerCase();
        const rows = window.__CLAIMS.filter(c => {
          const gapPct = Math.round(((c.quote - c.aiEst) / c.aiEst) * 100);
          if (window.__CLAIM_FILTER === 'pending' && c.status !== 'pending') return false;
          if (window.__CLAIM_FILTER === 'likely_fraud' && c.status !== 'likely_fraud' && c.fraudScore < 85) return false;
          if (window.__CLAIM_FILTER === 'quote_gap' && gapPct <= 30) return false;
          return !q || c.id.toLowerCase().includes(q) || c.claimant.toLowerCase().includes(q) || c.policy.toLowerCase().includes(q);
        });
        const stage = window.__STAGE || 1;
        tbody.innerHTML = rows.map(c => {
          const active = c.id === window.__SELECTED_CLAIM ? 'bg-indigo-50/75' : 'hover:bg-slate-50';
          let amountCell = '';
          if (stage === 1) {
            amountCell = '<div class="font-semibold text-slate-900">$' + c.quote.toLocaleString() + '</div><div class="text-[11px] text-slate-500">' + c.docs + ' docs attached</div>';
          } else {
            const gapPct = Math.round(((c.quote - c.aiEst) / c.aiEst) * 100);
            const gapTag = gapPct > 30
              ? '<span class="ml-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold text-[10px]">+' + gapPct + '% gap</span>'
              : '<span class="ml-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium text-[10px]">+' + gapPct + '%</span>';
            amountCell = '<div class="font-semibold text-slate-900">$' + c.quote.toLocaleString() + gapTag + '</div><div class="text-[11px] text-slate-500">AI est: $' + c.aiEst.toLocaleString() + '</div>';
          }
          const summaryText = stage === 1 ? c.intakeSummary : c.summary;
          return '<tr onclick="selectClaim(\\'' + c.id + '\\')" class="cursor-pointer transition ' + active + '">' +
            '<td class="py-3 px-4"><div class="font-semibold text-slate-900">' + c.id + ' · ' + c.claimant + '</div><div class="text-[11px] text-slate-500">' + c.policy + ' · ' + c.vehicle + '</div></td>' +
            '<td class="py-3 px-4 whitespace-nowrap">' + amountCell + '</td>' +
            '<td class="py-3 px-4 text-slate-600 max-w-xs">' + summaryText + '</td>' +
            '<td class="py-3 px-4 whitespace-nowrap">' + window.claimStatusBadge(c.status) + '</td>' +
          '</tr>';
        }).join('');
        const pendingEl = document.getElementById('kpiPendingCount');
        if (pendingEl) {
          pendingEl.textContent = String(window.__CLAIMS.filter(c => c.status === 'pending' || c.status === 'likely_fraud').length);
        }
      };

      renderClaims();
      renderTraces();
    `,
  };
}

function kestrelStage2(prev: Record<string, string>): Record<string, string> {
  return {
    ...prev,
    topbar: `
      <header class="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between sticky top-0 z-20">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-indigo-600 text-white font-bold flex items-center justify-center text-sm shadow-xs">KG</div>
          <div>
            <div class="font-semibold text-slate-900 text-sm leading-tight">Kestrel General Insurance — Claims Copilot</div>
            <div class="text-xs text-slate-500">Motor Claims Triage · Intake + Multimodal Damage Review</div>
          </div>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> 2 Agents Active · Intake + Damage
          </span>
          <button onclick="setClaimFilter('all')" id="flt-all" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white transition cursor-pointer">All Claims (8)</button>
          <button onclick="setClaimFilter('quote_gap')" id="flt-gap" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition cursor-pointer">Quote Gap &gt;30%</button>
        </div>
      </header>
    `,
    kpis: `
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3.5 section-flash">
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Weekly Motor Claims</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">408</div>
          <div class="mt-1 text-xs text-emerald-600 font-medium">Auto-ingested from shared mailbox</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Quote Over-Estimate Alerts</div>
          <div class="mt-1 text-2xl font-bold text-amber-600">3</div>
          <div class="mt-1 text-xs text-slate-500">Workshop quote &gt;30% over AI estimate</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Awaiting Human Decision</div>
          <div id="kpiPendingCount" class="mt-1 text-2xl font-bold text-indigo-600">6</div>
          <div class="mt-1 text-xs text-slate-500">Adjuster approves every claim action</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Documents Extracted</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">21</div>
          <div class="mt-1 text-xs text-slate-500">Photos compared against quotes</div>
        </div>
      </div>
    `,
    main: prev.main.replace('Amount &amp; Docs', 'Quote vs AI Est.'),
    drawer: `
      <div class="space-y-4 sticky top-20 section-flash">
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-[11px] font-semibold uppercase tracking-wider text-indigo-600">Multimodal Claim Inspector</div>
              <h3 id="cdTitle" class="text-base font-bold text-slate-900 mt-0.5">CLM-4081 · Tan Wei Ming</h3>
              <div id="cdMeta" class="text-xs text-slate-500">KGI-992104 · 2022 Honda Civic · Apex Motor Works</div>
            </div>
            <div class="flex flex-col items-end gap-1.5">
              <div id="cdStatusBadge"></div>
              <div id="cdFraudBadge" class="hidden"></div>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div class="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div class="text-[11px] text-slate-500 font-medium">AI Damage Estimate</div>
              <div id="cdAiEst" class="text-xl font-bold text-slate-900 mt-0.5">$4,100</div>
              <div class="text-[11px] text-indigo-600 font-medium mt-0.5">Gemini Pro Multimodal</div>
            </div>
            <div id="cdQuoteCard" class="rounded-xl bg-rose-50 border border-rose-200 p-3">
              <div class="text-[11px] text-rose-700 font-medium">Workshop Quote</div>
              <div id="cdQuote" class="text-xl font-bold text-rose-800 mt-0.5">$6,850</div>
              <div id="cdGapLabel" class="text-[11px] text-rose-700 font-semibold mt-0.5">+67% above estimate (&gt;30% alert)</div>
            </div>
          </div>

          <div>
            <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">Photo Evidence &amp; Vision Notes</div>
            <div id="cdPhotos" class="grid grid-cols-3 gap-2"></div>
          </div>

          <div class="pt-1 border-t border-slate-100">
            <div class="text-[11px] font-semibold text-slate-600 mb-2">Human Adjuster Decision (AI recommends only)</div>
            <div class="grid grid-cols-3 gap-2">
              <button onclick="decideClaim('approved')" class="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer">✓ Approve</button>
              <button onclick="decideClaim('info_requested')" class="py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold shadow-xs transition cursor-pointer">? Request Info</button>
              <button onclick="decideClaim('denied')" class="py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer">✕ Deny</button>
            </div>
          </div>
        </div>

        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-2.5">
          <div class="flex items-center justify-between">
            <div class="text-xs font-bold text-slate-900">Agent Trace Rail</div>
            <span class="text-[10px] font-medium text-slate-500">Intake + Damage Agents</span>
          </div>
          <div id="agentTraceList" class="space-y-2 text-xs"></div>
        </div>
      </div>
    `,
    script: `${prev.script || ''}
      window.__STAGE = 2;
      window.__TRACES = [
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.4s', tools: ['read_mailbox', 'extract_fields', 'write_claim'], detail: 'Parsed policy KGI-992104, 3 damage photos, and PDF quote ($6,850).' },
        { agent: 'Damage Agent', model: 'Gemini Pro Multimodal', status: 'Done', duration: '1.9s', tools: ['load_photos', 'estimate_damage', 'compare_quote'], detail: 'Estimated $4,100 repair vs $6,850 quote (+67% gap flagged).' }
      ];

      window.renderClaimDetail = function() {
        const c = window.__CLAIMS.find(x => x.id === window.__SELECTED_CLAIM) || window.__CLAIMS[0];
        if (!c) return;
        const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
        set('cdTitle', c.id + ' · ' + c.claimant);
        set('cdMeta', c.policy + ' · ' + c.vehicle + ' · ' + c.workshop);
        set('cdAiEst', '$' + c.aiEst.toLocaleString());
        set('cdQuote', '$' + c.quote.toLocaleString());
        const statusEl = document.getElementById('cdStatusBadge');
        if (statusEl && window.claimStatusBadge) {
          statusEl.innerHTML = window.claimStatusBadge(c.status);
        }
        const gapPct = Math.round(((c.quote - c.aiEst) / c.aiEst) * 100);
        const quoteCard = document.getElementById('cdQuoteCard');
        const gapLabel = document.getElementById('cdGapLabel');
        if (quoteCard && gapLabel) {
          if (gapPct > 30) {
            quoteCard.className = 'rounded-xl bg-rose-50 border border-rose-200 p-3';
            gapLabel.className = 'text-[11px] text-rose-700 font-semibold mt-0.5';
            gapLabel.textContent = '+' + gapPct + '% above estimate (>30% alert)';
          } else {
            quoteCard.className = 'rounded-xl bg-emerald-50 border border-emerald-200 p-3';
            gapLabel.className = 'text-[11px] text-emerald-700 font-semibold mt-0.5';
            gapLabel.textContent = '+' + gapPct + '% within normal range';
          }
        }
        const fraudEl = document.getElementById('cdFraudBadge');
        if (fraudEl) {
          if ((window.__STAGE || 2) >= 3 && window.__HAS_FRAUD !== false) {
            fraudEl.textContent = 'Fraud Risk: ' + c.fraudScore + '%';
            fraudEl.className = c.fraudScore >= 80
              ? 'px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold'
              : c.fraudScore >= 35
                ? 'px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold'
                : 'px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold';
          } else {
            fraudEl.className = 'hidden';
          }
        }
        const photosEl = document.getElementById('cdPhotos');
        if (photosEl) {
          photosEl.innerHTML = c.photos.map((p, idx) =>
            '<div class="rounded-lg border border-slate-200 bg-slate-100 p-2.5 flex flex-col justify-between h-20">' +
              '<span class="text-[10px] font-semibold text-indigo-600">Photo #' + (idx + 1) + '</span>' +
              '<span class="text-[11px] text-slate-700 leading-tight">' + p + '</span>' +
            '</div>'
          ).join('');
        }
      };

      window.decideClaim = function(decision) {
        const c = window.__CLAIMS.find(x => x.id === window.__SELECTED_CLAIM);
        if (!c) return;
        c.status = decision;
        renderClaims();
        renderClaimDetail();
        const verb = decision === 'approved'
          ? 'approved'
          : decision === 'denied'
            ? 'denied by human adjuster'
            : 'marked info requested';
        window.showToast('Claim ' + c.id + ' ' + verb + ' — logged to audit trail');
      };

      renderClaims();
      renderClaimDetail();
      renderTraces();
    `,
  };
}

function kestrelStage3(prev: Record<string, string>, session: SessionState): Record<string, string> {
  const bannerHtml = session.contradictions.length > 0 ? buildContradictionBannerHtml(session.contradictions) : '';
  const corpus = [
    ...session.specs.map((s) => `${s.title} ${s.detail}`),
    ...session.transcript.map((t) => t.text),
  ]
    .join(' ')
    .toLowerCase();
  const hasSingapore = corpus.includes('singapore') || corpus.includes('asia-southeast1');
  const hasFraud = corpus.includes('fraud');

  const workloadPanel = `
    <div class="mt-5 bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-3 section-flash">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 class="text-sm font-semibold text-slate-900">Team Workload &amp; 5-Working-Day SLA Watch</h3>
          <p class="text-xs text-slate-500">Live adjuster queue distribution with near-breach escalation alerts</p>
        </div>
        <span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">2 Claims ≤ 1 Working Day Left</span>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div class="rounded-lg border border-rose-200 bg-rose-50/40 p-3 space-y-1.5">
          <div class="flex justify-between font-semibold text-slate-900"><span>Rachel Lim</span><span class="text-rose-700">18 claims · Near Overload</span></div>
          <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden"><div class="h-full bg-rose-500 rounded-full" style="width:90%"></div></div>
          <div class="text-[11px] text-rose-700">CLM-4081 (1 working day left) · CLM-4083 (2 working days left)</div>
        </div>
        <div class="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-1.5">
          <div class="flex justify-between font-semibold text-slate-900"><span>Marcus Tan</span><span class="text-amber-700">14 claims · 1 Near SLA</span></div>
          <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden"><div class="h-full bg-amber-500 rounded-full" style="width:72%"></div></div>
          <div class="text-[11px] text-amber-800">CLM-4085 (1 working day left)${hasFraud ? ' · Likely Fraud lane' : ' · Priority SLA review'}</div>
        </div>
        <div class="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-1.5">
          <div class="flex justify-between font-semibold text-slate-900"><span>Kenneth Goh</span><span class="text-emerald-700">9 claims · Balanced</span></div>
          <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden"><div class="h-full bg-emerald-500 rounded-full" style="width:48%"></div></div>
          <div class="text-[11px] text-slate-500">All active claims &ge; 3 working days remaining</div>
        </div>
        <div class="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-1.5">
          <div class="flex justify-between font-semibold text-slate-900"><span>Priya Menon</span><span class="text-emerald-700">8 claims · Capacity Open</span></div>
          <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden"><div class="h-full bg-emerald-500 rounded-full" style="width:42%"></div></div>
          <div class="text-[11px] text-slate-500">Recommended target for rebalancing overflow claims</div>
        </div>
      </div>
    </div>
  `;

  return {
    ...prev,
    topbar: `
      <header class="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between sticky top-0 z-20">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-indigo-600 text-white font-bold flex items-center justify-center text-sm shadow-xs">KG</div>
          <div>
            <div class="font-semibold text-slate-900 text-sm leading-tight">Kestrel General Insurance — Claims Copilot</div>
            <div class="text-xs text-slate-500">Motor Claims Triage · Shared Mailbox to Queue${hasSingapore ? ' · asia-southeast1' : ''}</div>
          </div>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> ${hasFraud ? '4' : '3'} Agents Active
          </span>
          <button onclick="setClaimFilter('all')" id="flt-all" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white transition cursor-pointer">All Claims (8)</button>
          ${hasFraud ? `<button onclick="setClaimFilter('likely_fraud')" id="flt-fraud" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer">Likely Fraud (2)</button>` : ''}
          <button onclick="setClaimFilter('quote_gap')" id="flt-gap" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition cursor-pointer">Quote Gap &gt;30%</button>
        </div>
      </header>
    `,
    kpis: `
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3.5 section-flash">
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Weekly Motor Claims</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">408</div>
          <div class="mt-1 text-xs text-emerald-600 font-medium">Auto-ingested from shared mailbox</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Quote Over-Estimate Alerts</div>
          <div class="mt-1 text-2xl font-bold text-amber-600">3</div>
          <div class="mt-1 text-xs text-slate-500">Workshop quote &gt;30% over AI estimate</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Awaiting Human Decision</div>
          <div id="kpiPendingCount" class="mt-1 text-2xl font-bold text-indigo-600">6</div>
          <div class="mt-1 text-xs text-slate-500">Human adjuster decides every denial</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">5-Working-Day SLA Health</div>
          <div class="mt-1 text-2xl font-bold text-emerald-600">94.8%</div>
          <div class="mt-1 text-xs text-rose-600 font-medium">2 claims near SLA breach</div>
        </div>
      </div>
    `,
    banner: bannerHtml,
    main: prev.main.includes('Team Workload') ? prev.main : `${prev.main}${workloadPanel}`,
    script: `${prev.script || ''}
      window.__STAGE = 3;
      window.__HAS_FRAUD = ${hasFraud ? 'true' : 'false'};
      ${hasFraud ? `window.__CLAIMS.forEach(function(c) {
        if ((c.id === 'CLM-4081' || c.id === 'CLM-4085') && c.status === 'pending') {
          c.status = 'likely_fraud';
        }
      });` : ''}
      window.__TRACES = [
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.4s', tools: ['read_mailbox', 'extract_fields', 'write_claim'], detail: 'Parsed policy KGI-992104, 3 damage photos, and PDF quote ($6,850).' },
        { agent: 'Damage Agent', model: 'Gemini Pro Multimodal', status: 'Done', duration: '1.9s', tools: ['load_photos', 'estimate_damage', 'compare_quote'], detail: 'Estimated $4,100 repair vs $6,850 quote (+67% gap flagged).' },
        ${hasFraud ? `{ agent: 'Fraud Agent', model: 'Gemini Flash', status: 'Done', duration: '0.6s', tools: ['query_history', 'check_blacklist'], detail: 'Workshop watchlist match + prior pattern → 93% risk score (placeholder rules).' },` : ''}
        { agent: 'Triage Orchestrator', model: 'Gemini Flash', status: 'Waiting for human', duration: '0.3s', tools: ['assign_adjuster', 'sla_clock'], detail: '${hasFraud ? 'Routed to Likely Fraud lane for Rachel Lim. Human adjuster decides every denial.' : 'Routed to priority SLA queue for Rachel Lim. Human adjuster decides every denial.'}' }
      ];
      renderClaims();
      if (window.renderClaimDetail) renderClaimDetail();
      renderTraces();
    `,
  };
}

// ============================================================================
// CALL B: Chillpath Cold Chain — Exception Agent
// ============================================================================

function chillpathStage1(): Record<string, string> {
  return {
    topbar: `
      <header class="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between sticky top-0 z-20">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-sky-600 text-white font-bold flex items-center justify-center text-sm shadow-xs">CP</div>
          <div>
            <div class="font-semibold text-slate-900 text-sm leading-tight">Chillpath Cold Chain — Exception Agent Console</div>
            <div class="text-xs text-slate-500">40 Refrigerated Vans · Vaccines &amp; Seafood · Live 60s Telemetry</div>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> 1 Agent Active · Monitor Agent
          </span>
          <span id="topbarAlertBadge" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200">
            <span class="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse"></span> <span id="topbarAlertCount">3</span> Temp Alerts (&gt;8°C)
          </span>
          <button onclick="setVanFilter('all')" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white cursor-pointer">All Fleet</button>
          <button onclick="setVanFilter('alert')" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer">Above 8°C</button>
        </div>
      </header>
    `,
    banner: '',
    kpis: `
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Active Refrigerated Fleet</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">40</div>
          <div class="mt-1 text-xs text-emerald-600 font-medium">60s telemetry stream active</div>
        </div>
        <div class="bg-white rounded-xl border border-rose-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-rose-700">Critical Exceptions (&gt;8°C)</div>
          <div id="kpiAlertCount" class="mt-1 text-2xl font-bold text-rose-600">3</div>
          <div class="mt-1 text-xs text-rose-600 font-medium">Exceeding 8°C threshold</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Cargo Monitored Today</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">$184k</div>
          <div class="mt-1 text-xs text-slate-500">Vaccines &amp; chilled seafood</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Avg. Cabin Temp</div>
          <div class="mt-1 text-2xl font-bold text-sky-600">4.3°C</div>
          <div class="mt-1 text-xs text-slate-500">37 vans within 2–6°C band</div>
        </div>
      </div>
    `,
    main: `
      <div class="space-y-4">
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-4">
          <div class="flex items-center justify-between mb-3">
            <div>
              <h2 class="text-sm font-semibold text-slate-900">Live Cold-Chain Fleet Map</h2>
              <p class="text-xs text-slate-500">Click any red van marker (&gt;8°C) to inspect live cabin temperature and cargo manifest</p>
            </div>
            <div class="flex items-center gap-3 text-[11px] text-slate-500">
              <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-rose-500"></span> &gt;8°C Alert</span>
              <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span> Normal (2–6°C)</span>
              <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-indigo-600"></span> Cold Depot</span>
            </div>
          </div>
          <div id="sgMap" class="relative rounded-xl bg-gradient-to-br from-sky-50 via-slate-50 to-emerald-50 border border-slate-200 overflow-hidden">
            <svg viewBox="0 0 640 250" class="w-full h-60 block select-none" role="img" aria-label="Singapore Live Cold-Chain Fleet Map">
              <defs>
                <pattern id="sgGrid" width="24" height="24" patternUnits="userSpaceOnUse">
                  <circle cx="2" cy="2" r="1" fill="#94a3b8" opacity="0.28" />
                </pattern>
              </defs>
              <rect width="640" height="250" fill="url(#sgGrid)" />
              <!-- Stylized Singapore Island Outline -->
              <path d="M 78 148 L 106 112 L 166 90 L 238 68 L 298 42 L 352 46 L 414 68 L 484 74 L 552 94 L 584 122 L 560 148 L 494 162 L 424 186 L 348 206 L 268 196 L 194 184 L 128 176 Z" fill="#e2e8f0" fill-opacity="0.72" stroke="#94a3b8" stroke-width="1.5" stroke-linejoin="round" />
              <!-- Major Expressways (PIE / AYE / CTE) -->
              <path d="M 104 134 Q 230 120 345 128 T 544 122" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="4 3" />
              <path d="M 314 54 Q 330 118 336 194" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="4 3" />

              <!-- Cold Depots -->
              <g>
                <rect x="92" y="152" width="96" height="20" rx="5" fill="#4f46e5" />
                <text x="140" y="165" text-anchor="middle" fill="#ffffff" font-size="9.5" font-weight="700">Jurong Cold Hub</text>
              </g>
              <g>
                <rect x="262" y="42" width="90" height="20" rx="5" fill="#4f46e5" />
                <text x="307" y="55" text-anchor="middle" fill="#ffffff" font-size="9.5" font-weight="700">Woodlands Hub</text>
              </g>
              <g>
                <rect x="498" y="92" width="84" height="20" rx="5" fill="#4f46e5" />
                <text x="540" y="105" text-anchor="middle" fill="#ffffff" font-size="9.5" font-weight="700">Changi Depot</text>
              </g>

              <!-- Visible Inline Fleet Van Markers (Red Pulsing Alerts >8°C + Green Healthy Vans) -->
              <g id="sg-van-markers">
                <!-- Healthy Vans (2-6°C) -->
                <g data-van-pin="VAN-19" onclick="selectVan('VAN-19')" style="cursor:pointer">
                  <circle class="van-sel-ring" cx="144" cy="108" r="9.5" fill="none" stroke="#0f172a" stroke-width="2" opacity="0" />
                  <circle class="van-dot" cx="144" cy="108" r="5.5" fill="#10b981" stroke="#ffffff" stroke-width="2" />
                  <rect x="153" y="99" width="76" height="17" rx="5" fill="#ffffff" fill-opacity="0.95" stroke="#a7f3d0" stroke-width="1" />
                  <text x="191" y="110.5" text-anchor="middle" fill="#047857" font-size="8.5" font-weight="600">VAN-19 · 3.8°C</text>
                </g>
                <g data-van-pin="VAN-03" onclick="selectVan('VAN-03')" style="cursor:pointer">
                  <circle class="van-sel-ring" cx="256" cy="90" r="9.5" fill="none" stroke="#0f172a" stroke-width="2" opacity="0" />
                  <circle class="van-dot" cx="256" cy="90" r="5.5" fill="#10b981" stroke="#ffffff" stroke-width="2" />
                  <rect x="265" y="81" width="76" height="17" rx="5" fill="#ffffff" fill-opacity="0.95" stroke="#a7f3d0" stroke-width="1" />
                  <text x="303" y="92.5" text-anchor="middle" fill="#047857" font-size="8.5" font-weight="600">VAN-03 · 3.2°C</text>
                </g>
                <g data-van-pin="VAN-08" onclick="selectVan('VAN-08')" style="cursor:pointer">
                  <circle class="van-sel-ring" cx="426" cy="88" r="9.5" fill="none" stroke="#0f172a" stroke-width="2" opacity="0" />
                  <circle class="van-dot" cx="426" cy="88" r="5.5" fill="#10b981" stroke="#ffffff" stroke-width="2" />
                  <rect x="342" y="79" width="76" height="17" rx="5" fill="#ffffff" fill-opacity="0.95" stroke="#a7f3d0" stroke-width="1" />
                  <text x="380" y="90.5" text-anchor="middle" fill="#047857" font-size="8.5" font-weight="600">VAN-08 · 4.1°C</text>
                </g>
                <g data-van-pin="VAN-31" onclick="selectVan('VAN-31')" style="cursor:pointer">
                  <circle class="van-sel-ring" cx="378" cy="184" r="9.5" fill="none" stroke="#0f172a" stroke-width="2" opacity="0" />
                  <circle class="van-dot" cx="378" cy="184" r="5.5" fill="#10b981" stroke="#ffffff" stroke-width="2" />
                  <rect x="387" y="175" width="76" height="17" rx="5" fill="#ffffff" fill-opacity="0.95" stroke="#a7f3d0" stroke-width="1" />
                  <text x="425" y="186.5" text-anchor="middle" fill="#047857" font-size="8.5" font-weight="600">VAN-31 · 2.9°C</text>
                </g>

                <!-- Red Pulsing Alert Vans (>8°C) -->
                <g data-van-pin="VAN-14" onclick="selectVan('VAN-14')" style="cursor:pointer">
                  <circle class="van-pulse" cx="204" cy="138" r="14" fill="#e11d48" opacity="0.35">
                    <animate attributeName="r" values="8;20;8" dur="1.7s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.7;0;0.7" dur="1.7s" repeatCount="indefinite" />
                  </circle>
                  <circle class="van-sel-ring" cx="204" cy="138" r="11" fill="none" stroke="#0f172a" stroke-width="2" opacity="1" />
                  <circle class="van-dot" cx="204" cy="138" r="6.5" fill="#e11d48" stroke="#ffffff" stroke-width="2" />
                  <rect class="van-pill" x="158" y="112" width="92" height="19" rx="6" fill="#be123c" />
                  <text x="204" y="124.5" text-anchor="middle" fill="#ffffff" font-size="9.5" font-weight="700">VAN-14 · 9.4°C</text>
                </g>
                <g data-van-pin="VAN-07" onclick="selectVan('VAN-07')" style="cursor:pointer">
                  <circle class="van-pulse" cx="342" cy="138" r="14" fill="#e11d48" opacity="0.35">
                    <animate attributeName="r" values="8;20;8" dur="1.9s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.7;0;0.7" dur="1.9s" repeatCount="indefinite" />
                  </circle>
                  <circle class="van-sel-ring" cx="342" cy="138" r="11" fill="none" stroke="#0f172a" stroke-width="2" opacity="0" />
                  <circle class="van-dot" cx="342" cy="138" r="6.5" fill="#e11d48" stroke="#ffffff" stroke-width="2" />
                  <rect class="van-pill" x="296" y="112" width="92" height="19" rx="6" fill="#be123c" />
                  <text x="342" y="124.5" text-anchor="middle" fill="#ffffff" font-size="9.5" font-weight="700">VAN-07 · 8.8°C</text>
                </g>
                <g data-van-pin="VAN-22" onclick="selectVan('VAN-22')" style="cursor:pointer">
                  <circle class="van-pulse" cx="486" cy="144" r="14" fill="#e11d48" opacity="0.35">
                    <animate attributeName="r" values="8;20;8" dur="2.1s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.7;0;0.7" dur="2.1s" repeatCount="indefinite" />
                  </circle>
                  <circle class="van-sel-ring" cx="486" cy="144" r="11" fill="none" stroke="#0f172a" stroke-width="2" opacity="0" />
                  <circle class="van-dot" cx="486" cy="144" r="6.5" fill="#e11d48" stroke="#ffffff" stroke-width="2" />
                  <rect class="van-pill" x="440" y="156" width="92" height="19" rx="6" fill="#be123c" />
                  <text x="486" y="168.5" text-anchor="middle" fill="#ffffff" font-size="9.5" font-weight="700">VAN-22 · 8.3°C</text>
                </g>
              </g>
            </svg>
          </div>
        </div>

        <div class="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div class="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-600">Monitored Refrigerated Vans</h3>
            <span class="text-[11px] text-slate-500">Sorted by temperature risk</span>
          </div>
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                <th class="py-2 px-4">Van / Driver</th>
                <th class="py-2 px-4">Cargo</th>
                <th class="py-2 px-4">Temp</th>
                <th class="py-2 px-4">Status</th>
              </tr>
            </thead>
            <tbody id="vanRows" class="divide-y divide-slate-100"></tbody>
          </table>
        </div>
      </div>
    `,
    drawer: `
      <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3 sticky top-20">
        <div>
          <div class="text-[11px] font-semibold uppercase tracking-wider text-sky-600">Live Agent Trace</div>
          <h3 class="text-sm font-bold text-slate-900">Monitor Agent Run Log</h3>
        </div>
        <div id="vanTraceList" class="space-y-2.5 text-xs"></div>
      </div>
    `,
    modal: '',
    script: `
      window.__VANS = [
        { id: 'VAN-14', driver: 'Hafiz Osman', cargo: 'Pediatric Vaccines (140 vials)', temp: 9.4, trend: '+0.6°C / 10m', spoilsIn: '38 min', depot: 'Jurong Cold Hub', etaMin: 12, status: 'alert', draftMsg: 'Hi Parkway Clinic, your vaccine delivery is rerouting via Jurong Cold Hub to maintain cold-chain integrity. New ETA: +18 mins.' },
        { id: 'VAN-07', driver: 'Wei Jie Tan', cargo: 'Fresh Atlantic Salmon (420 kg)', temp: 8.8, trend: '+0.4°C / 10m', spoilsIn: '49 min', depot: 'Changi Depot', etaMin: 15, status: 'alert', draftMsg: 'Hi Marina Seafood Mart, VAN-07 is completing a precautionary chilled swap at Changi Depot. New ETA: +20 mins.' },
        { id: 'VAN-22', driver: 'Siti Rahmah', cargo: 'Biologic Oncology Kits (60 units)', temp: 8.3, trend: '+0.3°C / 10m', spoilsIn: '58 min', depot: 'Changi Depot', etaMin: 9, status: 'alert', draftMsg: 'Hi Mount Elizabeth Pharmacy, VAN-22 is diverting to Changi Depot for a rapid cold-bay transfer. New ETA: +14 mins.' },
        { id: 'VAN-03', driver: 'Kumar Raja', cargo: 'Influenza Vaccines (90 vials)', temp: 3.2, trend: 'Stable', spoilsIn: 'Safe', depot: 'Woodlands Hub', etaMin: 10, status: 'ok', draftMsg: '' },
        { id: 'VAN-08', driver: 'Jason Lim', cargo: 'Chilled Oysters (180 kg)', temp: 4.1, trend: 'Stable', spoilsIn: 'Safe', depot: 'Changi Depot', etaMin: 14, status: 'ok', draftMsg: '' },
        { id: 'VAN-19', driver: 'Farid Ali', cargo: 'Insulin Pens (210 packs)', temp: 3.8, trend: 'Stable', spoilsIn: 'Safe', depot: 'Jurong Cold Hub', etaMin: 9, status: 'ok', draftMsg: '' },
        { id: 'VAN-31', driver: 'Darren Goh', cargo: 'Bluefin Tuna Loins (110 kg)', temp: 2.9, trend: 'Stable', spoilsIn: 'Safe', depot: 'Woodlands Hub', etaMin: 18, status: 'ok', draftMsg: '' }
      ];
      window.__VAN_TRACES = [
        { agent: 'Monitor Agent', model: 'Rules + Gemini Flash', status: 'Done', duration: '0.2s', tools: ['read_stream', 'open_exception'], detail: 'Detected VAN-14 crossing 8.0°C threshold (now 9.4°C, rising).' },
        { agent: 'Monitor Agent', model: 'Rules + Gemini Flash', status: 'Done', duration: '0.2s', tools: ['read_stream', 'open_exception'], detail: 'Detected VAN-07 (8.8°C) and VAN-22 (8.3°C) exceeding 8.0°C cold-chain band.' }
      ];
      window.__VAN_FILTER = 'all';
      window.__SELECTED_VAN = 'VAN-14';

      window.setVanFilter = function(f) { window.__VAN_FILTER = f; renderVans(); };
      window.selectVan = function(id) {
        window.__SELECTED_VAN = id;
        renderVans();
        if (window.renderVanDetail) window.renderVanDetail();
      };

      window.renderVanTraces = function() {
        const el = document.getElementById('vanTraceList');
        if (!el) return;
        el.innerHTML = window.__VAN_TRACES.map(t => {
          const pill = t.status === 'Done'
            ? '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">✓ Done</span>'
            : '<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">' + t.status + '</span>';
          const tools = t.tools.map(fn => '<code class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-mono">' + fn + '</code>').join(' ');
          return '<div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">' +
            '<div class="flex items-center justify-between gap-2">' +
              '<div class="font-semibold text-slate-900">' + t.agent + ' <span class="text-sky-600 font-medium text-[11px]">· ' + t.model + '</span></div>' +
              '<div class="flex items-center gap-1.5">' + pill + '<span class="text-[10px] text-slate-400 font-mono">' + t.duration + '</span></div>' +
            '</div>' +
            '<div class="text-[11px] text-slate-600">' + t.detail + '</div>' +
            '<div class="flex flex-wrap gap-1">' + tools + '</div>' +
          '</div>';
        }).join('');
      };

      window.renderVans = function() {
        const tbody = document.getElementById('vanRows');
        const list = window.__VANS.filter(v => window.__VAN_FILTER === 'all' || v.status === 'alert');
        window.__VANS.forEach(v => {
          const pin = document.querySelector('[data-van-pin="' + v.id + '"]');
          if (!pin) return;
          const isSel = v.id === window.__SELECTED_VAN;
          const dimmed = window.__VAN_FILTER === 'alert' && v.status !== 'alert';
          pin.style.opacity = dimmed ? '0.18' : '1';
          const ring = pin.querySelector('.van-sel-ring');
          if (ring) ring.setAttribute('opacity', isSel ? '1' : '0');
          const pulse = pin.querySelector('.van-pulse');
          if (pulse) pulse.style.display = v.status === 'alert' ? '' : 'none';
          const dot = pin.querySelector('.van-dot');
          const pill = pin.querySelector('.van-pill');
          if (dot && pill) {
            if (v.status === 'alert') {
              dot.setAttribute('fill', '#e11d48');
              pill.setAttribute('fill', '#be123c');
            } else if (v.status === 'dispatched') {
              dot.setAttribute('fill', '#059669');
              pill.setAttribute('fill', '#047857');
            } else if (v.status === 'info_requested') {
              dot.setAttribute('fill', '#0284c7');
              pill.setAttribute('fill', '#0369a1');
            } else if (v.status === 'held') {
              dot.setAttribute('fill', '#475569');
              pill.setAttribute('fill', '#334155');
            }
          }
        });
        if (tbody) {
          tbody.innerHTML = list.map(v => {
            const sel = v.id === window.__SELECTED_VAN ? 'bg-sky-50/80' : 'hover:bg-slate-50';
            const badge = v.status === 'alert'
              ? '<span class="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-[11px]">⚠ Spoils in ' + v.spoilsIn + '</span>'
              : v.status === 'dispatched'
                ? '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">Approved ✓</span>'
                : v.status === 'info_requested'
                  ? '<span class="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-semibold text-[11px]">Info Requested ?</span>'
                  : v.status === 'held'
                    ? '<span class="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-[11px]">Denied / Held ✕</span>'
                    : '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold text-[11px]">Normal</span>';
            return '<tr onclick="selectVan(\\'' + v.id + '\\')" class="cursor-pointer transition ' + sel + '">' +
              '<td class="py-2.5 px-4"><div class="font-semibold text-slate-900">' + v.id + '</div><div class="text-[11px] text-slate-500">' + v.driver + '</div></td>' +
              '<td class="py-2.5 px-4 text-slate-700">' + v.cargo + '</td>' +
              '<td class="py-2.5 px-4 font-bold ' + (v.temp > 8 ? 'text-rose-600' : 'text-emerald-700') + '">' + v.temp + '°C <span class="text-[10px] font-normal text-slate-500">' + v.trend + '</span></td>' +
              '<td class="py-2.5 px-4">' + badge + '</td>' +
            '</tr>';
          }).join('');
        }
        const activeAlerts = window.__VANS.filter(v => v.status === 'alert').length;
        const alertCount = document.getElementById('kpiAlertCount');
        if (alertCount) alertCount.textContent = String(activeAlerts);
        const topbarCount = document.getElementById('topbarAlertCount');
        if (topbarCount) topbarCount.textContent = String(activeAlerts);
      };

      renderVans();
      renderVanTraces();
    `,
  };
}

function chillpathStage2(prev: Record<string, string>): Record<string, string> {
  return {
    ...prev,
    drawer: `
      <div class="space-y-4 sticky top-20 section-flash">
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-[11px] font-semibold uppercase tracking-wider text-rose-600">Exception Reasoning &amp; Swap Plan</div>
              <h3 id="vdTitle" class="text-base font-bold text-slate-900 mt-0.5">VAN-14 · Pediatric Vaccines</h3>
              <div id="vdMeta" class="text-xs text-slate-500">Driver: Hafiz Osman · 9.4°C (+0.6°C / 10m)</div>
            </div>
            <span id="vdSpoil" class="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">Spoils in 38 min</span>
          </div>

          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5">
            <div class="font-semibold text-slate-800">Recommended Cargo Swap Plan</div>
            <p id="vdPlan" class="text-slate-600 leading-relaxed">Reroute VAN-14 to <strong>Jurong Cold Hub</strong> (12 min away, Cold Bay #3 open). Transfer 140 vaccine vials to standby VAN-39 before thermal excursion.</p>
          </div>

          <div class="grid grid-cols-3 gap-2">
            <button onclick="decideVan('dispatched')" class="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs cursor-pointer">✓ Approve Plan</button>
            <button onclick="decideVan('info')" class="py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold shadow-xs cursor-pointer">? Request Info</button>
            <button onclick="decideVan('held')" class="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shadow-xs cursor-pointer">✕ Deny / Hold</button>
          </div>
        </div>

        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-2.5">
          <div class="text-xs font-bold text-slate-900">Agent Trace Rail</div>
          <div id="vanTraceList" class="space-y-2 text-xs"></div>
        </div>
      </div>
    `,
    script: `${prev.script || ''}
      window.__VAN_TRACES = [
        { agent: 'Monitor Agent', model: 'Rules + Gemini Flash', status: 'Done', duration: '0.2s', tools: ['read_stream', 'open_exception'], detail: 'Detected VAN-14 crossing 8.0°C threshold (now 9.4°C, rising).' },
        { agent: 'Risk Agent', model: 'Gemini Pro', status: 'Done', duration: '1.4s', tools: ['get_manifest', 'query_telemetry'], detail: 'Pediatric vaccines spoil in ~38 min at current thermal curve.' },
        { agent: 'Route Planner Agent', model: 'Gemini Flash', status: 'Waiting for human', duration: '0.5s', tools: ['find_depots', 'plan_route'], detail: 'Nearest depot with cold bay: Jurong Cold Hub (12 min away).' }
      ];

      window.renderVanDetail = function() {
        const v = window.__VANS.find(x => x.id === window.__SELECTED_VAN) || window.__VANS[0];
        if (!v) return;
        const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
        set('vdTitle', v.id + ' · ' + v.cargo);
        set('vdMeta', 'Driver: ' + v.driver + ' · ' + v.temp + '°C (' + v.trend + ')');
        set('vdSpoil', v.spoilsIn === 'Safe' ? 'Nominal Temp' : 'Spoils in ' + v.spoilsIn);
        const plan = document.getElementById('vdPlan');
        if (plan) {
          plan.innerHTML = 'Reroute ' + v.id + ' to <strong>' + v.depot + '</strong> (' + v.etaMin + ' min away, standby bay ready) to protect ' + v.cargo + '.';
        }
        const driverRoute = document.getElementById('driverRouteCard');
        if (driverRoute) {
          driverRoute.innerHTML = v.status === 'dispatched'
            ? '<div class="text-emerald-700 font-bold">NEW ROUTE ACTIVE</div><div class="text-slate-800 mt-1">Proceed to ' + v.depot + ' (' + v.etaMin + ' min) for cargo swap.</div>'
            : '<div class="text-amber-700 font-bold">AWAITING DISPATCH APPROVAL</div><div class="text-slate-600 mt-1">Standby route to ' + v.depot + ' staged.</div>';
        }
      };

      window.decideVan = function(action) {
        const v = window.__VANS.find(x => x.id === window.__SELECTED_VAN);
        if (!v) return;
        if (action === 'info') {
          v.status = 'info_requested';
          renderVans();
          renderVanDetail();
          window.showToast('Van ' + v.id + ' info requested from ' + v.driver + ' — logged to audit trail');
          return;
        }
        v.status = action;
        renderVans();
        renderVanDetail();
        window.showToast(action === 'dispatched'
          ? 'Van ' + v.id + ' swap plan approved — logged to audit trail'
          : 'Van ' + v.id + ' swap plan denied/held — logged to audit trail');
      };

      renderVanDetail();
      renderVanTraces();
    `,
  };
}

function chillpathStage3(prev: Record<string, string>, contradictions: ContradictionItem[]): Record<string, string> {
  const bannerHtml = contradictions.length > 0 ? buildContradictionBannerHtml(contradictions) : '';

  const driverWidget = `
    <div class="mt-4 bg-slate-900 text-white rounded-2xl p-4 shadow-md border border-slate-700 section-flash">
      <div class="flex items-center justify-between text-[11px] text-slate-400 mb-2">
        <span class="font-semibold text-sky-400">Driver Mobile Web Preview (BYOD + Company)</span>
        <span>Live Sync</span>
      </div>
      <div id="driverRouteCard" class="rounded-xl bg-white text-slate-900 p-3 text-xs">
        <div class="text-amber-700 font-bold">AWAITING DISPATCH APPROVAL</div>
        <div class="text-slate-600 mt-1">Standby route to Jurong Cold Hub staged. Click Approve Plan to push live.</div>
      </div>
    </div>
  `;

  return {
    ...prev,
    banner: bannerHtml,
    drawer: prev.drawer.includes('Driver Mobile Web Preview') ? prev.drawer : `${prev.drawer}${driverWidget}`,
    script: `${prev.script || ''}
      window.__VAN_TRACES = [
        { agent: 'Monitor Agent', model: 'Rules + Gemini Flash', status: 'Done', duration: '0.2s', tools: ['read_stream', 'open_exception'], detail: 'Detected VAN-14 crossing 8.0°C threshold (now 9.4°C, rising).' },
        { agent: 'Risk Agent', model: 'Gemini Pro', status: 'Done', duration: '1.4s', tools: ['get_manifest', 'query_bigquery'], detail: 'Pediatric vaccines spoil in ~38 min at current thermal curve.' },
        { agent: 'Route Planner Agent', model: 'Gemini Flash', status: 'Waiting for human', duration: '0.5s', tools: ['find_depots', 'plan_route'], detail: 'Nearest depot with cold bay: Jurong Cold Hub (12 min away).' },
        { agent: 'Comms Agent', model: 'Gemini Flash', status: 'Draft held', duration: '0.4s', tools: ['draft_message'], detail: 'Drafted customer delay note. Staged for dispatcher sign-off.' }
      ];
      renderVanTraces();
    `,
  };
}

// ============================================================================
// CALL C: Northpoint Family Clinics — Multilingual Intake Agent
// ============================================================================

function northpointStage1(): Record<string, string> {
  return {
    topbar: `
      <header class="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between sticky top-0 z-20">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-teal-600 text-white font-bold flex items-center justify-center text-sm shadow-xs">NP</div>
          <div>
            <div class="font-semibold text-slate-900 text-sm leading-tight">Northpoint Family Clinics — Patient Intake Agent</div>
            <div class="text-xs text-slate-500">6 GP Clinics · QR Walk-in Intake (No Login)</div>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> 1 Agent Active · Intake Agent
          </span>
        </div>
      </header>
    `,
    banner: '',
    kpis: `
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Morning Clinic Queue</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">64</div>
          <div class="mt-1 text-xs text-teal-600 font-medium">QR intake completed before counter</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Waiting in Queue</div>
          <div id="kpiWaitingCount" class="mt-1 text-2xl font-bold text-indigo-600">5</div>
          <div class="mt-1 text-xs text-slate-500">Ready for clinician call</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Avg. Intake Time</div>
          <div class="mt-1 text-2xl font-bold text-teal-600">45s</div>
          <div class="mt-1 text-xs text-slate-500">4-turn patient symptom capture</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Active GP Clinics</div>
          <div class="mt-1 text-2xl font-bold text-emerald-600">6</div>
          <div class="mt-1 text-xs text-slate-500">Walk-in QR check-in live</div>
        </div>
      </div>
    `,
    main: `
      <div class="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 class="text-sm font-semibold text-slate-900">Front-Desk Walk-in Intake Queue</h2>
            <p class="text-xs text-slate-500">QR walk-in symptom capture · Click any patient row to inspect intake notes</p>
          </div>
          <input id="ptSearch" oninput="renderPatients()" placeholder="Search queue # or patient..." class="px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50 focus:bg-white w-56" />
        </div>
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
              <th class="py-2.5 px-4">Queue / Patient</th>
              <th class="py-2.5 px-4">Symptoms &amp; Duration</th>
              <th class="py-2.5 px-4">Lang</th>
              <th class="py-2.5 px-4">Status</th>
            </tr>
          </thead>
          <tbody id="patientRows" class="divide-y divide-slate-100"></tbody>
        </table>
      </div>
    `,
    drawer: `
      <div class="space-y-4 sticky top-20">
        <div id="patientPhone" class="bg-slate-900 rounded-2xl p-4 text-white shadow-md border border-slate-700 space-y-3">
          <div class="flex items-center justify-between text-[11px] text-slate-300">
            <span class="font-semibold text-teal-400">Patient QR Chat (No Login)</span>
            <span class="px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 font-bold">Queue Q-014</span>
          </div>
          <div id="chatBubbles" class="space-y-2 text-xs">
            <div class="rounded-xl bg-slate-800 p-2.5 text-slate-100">Welcome to Northpoint Clinic! What brings you in today?</div>
            <div class="rounded-xl bg-teal-600 p-2.5 text-white ml-6">Runny nose and mild cough for 2 days.</div>
            <div class="rounded-xl bg-slate-800 p-2.5 text-slate-100">Thank you. Any fever or drug allergies? Your queue number is #Q-014 — our doctor will see you shortly.</div>
          </div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-2.5">
          <div class="text-xs font-bold text-slate-900">Intake Agent Trace Rail</div>
          <div id="ptTraceList" class="space-y-2 text-xs"></div>
        </div>
      </div>
    `,
    modal: '',
    script: `
      window.__PATIENTS = [
        { q: 'Q-009', name: 'Lim Boon Hock (68)', lang: '中文', urgent: true, symptoms: 'Chest tightness & shortness of breath on walking', duration: '3 hours', allergies: 'Penicillin', meds: 'Amlodipine 5mg', status: 'urgent' },
        { q: 'Q-014', name: 'Aisha Binte Yusof (34)', lang: 'BM', urgent: false, symptoms: 'Runny nose, mild dry cough, no fever', duration: '2 days', allergies: 'None reported', meds: 'None', status: 'waiting' },
        { q: 'Q-015', name: 'Subramaniam K (72)', lang: 'தமிழ்', urgent: false, symptoms: 'Knee stiffness and mild ankle swelling', duration: '1 week', allergies: 'NSAIDs', meds: 'Metformin 500mg', status: 'waiting' },
        { q: 'Q-016', name: 'Rachel Tan (29)', lang: 'EN', urgent: false, symptoms: 'Sore throat and low-grade fever (37.8°C)', duration: '1 day', allergies: 'None', meds: 'Paracetamol', status: 'waiting' },
        { q: 'Q-017', name: 'Md Faizal (41)', lang: 'BM', urgent: false, symptoms: 'Skin rash on forearm after gardening', duration: '2 days', allergies: 'Dust mites', meds: 'Cetirizine', status: 'called' },
        { q: 'Q-018', name: 'Madam Ong (76)', lang: '中文', urgent: false, symptoms: 'Routine blood pressure medication refill', duration: 'Ongoing', allergies: 'Sulfa drugs', meds: 'Losartan 50mg', status: 'waiting' }
      ];
      window.__PT_TRACES = [
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.5s', tools: ['ask_question', 'issue_queue_no'], detail: 'Completed 4-turn walk-in intake for Q-014 and issued queue number.' },
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.4s', tools: ['ask_question', 'issue_queue_no'], detail: 'Completed walk-in intake for Q-009 (symptoms, duration, allergies).' }
      ];
      window.__SELECTED_PT = 'Q-009';
      window.__PT_LANG = 'EN';
      window.__LARGE_TEXT = false;

      window.selectPatient = function(q) {
        window.__SELECTED_PT = q;
        renderPatients();
        if (window.renderPatientDetail) window.renderPatientDetail();
      };

      window.renderPtTraces = function() {
        const el = document.getElementById('ptTraceList');
        if (!el) return;
        el.innerHTML = window.__PT_TRACES.map(t => {
          const tools = t.tools.map(fn => '<code class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-mono">' + fn + '</code>').join(' ');
          return '<div class="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-1">' +
            '<div class="flex items-center justify-between gap-2"><div class="font-semibold text-slate-900">' + t.agent + ' <span class="text-teal-600 text-[11px]">· ' + t.model + '</span></div><span class="text-[10px] font-mono text-slate-500">' + t.duration + '</span></div>' +
            '<div class="text-[11px] text-slate-600">' + t.detail + '</div>' +
            '<div class="flex flex-wrap gap-1">' + tools + '</div>' +
          '</div>';
        }).join('');
      };

      window.renderPatients = function() {
        const tbody = document.getElementById('patientRows');
        if (!tbody) return;
        const s = (document.getElementById('ptSearch')?.value || '').toLowerCase();
        const rows = window.__PATIENTS.filter(p => !s || p.q.toLowerCase().includes(s) || p.name.toLowerCase().includes(s));
        tbody.innerHTML = rows.map(p => {
          const active = p.q === window.__SELECTED_PT ? 'bg-teal-50/70' : p.urgent ? 'bg-rose-50/50 hover:bg-rose-50' : 'hover:bg-slate-50';
          const badge = p.status === 'urgent'
            ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 font-bold text-[11px]">⚑ URGENT PINNED</span>'
            : p.status === 'called'
              ? '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">In Consult ✓</span>'
              : p.status === 'pharmacist'
                ? '<span class="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold text-[11px]">Pharmacist Lane ✓</span>'
                : p.status === 'info_requested'
                  ? '<span class="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-semibold text-[11px]">Info Requested ?</span>'
                  : '<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium text-[11px]">Waiting</span>';
          return '<tr onclick="selectPatient(\\'' + p.q + '\\')" class="cursor-pointer transition ' + active + '">' +
            '<td class="py-3 px-4"><div class="font-semibold text-slate-900">' + p.q + ' · ' + p.name + '</div></td>' +
            '<td class="py-3 px-4 text-slate-700">' + p.symptoms + ' <span class="text-slate-400">(' + p.duration + ')</span></td>' +
            '<td class="py-3 px-4 font-medium text-slate-600">' + p.lang + '</td>' +
            '<td class="py-3 px-4">' + badge + '</td>' +
          '</tr>';
        }).join('');
        const waitingEl = document.getElementById('kpiWaitingCount');
        if (waitingEl) {
          waitingEl.textContent = String(window.__PATIENTS.filter(p => p.status === 'waiting' || p.status === 'urgent').length);
        }
      };

      renderPatients();
      renderPtTraces();
    `,
  };
}

function northpointStage2(prev: Record<string, string>): Record<string, string> {
  return {
    ...prev,
    drawer: `
      <div class="space-y-4 sticky top-20 section-flash">
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-3.5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-[11px] font-semibold uppercase tracking-wider text-teal-600">5-Line Doctor Summary Card</div>
              <h3 id="pdName" class="text-base font-bold text-slate-900 mt-0.5">Q-009 · Lim Boon Hock (68)</h3>
            </div>
            <span id="pdPriority" class="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">URGENT RED FLAG</span>
          </div>
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5 text-slate-700">
            <div><strong class="text-slate-900">Symptoms:</strong> <span id="pdSymptoms">Chest tightness &amp; shortness of breath on walking</span></div>
            <div><strong class="text-slate-900">Duration:</strong> <span id="pdDuration">3 hours</span></div>
            <div><strong class="text-slate-900">Allergies:</strong> <span id="pdAllergies">Penicillin</span></div>
            <div><strong class="text-slate-900">Current Meds:</strong> <span id="pdMeds">Amlodipine 5mg</span></div>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <button onclick="decidePatient('called')" class="py-2 px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer">✓ Call Patient</button>
            <button onclick="decidePatient('pharmacist')" class="py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer">Pharmacist Lane</button>
            <button onclick="decidePatient('info')" class="py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold cursor-pointer">? Request Info</button>
          </div>
        </div>
        ${prev.drawer}
      </div>
    `,
    script: `${prev.script || ''}
      window.__PT_TRACES = [
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.5s', tools: ['ask_question', 'issue_queue_no'], detail: 'Completed 4-turn multilingual intake and issued queue #Q-009.' },
        { agent: 'Summary Agent', model: 'Gemini Flash', status: 'Done', duration: '0.4s', tools: ['write_summary'], detail: 'Generated 5-line doctor note (symptoms, duration, allergies, meds).' },
        { agent: 'Triage Agent', model: 'Gemini Pro', status: 'Waiting for human', duration: '1.1s', tools: ['set_priority'], detail: 'Flagged chest tightness (Q-009) as URGENT and pinned to top.' }
      ];

      window.renderPatientDetail = function() {
        const p = window.__PATIENTS.find(x => x.q === window.__SELECTED_PT) || window.__PATIENTS[0];
        if (!p) return;
        const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
        set('pdName', p.q + ' · ' + p.name);
        set('pdSymptoms', p.symptoms);
        set('pdDuration', p.duration);
        set('pdAllergies', p.allergies);
        set('pdMeds', p.meds);
        const prio = document.getElementById('pdPriority');
        if (prio) {
          prio.textContent = p.urgent ? 'URGENT RED FLAG' : 'Standard Intake';
          prio.className = p.urgent
            ? 'px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold'
            : 'px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold';
        }
      };

      window.decidePatient = function(action) {
        const p = window.__PATIENTS.find(x => x.q === window.__SELECTED_PT);
        if (!p) return;
        if (action === 'info') {
          p.status = 'info_requested';
          renderPatients();
          renderPatientDetail();
          window.showToast('Patient ' + p.q + ' info requested — logged to audit trail');
          return;
        }
        p.status = action;
        renderPatients();
        renderPatientDetail();
        window.showToast(action === 'called'
          ? 'Patient ' + p.q + ' called to consult — logged to audit trail'
          : 'Patient ' + p.q + ' routed to Pharmacist Lane — logged to audit trail');
      };

      if (window.renderPatients) renderPatients();
      renderPatientDetail();
      renderPtTraces();
    `,
  };
}

function northpointStage3(prev: Record<string, string>, contradictions: ContradictionItem[]): Record<string, string> {
  const bannerHtml = contradictions.length > 0 ? buildContradictionBannerHtml(contradictions) : '';

  const accessibilityBar = `
    <div class="mb-4 bg-white rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3 flex-wrap text-xs section-flash">
      <div class="flex items-center gap-2">
        <span class="font-semibold text-slate-700">Patient Chat Language:</span>
        <button onclick="setPtLang('EN')" class="px-2.5 py-1 rounded-lg bg-teal-600 text-white font-semibold cursor-pointer">EN</button>
        <button onclick="setPtLang('ZH')" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold cursor-pointer">中文</button>
        <button onclick="setPtLang('BM')" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold cursor-pointer">BM</button>
        <button onclick="setPtLang('TA')" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold cursor-pointer">தமிழ்</button>
      </div>
      <label class="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
        <input type="checkbox" onchange="toggleLargeText(this.checked)" class="w-4 h-4 accent-teal-600 cursor-pointer" />
        <span>Large Text for Elderly Patients</span>
      </label>
    </div>
  `;

  return {
    ...prev,
    topbar: `
      <header class="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between sticky top-0 z-20">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-teal-600 text-white font-bold flex items-center justify-center text-sm shadow-xs">NP</div>
          <div>
            <div class="font-semibold text-slate-900 text-sm leading-tight">Northpoint Family Clinics — Patient Intake Agent</div>
            <div class="text-xs text-slate-500">6 GP Clinics · QR Walk-in Intake (No Login) · Model Armor Guardrail</div>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> No Medical Advice Guardrail ON
          </span>
        </div>
      </header>
    `,
    banner: bannerHtml,
    main: prev.main.includes('Patient Chat Language') ? prev.main : `${accessibilityBar}${prev.main}`,
    script: `${prev.script || ''}
      window.__PT_TRACES = [
        { agent: 'Intake Agent', model: 'Gemini Flash', status: 'Done', duration: '0.5s', tools: ['ask_question', 'issue_queue_no'], detail: 'Completed 4-turn multilingual intake and issued queue #Q-009.' },
        { agent: 'Model Armor Guardrail', model: 'Policy Screen', status: 'Blocked advice', duration: '0.1s', tools: ['screen_response'], detail: 'Prevented OTC medicine recommendation; redirected to clinician.' },
        { agent: 'Summary Agent', model: 'Gemini Flash', status: 'Done', duration: '0.4s', tools: ['write_summary'], detail: 'Generated 5-line doctor note (symptoms, duration, allergies, meds).' },
        { agent: 'Triage Agent', model: 'Gemini Pro', status: 'Waiting for human', duration: '1.1s', tools: ['set_priority'], detail: 'Flagged chest tightness (Q-009) as URGENT and pinned to top.' }
      ];
      renderPtTraces();
      window.__LANG_COPY = {
        EN: ['Welcome to Northpoint Clinic! What brings you in today?', 'Runny nose and mild cough for 2 days.', 'Thank you. Queue #Q-014 issued. Our doctor will see you shortly.'],
        ZH: ['欢迎来到北点诊所！请问您今天哪里不舒服？', '流鼻涕和轻微咳嗽两天了。', '谢谢。您的号码是 Q-014，医生很快为您看诊。'],
        BM: ['Selamat datang ke Klinik Northpoint! Apakah simptom anda hari ini?', 'Selesema dan batuk ringan selama 2 hari.', 'Terima kasih. Nombor giliran anda ialah Q-014.'],
        TA: ['நார்த்பாயிண்ட் கிளினிக்கிற்கு வரவேற்கிறோம்! இன்று என்ன அறிகுறிகள் உள்ளன?', '2 நாட்களாக சளி மற்றும் லேசான இருமல்.', 'நன்றி. உங்கள் வரிசை எண் Q-014.']
      };
      window.setPtLang = function(code) {
        const lines = window.__LANG_COPY[code] || window.__LANG_COPY.EN;
        const el = document.getElementById('chatBubbles');
        if (!el) return;
        const sz = window.__LARGE_TEXT ? 'text-base' : 'text-xs';
        el.className = 'space-y-2 ' + sz;
        el.innerHTML =
          '<div class="rounded-xl bg-slate-800 p-2.5 text-slate-100">' + lines[0] + '</div>' +
          '<div class="rounded-xl bg-teal-600 p-2.5 text-white ml-6">' + lines[1] + '</div>' +
          '<div class="rounded-xl bg-slate-800 p-2.5 text-slate-100 border border-amber-400/40"><div class="text-[10px] font-semibold text-amber-300 mb-0.5">Model Armor Guardrail Active</div>' + lines[2] + '</div>';
        window.showToast('Switched patient intake chat to ' + code);
      };
      window.toggleLargeText = function(on) {
        window.__LARGE_TEXT = on;
        const el = document.getElementById('chatBubbles');
        if (el) el.className = 'space-y-2 ' + (on ? 'text-base leading-relaxed' : 'text-xs');
        window.showToast(on ? 'Large text accessibility enabled' : 'Standard text size restored');
      };
      if (window.renderPatients) renderPatients();
      if (window.renderPatientDetail) renderPatientDetail();
      renderPtTraces();
    `,
  };
}

// ============================================================================
// GENERIC / ROLEPLAY FALLBACK
// ============================================================================

function genericStage(session: SessionState, stage: number): Record<string, string> {
  const company = escapeHtml(session.companyName || session.title || 'Live Discovery Prototype');
  const banner = buildContradictionBannerHtml(session.contradictions);
  const specBullets = session.specs
    .filter((s) => s.status === 'grounded')
    .slice(0, 6)
    .map(
      (s) =>
        `<li class="flex items-start gap-2"><span class="text-indigo-600 font-bold">•</span><span><strong>${escapeHtml(s.title)}:</strong> ${escapeHtml(s.detail)}</span></li>`,
    )
    .join('');

  return {
    topbar: `
      <header class="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between sticky top-0 z-20">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-indigo-600 text-white font-bold flex items-center justify-center text-sm shadow-xs">AI</div>
          <div>
            <div class="font-semibold text-slate-900 text-sm leading-tight">${company}</div>
            <div class="text-xs text-slate-500">Agentic Operations Workspace · Human-in-the-Loop Controls</div>
          </div>
        </div>
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
          <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> Agents Online
        </span>
      </header>
    `,
    banner,
    kpis: `
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Active Queue Items</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">24</div>
          <div class="mt-1 text-xs text-emerald-600 font-medium">Triaged by Gemini agents</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Awaiting Human Review</div>
          <div id="genPending" class="mt-1 text-2xl font-bold text-indigo-600">4</div>
          <div class="mt-1 text-xs text-slate-500">One-click approval flow</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Captured Requirements</div>
          <div class="mt-1 text-2xl font-bold text-slate-900">${session.specs.length}</div>
          <div class="mt-1 text-xs text-slate-500">Live grounded spec items</div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div class="text-xs font-medium text-slate-500">Policy Guardrails</div>
          <div class="mt-1 text-2xl font-bold text-emerald-600">Active</div>
          <div class="mt-1 text-xs text-slate-500">Audit log enabled</div>
        </div>
      </div>
    `,
    main: `
      <div class="space-y-4">
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-semibold text-slate-900">Agent-Triaged Priority Queue</h2>
              <p class="text-xs text-slate-500">Select any item to inspect agent reasoning and apply human approval</p>
            </div>
            <input id="genSearch" oninput="renderGenRows()" placeholder="Filter items..." class="px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50 w-48" />
          </div>
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                <th class="py-2.5 px-4">Case</th>
                <th class="py-2.5 px-4">AI Recommendation</th>
                <th class="py-2.5 px-4">Confidence</th>
                <th class="py-2.5 px-4">Status</th>
              </tr>
            </thead>
            <tbody id="genRows" class="divide-y divide-slate-100"></tbody>
          </table>
        </div>
        ${
          specBullets
            ? `<div class="bg-white rounded-xl border border-slate-200 shadow-xs p-4 text-xs space-y-2">
                <div class="font-semibold text-slate-900">Live Requirements Reflected in Prototype</div>
                <ul class="space-y-1.5 text-slate-600">${specBullets}</ul>
              </div>`
            : ''
        }
      </div>
    `,
    drawer:
      stage >= 2
        ? `
      <div class="space-y-4 sticky top-20 section-flash">
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
          <div>
            <div class="text-[11px] font-semibold uppercase tracking-wider text-indigo-600">Human-in-the-Loop Decision</div>
            <h3 id="gdTitle" class="text-base font-bold text-slate-900 mt-0.5">CASE-101 · Priority Exception</h3>
            <p id="gdNote" class="text-xs text-slate-600 mt-1 leading-relaxed">Agent recommends immediate routing with human verification before external action.</p>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <button onclick="decideGen('approved')" class="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">✓ Approve</button>
            <button onclick="decideGen('info_requested')" class="py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold cursor-pointer">? Request Info</button>
            <button onclick="decideGen('denied')" class="py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer">✕ Deny</button>
          </div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-2 text-xs">
          <div class="font-bold text-slate-900">Agent Trace Rail</div>
          <div class="rounded-lg border border-slate-200 bg-slate-50 p-2.5"><div class="font-semibold">Intake Agent · <span class="text-indigo-600">Gemini Flash</span></div><div class="text-[11px] text-slate-600 mt-0.5">Extracted structured entities and routed to queue (0.4s)</div></div>
          <div class="rounded-lg border border-slate-200 bg-slate-50 p-2.5"><div class="font-semibold">Reasoning Agent · <span class="text-indigo-600">Gemini Pro</span></div><div class="text-[11px] text-slate-600 mt-0.5">Verified constraints and staged recommendation for human sign-off (1.3s)</div></div>
        </div>
      </div>
    `
        : '',
    modal: '',
    script: `
      window.__GEN_ITEMS = [
        { id: 'CASE-101', title: 'High-Priority Escalation', rec: 'Flagged anomaly; recommend human approval before action', conf: '94%', status: 'pending' },
        { id: 'CASE-102', title: 'Standard Queue Item', rec: 'All checks passed; ready for one-click sign-off', conf: '97%', status: 'pending' },
        { id: 'CASE-103', title: 'Policy Guardrail Check', rec: 'Requires secondary confirmation per compliance rule', conf: '88%', status: 'pending' },
        { id: 'CASE-104', title: 'Completed Intake Record', rec: 'Verified and archived to audit trail', conf: '99%', status: 'approved' }
      ];
      window.__SEL_GEN = 'CASE-101';
      window.selectGen = function(id) {
        window.__SEL_GEN = id;
        renderGenRows();
        const item = window.__GEN_ITEMS.find(x => x.id === id);
        if (item) {
          const t = document.getElementById('gdTitle');
          const n = document.getElementById('gdNote');
          if (t) t.textContent = item.id + ' · ' + item.title;
          if (n) n.textContent = item.rec;
        }
      };
      window.decideGen = function(st) {
        const item = window.__GEN_ITEMS.find(x => x.id === window.__SEL_GEN);
        if (!item) return;
        item.status = st;
        renderGenRows();
        const verb = st === 'approved' ? 'approved' : st === 'denied' ? 'denied' : 'marked info requested';
        window.showToast('Case ' + item.id + ' ' + verb + ' — logged to audit trail');
      };
      window.renderGenRows = function() {
        const tb = document.getElementById('genRows');
        if (!tb) return;
        const q = (document.getElementById('genSearch')?.value || '').toLowerCase();
        const list = window.__GEN_ITEMS.filter(x => !q || x.id.toLowerCase().includes(q) || x.title.toLowerCase().includes(q));
        tb.innerHTML = list.map(x => {
          const badge = x.status === 'approved'
            ? '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">Approved ✓</span>'
            : x.status === 'denied'
              ? '<span class="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-[11px]">Denied ✕</span>'
              : x.status === 'info_requested'
                ? '<span class="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-semibold text-[11px]">Info Requested ?</span>'
                : '<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[11px]">Needs Review</span>';
          return '<tr onclick="selectGen(\\'' + x.id + '\\')" class="cursor-pointer ' + (x.id === window.__SEL_GEN ? 'bg-indigo-50/70' : 'hover:bg-slate-50') + '">' +
            '<td class="py-3 px-4 font-semibold text-slate-900">' + x.id + ' · ' + x.title + '</td>' +
            '<td class="py-3 px-4 text-slate-600">' + x.rec + '</td>' +
            '<td class="py-3 px-4 font-semibold text-indigo-600">' + x.conf + '</td>' +
            '<td class="py-3 px-4">' + badge + '</td>' +
          '</tr>';
        }).join('');
        const p = document.getElementById('genPending');
        if (p) p.textContent = String(window.__GEN_ITEMS.filter(x => x.status === 'pending').length);
      };
      renderGenRows();
    `,
  };
}

function buildDeterministicFallback(
  session: SessionState,
  prevSections: Record<string, string>,
  nextVersionNum: number,
  anchor: AudioAnchor,
): { sections: Record<string, string>; summary: string; patchNote: string } {
  const domain = detectDomain(session);
  const quoteLower = anchor.quote.toLowerCase();

  if (domain === 'kestrel') {
    if (nextVersionNum <= 1 || !prevSections.main) {
      return {
        sections: kestrelStage1(),
        summary: 'Motor Claims Inbox & Intake Agent Trace',
        patchNote: 'Built triaged claims inbox (policy, claimant, amount, documents, one-line summary) with Intake Agent trace rail.',
      };
    }
    if (nextVersionNum === 2 && !quoteLower.includes('workload') && !quoteLower.includes('auto-decline')) {
      return {
        sections: kestrelStage2(prevSections),
        summary: 'Multimodal Damage Estimate vs Workshop Quote Inspector',
        patchNote: 'Patched claim detail drawer with Damage Agent, >30% quote-gap highlight, and Approve / Request Info / Deny actions.',
      };
    }
    const base = prevSections.drawer?.includes('Multimodal Claim Inspector')
      ? prevSections
      : kestrelStage2(prevSections);
    const corpusLower = [
      ...session.specs.map((s) => `${s.title} ${s.detail}`),
      ...session.transcript.map((t) => t.text),
    ]
      .join(' ')
      .toLowerCase();
    const hasFraud = corpusLower.includes('fraud');
    return {
      sections: kestrelStage3(base, session),
      summary: hasFraud
        ? 'Team Workload, 5-Day SLA Watch & Fraud Lane'
        : 'Team Workload & 5-Working-Day SLA Watch',
      patchNote: hasFraud
        ? 'Patched Fraud Agent, adjuster workload bars, and 5-working-day SLA watch.'
        : 'Patched adjuster workload bars and 5-working-day SLA watch.',
    };
  }

  if (domain === 'chillpath') {
    if (nextVersionNum <= 1 || !prevSections.main) {
      return {
        sections: chillpathStage1(),
        summary: 'Cold-Chain Fleet Map & Live Telemetry Alerts',
        patchNote: 'Built live cold-chain fleet map with >8°C red van markers, temperature queue, and Monitor Agent trace rail.',
      };
    }
    if (nextVersionNum === 2 && !quoteLower.includes('whatsapp') && !quoteLower.includes('driver')) {
      return {
        sections: chillpathStage2(prevSections),
        summary: 'Spoilage Risk Reasoning & Depot Swap Planner',
        patchNote: 'Patched exception drawer with spoilage countdown, Jurong depot swap plan, and Approve Plan / Deny buttons.',
      };
    }
    const base = prevSections.drawer?.includes('Exception Reasoning')
      ? prevSections
      : chillpathStage2(prevSections);
    return {
      sections: chillpathStage3(base, session.contradictions),
      summary: 'Driver Mobile Route Push & Comms Guardrail',
      patchNote: 'Patched live driver mobile preview and held back auto-WhatsApp with 1-tap dispatcher draft banner.',
    };
  }

  if (domain === 'northpoint') {
    if (nextVersionNum <= 1 || !prevSections.main) {
      return {
        sections: northpointStage1(),
        summary: 'QR Patient Intake Chat & Walk-in Queue',
        patchNote: 'Built no-login QR patient chat, front-desk walk-in intake queue, and Intake Agent trace rail.',
      };
    }
    if (nextVersionNum === 2 && !quoteLower.includes('chinese') && !quoteLower.includes('medicine')) {
      return {
        sections: northpointStage2(prevSections),
        summary: '5-Line Doctor Summary Board & Urgent Red-Flag Pinning',
        patchNote: 'Patched doctor summary drawer with symptoms, allergies, meds, and Call Patient / Pharmacist Lane actions.',
      };
    }
    const base = prevSections.drawer?.includes('5-Line Doctor Summary')
      ? prevSections
      : northpointStage2(prevSections);
    return {
      sections: northpointStage3(base, session.contradictions),
      summary: 'Multilingual Switcher, Large Text & Medical Advice Guardrail',
      patchNote: 'Patched EN/中文/BM/தமிழ் switcher, large-text toggle, and held back AI medicine advice with guardrail flag.',
    };
  }

  return {
    sections: genericStage(session, nextVersionNum),
    summary: nextVersionNum <= 1 ? 'Agentic Operations Queue' : 'Interactive Decision Drawer & Agent Trace',
    patchNote: `Updated prototype from client quote: "${anchor.quote.slice(0, 80)}"`,
  };
}

// ============================================================================
// Gemini Prompts & Surgical Builders
// ============================================================================

const GEMINI_HTML_SYSTEM = `You are a Principal Frontend Prototype Engineer building a live, interactive, agentic HTML/Tailwind prototype DURING a live client discovery call.

CRITICAL RULES:
1. STRICT GROUNDING: NEVER invent or preview features not yet present in the Grounded Specs list (do NOT mention Singapore/region, fraud, SLA, or contradictions unless explicitly listed in Grounded Specs).
2. NEVER randomly redesign the app between updates. Preserve the locked visual theme, layout shell, and existing element IDs — on incremental patches (v2+), be concise and return ONLY the 1–2 changed sections in "patches" (NEVER re-emit unchanged sections) so output stays compact and fast.
3. NEVER display version labels like "v1", "v2", "v3", or "Version 1/2/3" anywhere inside the generated HTML UI! The prototype must look like a real production product.
4. Make the prototype genuinely AGENTIC and CLICKABLE:
   - Include a seeded Agent Trace rail showing ONLY agents that correspond to requirements already present in Grounded Specs (e.g., Intake Agent · Gemini Flash first; add Damage/Fraud/Triage agents only once mentioned in Grounded Specs).
   - Include working Human-in-the-Loop action buttons (Approve / Request Info / Deny) that ACTUALLY update row status pills (e.g., green "Approved ✓"), update KPI counters, re-render the UI, and call window.showToast("Claim <ID> <action> — logged to audit trail").
   - ONLY if there is an unresolved contradiction listed in Active Contradictions: DO NOT silently build the conflicting feature — show it HELD BACK in the "banner" section wrapped inside <!-- INTERNAL_ONLY_START --> ... <!-- INTERNAL_ONLY_END --> with data-internal-only="true" on its container element. If there are NO active contradictions, leave "banner" empty ("").
5. Output ONLY valid JSON with this exact shape:
{
  "summary": "Short 4-8 word milestone title without version numbers",
  "patchNote": "1 concise sentence describing what changed based on the client quote",
  "designTokensCss": "CSS custom properties (only needed on first build, empty string on patches)",
  "patches": {
    "topbar": "optional HTML string",
    "banner": "optional HTML string",
    "kpis": "optional HTML string",
    "main": "optional HTML string",
    "drawer": "optional HTML string",
    "modal": "optional HTML string",
    "script": "optional vanilla JS string (no <script> tags; full runnable script if updated)"
  }
}
6. VISIBLE SVG MARKERS & DATA RULE — MAPS & SVGs MUST RENDER VISIBLE MARKERS INLINE: Whenever you draw a map or SVG diagram (such as a Singapore cold-chain fleet map), ALWAYS embed the actual visible SVG markers/pins directly inside the SVG markup (e.g. pulsing red circles for alert vans >8°C with van ID labels, emerald dots for healthy vans, clickable via onclick) — NEVER leave an empty <g id='...-markers'></g> waiting for a script that might not match!
7. NEVER EMPTY TABLE / MATCHING IDS RULE — NEVER LEAVE A TABLE EMPTY: If you patch 'main' or 'script', you MUST preserve the exact existing element IDs (such as tbody IDs like #patientRows, #claimRows, #vanRows) AND re-invoke the table render function at the bottom of 'script'. Better yet, if you update 'main' without updating 'script', NEVER rename existing tbody/container IDs!
8. Keep HTML crisp, clean, executive-grade light mode (white cards, slate-50 canvas, indigo/teal/sky accents, emerald/amber/rose status pills).`;

function formatSessionContext(session: SessionState): { specsText: string; contradictionsText: string } {
  const specsText = session.specs
    .filter((s) => s.status === 'grounded')
    .map((s) => `- [${s.category.toUpperCase()}] ${s.title}: ${s.detail}`)
    .join('\n');

  const contradictionsText = session.contradictions
    .filter((c) => !c.resolved)
    .map((c) => `- [UNRESOLVED CONTRADICTION — HOLD BACK CONFLICTING FEATURE] ${c.title}: ${c.explanation}`)
    .join('\n');

  return { specsText, contradictionsText };
}

function normalizeBannerSection(
  banner: string | undefined,
  contradictions: ContradictionItem[],
): string {
  if (contradictions.length === 0 || !contradictions.some((c) => !c.resolved)) {
    return '';
  }
  const trimmed = (banner || '').trim();
  if (!trimmed) {
    return buildContradictionBannerHtml(contradictions);
  }
  if (trimmed.includes('INTERNAL_ONLY_START') && trimmed.includes('data-internal-only')) {
    return trimmed;
  }
  return `<!-- INTERNAL_ONLY_START -->\n<div data-internal-only="true">${trimmed}</div>\n<!-- INTERNAL_ONLY_END -->`;
}

function extractElementIds(html: string): Set<string> {
  const ids = new Set<string>();
  const idRegex = /\bid=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = idRegex.exec(html)) !== null) {
    ids.add(match[1]);
  }
  return ids;
}

function extractTbodyIds(html: string): string[] {
  const ids: string[] = [];
  const tbodyRegex = /<tbody\b[^>]*\bid=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = tbodyRegex.exec(html)) !== null) {
    ids.push(match[1]);
  }
  return ids;
}

function extractGetElementByIdTargets(script: string): string[] {
  const ids: string[] = [];
  const regex = /getElementById\(\s*["']([^"']+)["']\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(script)) !== null) {
    ids.push(match[1]);
  }
  return ids;
}

function hasDroppedMainScriptTargets(
  prevMain: string,
  newMain: string,
  existingScript: string,
): boolean {
  const prevMainIds = extractElementIds(prevMain);
  const newMainIds = extractElementIds(newMain);

  for (const tbodyId of extractTbodyIds(prevMain)) {
    if (!newMainIds.has(tbodyId)) {
      return true;
    }
  }

  for (const targetId of extractGetElementByIdTargets(existingScript)) {
    if (prevMainIds.has(targetId) && !newMainIds.has(targetId)) {
      return true;
    }
  }

  return false;
}

function guardMainSectionPatch(
  prevSections: Record<string, string>,
  patches: Record<string, string>,
): Record<string, string> {
  const safePatches: Record<string, string> = { ...patches };
  const hasNewMain = typeof safePatches.main === 'string' && safePatches.main.trim().length > 0;
  const hasNewScript = typeof safePatches.script === 'string' && safePatches.script.trim().length > 0;
  if (
    hasNewMain &&
    !hasNewScript &&
    prevSections.main &&
    prevSections.script &&
    hasDroppedMainScriptTargets(prevSections.main, safePatches.main, prevSections.script)
  ) {
    delete safePatches.main;
  }
  return safePatches;
}

function mergeSectionPatches(
  prevSections: Record<string, string>,
  patches: Record<string, string>,
): Record<string, string> {
  const safePatches = guardMainSectionPatch(prevSections, patches);
  const merged: Record<string, string> = { ...prevSections };
  for (const key of SECTION_IDS) {
    if (typeof safePatches[key] === 'string' && safePatches[key].trim().length > 0) {
      merged[key] = safePatches[key];
    }
  }
  return merged;
}

export async function buildOrPatchHtmlPrototype(opts: {
  session: SessionState;
  latestArtifact?: ArtifactVersion;
  anchor: AudioAnchor;
  deltaSummary: string[];
  signal?: AbortSignal;
}): Promise<HtmlBuildOutput> {
  const isFirst = !opts.latestArtifact;
  const prevSections = opts.latestArtifact?.sections ? { ...opts.latestArtifact.sections } : {};
  const nextVersionNum = (opts.latestArtifact?.version ?? 0) + 1;

  if (isGeminiConfigured() && !opts.signal?.aborted) {
    const { specsText, contradictionsText } = formatSessionContext(opts.session);

    const prompt = isFirst
      ? `Build the initial interactive, agentic HTML prototype for: "${opts.session.title}" (${opts.session.companyName || 'Client'}).
Triggering client quote: "${opts.anchor.quote}"

Grounded requirements so far:
${specsText || '- Build the core interactive workspace with seeded domain records and an Agent Trace rail.'}
${contradictionsText ? `\nActive contradictions:\n${contradictionsText}` : ''}

Populate topbar, kpis, main, drawer (with seeded Agent Trace rail), and script sections with rich, clickable, domain-realistic UI. Remember: NO v1/v2/v3 labels in the UI.`
      : `Surgically patch the existing prototype based on NEW client requirements.
SPEED & COMPACTNESS: Be concise and return ONLY the 1–2 sections in "patches" that actually changed (NEVER re-emit unchanged sections). Keep HTML/JS compact so the update finishes fast.
DO NOT redesign existing untouched sections.

Triggering client quote: "${opts.anchor.quote}"
New delta to apply:
${opts.deltaSummary.map((d) => `- ${d}`).join('\n')}

Full grounded specs so far:
${specsText}
${contradictionsText ? `\nActive contradictions (MUST show held-back red flag banner):\n${contradictionsText}` : ''}

Existing sections (for continuity — keep element IDs, CSS theme & JS state compatible):
${Object.entries(prevSections)
  .filter(([, v]) => v)
  .map(([k, v]) => `### ${k}\n${v.slice(0, 2200)}`)
  .join('\n\n')}`;

    const raw = await generateTextWithTimeout({
      model: getModels().build,
      thinkingLevel: 'low',
      systemInstruction: GEMINI_HTML_SYSTEM,
      prompt,
      jsonMode: true,
      temperature: 0.25,
      signal: opts.signal,
      timeoutMs: 38_000,
    });

    if (raw && !opts.signal?.aborted) {
      try {
        const parsed = JSON.parse(raw) as {
          summary?: string;
          patchNote?: string;
          designTokensCss?: string;
          patches?: Record<string, string>;
        };
        if (parsed.patches && Object.keys(parsed.patches).length > 0) {
          const merged = mergeSectionPatches(prevSections, parsed.patches);
          merged.banner = normalizeBannerSection(merged.banner, opts.session.contradictions);
          const tokens = opts.session.designTokens || parsed.designTokensCss || DEFAULT_TOKENS;
          const html = assembleHtmlShell(opts.session.title, tokens, merged);
          return {
            html,
            sections: merged,
            summary: parsed.summary || opts.deltaSummary[0] || 'Interactive Prototype Update',
            patchNote: parsed.patchNote || `Updated from client request: "${opts.anchor.quote.slice(0, 80)}"`,
            designTokens: tokens,
            engine: 'gemini',
          };
        }
      } catch {
        // Fall through to safe preservation or initial deterministic fallback
      }
    }

    // CRITICAL: Never replace an existing prototype with a different hardcoded design if Gemini timed out or returned invalid JSON.
    if (opts.latestArtifact) {
      const tokens = opts.session.designTokens || DEFAULT_TOKENS;
      const hasPrevSections = Object.keys(prevSections).length > 0;
      if (hasPrevSections) {
        const preserved: Record<string, string> = { ...prevSections };
        if (opts.session.contradictions.length > 0) {
          preserved.banner = normalizeBannerSection(preserved.banner, opts.session.contradictions);
        }
        const html = assembleHtmlShell(opts.session.title, tokens, preserved);
        return {
          html,
          sections: preserved,
          summary: opts.latestArtifact.summary || 'Interactive Prototype',
          patchNote:
            opts.session.contradictions.length > 0
              ? 'Preserved existing prototype layout and synced contradiction guardrail banner.'
              : 'Preserved existing prototype layout without redesign.',
          designTokens: tokens,
          engine: 'fallback',
        };
      }
      let preservedHtml = opts.latestArtifact.html;
      if (opts.session.contradictions.length > 0 && !preservedHtml.includes('INTERNAL_ONLY_START')) {
        const bannerHtml = buildContradictionBannerHtml(opts.session.contradictions);
        if (preservedHtml.includes('<div id="sec-banner">')) {
          preservedHtml = preservedHtml.replace(
            /<div id="sec-banner">[\s\S]*?<\/div>/,
            `<div id="sec-banner">${bannerHtml}</div>`,
          );
        }
      }
      return {
        html: preservedHtml,
        sections: prevSections,
        summary: opts.latestArtifact.summary || 'Interactive Prototype',
        patchNote:
          opts.session.contradictions.length > 0
            ? 'Preserved existing prototype layout and synced contradiction guardrail banner.'
            : 'Preserved existing prototype layout without redesign.',
        designTokens: tokens,
        engine: 'fallback',
      };
    }
  }

  // Also preserve an existing Gemini-authored prototype even if Gemini is unavailable or aborted.
  if (opts.latestArtifact && opts.latestArtifact.engine === 'gemini') {
    const tokens = opts.session.designTokens || DEFAULT_TOKENS;
    const preserved: Record<string, string> = { ...prevSections };
    if (opts.session.contradictions.length > 0) {
      preserved.banner = normalizeBannerSection(preserved.banner, opts.session.contradictions);
    }
    const html =
      Object.keys(preserved).length > 0
        ? assembleHtmlShell(opts.session.title, tokens, preserved)
        : opts.latestArtifact.html;
    return {
      html,
      sections: preserved,
      summary: opts.latestArtifact.summary || 'Interactive Prototype',
      patchNote:
        opts.session.contradictions.length > 0
          ? 'Preserved existing prototype layout and synced contradiction guardrail banner.'
          : 'Preserved existing prototype layout without redesign.',
      designTokens: tokens,
      engine: 'fallback',
    };
  }

  const fb = buildDeterministicFallback(opts.session, prevSections, nextVersionNum, opts.anchor);
  const tokens = opts.session.designTokens || DEFAULT_TOKENS;
  const html = assembleHtmlShell(opts.session.title, tokens, fb.sections);
  return {
    html,
    sections: fb.sections,
    summary: fb.summary,
    patchNote: fb.patchNote,
    designTokens: tokens,
    engine: 'fallback',
  };
}

// ============================================================================
// Final "Show Client" Closer Polish Pass (uses getModels().reason / gemini-4-neon)
// ============================================================================

const GEMINI_CLOSER_SYSTEM = `You are a Principal Product Designer & Staff Frontend Engineer performing the FINAL "Show Client" polish pass on an interactive HTML/Tailwind prototype right as a discovery call concludes.

CRITICAL RULES:
1. PRESERVE the exact layout shell, section structure, visual theme, and core features already built — do NOT randomly redesign.
2. Elevate executive presentation quality:
   - Ensure every grounded requirement is visibly represented and clickable.
   - Ensure the seeded Agent Trace rail looks crisp and believable (agent name, Gemini Flash / Gemini Pro model badge, tool calls, status, durations).
   - Ensure Human-in-the-Loop buttons (Approve / Request Info / Deny) work smoothly, update row status pills (e.g. "Approved ✓") & KPI counters, and trigger window.showToast("Claim <ID> <action> — logged to audit trail").
   - ONLY if unresolved contradictions are listed: show them HELD BACK in "banner" wrapped inside <!-- INTERNAL_ONLY_START --> ... <!-- INTERNAL_ONLY_END --> with data-internal-only="true" on the container element. If none, leave "banner" empty.
   - NEVER include "v1", "v2", "v3", or draft/version badges anywhere in the prototype UI.
3. NEVER EMPTY TABLE / MATCHING IDS RULE — NEVER LEAVE A TABLE EMPTY: If you patch 'main' or 'script', you MUST preserve the exact existing element IDs (such as tbody IDs like #patientRows, #claimRows, #vanRows) AND re-invoke the table render function at the bottom of 'script'. Better yet, if you update 'main' without updating 'script', NEVER rename existing tbody/container IDs!
4. Output ONLY valid JSON:
{
  "summary": "Short 4-8 word client-ready title",
  "patchNote": "1 concise sentence summarizing the final Show Client polish",
  "patches": {
    "topbar": "optional HTML string",
    "banner": "optional HTML string",
    "kpis": "optional HTML string",
    "main": "optional HTML string",
    "drawer": "optional HTML string",
    "modal": "optional HTML string",
    "script": "optional full runnable vanilla JS string (no <script> tags)"
  }
}`;

export async function buildCloserHtmlPrototype(opts: {
  session: SessionState;
  latestArtifact: ArtifactVersion;
  signal?: AbortSignal;
}): Promise<HtmlBuildOutput> {
  const prevSections = opts.latestArtifact.sections ? { ...opts.latestArtifact.sections } : {};
  const tokens = opts.session.designTokens || DEFAULT_TOKENS;

  if (isGeminiConfigured() && !opts.signal?.aborted) {
    const { specsText, contradictionsText } = formatSessionContext(opts.session);

    const prompt = `Perform the final "Show Client" executive polish pass for "${opts.session.title}" (${opts.session.companyName || 'Client'}).
Keep the existing layout shell intact and return ONLY the sections in "patches" that benefit from final polish, interactivity tightening, or contradiction guardrails.

All grounded specs:
${specsText}

Unresolved contradictions (must remain held back with red flag banner):
${contradictionsText || 'None'}

Current prototype sections:
${Object.entries(prevSections)
  .filter(([, v]) => v)
  .map(([k, v]) => `### ${k}\n${v.slice(0, 2600)}`)
  .join('\n\n')}`;

    const raw = await generateTextWithTimeout({
      model: getModels().reason,
      thinkingLevel: 'medium',
      systemInstruction: GEMINI_CLOSER_SYSTEM,
      prompt,
      jsonMode: true,
      temperature: 0.2,
      signal: opts.signal,
      timeoutMs: 35_000,
    });

    if (raw && !opts.signal?.aborted) {
      try {
        const parsed = JSON.parse(raw) as {
          summary?: string;
          patchNote?: string;
          patches?: Record<string, string>;
        };
        if (parsed.patches && Object.keys(parsed.patches).length > 0) {
          const merged = mergeSectionPatches(prevSections, parsed.patches);
          merged.banner = normalizeBannerSection(merged.banner, opts.session.contradictions);
          const html = assembleHtmlShell(opts.session.title, tokens, merged);
          return {
            html,
            sections: merged,
            summary: parsed.summary || `${opts.session.companyName || opts.session.title} — Client Preview`,
            patchNote: parsed.patchNote || 'Completed final Show Client executive polish pass.',
            designTokens: tokens,
            engine: 'gemini',
          };
        }
      } catch {
        // Fall through to deterministic closer polish
      }
    }
  }

  // Deterministic closer polish: ensure latest domain stage + contradiction banner are present
  const merged: Record<string, string> = { ...prevSections };
  merged.banner = normalizeBannerSection(merged.banner, opts.session.contradictions);
  const html = assembleHtmlShell(opts.session.title, tokens, merged);
  return {
    html,
    sections: merged,
    summary: opts.latestArtifact.summary || 'Client-Ready Interactive Prototype',
    patchNote: 'Verified interactive controls, agent trace rail, and contradiction guardrails for Show Client view.',
    designTokens: tokens,
    engine: 'fallback',
  };
}
