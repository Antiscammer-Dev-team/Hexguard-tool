(()=>{"use strict";
const key="hexguard-language",button=document.getElementById("lang"),menuButton=document.querySelector(".menu-toggle"),nav=document.getElementById("primary-nav");
const motionQuery=window.matchMedia("(prefers-reduced-motion: reduce)");
const activeAnimations=new WeakMap();
const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789?!#%@¿¡$&*+-=/\\";
const raf=window.requestAnimationFrame?window.requestAnimationFrame.bind(window):(callback=>window.setTimeout(()=>callback(window.performance.now()),16));
const caf=window.cancelAnimationFrame?window.cancelAnimationFrame.bind(window):window.clearTimeout.bind(window);
let lang="en";try{lang=localStorage.getItem(key)==="es"?"es":"en"}catch{}
const syncTableLabels=()=>{document.querySelectorAll("table.comparison,table.data-table").forEach(table=>{const headers=[...table.querySelectorAll("thead th")].map(el=>el.textContent.trim());table.querySelectorAll("tbody tr").forEach(row=>[...row.cells].forEach((cell,i)=>{if(headers[i])cell.dataset.label=headers[i]}))})};
const isExcluded=el=>["INPUT","TEXTAREA","SELECT","OPTION","TITLE"].includes(el.tagName)||!!el.closest('a[href^="mailto:"]');
const isVisible=el=>{const rect=el.getBoundingClientRect();const style=window.getComputedStyle(el);return rect.width>0&&rect.height>0&&rect.bottom>=0&&rect.top<=window.innerHeight&&rect.right>=0&&rect.left<=window.innerWidth&&style.visibility!=="hidden"&&style.display!=="none"};
const measureText=(el,text,inline)=>{
 const computed=window.getComputedStyle(el),parentWidth=el.parentElement?.getBoundingClientRect().width||window.innerWidth;
 const clone=el.cloneNode(false);clone.removeAttribute("id");clone.textContent=text;
 clone.style.cssText="position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none;box-sizing:"+computed.boxSizing+";font:"+computed.font+";letter-spacing:"+computed.letterSpacing+";line-height:"+computed.lineHeight+";padding:"+computed.padding+";border:"+computed.border+";white-space:"+computed.whiteSpace+";display:"+(inline?"inline-block":"block")+";width:"+(inline?"auto":Math.max(1,el.getBoundingClientRect().width)+"px")+";max-width:"+Math.max(1,parentWidth)+"px;height:auto;min-width:0;min-height:0;";
 document.body.appendChild(clone);const rect=clone.getBoundingClientRect();clone.remove();return rect;
};
const reserveTranslationSpace=el=>{
 if(isExcluded(el)||!isVisible(el))return;
 const current=el.getBoundingClientRect(),inline=window.getComputedStyle(el).display==="inline";
 const en=measureText(el,el.dataset.en,inline),es=measureText(el,el.dataset.es,inline);
 if(inline){el.style.display="inline-block";el.style.verticalAlign="baseline";el.style.minWidth=Math.max(current.width,en.width,es.width)+"px";}
 el.style.minHeight=Math.max(current.height,en.height,es.height)+"px";
};
const randomCharacter=()=>alphabet[Math.floor(Math.random()*alphabet.length)];
const setLocalizedText=(el,target,animate)=>{
 if(isExcluded(el))return;
 el.setAttribute("aria-label",target);
 const previous=activeAnimations.get(el);if(previous)caf(previous);
 if(!animate||motionQuery.matches||!isVisible(el)){el.textContent=target;activeAnimations.delete(el);return;}
 const chars=Array.from(target);if(chars.length<2){el.textContent=target;return;}
 const started=window.performance.now(),duration=500;
 el.textContent=chars.map(char=>/\s/u.test(char)?char:randomCharacter()).join("");
 const tick=now=>{
  const progress=Math.min(1,Math.max(0,(now-started)/duration)),resolved=Math.floor(progress*chars.length);
  el.textContent=chars.map((char,index)=>index<resolved||/\s/u.test(char)?char:randomCharacter()).join("");
  if(progress<1){activeAnimations.set(el,raf(tick));}
  else{el.textContent=target;activeAnimations.delete(el);}
 };
 activeAnimations.set(el,raf(tick));
};
document.querySelectorAll("[data-en][data-es]").forEach(reserveTranslationSpace);
const apply=(animate=false)=>{
 document.documentElement.lang=lang;
 document.querySelectorAll("[data-en][data-es]").forEach(el=>setLocalizedText(el,el.dataset[lang],animate));
 document.querySelectorAll("[data-alt-en][data-alt-es]").forEach(el=>el.setAttribute("alt",el.dataset[lang==="en"?"altEn":"altEs"]));
 document.querySelectorAll("[data-lang]").forEach(el=>{el.hidden=el.dataset.lang!==lang});
 if(button){button.textContent=lang==="en"?"ES":"EN";button.setAttribute("aria-label",lang==="en"?"Cambiar idioma a español":"Switch language to English")}
 const brand=document.querySelector(".brand");if(brand)brand.setAttribute("aria-label",lang==="en"?"Hexguard home":"Inicio de Hexguard");if(nav)nav.setAttribute("aria-label",lang==="en"?"Main navigation":"Navegación principal");
 const title=document.body.dataset[lang==="en"?"titleEn":"titleEs"];if(title)document.title=title;syncTableLabels();
 if(menuButton){const open=menuButton.getAttribute("aria-expanded")==="true";menuButton.setAttribute("aria-label",open?(lang==="en"?"Close navigation":"Cerrar navegación"):(lang==="en"?"Open navigation":"Abrir navegación"))}
 document.dispatchEvent(new CustomEvent("hexguard:language",{detail:{language:lang}}));
};
apply();
button?.addEventListener("click",()=>{lang=lang==="en"?"es":"en";try{localStorage.setItem(key,lang)}catch{}apply(true)});
const closeMenu=()=>{document.querySelector(".top")?.classList.remove("menu-open");menuButton?.setAttribute("aria-expanded","false");apply()};
menuButton?.addEventListener("click",()=>{const open=menuButton.getAttribute("aria-expanded")!=="true";document.querySelector(".top")?.classList.toggle("menu-open",open);menuButton.setAttribute("aria-expanded",String(open));apply()});
nav?.querySelectorAll("a").forEach(link=>{if(link.getAttribute("href")===location.pathname.split("/").pop()){link.classList.add("active");link.setAttribute("aria-current","page")}link.addEventListener("click",closeMenu)});
document.addEventListener("keydown",event=>{if(event.key==="Escape")closeMenu()});
window.matchMedia("(min-width: 640px)").addEventListener?.("change",closeMenu);
const items=document.querySelectorAll("[data-reveal]");
if(motionQuery.matches||!("IntersectionObserver"in window)){items.forEach(el=>el.classList.add("is-visible"));return}
const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("is-visible");observer.unobserve(entry.target)}}),{threshold:.12,rootMargin:"0px 0px -35px 0px"});
items.forEach(el=>observer.observe(el));
})();