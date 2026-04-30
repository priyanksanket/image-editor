'use strict';

// ─── STATE ───────────────────────────────────────────────────────────────────
const state = {
  originalImage: null,      // ImageBitmap of the untouched original
  rotation: 0,              // degrees (multiples of 90)
  flipH: false,
  flipV: false,
  activeTool: 'crop',       // 'crop' | 'draw' | 'text'
  activeFilter: 'none',

  // Adjustments
  brightness: 0,
  contrast: 0,
  saturation: 0,
  sharpness: 0,
  blur: 0,
  sepia: 0,
  grayscale: 0,
  hue: 0,
  opacity: 100,

  // Draw
  isDrawing: false,
  drawPaths: [],            // [{color, size, points:[{x,y}]}]
  currentPath: null,

  // Crop
  cropRect: null,           // {x,y,w,h} in canvas coords
  cropDragging: false,
  cropResizing: null,       // handle name
  cropStart: null,

  // Text annotations (drawn into image on export)
  textItems: [],
};

// ─── ELEMENTS ────────────────────────────────────────────────────────────────
const canvas    = document.getElementById('main-canvas');
const ctx       = canvas.getContext('2d');
const shell     = document.getElementById('canvas-shell');
const dropHint  = document.getElementById('drop-hint');
const fileInput = document.getElementById('file-input');
const canvasInfo = document.getElementById('canvas-info');

const cropOverlay = document.getElementById('crop-overlay');
const cropBox     = document.getElementById('crop-box');

// ─── INIT ─────────────────────────────────────────────────────────────────────
document.getElementById('btn-open').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', e => loadFile(e.target.files[0]));

document.getElementById('btn-save').addEventListener('click', exportImage);
document.getElementById('btn-reset').addEventListener('click', resetAll);

// Drag-and-drop
document.body.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag-over'); });
document.body.addEventListener('dragleave', () => document.body.classList.remove('drag-over'));
document.body.addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('drag-over');
  if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
});

// Tool buttons
document.getElementById('tool-crop').addEventListener('click', () => setTool('crop'));
document.getElementById('tool-draw').addEventListener('click', () => setTool('draw'));
document.getElementById('tool-text').addEventListener('click', () => setTool('text'));
document.getElementById('tool-flip-h').addEventListener('click', doFlipH);
document.getElementById('tool-flip-v').addEventListener('click', doFlipV);
document.getElementById('tool-rotate-l').addEventListener('click', () => doRotate(-90));
document.getElementById('tool-rotate-r').addEventListener('click', () => doRotate(90));

// Adjustment sliders
const sliderIds = ['brightness','contrast','saturation','sharpness','blur','sepia','grayscale','hue','opacity'];
sliderIds.forEach(id => {
  const el = document.getElementById(id);
  el.addEventListener('input', () => {
    state[id] = Number(el.value);
    updateAdjVal(id, el.value);
    redraw();
  });
});

function updateAdjVal(id, val) {
  const el = document.getElementById('val-' + id);
  if (!el) return;
  const suffixes = { sepia: '%', grayscale: '%', hue: '°', opacity: '%' };
  el.textContent = (suffixes[id] ? val + suffixes[id] : val);
}

// Filter presets
document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeFilter = btn.dataset.filter;
    applyFilterPreset(state.activeFilter);
    redraw();
  });
});

// Draw options
document.getElementById('draw-size').addEventListener('input', function() {
  document.getElementById('draw-size-val').textContent = this.value + 'px';
});

// Text options
document.getElementById('text-size').addEventListener('input', function() {
  document.getElementById('text-size-val').textContent = this.value + 'px';
});

// Crop apply/cancel
document.getElementById('btn-apply-crop').addEventListener('click', applyCrop);
document.getElementById('btn-cancel-crop').addEventListener('click', cancelCrop);
document.getElementById('crop-aspect').addEventListener('change', resetCropBox);

// ─── FILE LOADING ────────────────────────────────────────────────────────────
async function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const bmp = await createImageBitmap(file);
  state.originalImage = bmp;
  state.rotation = 0;
  state.flipH = false;
  state.flipV = false;
  state.drawPaths = [];
  state.textItems = [];
  state.cropRect = null;

  document.getElementById('filename-display').textContent =
    file.name + '  ·  ' + bmp.width + '×' + bmp.height;

  dropHint.style.display = 'none';
  sizeCanvas();
  redraw();
  showInfo(bmp.width + ' × ' + bmp.height + ' px');
}

function sizeCanvas() {
  const img = state.originalImage;
  if (!img) return;
  const isRotated = (state.rotation % 180 !== 0);
  const srcW = isRotated ? img.height : img.width;
  const srcH = isRotated ? img.width  : img.height;

  const maxW = shell.clientWidth  - 40;
  const maxH = shell.clientHeight - 40;
  const scale = Math.min(1, maxW / srcW, maxH / srcH);

  canvas.width  = Math.round(srcW * scale);
  canvas.height = Math.round(srcH * scale);
}

// ─── REDRAW ──────────────────────────────────────────────────────────────────
function redraw() {
  const img = state.originalImage;
  if (!img) return;

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Apply CSS filter
  ctx.filter = buildFilter();

  // Translate to center for rotation/flip
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((state.rotation * Math.PI) / 180);
  ctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);

  const isRotated = (state.rotation % 180 !== 0);
  const dw = isRotated ? canvas.height : canvas.width;
  const dh = isRotated ? canvas.width  : canvas.height;
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);

  ctx.restore();

  // Draw paths on top (no filter)
  ctx.filter = 'none';
  drawAllPaths();
  drawTextItems();
}

function buildFilter() {
  const s = state;
  let f = '';
  f += `brightness(${1 + s.brightness / 100}) `;
  f += `contrast(${1 + s.contrast / 100}) `;
  f += `saturate(${1 + s.saturation / 100}) `;
  f += `blur(${s.blur}px) `;
  f += `sepia(${s.sepia / 100}) `;
  f += `grayscale(${s.grayscale / 100}) `;
  f += `hue-rotate(${s.hue}deg) `;
  f += `opacity(${s.opacity / 100}) `;
  return f.trim();
}

// ─── FILTER PRESETS ───────────────────────────────────────────────────────────
const PRESETS = {
  none:  { brightness:0,  contrast:0,   saturation:0,   sepia:0,  grayscale:0, blur:0 },
  vivid: { brightness:10, contrast:20,  saturation:50,  sepia:0,  grayscale:0, blur:0 },
  cool:  { brightness:0,  contrast:10,  saturation:-20, sepia:0,  grayscale:0, blur:0 },
  warm:  { brightness:5,  contrast:5,   saturation:20,  sepia:30, grayscale:0, blur:0 },
  fade:  { brightness:15, contrast:-20, saturation:-30, sepia:0,  grayscale:20, blur:0 },
  noir:  { brightness:0,  contrast:30,  saturation:0,   sepia:0,  grayscale:100, blur:0 },
};

function applyFilterPreset(name) {
  const p = PRESETS[name] || PRESETS.none;
  Object.keys(p).forEach(key => {
    state[key] = p[key];
    const el = document.getElementById(key);
    if (el) el.value = p[key];
    updateAdjVal(key, p[key]);
  });
}

// ─── TOOLS ───────────────────────────────────────────────────────────────────
function setTool(name) {
  state.activeTool = name;

  document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
  const btnMap = { crop: 'tool-crop', draw: 'tool-draw', text: 'tool-text' };
  if (btnMap[name]) document.getElementById(btnMap[name]).classList.add('active');

  // Show/hide sub-options
  document.getElementById('draw-options').style.display = name === 'draw' ? 'flex' : 'none';
  document.getElementById('text-options').style.display = name === 'text' ? 'flex' : 'none';
  document.getElementById('crop-options').style.display = name === 'crop' ? 'flex' : 'none';

  // Cursor
  canvas.className = '';
  if (name === 'draw') canvas.className = 'cursor-draw';
  if (name === 'text') canvas.className = 'cursor-text';

  // Hide crop box if switching away
  if (name !== 'crop') {
    cropOverlay.style.display = 'none';
    state.cropRect = null;
    document.getElementById('btn-apply-crop').disabled = true;
    document.getElementById('btn-cancel-crop').disabled = true;
  } else if (state.originalImage) {
    initCropBox();
  }
}

// ─── FLIP / ROTATE ────────────────────────────────────────────────────────────
function doFlipH() {
  if (!state.originalImage) return;
  state.flipH = !state.flipH;
  redraw();
  flashTool('tool-flip-h');
}
function doFlipV() {
  if (!state.originalImage) return;
  state.flipV = !state.flipV;
  redraw();
  flashTool('tool-flip-v');
}
function doRotate(deg) {
  if (!state.originalImage) return;
  state.rotation = (state.rotation + deg + 360) % 360;
  sizeCanvas();
  if (state.cropRect) cancelCrop();
  redraw();
  flashTool(deg < 0 ? 'tool-rotate-l' : 'tool-rotate-r');
}

function flashTool(id) {
  const el = document.getElementById(id);
  el.classList.add('active');
  setTimeout(() => el.classList.remove('active'), 300);
}

// ─── DRAW TOOL ────────────────────────────────────────────────────────────────
canvas.addEventListener('mousedown', onMouseDown);
canvas.addEventListener('mousemove', onMouseMove);
canvas.addEventListener('mouseup',   onMouseUp);
canvas.addEventListener('mouseleave', onMouseUp);

function canvasCoords(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function onMouseDown(e) {
  if (!state.originalImage) return;
  const pos = canvasCoords(e);

  if (state.activeTool === 'draw') {
    state.isDrawing = true;
    state.currentPath = {
      color: document.getElementById('draw-color').value,
      size:  Number(document.getElementById('draw-size').value),
      points: [pos]
    };
  }
  if (state.activeTool === 'text') {
    placeText(pos);
  }
  if (state.activeTool === 'crop') {
    startCropDrag(e, pos);
  }
}

function onMouseMove(e) {
  if (!state.originalImage) return;
  const pos = canvasCoords(e);

  if (state.activeTool === 'draw' && state.isDrawing) {
    state.currentPath.points.push(pos);
    redraw();
    // Draw the live in-progress path on top
    drawPath(state.currentPath);
  }
  if (state.activeTool === 'crop') {
    doCropDrag(e, pos);
  }
}

function onMouseUp(e) {
  if (state.activeTool === 'draw' && state.isDrawing) {
    state.isDrawing = false;
    if (state.currentPath && state.currentPath.points.length > 1) {
      state.drawPaths.push(state.currentPath);
    }
    state.currentPath = null;
    redraw();
  }
  if (state.activeTool === 'crop') {
    endCropDrag();
  }
}

function drawAllPaths() {
  state.drawPaths.forEach(p => drawPath(p));
}

function drawPath(p) {
  if (!p || p.points.length < 2) return;
  ctx.save();
  ctx.strokeStyle = p.color;
  ctx.lineWidth   = p.size;
  ctx.lineCap     = 'round';
  ctx.lineJoin    = 'round';
  ctx.beginPath();
  ctx.moveTo(p.points[0].x, p.points[0].y);
  for (let i = 1; i < p.points.length; i++) {
    ctx.lineTo(p.points[i].x, p.points[i].y);
  }
  ctx.stroke();
  ctx.restore();
}

// ─── TEXT TOOL ───────────────────────────────────────────────────────────────
function placeText(pos) {
  const text = document.getElementById('text-input').value.trim();
  if (!text) { showInfo('Enter text in the box first'); return; }
  const color = document.getElementById('text-color').value;
  const size  = Number(document.getElementById('text-size').value);
  state.textItems.push({ text, color, size, x: pos.x, y: pos.y });
  redraw();
}

function drawTextItems() {
  state.textItems.forEach(item => {
    ctx.save();
    ctx.fillStyle = item.color;
    ctx.font = `${item.size}px Syne, sans-serif`;
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur  = 4;
    ctx.fillText(item.text, item.x, item.y);
    ctx.restore();
  });
}

// ─── CROP TOOL ───────────────────────────────────────────────────────────────
function initCropBox() {
  if (!state.originalImage) return;
  const pad = 30;
  const cr = canvas.getBoundingClientRect();
  const shellR = shell.getBoundingClientRect();

  const left = cr.left - shellR.left + pad;
  const top  = cr.top  - shellR.top  + pad;
  const w = canvas.width  - pad * 2;
  const h = canvas.height - pad * 2;

  cropBox.style.left   = left + 'px';
  cropBox.style.top    = top  + 'px';
  cropBox.style.width  = w + 'px';
  cropBox.style.height = h + 'px';

  cropOverlay.style.display = 'block';
  state.cropRect = { x: left, y: top, w, h };

  document.getElementById('btn-apply-crop').disabled = false;
  document.getElementById('btn-cancel-crop').disabled = false;
}

function resetCropBox() {
  if (state.activeTool === 'crop' && state.originalImage) initCropBox();
}

let _cropDragType = null; // 'move' | 'tl'|'tr'|'bl'|'br'
let _cropStart = {};

function startCropDrag(e, pos) {
  const target = e.target;
  if (target.classList.contains('crop-handle')) {
    const which = [...target.classList].find(c => ['tl','tr','bl','br'].includes(c));
    _cropDragType = which;
  } else if (target === cropBox) {
    _cropDragType = 'move';
  } else {
    return; // click on canvas outside box = new box start
  }
  _cropStart = { mx: e.clientX, my: e.clientY, ...parseBox() };
}

function doCropDrag(e, pos) {
  if (!_cropDragType) return;
  const dx = e.clientX - _cropStart.mx;
  const dy = e.clientY - _cropStart.my;
  let { x, y, w, h } = _cropStart;

  const shellR  = shell.getBoundingClientRect();
  const canvasR = canvas.getBoundingClientRect();
  const minX = canvasR.left - shellR.left;
  const minY = canvasR.top  - shellR.top;
  const maxX = minX + canvas.width;
  const maxY = minY + canvas.height;

  if (_cropDragType === 'move') {
    x = clamp(x + dx, minX, maxX - w);
    y = clamp(y + dy, minY, maxY - h);
  } else {
    if (_cropDragType.includes('r')) { w = clamp(w + dx, 20, maxX - x); }
    if (_cropDragType.includes('l')) { const nx = clamp(x + dx, minX, x + w - 20); w += x - nx; x = nx; }
    if (_cropDragType.includes('b')) { h = clamp(h + dy, 20, maxY - y); }
    if (_cropDragType.includes('t')) { const ny = clamp(y + dy, minY, y + h - 20); h += y - ny; y = ny; }
  }

  // Apply aspect ratio lock
  const aspect = document.getElementById('crop-aspect').value;
  if (aspect !== 'free') {
    const [aw, ah] = aspect.split(':').map(Number);
    h = w * (ah / aw);
    if (y + h > maxY) { h = maxY - y; w = h * (aw / ah); }
  }

  cropBox.style.left   = x + 'px';
  cropBox.style.top    = y + 'px';
  cropBox.style.width  = w + 'px';
  cropBox.style.height = h + 'px';
  state.cropRect = { x, y, w, h };
}

function endCropDrag() { _cropDragType = null; }

function parseBox() {
  return {
    x: parseInt(cropBox.style.left),
    y: parseInt(cropBox.style.top),
    w: parseInt(cropBox.style.width),
    h: parseInt(cropBox.style.height),
  };
}

function applyCrop() {
  if (!state.cropRect || !state.originalImage) return;
  const shellR  = shell.getBoundingClientRect();
  const canvasR = canvas.getBoundingClientRect();

  // Convert overlay coords → canvas pixel coords
  const scaleX = canvas.width  / canvasR.width;
  const scaleY = canvas.height / canvasR.height;
  const offsetX = canvasR.left - shellR.left;
  const offsetY = canvasR.top  - shellR.top;

  const cx = (state.cropRect.x - offsetX) * scaleX;
  const cy = (state.cropRect.y - offsetY) * scaleY;
  const cw = state.cropRect.w * scaleX;
  const ch = state.cropRect.h * scaleY;

  // Grab the cropped pixels (with filter baked in)
  const tmp = document.createElement('canvas');
  tmp.width  = Math.round(cw);
  tmp.height = Math.round(ch);
  const tc = tmp.getContext('2d');
  tc.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);

  createImageBitmap(tmp).then(bmp => {
    state.originalImage = bmp;
    state.drawPaths  = [];
    state.textItems  = [];
    state.rotation   = 0;
    state.flipH      = false;
    state.flipV      = false;
    // Reset adjustments
    resetAdjustments();
    sizeCanvas();
    cancelCrop();
    redraw();
    showInfo('Cropped to ' + bmp.width + ' × ' + bmp.height + ' px');
  });
}

function cancelCrop() {
  cropOverlay.style.display = 'none';
  state.cropRect = null;
  document.getElementById('btn-apply-crop').disabled = true;
  document.getElementById('btn-cancel-crop').disabled = true;
}

// ─── EXPORT ──────────────────────────────────────────────────────────────────
function exportImage() {
  if (!state.originalImage) return;
  const format  = document.getElementById('export-format').value;
  const quality = parseFloat(document.getElementById('export-quality').value);
  const mime    = format === 'png' ? 'image/png' : (format === 'webp' ? 'image/webp' : 'image/jpeg');
  const ext     = format;

  // Render full-res offscreen
  const offscreen = document.createElement('canvas');
  const isRotated = (state.rotation % 180 !== 0);
  const img = state.originalImage;
  offscreen.width  = isRotated ? img.height : img.width;
  offscreen.height = isRotated ? img.width  : img.height;
  const oc = offscreen.getContext('2d');

  oc.save();
  oc.filter = buildFilter();
  oc.translate(offscreen.width / 2, offscreen.height / 2);
  oc.rotate((state.rotation * Math.PI) / 180);
  oc.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
  const dw = isRotated ? offscreen.height : offscreen.width;
  const dh = isRotated ? offscreen.width  : offscreen.height;
  oc.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  oc.restore();
  oc.filter = 'none';

  // Scale draw paths to full res
  const sx = offscreen.width  / canvas.width;
  const sy = offscreen.height / canvas.height;

  state.drawPaths.forEach(p => {
    const scaled = { ...p, points: p.points.map(pt => ({ x: pt.x * sx, y: pt.y * sy })) };
    oc.save();
    oc.strokeStyle = scaled.color;
    oc.lineWidth   = scaled.size * sx;
    oc.lineCap     = 'round';
    oc.lineJoin    = 'round';
    oc.beginPath();
    oc.moveTo(scaled.points[0].x, scaled.points[0].y);
    for (let i = 1; i < scaled.points.length; i++) oc.lineTo(scaled.points[i].x, scaled.points[i].y);
    oc.stroke();
    oc.restore();
  });

  state.textItems.forEach(item => {
    oc.save();
    oc.fillStyle = item.color;
    oc.font = `${item.size * sx}px Syne, sans-serif`;
    oc.shadowColor = 'rgba(0,0,0,0.5)';
    oc.shadowBlur  = 4 * sx;
    oc.fillText(item.text, item.x * sx, item.y * sy);
    oc.restore();
  });

  offscreen.toBlob(blob => {
    const url = URL.createObjectURL(blob);
    const a   = document.createElement('a');
    a.href     = url;
    a.download = `darkroom-export.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showInfo('Exported as ' + format.toUpperCase());
  }, mime, quality);
}

// ─── RESET ───────────────────────────────────────────────────────────────────
function resetAll() {
  if (!state.originalImage) return;
  state.rotation = 0;
  state.flipH    = false;
  state.flipV    = false;
  state.drawPaths = [];
  state.textItems = [];
  state.activeFilter = 'none';
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  document.querySelector('[data-filter="none"]').classList.add('active');
  cancelCrop();
  resetAdjustments();
  sizeCanvas();
  redraw();
  showInfo('Reset');
}

function resetAdjustments() {
  const defaults = { brightness:0, contrast:0, saturation:0, sharpness:0, blur:0, sepia:0, grayscale:0, hue:0, opacity:100 };
  Object.entries(defaults).forEach(([k, v]) => {
    state[k] = v;
    const el = document.getElementById(k);
    if (el) el.value = v;
    updateAdjVal(k, v);
  });
}

// ─── UTILS ───────────────────────────────────────────────────────────────────
function clamp(val, min, max) { return Math.max(min, Math.min(max, val)); }

let _infoTimer;
function showInfo(msg) {
  canvasInfo.textContent = msg;
  canvasInfo.classList.add('visible');
  clearTimeout(_infoTimer);
  _infoTimer = setTimeout(() => canvasInfo.classList.remove('visible'), 2500);
}

// Resize canvas on window resize
window.addEventListener('resize', () => {
  if (state.originalImage) { sizeCanvas(); redraw(); }
  if (state.activeTool === 'crop' && state.originalImage) initCropBox();
});

// ─── INIT TOOL STATE ─────────────────────────────────────────────────────────
setTool('crop');