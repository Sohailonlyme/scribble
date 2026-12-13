const game=document.querySelector('#game');
const canvas=document.querySelector('#game-canvas canvas');
const root=document.documentElement;
if(game&&canvas){
  // Let the browser own multi-touch; suppress only the game's stroke handlers.
  const fingers=new Set();
  let pinching=false;
  document.addEventListener('pointerdown',event=>{
    if(event.pointerType!=='touch')return;
    fingers.add(event.pointerId);
    if(fingers.size===2){
      pinching=true;
      canvas.dispatchEvent(new Event('canvasgesturestart'));
    }
    if(pinching&&event.target===canvas)event.stopImmediatePropagation();
  },true);
  document.addEventListener('pointermove',event=>{
    if(pinching&&event.pointerType==='touch'&&event.target===canvas)event.stopImmediatePropagation();
  },true);
  function lift(event){
    if(!fingers.delete(event.pointerId))return;
    if(pinching&&event.target===canvas)event.stopImmediatePropagation();
    if(!fingers.size)pinching=false;
  }
  document.addEventListener('pointerup',lift,true);
  document.addEventListener('pointercancel',lift,true);
  window.addEventListener('blur',()=>{fingers.clear();pinching=false;canvas.dispatchEvent(new Event('canvasgesturestart'))});
  const board=canvas.parentElement;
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
  const wrapper=document.querySelector('#game-wrapper');
  let savedWidth=0;
  function rememberLayout(){
    if(!game.clientWidth)return;
    const grid=getComputedStyle(wrapper);
    for(const key of ['grid-template-columns','grid-template-rows','grid-template-areas','row-gap','column-gap','font-size']){
      wrapper.style.setProperty('--saved-'+key,grid.getPropertyValue(key));
    }
    const stacked=grid.gridTemplateAreas.includes('input');
    wrapper.style.setProperty('--composer-row',stacked?'input':'-1');
    if(stacked){
      // Keep the board and toolbar fixed, let chat absorb the keyboard resize.
      const rows=grid.gridTemplateRows.split(' ');
      rows.splice(-2,2,'minmax(64px,1fr)','44px');
      wrapper.style.setProperty('--saved-grid-template-rows',rows.join(' '));
    }
    for(const [name,el] of [['bar',document.querySelector('#game-bar')],['canvas',board],['tools',document.querySelector('#game-toolbar')]]){
      const box=el.getBoundingClientRect();
      wrapper.style.setProperty('--saved-'+name+'-height',box.height+'px');
      wrapper.style.setProperty('--saved-'+name+'-width',box.width+'px');
    }
    wrapper.style.setProperty('--saved-logo-display',getComputedStyle(document.querySelector('#game-logo')).display);
    savedWidth=window.innerWidth;
  }
  // Capture before the OS resizes the layout or pans to the focused field.
  input.addEventListener('focus',rememberLayout);
  function updateViewport(){
    frame=0;
    const height=viewport?.height||window.innerHeight;
    const mobile=window.innerWidth<=700||matchMedia('(pointer: coarse)').matches;
    const active=document.activeElement===input&&document.body.classList.contains('in-game');
    if(!active&&(viewport?.scale||1)<=1.02)baselineHeight=height;
    if(active&&savedWidth!==window.innerWidth){
      root.classList.remove('mobile-keyboard-open');
      rememberLayout();
      baselineHeight=window.innerHeight;
    }
    const open=active&&mobile&&(viewport?.scale||1)<=1.02&&Math.max(baselineHeight,window.innerHeight)-height>80;
    const opening=open&&!root.classList.contains('mobile-keyboard-open');
    root.classList.toggle('mobile-keyboard-open',open);
    if(open){
      root.style.setProperty('--visible-game-height',height+'px');
      root.style.setProperty('--visible-game-top',(viewport?.offsetTop||0)+'px');
      if(opening)game.scrollTop=0;
      // Clip just the two scrollable panels when their usual space is covered.
      for(const el of [history,document.querySelector('#game-players')]){
        const y=el.getBoundingClientRect().top-game.getBoundingClientRect().top+game.scrollTop;
        el.style.setProperty('--panel-room',Math.max(64,height-44-y)+'px');
      }
    }else game.scrollTop=0;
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
