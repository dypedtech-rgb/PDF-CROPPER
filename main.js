/* =========================================================
   PDF CROPPER — Main Application Logic
   ========================================================= */

// Utilizar dependencias globales del CDN (para soportar apertura local file:// sin Node.js/Vite)
const { PDFDocument } = window.PDFLib;
// pdfjsLib, JSZip y saveAs ya se inyectan en window por los scripts del HEAD.

// Configurar el worker de PDF.js para que use el CDN exactamente igual a la versión de index.html
window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

/* ─── State ─── */
const state = {
  pdfFile: null,         // Raw File object
  pdfBytes: null,        // ArrayBuffer
  pdfDoc: null,          // pdf.js document
  totalPages: 0,
  keepCover: true,
  cuts: [],              // { id, from, to, name }
  cutIdCounter: 0,
  pdfBaseName: '',       // PDF filename without extension
  // Review modal state
  reviewPages: [],       // Array of page numbers for current review
  reviewIndex: 0,        // Current page index in review
};

/* ─── Color palette for cuts ─── */
const CUT_COLORS = [
  '#6366f1', '#22c55e', '#f59e0b', '#ef4444',
  '#38bdf8', '#e879f9', '#fb923c', '#a78bfa',
];

/* ─── DOM Elements ─── */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const els = {
  fileInput: $('#file-input'),
  uploadZone: $('#upload-zone'),
  uploadBtn: $('#upload-btn'),

  stepUpload: $('#step-upload'),
  stepConfigure: $('#step-configure'),
  stepPreview: $('#step-preview'),

  headerFileInfo: $('#header-file-info'),
  fileNameBadge: $('#file-name-badge'),
  pageCountBadge: $('#page-count-badge'),

  keepCover: $('#keep-cover'),
  coverPreview: $('#cover-preview'),
  coverCanvas: $('#cover-canvas'),

  cutsList: $('#cuts-list'),
  addCutBtn: $('#add-cut-btn'),
  previewBtn: $('#preview-btn'),
  backBtn: $('#back-btn'),

  pageGrid: $('#page-grid'),
  pageTotalLabel: $('#page-total-label'),

  backToConfigBtn: $('#back-to-config-btn'),
  previewCards: $('#preview-cards'),
  downloadZipBtn: $('#download-zip-btn'),

  // Review modal
  reviewModal: $('#review-modal'),
  reviewBackdrop: $('#review-backdrop'),
  reviewTitle: $('#review-title'),
  reviewCurrentPage: $('#review-current-page'),
  reviewTotalPages: $('#review-total-pages'),
  reviewCloseBtn: $('#review-close-btn'),
  reviewPrevBtn: $('#review-prev-btn'),
  reviewNextBtn: $('#review-next-btn'),
  reviewCanvas: $('#review-canvas'),
  reviewPageLabel: $('#review-page-label'),
  reviewThumbnails: $('#review-thumbnails'),

  loadingOverlay: $('#loading-overlay'),
  loadingText: $('#loading-text'),
  toastContainer: $('#toast-container'),
};

/* ─── Helpers ─── */
function showStep(stepEl) {
  $$('.step').forEach(s => s.classList.remove('active'));
  stepEl.classList.add('active');
}

function showLoading(text = 'Procesando...') {
  els.loadingText.textContent = text;
  els.loadingOverlay.style.display = 'flex';
}

function hideLoading() {
  els.loadingOverlay.style.display = 'none';
}

function toast(message, type = 'info') {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = message;
  els.toastContainer.appendChild(t);
  setTimeout(() => {
    t.classList.add('fade-out');
    setTimeout(() => t.remove(), 300);
  }, 3000);
}

/** Extract base name from PDF filename (no extension) */
function getBaseName(filename) {
  return filename.replace(/\.pdf$/i, '');
}

/* ─── Render a single PDF page to a canvas ─── */
async function renderPageToCanvas(canvas, pageNum, maxWidth = 200) {
  const page = await state.pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale: 1 });
  const scale = maxWidth / viewport.width;
  const scaledViewport = page.getViewport({ scale });

  canvas.width = scaledViewport.width;
  canvas.height = scaledViewport.height;
  const ctx = canvas.getContext('2d');

  await page.render({
    canvasContext: ctx,
    viewport: scaledViewport,
  }).promise;
}

/* ─── File handling ─── */
async function handleFile(file) {
  if (!file || file.type !== 'application/pdf') {
    toast('Por favor selecciona un archivo PDF válido', 'error');
    return;
  }

  showLoading('Cargando PDF...');

  try {
    state.pdfFile = file;
    state.pdfBytes = await file.arrayBuffer();
    state.pdfDoc = await pdfjsLib.getDocument({ data: state.pdfBytes.slice(0) }).promise;
    state.totalPages = state.pdfDoc.numPages;
    state.cuts = [];
    state.cutIdCounter = 0;
    state.pdfBaseName = getBaseName(file.name);

    // Update header
    els.headerFileInfo.style.display = 'flex';
    els.fileNameBadge.textContent = file.name;
    els.pageCountBadge.textContent = `${state.totalPages} págs`;
    els.pageTotalLabel.textContent = `${state.totalPages} páginas`;

    // Render cover
    await renderPageToCanvas(els.coverCanvas, 1, 120);

    // Render page grid
    await renderPageGrid();

    // Add initial cut
    addCut();

    // Switch to configure step
    showStep(els.stepConfigure);
    hideLoading();
    toast(`PDF cargado: ${state.totalPages} páginas`, 'success');
  } catch (err) {
    hideLoading();
    console.error(err);
    toast('Error al cargar el PDF: ' + err.message, 'error');
  }
}

/* ─── Page Grid ─── */
async function renderPageGrid() {
  els.pageGrid.innerHTML = '';

  for (let i = 1; i <= state.totalPages; i++) {
    const thumb = document.createElement('div');
    thumb.className = 'page-thumb';
    thumb.dataset.page = i;

    const canvas = document.createElement('canvas');
    thumb.appendChild(canvas);

    const numLabel = document.createElement('span');
    numLabel.className = 'page-num';
    numLabel.textContent = i;
    thumb.appendChild(numLabel);

    els.pageGrid.appendChild(thumb);

    // Render async (batch)
    renderPageToCanvas(canvas, i, 150).catch(() => {});
  }

  updatePageHighlights();
}

/* ─── Highlight pages in grid ─── */
function updatePageHighlights() {
  const thumbs = $$('.page-thumb');
  thumbs.forEach(t => {
    t.className = 'page-thumb';
    const page = parseInt(t.dataset.page);

    if (state.keepCover && page === 1) {
      t.classList.add('is-cover');
    }

    state.cuts.forEach((cut, idx) => {
      if (cut.from && cut.to && page >= cut.from && page <= cut.to) {
        t.classList.add('in-range');
        t.classList.add(`cut-color-${idx % CUT_COLORS.length}`);
      }
    });
  });
}

/* ─── Cut management ─── */
function addCut() {
  const id = ++state.cutIdCounter;
  const cut = {
    id,
    from: null,
    to: null,
    name: `${state.pdfBaseName}_Recorte_${id}`,
  };
  state.cuts.push(cut);
  renderCutsList();
  validateCuts();
}

function removeCut(id) {
  state.cuts = state.cuts.filter(c => c.id !== id);
  renderCutsList();
  updatePageHighlights();
  validateCuts();
}

function updateCut(id, field, value) {
  const cut = state.cuts.find(c => c.id === id);
  if (cut) {
    cut[field] = value ? parseInt(value) : null;
    updatePageHighlights();
    validateCuts();
    // Update the page count indicator for this specific cut
    renderCutPageCount(cut);
  }
}

function isCutValid(cut) {
  return cut.from && cut.to && cut.from >= 1 && cut.to <= state.totalPages && cut.from <= cut.to;
}

function renderCutPageCount(cut) {
  const el = document.querySelector(`.cut-item[data-id="${cut.id}"] .cut-page-count`);
  if (!el) return;
  if (isCutValid(cut)) {
    const count = cut.to - cut.from + 1 + (state.keepCover ? 1 : 0);
    el.textContent = `${count} págs`;
    el.className = 'cut-page-count valid';
  } else {
    el.textContent = 'Inválido';
    el.className = 'cut-page-count invalid';
  }
}

function validateCuts() {
  let allValid = state.cuts.length > 0;

  state.cuts.forEach((cut) => {
    renderCutPageCount(cut);
    if (!isCutValid(cut)) allValid = false;
  });

  els.previewBtn.disabled = !allValid;

  // Update review buttons visibility
  document.querySelectorAll('.cut-review-btn').forEach(btn => {
    const cutId = parseInt(btn.dataset.id);
    const cut = state.cuts.find(c => c.id === cutId);
    btn.disabled = !cut || !isCutValid(cut);
  });
}

function renderCutsList() {
  if (state.cuts.length === 0) {
    els.cutsList.innerHTML = `
      <div class="empty-cuts">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="40" height="40">
          <circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>
          <line x1="20" y1="4" x2="8.12" y2="15.88"/>
          <line x1="14.47" y1="14.48" x2="20" y2="20"/>
          <line x1="8.12" y1="8.12" x2="12" y2="12"/>
        </svg>
        <p>Agrega al menos un rango de corte</p>
      </div>`;
    return;
  }

  els.cutsList.innerHTML = state.cuts.map((cut, idx) => `
    <div class="cut-item" data-id="${cut.id}">
      <div class="cut-item-top">
        <div class="cut-number" style="background: linear-gradient(135deg, ${CUT_COLORS[idx % CUT_COLORS.length]}, ${CUT_COLORS[idx % CUT_COLORS.length]}dd)">${idx + 1}</div>
        <div class="cut-inputs">
          <label>Desde</label>
          <input type="number" min="1" max="${state.totalPages}" value="${cut.from || ''}" placeholder="1"
                 data-id="${cut.id}" data-field="from" class="cut-from-input" />
          <span class="separator">—</span>
          <label>Hasta</label>
          <input type="number" min="1" max="${state.totalPages}" value="${cut.to || ''}" placeholder="${state.totalPages}"
                 data-id="${cut.id}" data-field="to" class="cut-to-input" />
        </div>
        <span class="cut-page-count">—</span>
        <button class="cut-remove" data-id="${cut.id}" title="Eliminar corte">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
      <div class="cut-item-bottom">
        <button class="btn btn-small btn-review cut-review-btn" data-id="${cut.id}" title="PDF Review — Vista tipo revista" disabled>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
          </svg>
          Review
        </button>
        <span class="cut-name-label">Nombre:</span>
        <input type="text" class="cut-name-input cut-name-field" value="${cut.name}" data-id="${cut.id}" placeholder="Nombre del recorte" />
      </div>
    </div>
  `).join('');

  // Attach event listeners
  els.cutsList.querySelectorAll('input[type="number"]').forEach(input => {
    input.addEventListener('input', (e) => {
      const id = parseInt(e.target.dataset.id);
      const field = e.target.dataset.field;
      updateCut(id, field, e.target.value);
    });
  });

  els.cutsList.querySelectorAll('.cut-name-field').forEach(input => {
    input.addEventListener('input', (e) => {
      const id = parseInt(e.target.dataset.id);
      const cut = state.cuts.find(c => c.id === id);
      if (cut) cut.name = e.target.value;
    });
  });

  els.cutsList.querySelectorAll('.cut-remove').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = parseInt(e.target.closest('.cut-remove').dataset.id);
      removeCut(id);
    });
  });

  // Attach review button listeners
  els.cutsList.querySelectorAll('.cut-review-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = parseInt(e.target.closest('.cut-review-btn').dataset.id);
      openReview(id);
    });
  });

  validateCuts();
}

/* ═══════════════════════════════════════════════════════════
   MAGAZINE-STYLE PDF REVIEW MODAL
   ═══════════════════════════════════════════════════════════ */

function openReview(cutId) {
  const cut = state.cuts.find(c => c.id === cutId);
  if (!cut || !isCutValid(cut)) return;

  // Build array of page numbers for this cut
  const pages = [];
  if (state.keepCover) pages.push(1);
  for (let p = cut.from; p <= cut.to; p++) {
    pages.push(p);
  }

  state.reviewPages = pages;
  state.reviewIndex = 0;

  // Set title
  els.reviewTitle.textContent = cut.name || 'PDF Review';
  els.reviewTotalPages.textContent = pages.length;

  // Build thumbnail strip
  buildReviewThumbnails(pages, cut);

  // Show modal
  els.reviewModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';

  // Render first page
  navigateReview(0);
}

function closeReview() {
  els.reviewModal.style.display = 'none';
  document.body.style.overflow = '';
}

async function buildReviewThumbnails(pages, cut) {
  els.reviewThumbnails.innerHTML = '';

  for (let i = 0; i < pages.length; i++) {
    const pageNum = pages[i];
    const thumb = document.createElement('div');
    thumb.className = 'review-thumb' + (i === 0 ? ' active' : '');
    if (state.keepCover && i === 0) thumb.classList.add('is-cover-review');
    thumb.dataset.index = i;

    const canvas = document.createElement('canvas');
    thumb.appendChild(canvas);

    const label = document.createElement('span');
    label.className = 'review-thumb-label';
    label.textContent = (state.keepCover && i === 0) ? 'Carátula' : `Pág ${pageNum}`;
    thumb.appendChild(label);

    thumb.addEventListener('click', () => navigateReview(i));
    els.reviewThumbnails.appendChild(thumb);

    // Render thumbnail async
    renderPageToCanvas(canvas, pageNum, 100).catch(() => {});
  }
}

async function navigateReview(index) {
  if (index < 0 || index >= state.reviewPages.length) return;

  state.reviewIndex = index;
  const pageNum = state.reviewPages[index];

  // Update indicators
  els.reviewCurrentPage.textContent = index + 1;

  // Update page label
  if (state.keepCover && index === 0) {
    els.reviewPageLabel.textContent = 'Carátula — Página 1';
    els.reviewPageLabel.className = 'review-page-label is-cover-label';
  } else {
    els.reviewPageLabel.textContent = `Página ${pageNum}`;
    els.reviewPageLabel.className = 'review-page-label';
  }

  // Update nav buttons
  els.reviewPrevBtn.disabled = index === 0;
  els.reviewNextBtn.disabled = index === state.reviewPages.length - 1;

  // Update active thumbnail
  els.reviewThumbnails.querySelectorAll('.review-thumb').forEach((t, i) => {
    t.classList.toggle('active', i === index);
  });

  // Scroll active thumbnail into view
  const activeThumb = els.reviewThumbnails.querySelector('.review-thumb.active');
  if (activeThumb) {
    activeThumb.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }

  // Render main page with animation
  const wrapper = els.reviewCanvas.parentElement;
  wrapper.classList.add('page-turning');

  // Render at high quality for the review
  await renderPageToCanvas(els.reviewCanvas, pageNum, 700);

  // Remove animation class
  requestAnimationFrame(() => {
    wrapper.classList.remove('page-turning');
  });
}

/* ─── Preview Generation ─── */
async function generatePreview() {
  showLoading('Generando vista previa...');

  try {
    els.previewCards.innerHTML = '';

    for (let i = 0; i < state.cuts.length; i++) {
      const cut = state.cuts[i];
      const card = document.createElement('div');
      card.className = 'preview-card';
      card.dataset.cutId = cut.id;

      const color = CUT_COLORS[i % CUT_COLORS.length];
      const pageCount = cut.to - cut.from + 1 + (state.keepCover ? 1 : 0);
      const rangeLabel = state.keepCover
        ? `Carátula + Págs ${cut.from}–${cut.to}`
        : `Págs ${cut.from}–${cut.to}`;

      card.innerHTML = `
        <div class="preview-card-header">
          <div class="preview-card-number" style="background: linear-gradient(135deg, ${color}, ${color}dd)">${i + 1}</div>
          <div class="preview-card-info">
            <input type="text" class="preview-card-name-input" value="${cut.name}" data-cut-id="${cut.id}" />
            <span class="preview-card-meta">${rangeLabel} · ${pageCount} páginas</span>
          </div>
          <button class="btn btn-small btn-review preview-review-btn" data-cut-id="${cut.id}" title="Abrir vista tipo revista">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
            </svg>
            Review
          </button>
          <button class="btn btn-small btn-primary preview-download-single-btn" data-cut-id="${cut.id}" title="Descargar este recorte">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            Descargar
          </button>
        </div>
        <div class="preview-card-pages" id="preview-pages-${cut.id}"></div>
      `;

      els.previewCards.appendChild(card);

      // Render page thumbnails
      const pagesContainer = card.querySelector(`#preview-pages-${cut.id}`);

      // Cover page first
      if (state.keepCover) {
        const coverThumb = document.createElement('div');
        coverThumb.className = 'preview-page-thumb is-cover-thumb';
        const coverCanvas = document.createElement('canvas');
        coverThumb.appendChild(coverCanvas);
        const coverLabel = document.createElement('span');
        coverLabel.className = 'page-label';
        coverLabel.textContent = 'Carátula';
        coverThumb.appendChild(coverLabel);
        pagesContainer.appendChild(coverThumb);
        await renderPageToCanvas(coverCanvas, 1, 200);
      }

      // Range pages
      for (let p = cut.from; p <= cut.to; p++) {
        const pageThumb = document.createElement('div');
        pageThumb.className = 'preview-page-thumb';
        const pageCanvas = document.createElement('canvas');
        pageThumb.appendChild(pageCanvas);
        const pageLabel = document.createElement('span');
        pageLabel.className = 'page-label';
        pageLabel.textContent = `Pág ${p}`;
        pageThumb.appendChild(pageLabel);
        pagesContainer.appendChild(pageThumb);
        await renderPageToCanvas(pageCanvas, p, 200);
      }
    }

    // Attach name change listeners
    els.previewCards.querySelectorAll('.preview-card-name-input').forEach(input => {
      input.addEventListener('input', (e) => {
        const cutId = parseInt(e.target.dataset.cutId);
        const cut = state.cuts.find(c => c.id === cutId);
        if (cut) cut.name = e.target.value;
      });
    });

    // Attach review buttons in preview cards
    els.previewCards.querySelectorAll('.preview-review-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const cutId = parseInt(e.target.closest('.preview-review-btn').dataset.cutId);
        openReview(cutId);
      });
    });

    // Attach individual download buttons in preview cards
    els.previewCards.querySelectorAll('.preview-download-single-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const cutId = parseInt(e.target.closest('.preview-download-single-btn').dataset.cutId);
        downloadSinglePdf(cutId);
      });
    });

    showStep(els.stepPreview);
    hideLoading();
    toast('Vista previa generada correctamente', 'success');
  } catch (err) {
    hideLoading();
    console.error(err);
    toast('Error al generar vista previa: ' + err.message, 'error');
  }
}

/* ─── Individual PDF Download ─── */
async function downloadSinglePdf(cutId) {
  const cut = state.cuts.find(c => c.id === cutId);
  if (!cut) return;

  showLoading(`Descargando ${cut.name || 'recorte'}...`);

  try {
    const srcDoc = await PDFDocument.load(state.pdfBytes);
    const newDoc = await PDFDocument.create();

    if (state.keepCover) {
      const [coverPage] = await newDoc.copyPages(srcDoc, [0]);
      newDoc.addPage(coverPage);
    }

    const pageIndices = [];
    for (let p = cut.from - 1; p <= cut.to - 1; p++) {
      pageIndices.push(p);
    }
    const copiedPages = await newDoc.copyPages(srcDoc, pageIndices);
    copiedPages.forEach(page => newDoc.addPage(page));

    const pdfBytes = await newDoc.save();
    const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
    const fileName = (cut.name || `Recorte_${cut.id}`).replace(/[^a-zA-Z0-9_\-\sáéíóúñÁÉÍÓÚÑ]/g, '') + '.pdf';
    
    saveAs(pdfBlob, fileName);
    
    hideLoading();
    toast(`${fileName} descargado exitosamente`, 'success');
  } catch (err) {
    hideLoading();
    console.error(err);
    toast('Error al descargar el PDF: ' + err.message, 'error');
  }
}

/* ─── ZIP Download ─── */
async function downloadZip() {
  showLoading('Creando archivos PDF...');

  try {
    const srcDoc = await PDFDocument.load(state.pdfBytes);
    const zip = new JSZip();

    for (let i = 0; i < state.cuts.length; i++) {
      const cut = state.cuts[i];
      els.loadingText.textContent = `Procesando recorte ${i + 1} de ${state.cuts.length}...`;

      const newDoc = await PDFDocument.create();

      // Copy cover if needed
      if (state.keepCover) {
        const [coverPage] = await newDoc.copyPages(srcDoc, [0]);
        newDoc.addPage(coverPage);
      }

      // Copy range pages (pdf-lib uses 0-based index)
      const pageIndices = [];
      for (let p = cut.from - 1; p <= cut.to - 1; p++) {
        pageIndices.push(p);
      }
      const copiedPages = await newDoc.copyPages(srcDoc, pageIndices);
      copiedPages.forEach(page => newDoc.addPage(page));

      const pdfBytes = await newDoc.save();
      const fileName = (cut.name || `Recorte_${i + 1}`).replace(/[^a-zA-Z0-9_\-\sáéíóúñÁÉÍÓÚÑ]/g, '') + '.pdf';
      zip.file(fileName, pdfBytes);
    }

    els.loadingText.textContent = 'Comprimiendo ZIP...';
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    saveAs(zipBlob, `${state.pdfBaseName}_recortes.zip`);

    hideLoading();
    toast(`${state.cuts.length} recortes descargados exitosamente`, 'success');
  } catch (err) {
    hideLoading();
    console.error(err);
    toast('Error al crear el ZIP: ' + err.message, 'error');
  }
}

/* ─── Event Binding ─── */
function init() {
  // File upload
  els.uploadZone.addEventListener('click', () => els.fileInput.click());
  els.uploadBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    els.fileInput.click();
  });

  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files[0]) handleFile(e.target.files[0]);
  });

  // Drag & drop
  els.uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.uploadZone.classList.add('drag-over');
  });

  els.uploadZone.addEventListener('dragleave', () => {
    els.uploadZone.classList.remove('drag-over');
  });

  els.uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.uploadZone.classList.remove('drag-over');
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });

  // Cover toggle
  els.keepCover.addEventListener('change', (e) => {
    state.keepCover = e.target.checked;
    els.coverPreview.style.display = e.target.checked ? 'flex' : 'none';
    updatePageHighlights();
    validateCuts();
  });

  // Add cut
  els.addCutBtn.addEventListener('click', addCut);

  // Preview button
  els.previewBtn.addEventListener('click', generatePreview);

  // Back buttons
  els.backBtn.addEventListener('click', () => {
    state.pdfFile = null;
    state.pdfBytes = null;
    state.pdfDoc = null;
    state.totalPages = 0;
    state.cuts = [];
    state.cutIdCounter = 0;
    state.pdfBaseName = '';
    els.headerFileInfo.style.display = 'none';
    els.fileInput.value = '';
    showStep(els.stepUpload);
  });

  els.backToConfigBtn.addEventListener('click', () => {
    showStep(els.stepConfigure);
  });

  // Download
  els.downloadZipBtn.addEventListener('click', downloadZip);

  // ─── Review Modal Events ───
  els.reviewCloseBtn.addEventListener('click', closeReview);
  els.reviewBackdrop.addEventListener('click', closeReview);

  els.reviewPrevBtn.addEventListener('click', () => {
    navigateReview(state.reviewIndex - 1);
  });

  els.reviewNextBtn.addEventListener('click', () => {
    navigateReview(state.reviewIndex + 1);
  });

  // Keyboard navigation for review modal
  document.addEventListener('keydown', (e) => {
    if (els.reviewModal.style.display === 'none') return;

    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      navigateReview(state.reviewIndex - 1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      navigateReview(state.reviewIndex + 1);
    } else if (e.key === 'Escape') {
      closeReview();
    }
  });
}

// Boot
init();
