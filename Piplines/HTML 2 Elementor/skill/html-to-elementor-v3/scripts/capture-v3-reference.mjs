import {loadLaunch} from './lib/browser-launcher.mjs';
import {waitForAnimationsSettled} from './lib/settle.mjs';
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const [source, output, toolManifest, chrome, viewports='1440x1000,820x1000,390x844'] = process.argv.slice(2);
if (!source || !output || !/^(\d+x\d+)(,\d+x\d+)*$/.test(viewports)) {
  throw new Error('Usage: node capture-v3-reference.mjs <HTML path or URL> <inventory.json> [puppeteer package.json or -] [Chrome path or -] [1440x1000,390x844]');
}
const sizes = viewports.split(',').map(size=>{
  const [width,height]=size.split('x').map(Number);
  return {width,height};
});
if (new Set(sizes.map(size=>size.width)).size!==sizes.length || sizes.some(size=>!size.width||!size.height)) {
  throw new Error('Widths must be unique positive integers and heights must be positive integers.');
}
// Bounded settle protocol for capture (see call site): animations done,
// document.fonts loaded, stylesheet signature stable. All waits capped so a
// page that never settles still captures (with settleInfo documenting it).
async function waitForCaptureReady(page) {
  const t0 = Date.now();
  await page.evaluate(waitForAnimationsSettled, 5000).catch(() => {});
  await page.evaluate(async () => {
    const deadline = Date.now() + 10000;
    while (document.fonts.status !== 'loaded' && Date.now() < deadline) {
      try { await document.fonts.ready; } catch { /* keep polling */ }
      await new Promise(r => setTimeout(r, 120));
    }
  }).catch(() => {});
  const sheets = await page.evaluate(async () => {
    const sig = () => [...document.styleSheets].map(s => { try { return s.cssRules.length; } catch { return -1; } }).join(',');
    let prev = null, stable = 0;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && stable < 3) {
      await new Promise(r => setTimeout(r, 250));
      const cur = sig();
      if (cur === prev) stable++; else { stable = 0; prev = cur; }
    }
    return {count: document.styleSheets.length, signature: sig(), stablePolls: stable};
  }).catch(() => null);
  await page.evaluate(waitForAnimationsSettled, 3000).catch(() => {});
  const fontsStatus = await page.evaluate(() => document.fonts.status).catch(() => null);
  return {waitedMs: Date.now() - t0, fontsStatus, sheets};
}

const launch = loadLaunch({toolManifest, callerUrl: import.meta.url});
const executablePath = chrome && chrome!=='-' ? chrome : undefined;
const browser = await launch({executablePath, headless:'shell', args:['--no-sandbox','--allow-file-access-from-files']});
const address = /^https?:\/\//.test(source) ? source : pathToFileURL(resolve(source)).href;
try {
  const page = await browser.newPage();
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  await page.setViewport(sizes[0]);
  const response = await page.goto(address, {waitUntil:'load'});
  if (response?.status()>=400) throw new Error(`Reference returned HTTP ${response.status()}`);
  // Capture settle (r72): Framer injects its component stylesheet + webfont
  // CSS AFTER 'load' - measuring/extrating before that froze UA defaults
  // (rgb(0,0,238) link blue, 12px sans-serif in nav copies) into the
  // inventory, which the generator then had to patch with donor-copy
  // guards. Wait for animations, fonts and a STABLE stylesheet set
  // (sheet/rule counts unchanged across 3 polls) before extracting.
  const settleInfo = await waitForCaptureReady(page);
  const input = await page.evaluate(() => {
    const tracked = [
      'color','background-color','font-family','font-style','font-weight','font-size','line-height','letter-spacing','text-align','text-transform','text-decoration-line','text-underline-offset','text-shadow','text-wrap','white-space','font-variant-numeric',
      'display','position','top','right','bottom','left','z-index','isolation','container-type','backdrop-filter','background-image','mask-size','mask-repeat','overscroll-behavior','overflow','overflow-x','overflow-y','width','height','min-width','max-width','min-height','max-height','aspect-ratio','box-shadow','gap','row-gap','column-gap',
      'align-items','justify-content','align-self','justify-self','align-content','justify-items','flex-wrap','flex-shrink','flex-grow','flex-basis','flex-direction','order','grid-template-columns','grid-template-rows','grid-auto-flow','grid-column','grid-row',
      ...['margin','padding','border'].flatMap(prop=>['top','right','bottom','left'].flatMap(side=>prop==='border'?['width','style','color'].map(type=>`border-${side}-${type}`):[`${prop}-${side}`])),
      ...['top-left','top-right','bottom-right','bottom-left'].map(corner=>`border-${corner}-radius`),
      'mix-blend-mode','object-fit','object-position','pointer-events','transition','transform','transform-origin','mask-image','animation','animation-play-state','resize','list-style-type','visibility','opacity','caret-color','cursor'
    ];
    const inherit = new Set(['color','font-family','font-style','font-weight','font-size','line-height','letter-spacing','text-align','text-transform','text-underline-offset','text-shadow','text-wrap','white-space','font-variant-numeric','cursor']);
    // Chrome filter (P1, 10.12.2026): non-visual document chrome (script/style/
    // noscript/template/meta/link nodes) must not become sections/containers.
    // Their CSS rules are still extracted via document.styleSheets below; only
    // the DOM nodes are skipped. EziCloner does the same in detectPageSections.
    const allBody = [...document.querySelectorAll('body *')];
    const entries = allBody.filter(el=>!el.closest('svg, script, style, noscript, template') && !['meta','link','title','base'].includes(el.localName) && !el.closest('#__framer-badge-container') && !el.classList?.contains('__framer-badge'));
    const ids = new Map(entries.map((el,i)=>[el,i]));
    const tree = entries.map(el=>({
      tag:el.localName, parent:ids.get(el.parentElement)??null,
      children:[...el.children].filter(child=>ids.has(child)).map(child=>ids.get(child)),
      attrs:Object.fromEntries([...el.attributes].filter(attr=>!['style','open','inert','hidden'].includes(attr.name)).map(attr=>[attr.name,attr.value])),
      text:el.textContent.trim(), html:el.innerHTML
    }));
    const values=[''];
    const equivalent = {
      'padding-top':'padding-block-start', 'padding-bottom':'padding-block-end',
      'padding-left':'padding-inline-start','padding-right':'padding-inline-end',
      'margin-top':'margin-block-start','margin-bottom':'margin-block-end',
      'border-top-width':'border-block-start-width','border-bottom-width':'border-block-end-width','border-top-color':'border-block-start-color','border-bottom-color':'border-block-end-color','border-top-style':'border-block-start-style','border-bottom-style':'border-block-end-style',
      'margin-left':'margin-inline-start','margin-right':'margin-inline-end',
      top:'inset-block-start',bottom:'inset-block-end',left:'inset-inline-start',right:'inset-inline-end'
    };
    function authored(rule, property) {
      const {style}=rule;
      const logical=equivalent[property];
      const direct=style.getPropertyValue(property)||(logical&&style.getPropertyValue(logical));
      if (direct) return direct;
      if (logical) {
        const shorthand=logical.replace(/-(start|end)$/,'');
        const value=style.getPropertyValue(shorthand).trim();
        if (/^var\(--[\w-]+\)$/.test(value)) return value;
      }
      if (property==='background-color') {
        const value=style.getPropertyValue('background').trim();
        if (/^var\(--[\w-]+\)$/.test(value)) return value;
      }
      return '';
    }
    const index=new Map([['',0]]);
    const encode=value=>{
      if (!index.has(value)) {index.set(value,values.length);values.push(value);}
      return index.get(value);
    };
    const uncoveredStylesheets=[];
    function extract(rules){
      return [...rules].map(rule=>{
        if (rule instanceof CSSStyleRule){
          const declarations=tracked.map((prop,i)=>{
            const value=authored(rule,prop);
            return value?`--gcap-${i}:${encode(value)}${rule.style.getPropertyPriority(prop)?'!important':''};`:'';
          }).join('');
          return declarations?`${rule.selectorText}{${declarations}}`:'';
        }
        if (rule instanceof CSSMediaRule && !rule.conditionText.includes('prefers-reduced-motion')) {
          return `@media ${rule.conditionText}{${extract(rule.cssRules)}}`;
        }
        if (rule instanceof CSSSupportsRule) {
          return `@supports ${rule.conditionText}{${extract(rule.cssRules)}}`;
        }
        return '';
      }).join('\n');
    }
    const style=document.createElement('style');
    style.textContent=tracked.map((prop,i)=>`@property --gcap-${i}{syntax:"<integer>";inherits:${inherit.has(prop)};initial-value:0}`).join('')+
      [...document.styleSheets].map(sheet=>{
        try {
          const rules=extract(sheet.cssRules);
          return sheet.media.mediaText ? `@media ${sheet.media.mediaText} {${rules}}` : rules;
        } catch {
          uncoveredStylesheets.push(sheet.href);
          return '';
        }
      }).join('\n');
    style.setAttribute('data-h2e','authored');
    document.head.append(style);
    // Authored (var-resolved) styles from the injected @property values. Used by
    // the layout samples and by hover/panel capture so every stored style map
    // has the same shape.
    const resolveAuthored=el=>{
      const effective=getComputedStyle(el);
      return Object.fromEntries(tracked.flatMap((prop,i)=>{
        const raw=values[parseInt(effective.getPropertyValue(`--gcap-${i}`))];
        return raw?[[prop,raw.replace(/var\((--[\w-]+)\)/g,(match,property)=> {
          return effective.getPropertyValue(property).trim()||match;
        })]]:[];
      }));
    };
    window.captureLayout=()=>{
      return entries.map(el=>{
        const rect=el.getBoundingClientRect();
        const effective=getComputedStyle(el);
        const resolved=resolveAuthored(el);
        const svgEl=el.querySelector('svg');
        const sr=svgEl?svgEl.getBoundingClientRect():null;
        // Computed fill/color + CSS vars per descendant <svg> (exports fold
        // svgs into the parent html; Framer sprite defs carry placeholder
        // fills like fill="var(--21m6trwb, rgb(0,0,0))" that only the instance
        // CSS resolves - Servora stars would otherwise render unfilled).
        // Var names are harvested from the referenced def's markup.
        // Additive sample field, tree indices unchanged.
        const svgFills=[...el.querySelectorAll('svg')].map(s=>{
          const c=getComputedStyle(s);
          const use=s.querySelector('use');
          const href=use?(use.getAttribute('href')||use.getAttribute('xlink:href')||''):'';
          const def=href.startsWith('#')?document.getElementById(href.slice(1)):null;
          const vars={};
          // Var names come from the referenced def's markup (use-based) or
          // the inline paths themselves (direct <svg> without <use> carries
          // its var(--paint) refs in s.innerHTML; the opening tag's style
          // declarations are deliberately excluded - they would harvest the
          // token vars the instance merely forwards).
          const varSrc=(def?def.outerHTML:'')+' '+(s.innerHTML||'');
          for(const m of varSrc.matchAll(/var\((--[\w-]+)/g)){ const n=m[1]; if(!(n in vars)) vars[n]=c.getPropertyValue(n).trim(); }
          return {fill:c.fill,color:c.color,vars};
        });
        // Pseudo-element borders (Framer paints shared-edge card/section
        // rules as ::after borders - invisible to element computed style).
        // Recorded only when a pseudo box exists and draws a border.
        const pseudoBorder=(which)=>{
          try{
            const cs=getComputedStyle(el,which);
            if((cs.content??'none')==='none')return null;
            const W=s=>parseFloat(cs[`border${s}Width`])||0;
            const w={top:W('Top'),right:W('Right'),bottom:W('Bottom'),left:W('Left')};
            if(!Object.values(w).some(v=>v>0))return null;
            const firstSide=['top','right','bottom','left'].find(s=>w[s]>0);
            return {w,style:cs[`border${firstSide[0].toUpperCase()+firstSide.slice(1)}Style`],color:cs[`border${firstSide[0].toUpperCase()+firstSide.slice(1)}Color`]};
          }catch{return null;}
        };
        const pseudoAfter=pseudoBorder('::after');
        const pseudoBefore=pseudoBorder('::before');
        // Painted pseudo boxes (status dots, gradient overlays): a pseudo
        // with a painted background/background-image is invisible to both
        // element computed style and the border recorder above (golfclub
        // dd::before status dots .53rem circles via --dot; .bento-main::
        // after gradient scrim). Record the full box so the generator can
        // re-emit it as a residual ::before/::after rule. Border-only
        // boxes are recorded too; the generator skips them (the native
        // border path above owns those, emitting both would double-draw).
        const pseudoBox=(which)=>{
          try{
            const cs=getComputedStyle(el,which);
            if((cs.content??'none')==='none')return null;
            const bgc=cs.backgroundColor||'';
            const bgi=cs.backgroundImage||'none';
            const W=s=>parseFloat(cs[`border${s}Width`])||0;
            const hasBorder=['Top','Right','Bottom','Left'].some(s=>W(s)>0);
            const paintedBg=!!bgc&&bgc!=='rgba(0, 0, 0, 0)'&&bgc!=='transparent';
            if(!paintedBg&&bgi==='none'&&!hasBorder)return null;
            const P=p=>cs.getPropertyValue(p);
            const side=s=>({width:P(`border-${s}-width`),style:P(`border-${s}-style`),color:P(`border-${s}-color`)});
            return {content:cs.content,display:cs.display,position:cs.position,
              top:P('top'),right:P('right'),bottom:P('bottom'),left:P('left'),
              width:P('width'),height:P('height'),
              marginTop:P('margin-top'),marginRight:P('margin-right'),marginBottom:P('margin-bottom'),marginLeft:P('margin-left'),
              backgroundColor:bgc,backgroundImage:bgi,
              borderTop:side('top'),borderRight:side('right'),borderBottom:side('bottom'),borderLeft:side('left'),
              borderTopLeftRadius:P('border-top-left-radius'),borderTopRightRadius:P('border-top-right-radius'),
              borderBottomRightRadius:P('border-bottom-right-radius'),borderBottomLeftRadius:P('border-bottom-left-radius'),
              opacity:P('opacity'),zIndex:P('z-index')};
          }catch{return null;}
        };
        const pseudoBoxAfter=pseudoBox('::after');
        const pseudoBoxBefore=pseudoBox('::before');
        return {css:resolved, rect:{x:rect.x,y:rect.y,w:rect.width,h:rect.height}, scrollH:el.scrollHeight||0, clientH:el.clientHeight||0, svgRect:sr?{x:sr.x,y:sr.y,w:sr.width,h:sr.height}:null, svgFills, actual:Object.fromEntries(tracked.map(prop=>[prop,effective.getPropertyValue(prop)])), ...(pseudoAfter?{pseudoAfter}:{}), ...(pseudoBefore?{pseudoBefore}:{}), ...(pseudoBoxAfter?{pseudoBoxAfter}:{}), ...(pseudoBoxBefore?{pseudoBoxBefore}:{})};
      });
    };
    // ---- hover capture (ported from Ai2Kit capture/hover.ts) ----
    const HOVER_ATTR='data-h2e-hover';
    const HOVER_PROPS=['color','background-color','background-image','border-top-color','border-right-color','border-bottom-color','border-left-color','box-shadow','transform','opacity','text-decoration-line','filter'];
    const TRANSITION_PROPS=['transition-property','transition-duration','transition-timing-function'];
    const splitTopLevel=(input,sep=',')=>{
      const out=[];let depth=0,cur='';
      for(let i=0;i<input.length;i++){
        const ch=input[i];
        if(ch==='\\'){cur+=ch+(input[i+1]??'');i++;continue;}
        if(ch==='('||ch==='[')depth++;
        else if(ch===')'||ch===']')depth--;
        if(ch===sep&&depth===0){out.push(cur);cur='';continue;}
        cur+=ch;
      }
      out.push(cur);
      return out.map(s=>s.trim()).filter(Boolean);
    };
    const COMBINATOR=/[\s>+~]/;
    const lastCompoundStart=sel=>{
      let depth=0,start=0;
      for(let i=0;i<sel.length;i++){
        const ch=sel[i];
        if(ch==='('||ch==='[')depth++;
        else if(ch===')'||ch===']')depth--;
        else if(ch==='\\')i++;
        else if(depth===0&&COMBINATOR.test(ch))start=i+1;
      }
      return start;
    };
    const rewriteHoverSelector=selector=>{
      const sel=String(selector||'').trim();
      if(!sel.includes(':hover'))return null;
      const start=lastCompoundStart(sel);
      const head=sel.slice(0,start),last=sel.slice(start);
      if(head.includes(':hover')||!/:hover(?![-\w])/.test(last))return null;
      const replaced=last.replace(/:hover(?![-\w])/g,`[${HOVER_ATTR}]`);
      if(replaced===`[${HOVER_ATTR}]`)return null;
      return head+replaced;
    };
    // Ancestor (group) hover: `:hover` in an earlier compound restyles the
    // target in the last compound. No Elementor control exists for it, so the
    // generator emits residual CSS `.h2e-a-<ancestor>:hover .h2e-r-<target>`
    // instead of mapping it natively.
    const rewriteAncestorHoverSelector=selector=>{
      const sel=String(selector||'').trim();
      if(!sel.includes(':hover'))return null;
      const start=lastCompoundStart(sel);
      if(!start)return null;
      const head=sel.slice(0,start),last=sel.slice(start);
      if(!head.includes(':hover'))return null;
      const combined=/:hover(?![-\w])/.test(last);
      const rewritten=head.replace(/:hover(?![-\w])/g,`[${HOVER_ATTR}]`)+last.replace(/:hover(?![-\w])/g,`[${HOVER_ATTR}]`);
      let ci=start-1;while(ci>=0&&/\s/.test(sel[ci]))ci--;
      const relation=ci>=0&&(sel[ci]==='~'||sel[ci]==='+')?'sibling':'descendant';
      // Prefix up to the hover compound only (e.g. `.card` in `.card:hover h2 a`).
      let hi=head.indexOf(':hover'),pend=head.length,pdepth=0;
      for(let i=hi+6;i<head.length;i++){const ch=head[i];if(ch==='('||ch==='[')pdepth++;else if(ch===')'||ch===']')pdepth--;else if(ch==='\\')i++;else if(pdepth===0&&COMBINATOR.test(ch)){pend=i;break;}}
      const hoverPrefix=head.slice(0,pend).replace(/:hover(?![-\w])/g,'').replace(/[\s>+~]+$/,'').trim();
      return {selector:rewritten,base:rewritten.split(`[${HOVER_ATTR}]`).join('').trim(),hoverPrefix,relation,combined};
    };
    const authoredTransformOf=body=>{
      const m=String(body||'').match(/(?:^|;)\s*transform\s*:\s*([^;]+)/i);
      return m?m[1].trim():null;
    };
    const baseSelector=rewritten=>String(rewritten||'').split(`[${HOVER_ATTR}]`).join('');
    const nestHoverSelector=(child,parent)=>{
      if(!parent)return child;
      const parents=splitTopLevel(parent);
      return splitTopLevel(child).flatMap(c=>parents.map(p=>c.includes('&')?c.split('&').join(`:is(${p})`):`:is(${p}) ${c}`)).join(', ');
    };
    // Self hover (`:hover` in the last compound) maps to Elementor controls;
    // ancestor hover is collected separately for residual CSS.
    function collectHoverRules(){
      const self=[],ancestor=[];
      const visit=(rules,parent)=>{
        for(const rule of Array.from(rules)){
          const media=rule.media&&rule.selectorText===undefined?rule.media:null;
          const cond=rule.conditionText??media?.mediaText;
          if(media&&cond&&typeof window.matchMedia==='function'&&!window.matchMedia(cond).matches)continue;
          if(rule.selectorText!==undefined){
            const full=nestHoverSelector(rule.selectorText,parent);
            const body=rule.style?.cssText??'';
            if(body&&full.includes(':hover')){
              for(const part of splitTopLevel(full)){
                const rewritten=rewriteHoverSelector(part);
                if(rewritten){self.push({selector:rewritten,body});continue;}
                const anc=rewriteAncestorHoverSelector(part);
                if(anc)ancestor.push({...anc,body});
              }
            }
            if(rule.cssRules?.length)visit(rule.cssRules,full);
            continue;
          }
          if(rule.cssRules?.length)visit(rule.cssRules,parent);
        }
      };
      for(const sheet of Array.from(document.styleSheets)){
        if(sheet.ownerNode?.getAttribute?.('data-h2e'))continue;
        let rules;
        try{rules=sheet.cssRules;}catch{continue;}
        visit(rules,null);
      }
      return {self,ancestor};
    }
    window.captureHover=()=>{
      const {self:rules,ancestor:ancestorRules}=collectHoverRules();
      if(!rules.length&&!ancestorRules.length)return {self:{},ancestor:[]};
      const readDiff=(el,normal,tr)=>{
        const hs=getComputedStyle(el);
        const diff={};
        for(const p of HOVER_PROPS){const v=hs.getPropertyValue(p).trim();if(v!==normal[p])diff[p]=v;}
        if(!Object.keys(diff).length)return null;
        for(const p of TRANSITION_PROPS)if(tr?.[p])diff[p]=tr[p];
        return diff;
      };
      const inject=list=>{
        const style=document.createElement('style');
        style.setAttribute('data-h2e','hover');
        // Transitions off for the whole pass so leaving the hover state does not animate either.
        style.textContent=['*, *::before, *::after { transition: none !important; }',...list.map(r=>`${r.selector} { ${r.body} }`)].join('\n');
        (document.head??document.documentElement).appendChild(style);
        return style;
      };
      // ---- self hover: attribute on the element itself ----
      const out={};
      if(rules.length){
        const candidates=new Set();
        // Authored transform per candidate (only when every matching rule
        // agrees on one value) so percentage translates survive as % instead
        // of freezing to the sampled viewport's px matrix.
        const transformsByEl=new Map();
        for(const r of rules){
          const authored=authoredTransformOf(r.body);
          try{
            for(const el of document.querySelectorAll(baseSelector(r.selector))){
              if(!ids.has(el))continue;
              candidates.add(el);
              if(authored){
                if(!transformsByEl.has(el))transformsByEl.set(el,new Set());
                transformsByEl.get(el).add(authored);
              }
            }
          }catch{/* selector not queryable (pseudo-element) */}
          if(candidates.size>3000)break;
        }
        if(candidates.size){
          // Read the transition longhands before transitions are switched off.
          const transitions=new Map();
          candidates.forEach(el=>{
            const cs=getComputedStyle(el);
            transitions.set(el,Object.fromEntries(TRANSITION_PROPS.map(p=>[p,cs.getPropertyValue(p).trim()])));
          });
          const hoverStyle=inject(rules);
          try{
            candidates.forEach(el=>{
              const normal=Object.fromEntries(HOVER_PROPS.map(p=>[p,getComputedStyle(el).getPropertyValue(p).trim()]));
              el.setAttribute(HOVER_ATTR,'');
              const diff=readDiff(el,normal,transitions.get(el));
              el.removeAttribute(HOVER_ATTR);
              if(diff){
                const authored=transformsByEl.get(el);
                if(authored?.size===1)diff._authoredTransform=[...authored][0];
                out[ids.get(el)]=diff;
              }
            });
          }finally{hoverStyle.remove();}
        }
      }
      // ---- ancestor/sibling hover: attribute on the trigger element, diff on the target ----
      const ancestorOut=[];
      if(ancestorRules.length){
        const pairs=new Map(); // `${targetIdx}|${hoverPrefix}|${relation}|${combined}` -> {el,hoverPrefix,relation,combined,rules}
        for(const r of ancestorRules){
          try{
            for(const el of document.querySelectorAll(r.base)){
              if(!ids.has(el))continue;
              const key=`${ids.get(el)}|${r.hoverPrefix}|${r.relation||'descendant'}|${r.combined?1:0}`;
              if(!pairs.has(key))pairs.set(key,{el,hoverPrefix:r.hoverPrefix,relation:r.relation||'descendant',combined:!!r.combined,rules:[]});
              pairs.get(key).rules.push(r);
            }
          }catch{/* selector not queryable */}
          if(pairs.size>3000)break;
        }
        if(pairs.size){
          const transitions=new Map(),normals=new Map();
          pairs.forEach(({el})=>{
            if(normals.has(el))return;
            const cs=getComputedStyle(el);
            transitions.set(el,Object.fromEntries(TRANSITION_PROPS.map(p=>[p,cs.getPropertyValue(p).trim()])));
            normals.set(el,Object.fromEntries(HOVER_PROPS.map(p=>[p,cs.getPropertyValue(p).trim()])));
          });
          const hoverStyle=inject(ancestorRules);
          const seen=new Set();
          try{
            pairs.forEach(({el,hoverPrefix,relation,combined,rules:pairRules})=>{
              // Trigger candidates: preceding siblings of the target (nearest
              // first), then each ancestor with its preceding siblings - the
              // injected CSS itself decides which candidate actually restyles
              // the target, the diff check keeps false tries out. Capped so
              // long sibling lists (nav items) stay cheap.
              const candidates=[];const seenEl=new Set();
              const pushEl=n=>{if(n&&ids.has(n)&&!seenEl.has(n)&&candidates.length<64){seenEl.add(n);candidates.push(n);}};
              for(let s=el.previousElementSibling;s&&candidates.length<64;s=s.previousElementSibling)pushEl(s);
              for(let n=el.parentElement;n&&candidates.length<64;n=n.parentElement){
                pushEl(n);
                for(let s=n.previousElementSibling;s&&candidates.length<64;s=s.previousElementSibling)pushEl(s);
              }
              for(const anc of candidates){
                let matches=!hoverPrefix;
                if(hoverPrefix){try{matches=anc.matches(hoverPrefix);}catch{matches=false;}}
                if(!matches)continue;
                anc.setAttribute(HOVER_ATTR,'');
                if(combined)el.setAttribute(HOVER_ATTR,'');
                const diff=readDiff(el,normals.get(el),transitions.get(el));
                if(combined)el.removeAttribute(HOVER_ATTR);
                anc.removeAttribute(HOVER_ATTR);
                if(!diff)continue;
                const key=`${ids.get(anc)}:${ids.get(el)}:${relation}:${combined?1:0}`;
                if(seen.has(key))continue;
                seen.add(key);
                const entry={ancestorIdx:ids.get(anc),targetIdx:ids.get(el),relation,diff};
                if(combined)entry.combined=true;
                if(diff.transform){
                  const authored=new Set(pairRules.map(r=>authoredTransformOf(r.body)).filter(Boolean));
                  if(authored.size===1)entry.authoredTransform=[...authored][0];
                }
                ancestorOut.push(entry);
              }
            });
          }finally{hoverStyle.remove();}
        }
      }
      return {self:out,ancestor:ancestorOut};
    };

    // ---- accordion / FAQ panel capture (ported from Ai2Kit capture/collapsed.ts) ----
    const TRIGGER='summary, button[aria-expanded], [role="button"][aria-expanded]';
    const isSummary=el=>el.tagName.toLowerCase()==='summary'&&el.parentElement?.tagName.toLowerCase()==='details';
    const isPanelTrigger=el=>{
      if(el.hasAttribute('aria-haspopup'))return false;
      if(el.closest('nav, header, [role="menu"], [role="menubar"], [role="dialog"]'))return false;
      if(isSummary(el))return true;
      return el.hasAttribute('aria-controls')||el.hasAttribute('data-state')||el.hasAttribute('data-radix-collection-item');
    };
    const isExpanded=el=>isSummary(el)?!!el.parentElement.open:el.getAttribute('aria-expanded')==='true';
    const until=async(done,ms=400)=>{
      const start=Date.now();
      while(!done()){
        if(Date.now()-start>ms)return false;
        await new Promise(r=>setTimeout(r,16));
      }
      return true;
    };
    const toggleTrigger=async el=>{
      const was=isExpanded(el);
      if(isSummary(el))el.parentElement.open=!was;
      else el.click();
      await until(()=>isExpanded(el)!==was);
      await new Promise(requestAnimationFrame);
    };
    const iconRotation=el=>{
      const svg=el.querySelector('svg');
      if(!svg)return 0;
      const cs=getComputedStyle(svg);
      let deg=0;
      const m=(cs.transform||'').match(/^matrix\(([^,]+),\s*([^,]+)/);
      if(m)deg+=(Math.atan2(parseFloat(m[2]),parseFloat(m[1]))*180)/Math.PI;
      const r=(cs.getPropertyValue('rotate')||'').match(/^(-?[\d.]+)deg$/);
      if(r)deg+=parseFloat(r[1]);
      deg=Math.round(((deg%360)+360)%360);
      return deg===360?0:deg;
    };
    const pseudoGlyph=(el,which)=>{
      try{
        const cs=getComputedStyle(el,which);
        const m=/^["'](.{1,2})["']$/u.exec(cs.content??'');
        if(m&&m[1].trim())return m[1].trim();
      }catch{/* not supported */}
      return null;
    };
    // SVG accordion icons (Framer Phosphor <use> sprites): classify the
    // resolved stroke geometry of the trigger-row icon so the generator can
    // map it to a Font Awesome glyph instead of the chevron fallback.
    const svgIconGlyph=(t)=>{
      try{
        let svg=null;
        const row=t.parentElement;
        if(row)for(const s of row.querySelectorAll('svg')){if(!t.contains(s)){svg=s;break;}}
        if(!svg)svg=t.querySelector('svg');
        if(!svg)return null;
        const use=svg.querySelector('use');
        const href=use?(use.getAttribute('href')||use.getAttribute('xlink:href')||''):'';
        const def=href.startsWith('#')?document.getElementById(href.slice(1)):null;
        const root=def||svg;
        const vb=(root.getAttribute('viewBox')||svg.getAttribute('viewBox')||'0 0 24 24').trim().split(/[\s,]+/).map(Number);
        const W=vb[2]||24,H=vb[3]||24;
        const segs=[];
        for(const p of root.querySelectorAll('path')){
          const cs=getComputedStyle(p);
          if(cs.fillOpacity==='0'&&(cs.stroke==='none'||!p.getAttribute('stroke')))continue;
          if(cs.stroke==='none'&&!p.getAttribute('stroke'))continue;
          const trAttr=p.getAttribute('transform')||'';
          if(/rotate|scale|matrix|skew/.test(trAttr))continue;
          const tm=/translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(trAttr);
          const ox=tm?parseFloat(tm[1]):0, oy=tm?parseFloat(tm[2]):0;
          const d=p.getAttribute('d')||'';
          const toks=d.match(/[MLHVZmlhvz]|-?\d*\.?\d+(?:e-?\d+)?/g)||[];
          let cmd=null,cx=0,cy=0,sx=0,sy=0,i=0;
          const num=()=>parseFloat(toks[i++]);
          while(i<toks.length){
            const tk=toks[i];
            if(/[MLHVZmlhvz]/.test(tk)){cmd=tk;i++;if(cmd==='Z'||cmd==='z'){if(cx!==sx||cy!==sy)segs.push({x1:cx,y1:cy,x2:sx,y2:sy});cx=sx;cy=sy;}continue;}
            if(cmd===null)break;
            const rel=cmd===cmd.toLowerCase();
            const c=cmd.toUpperCase();
            if(c==='M'){const x=num()+(rel?cx:0),y=num()+(rel?cy:0);cx=x;cy=y;sx=x;sy=y;cmd=rel?'l':'L';}
            else if(c==='L'){const x=num()+(rel?cx:0),y=num()+(rel?cy:0);segs.push({x1:cx+ox,y1:cy+oy,x2:x+ox,y2:y+oy});cx=x;cy=y;}
            else if(c==='H'){const x=num()+(rel?cx:0);segs.push({x1:cx+ox,y1:cy+oy,x2:x+ox,y2:cy+oy});cx=x;}
            else if(c==='V'){const y=num()+(rel?cy:0);segs.push({x1:cx+ox,y1:cy+oy,x2:cx+ox,y2:y+oy});cy=y;}
            else break;
          }
        }
        if(!segs.length)return null;
        const longH=segs.filter(s=>Math.abs(s.y2-s.y1)<=0.75&&Math.abs(s.x2-s.x1)>=0.4*W);
        const longV=segs.filter(s=>Math.abs(s.x2-s.x1)<=0.75&&Math.abs(s.y2-s.y1)>=0.4*H);
        if(longH.length&&longV.length)return{closed:'+',open:'-'};
        if(longH.length)return{closed:'-',open:'-'};
        const diag=segs.filter(s=>Math.abs(s.x2-s.x1)>=0.3*W&&Math.abs(s.y2-s.y1)>=0.3*H);
        const dn=diag.filter(s=>(s.x2-s.x1)*(s.y2-s.y1)>0),up=diag.filter(s=>(s.x2-s.x1)*(s.y2-s.y1)<0);
        if(dn.length&&up.length)return{closed:'×',open:'×'};
        if(diag.length>=2){
          const ends=diag.flatMap(s=>[[s.x1,s.y1],[s.x2,s.y2]]);
          const maxY=Math.max(...ends.map(e=>e[1])),minY=Math.min(...ends.map(e=>e[1]));
          if(ends.filter(e=>Math.abs(e[1]-maxY)<=0.75).length>=2)return{closed:'⌄',open:'⌄'};
          if(ends.filter(e=>Math.abs(e[1]-minY)<=0.75).length>=2)return{closed:'▴',open:'▴'};
        }
        return null;
      }catch{return null;}
    };
    const escHtml=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const subscriptHtml=node=>{
      let out='';
      for(const n of node.childNodes){
        if(n.nodeType===3){out+=escHtml(n.textContent).replace(/\s+/g,' ');continue;}
        if(n.nodeType!==1)continue;
        const tag=n.tagName.toLowerCase();
        if(tag==='br'){out+='<br>';continue;}
        if(['svg','script','style','img','picture','video','iframe'].includes(tag))continue;
        const inner=subscriptHtml(n);
        if(!inner.trim())continue;
        if(['a','strong','b','em','i','u','code','sup','sub'].includes(tag)){
          const href=tag==='a'?` href="${escHtml(n.getAttribute('href')||'')}"`:'';
          out+=`<${tag}${href}>${inner}</${tag}>`;
        }else out+=' '+inner+' ';
      }
      return out.replace(/\s+/g,' ').trim();
    };
    const PANEL_BLOCK=new Set(['p','div','ul','ol','blockquote','h3','h4','h5','h6']);
    const panelHtml=panel=>{
      const blocks=Array.from(panel.children).filter(c=>PANEL_BLOCK.has(c.tagName.toLowerCase()));
      if(!blocks.length){
        let src=panel;
        if(panel.tagName.toLowerCase()==='details'){
          src=panel.cloneNode(true);
          Array.from(src.children).filter(c=>c.tagName.toLowerCase()==='summary').forEach(s=>s.remove());
        }
        const inner=subscriptHtml(src);
        return inner?`<p>${inner}</p>`:'';
      }
      const out=[];
      for(const b of blocks){
        const tag=b.tagName.toLowerCase();
        if(tag==='ul'||tag==='ol'){
          const items=Array.from(b.children).filter(li=>li.tagName.toLowerCase()==='li').map(li=>subscriptHtml(li)).filter(Boolean);
          out.push(`<${tag}>${items.map(t=>`<li>${t}</li>`).join('')}</${tag}>`);
        }else if(tag==='div'&&b.querySelector('p, ul, ol'))out.push(panelHtml(b));
        else{
          const inner=subscriptHtml(b);
          if(inner)out.push(`<p>${inner}</p>`);
        }
      }
      return out.join('');
    };
    window.captureAccordions=async()=>{
      const warnings=[];
      const triggers=Array.from(document.querySelectorAll(TRIGGER)).filter(t=>ids.has(t)&&isPanelTrigger(t));
      if(triggers.length<2)return {accordions:[],warnings};
      const accordions=[];
      // Deepest common ancestor of a trigger set; only a wrapper whose direct
      // children are exactly the items is a safe accordion root (any other
      // child would be lost when the generator replaces the root).
      const lcaOf=list=>{
        const chains=list.map(t=>{const a=[];let n=t;while(n){a.push(n);n=n.parentElement;}return a;});
        // Chains run from the node up, so the first ancestor shared by every
        // chain is the deepest common one.
        for(const cand of chains[0]){
          if(chains.every(ch=>ch.includes(cand)))return cand;
        }
        return null;
      };
      const groupTriggers=list=>{
        if(list.length<2)return [];
        const lca=lcaOf(list);
        if(!lca)return [];
        const kids=Array.from(lca.children).filter(c=>list.some(t=>c.contains(t)));
        if(kids.length>=2&&kids.every(c=>list.filter(t=>c.contains(t)).length===1))return [{root:lca,triggers:list}];
        return kids.flatMap(c=>groupTriggers(list.filter(t=>c.contains(t))));
      };
      const groups=new Map();
      for(const group of groupTriggers(triggers))groups.set(group.root,group.triggers);
      for(const [root,group] of groups){
        if(group.length<2)continue;
        const extra=Array.from(root.children).filter(c=>!group.some(t=>c.contains(t))&&!/^(script|style|template|br)$/i.test(c.tagName));
        if(extra.length){
          const rootIdx=ids.has(root)?ids.get(root):null;
          warnings.push(`accordion at root ${rootIdx}: root also holds ${extra.length} non-item child element(s) - skipped to avoid replacing them`);
          continue;
        }
        const panelOf=t=>{
          if(isSummary(t)){
            const content=Array.from(t.parentElement.children).filter(c=>c!==t&&c.tagName.toLowerCase()!=='summary');
            return content.length===1?content[0]:t.parentElement;
          }
          const byId=t.getAttribute('aria-controls')?document.getElementById(t.getAttribute('aria-controls')):null;
          if(byId)return byId;
          let item=t;
          while(item.parentElement&&item.parentElement.querySelectorAll(TRIGGER).length===1)item=item.parentElement;
          return item?.querySelector('[role="region"], [data-state="open"]:not(button)')??null;
        };
        // Direct-children invariant, checked BEFORE any toggling: the item
        // box (trigger+panel ancestor) must be a direct child of the root.
        // Two independent cards that each contain a small disclosure share a
        // common ancestor whose children are the CARDS, not the item boxes -
        // grouping them would let the generator replace the cards (headings,
        // lists, anchor ids) with an accordion (golfclub-issum 11.12.2026).
        const itemBoxOf=t=>{
          if(isSummary(t))return t.parentElement;
          const panel=panelOf(t);
          if(!panel){
            // Closed hydrated disclosure: panel is not findable before
            // toggling (no role=region / data-state=open yet, r72: Framer
            // hydrates plain <details> into button disclosures seconds
            // after load - the old pre-hydration capture took the summary
            // branch). Approximate the item box as the ancestor whose
            // parent is the group root (climbs to body at worst - the
            // invariant check below then correctly rejects).
            let a=t;
            while(a.parentElement&&a.parentElement!==root)a=a.parentElement;
            return a;
          }
          let a=t.parentElement;
          while(a&&!a.contains(panel))a=a.parentElement;
          return a||t;
        };
        // Wrapper-chain tolerance mirrors the generator guard
        // (lib/accordion.mjs): climb from the item box to the root; every
        // intermediate wrapper's OTHER children must hold no group trigger
        // and no visible text. Framer inserts shared `ssr-variant`
        // wrappers after extraction (r72) - a strict direct-parent check
        // lost the Chocolate FAQ accordion although every wrapper is pure.
        const strayItem=t=>{
          const subtreeHasTrigger=el=>group.some(x=>el.contains(x));
          let child=itemBoxOf(t), box=child, hops=0;
          while(box&&box.parentElement&&box.parentElement!==root&&hops++<10){
            const p=box.parentElement;
            const others=[...p.children].filter(c=>c!==child&&!subtreeHasTrigger(c)&&!/^(script|style|template|br)$/i.test(c.tagName)&&(c.textContent||'').trim());
            if(others.length)return true;
            child=p; box=p;
          }
          return !box||box.parentElement!==root;
        };
        if(group.some(strayItem)){
          const rootIdx=ids.has(root)?ids.get(root):null;
          warnings.push(`accordion at root ${rootIdx}: item boxes are not direct children of the root (disclosures inside independent containers) - skipped`);
          continue;
        }
        const initial=group.map(isExpanded);
        const items=[];
        try{
          for(const t of group){
            const closedGlyph=!isExpanded(t)?pseudoGlyph(t,'::after')??pseudoGlyph(t,'::before'):null;
            if(!isExpanded(t))await toggleTrigger(t);
            const openGlyph=pseudoGlyph(t,'::after')??pseudoGlyph(t,'::before');
            await until(()=>(panelOf(t)?.textContent??'').trim().length>0);
            // Frameworks commit the open state a frame or two after aria-expanded;
            // reading now would capture the collapsed display:none box.
            await until(()=>{
              const p=panelOf(t);
              if(!p)return false;
              const cs=getComputedStyle(p);
              return cs.display!=='none'&&cs.visibility!=='hidden'&&p.getBoundingClientRect().height>0;
            });
            const panel=panelOf(t);
            if(!panel)continue;
            const textEl=panel.querySelector('p, li')??panel;
            // The accordion item is the box holding trigger and panel (Framer
            // puts border/background on it, not on the trigger).
            let item=t;
            if(isSummary(t))item=t.parentElement;
            else{
              let a=t.parentElement;
              while(a&&!a.contains(panel))a=a.parentElement;
              if(a)item=a;
            }
            const panelIdx=ids.has(panel)?ids.get(panel):null;
            items.push({
              triggerIdx:ids.get(t),
              itemIdx:ids.get(item)??ids.get(t),
              panelIdx,
              title:(t.textContent??'').replace(/\s+/g,' ').trim(),
              html:panelHtml(panel),
              text:(panel.textContent??'').replace(/\s+/g,' ').trim(),
              styles:resolveAuthored(panel),
              textStyles:resolveAuthored(textEl),
              open:initial[group.indexOf(t)],
              iconRotate:iconRotation(t),
              marker:isSummary(t)&&getComputedStyle(t).display==='list-item'&&getComputedStyle(t).listStyleType!=='none',
              glyph:closedGlyph&&openGlyph?{closed:closedGlyph,open:openGlyph}:(svgIconGlyph(t)??null),
            });
          }
          const openedNow=group.filter((t,i)=>!initial[i]&&isExpanded(t)).length;
          const closedBefore=initial.filter(x=>!x).length;
          const multiple=closedBefore>=2&&openedNow===closedBefore;
          const rootIdx=ids.has(root)?ids.get(root):null;
          if(rootIdx!==null&&items.length>=2)accordions.push({rootIdx,multiple,items});
          else warnings.push(`accordion at root ${rootIdx}: only ${items.length} panel(s) readable`);
        }finally{
          for(let i=group.length-1;i>=0;i--)if(isExpanded(group[i])!==initial[i])await toggleTrigger(group[i]);
          for(let i=0;i<group.length;i++)if(isExpanded(group[i])!==initial[i])await toggleTrigger(group[i]);
        }
      }
      return {accordions,warnings};
    };

    const bodyStyle=getComputedStyle(document.body);
    const rootStyle=getComputedStyle(document.documentElement);
    const body={backgroundColor:bodyStyle.backgroundColor,color:bodyStyle.color,fontFamily:bodyStyle.fontFamily,fontSize:bodyStyle.fontSize,rootBackgroundColor:rootStyle.backgroundColor};
    // Sprite symbol defs (<symbol id="arrow">...): inline <svg><use href="#id">
    // icons in text HTML reference these by fragment; without the definition
    // the builder cannot inline the glyph (golfclub CTAs rendered empty
    // 300x150 default-size svg boxes in Elementor, +287px per CTA card).
    const svgSymbols={};
    for(const sym of document.querySelectorAll('symbol[id]')){
      svgSymbols[sym.id]={viewBox:sym.getAttribute('viewBox')||null,html:sym.innerHTML||''};
    }
    return {tree,uncoveredStylesheets,title:document.title,chromeFiltered:allBody.length-entries.length,body,svgSymbols};
  });
  const samples = {};
  let hover = {};
  let hoverAncestor = [];
  let accordions = [];
  let accordionWarnings = [];
  let hoverCaptured = false;
  let accordionsCaptured = false;
  for (const {width,height} of sizes) {
    await page.setViewport({width,height});
    // Per-viewport settle (r72): resize can restart entrance animations and
    // media-query font swaps; measure only after they finish.
    await page.evaluate(waitForAnimationsSettled, 4000).catch(() => {});
    await page.evaluate(async()=>{await document.fonts.ready;await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
    // No scroll sweep before sampling (tried 12.12.2026, reverted same
    // day): it changed no lazy-image rect (source figures reserve their
    // boxes via aspect-ratio CSS) but corrupted computed auto margins on
    // grid-item wrappers (golfclub idx333/415: 92px -> 0px), which the
    // generator then froze as margin:0. Lazy <img> rects without an
    // aspect-ratio parent remain a known capture limit.
    samples[width]=await page.evaluate(()=>window.captureLayout());
    if (!hoverCaptured) {
      hoverCaptured = true;
      const captured = await page.evaluate(()=>window.captureHover());
      hover = captured?.self || {};
      hoverAncestor = Array.isArray(captured?.ancestor) ? captured.ancestor : [];
      for (const [idx,diff] of Object.entries(hover)) {
        if (samples[width][idx]) samples[width][idx].hover = diff;
      }
    }
    if (!accordionsCaptured) {
      accordionsCaptured = true;
      const acc = await page.evaluate(()=>window.captureAccordions());
      accordions = acc.accordions;
      accordionWarnings = acc.warnings;
    }
  }
  await writeFile(output,JSON.stringify({source:address,viewports:sizes,captureSettle:settleInfo,...input,samples,hover,hoverAncestor,accordions,accordionWarnings}));
} finally {
  await browser.close();
}
