// Canvas-only gestures. The rest of the page retains the browser's native pinch zoom.
const canvas = document.querySelector('#game-canvas canvas');
const board = canvas?.parentElement;
const game = document.querySelector('#game');
const root = document.documentElement;
if (canvas && board && game) {
  const touches = new Map();
  let zoom = 1, x = 0, y = 0, gesture = null, gestureUntilLift = false;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const controls = document.createElement('div');
  controls.className = 'canvas-zoom-controls';
  controls.setAttribute('aria-label', 'Canvas zoom. Use two fingers to zoom or pan.');
  controls.innerHTML = '<button type="button" data-zoom="out" aria-label="Zoom out canvas">−</button><button type="button" data-zoom="reset" aria-label="Reset canvas zoom">100%</button><button type="button" data-zoom="in" aria-label="Zoom in canvas">+</button>';
  board.append(controls);
  const apply = () => {
    const w = board.clientWidth, h = board.clientHeight;
    x = clamp(x, w * (1 - zoom), 0);
    y = clamp(y, h * (1 - zoom), 0);
    canvas.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    board.dataset.zoom = String(zoom);
    controls.querySelector('[data-zoom="reset"]').textContent = `${Math.round(zoom * 100)}%`;
    controls.querySelector('[data-zoom="out"]').disabled = zoom <= 1;
    controls.querySelector('[data-zoom="in"]').disabled = zoom >= 4;
  };
  const reset = () => { zoom = 1; x = y = 0; apply(); };
  const pair = () => {
    const [a, b] = [...touches.values()];
    const r = board.getBoundingClientRect();
    return {distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top};
  };
  const beginGesture = () => {
    const p = pair();
    gesture = {...p, zoom, anchorX: (p.cx - x) / zoom, anchorY: (p.cy - y) / zoom};
    if (!gestureUntilLift) {
      gestureUntilLift = true;
      // The drawing owner removes the provisional first-finger stroke, if any.
      canvas.dispatchEvent(new CustomEvent('canvasgesturestart', {bubbles: true}));
    }
  };
  board.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch' || e.target !== canvas) return;
    touches.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (touches.size >= 2) {
      beginGesture();
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault(); e.stopImmediatePropagation();
    } else if (gestureUntilLift) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, {capture: true, passive: false});
  board.addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
    touches.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (!gestureUntilLift) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (touches.size < 2 || !gesture) return;
    const p = pair();
    zoom = clamp(gesture.zoom * p.distance / gesture.distance, 1, 4);
    x = p.cx - gesture.anchorX * zoom;
    y = p.cy - gesture.anchorY * zoom;
    apply();
  }, {capture: true, passive: false});
  const endTouch = e => {
    if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
    touches.delete(e.pointerId);
    if (gestureUntilLift) { e.preventDefault(); e.stopImmediatePropagation(); }
    if (touches.size >= 2) beginGesture();
    else gesture = null;
    if (!touches.size) gestureUntilLift = false;
  };
  board.addEventListener('pointerup', endTouch, {capture: true, passive: false});
  board.addEventListener('pointercancel', endTouch, {capture: true, passive: false});
  canvas.addEventListener('canvaszoomreset', reset);
  controls.addEventListener('click', e => {
    const button = e.target.closest('[data-zoom]');
    if (!button) return;
    if (button.dataset.zoom === 'reset') return reset();
    const oldZoom = zoom;
    zoom = clamp(zoom * (button.dataset.zoom === 'in' ? 1.25 : .8), 1, 4);
    x = board.clientWidth / 2 - (board.clientWidth / 2 - x) / oldZoom * zoom;
    y = board.clientHeight / 2 - (board.clientHeight / 2 - y) / oldZoom * zoom;
    apply();
  });
  new ResizeObserver(apply).observe(board);
  apply();

  // VisualViewport reflects the keyboard's occluded area on iOS and Android.
  // Never infer keyboard opening from orientation alone, or shrink page zoom.
  const viewport = window.visualViewport;
  let baselineHeight = window.innerHeight;
  let frame = 0;
  const input=document.querySelector('#game-chat input');
  const history=document.querySelector('#game-chat .chat-content');
  let followLatest=true;
  history.addEventListener('scroll',()=>{
    followLatest=history.scrollHeight-history.scrollTop-history.clientHeight<24;
  },{passive:true});
  new ResizeObserver(()=>{
    if(followLatest)history.scrollTop=history.scrollHeight;
  }).observe(history);
  function updateViewport() {
    frame = 0;
    const active = document.body.classList.contains('in-game');
    const mobile = window.innerWidth <= 700 || matchMedia('(pointer: coarse)').matches;
    const height = viewport?.height || window.innerHeight;
    const scale = viewport?.scale || 1;
    if(document.activeElement!==input&&scale<=1.02)baselineHeight=height;
    const keyboardOpen = active && mobile && document.activeElement===input && scale <= 1.02 && Math.max(baselineHeight,window.innerHeight)-height>80;
    root.classList.toggle('mobile-keyboard-open', keyboardOpen);
    if (keyboardOpen) {
      const wide=window.innerWidth>height*1.3;
      root.classList.toggle('keyboard-wide',wide);
      const boardHeight=wide?height:Math.max(0,height-50)*.6;
      root.style.setProperty('--typing-board-width',boardHeight*4/3+'px');
      root.style.setProperty('--visible-game-height', `${height}px`);
      root.style.setProperty('--visible-game-top', `${viewport?.offsetTop || 0}px`);

    }
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(updateViewport); };
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange',schedule);
  document.addEventListener('focusin', schedule);
  document.addEventListener('focusout', schedule);
  new MutationObserver(schedule).observe(document.body, {attributes: true, attributeFilter: ['class']});
  new MutationObserver(schedule).observe(document.querySelector('#game-wrapper'), {attributes: true, attributeFilter: ['class']});
  schedule();
}
