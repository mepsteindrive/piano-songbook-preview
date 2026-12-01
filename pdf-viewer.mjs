import { AnnotationMode, GlobalWorkerOptions, getDocument } from './vendor/pdfjs/pdf.min.mjs';

const assets = new URL('./vendor/pdfjs/', import.meta.url);
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', assets).href;

function loadPdf(bytes) {
  return getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: new URL('cmaps/', assets).href,
    standardFontDataUrl: new URL('standard_fonts/', assets).href,
    wasmUrl: new URL('wasm/', assets).href,
    iccUrl: new URL('iccs/', assets).href,
  });
}

export async function validatePdf(bytes) {
  // The PDF.js worker takes ownership of its input buffer.
  const task = loadPdf(bytes.slice(0));
  try {
    const pdf = await task.promise;
    await pdf.getPage(1);
  } finally {
    await task.destroy();
  }
}

export function displayPdf(viewport, pages, bytes, { onReady, onError }) {
  let closed = false;
  let loadingTask;
  let pdf;
  let zoom = 1;
  let pageWidth = 0;
  const nearby = new Set();
  const jobs = new Map();

  function discard(slot) {
    const job = jobs.get(slot);
    if (!job) return;
    jobs.delete(slot);
    job.render?.cancel();
    slot.replaceChildren();
    if (job.canvas && !job.render) job.canvas.width = 0;
  }

  async function draw(slot) {
    if (closed || jobs.has(slot) || !pageWidth) return;
    const job = {};
    jobs.set(slot, job);
    try {
      const page = await pdf.getPage(Number(slot.dataset.page));
      if (jobs.get(slot) !== job) return;
      const original = page.getViewport({ scale: 1 });
      slot.style.aspectRatio = original.width + ' / ' + original.height;

      const scale = pageWidth / original.width;
      const view = page.getViewport({ scale });
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2,
        Math.sqrt(4000000 / (view.width * view.height)),
        4096 / Math.max(view.width, view.height));
      const canvas = document.createElement('canvas');
      job.canvas = canvas;
      canvas.width = Math.max(1, Math.floor(view.width * pixelRatio));
      canvas.height = Math.max(1, Math.floor(view.height * pixelRatio));
      job.render = page.render({
        canvas,
        viewport: view,
        transform: [canvas.width / view.width, 0, 0, canvas.height / view.height, 0, 0],
        annotationMode: AnnotationMode.DISABLE,
      });
      await job.render.promise;
      if (jobs.get(slot) === job) slot.replaceChildren(canvas);
    } catch (error) {
      if (jobs.get(slot) === job) {
        slot.textContent = 'このページを表示できませんでした。';
        console.warn('PDF page render failed:', error);
      }
    } finally {
      job.render = null;
      if (jobs.get(slot) !== job && job.canvas) job.canvas.width = 0;
    }
  }

  function layout() {
    const width = Math.round(viewport.clientWidth * zoom);
    if (!width || width === pageWidth) return;
    const offset = pageWidth ? viewport.scrollTop * width / pageWidth : 0;
    pageWidth = width;
    pages.style.setProperty('--pdf-page-width', width + 'px');
    for (const slot of nearby) {
      discard(slot);
      draw(slot);
    }
    viewport.scrollTop = offset;
    if (zoom === 1) viewport.scrollLeft = 0;
  }

  const intersections = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        nearby.add(entry.target);
        draw(entry.target);
      } else {
        nearby.delete(entry.target);
        discard(entry.target);
      }
    }
  }, { root: viewport, rootMargin: '50% 0px' });
  const sizes = new ResizeObserver(layout);
  sizes.observe(viewport);

  async function open() {
    try {
      loadingTask = loadPdf(bytes);
      pdf = await loadingTask.promise;
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (closed) return;

      const slots = document.createDocumentFragment();
      for (let number = 1; number <= pdf.numPages; number++) {
        const slot = document.createElement('div');
        slot.className = 'pdf-page';
        slot.dataset.page = number;
        slot.setAttribute('role', 'img');
        slot.setAttribute('aria-label', number + 'ページ');
        slot.style.aspectRatio = first.width + ' / ' + first.height;
        slots.appendChild(slot);
        intersections.observe(slot);
      }
      pages.replaceChildren(slots);
      layout();
      onReady();
    } catch (error) {
      if (!closed) onError(error);
    }
  }
  open();

  return {
    setZoom(value) {
      zoom = value;
      layout();
    },
    close() {
      closed = true;
      sizes.disconnect();
      intersections.disconnect();
      for (const slot of jobs.keys()) discard(slot);
      pages.replaceChildren();
      if (loadingTask) loadingTask.destroy().catch(error => console.warn('PDF cleanup failed:', error));
    },
  };
}
