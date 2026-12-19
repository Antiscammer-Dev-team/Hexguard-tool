(()=>{"use strict";
const announcement=document.getElementById("announcement");
const dismiss=document.querySelector(".announcement-close");
dismiss?.addEventListener("click",()=>{announcement?.remove()});
const toggle=document.querySelector(".home-menu-toggle"),header=document.querySelector(".home-nav"),nav=document.getElementById("home-navigation");
const close=()=>{header?.classList.remove("menu-open");toggle?.setAttribute("aria-expanded","false");toggle?.setAttribute("aria-label",document.documentElement.lang==="es"?"Abrir navegación":"Open navigation")};
toggle?.addEventListener("click",()=>{const open=toggle.getAttribute("aria-expanded")!=="true";header?.classList.toggle("menu-open",open);toggle.setAttribute("aria-expanded",String(open));toggle.setAttribute("aria-label",open?(document.documentElement.lang==="es"?"Cerrar navegación":"Close navigation"):(document.documentElement.lang==="es"?"Abrir navegación":"Open navigation"))});
nav?.querySelectorAll("a").forEach(link=>link.addEventListener("click",close));
document.addEventListener("keydown",event=>{if(event.key==="Escape")close()});
document.addEventListener("hexguard:language",event=>{if(toggle?.getAttribute("aria-expanded")!=="true")close();});
const reducedMotion=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const reveal=document.querySelectorAll("[data-reveal]");
const titles=document.querySelectorAll("[data-scroll-title]");
const processSteps=[...document.querySelectorAll("[data-process-step]")];
const auditSteps=[...document.querySelectorAll("[data-audit-scroll-step]")];
const auditDemo=document.querySelector("[data-audit-scroll-demo]");
const auditCopy=[
 {en:["Reviewing configuration","Role permissions","Review elevated access","REVIEW"],es:["Revisando configuración","Permisos de roles","Revisar accesos elevados","REVISAR"],width:"34%"},
 {en:["Finding worth a closer look","Role permissions","An administrator should review this setting","WARNING"],es:["Hallazgo que conviene revisar","Permisos de roles","Un administrador debería revisar este ajuste","AVISO"],width:"68%"},
 {en:["Your next step is yours","Proposed action","Preview first · approval required","DECIDE"],es:["El siguiente paso lo decides tú","Acción propuesta","Primero vista previa · requiere aprobación","DECIDE"],width:"100%"}
];
const setAuditStage=index=>{
 if(!auditDemo)return;
 const lang=document.documentElement.lang==="es"?"es":"en",copy=auditCopy[index];
 auditSteps.forEach((step,i)=>step.classList.toggle("is-active",i===index));
 const label=auditDemo.querySelector("[data-audit-stage-label]");
 const title=auditDemo.querySelector("[data-audit-finding-title]");
 const detail=auditDemo.querySelector("[data-audit-finding-copy]");
 const severity=auditDemo.querySelector("[data-audit-severity]");
 const meter=auditDemo.querySelector("[data-audit-meter]");
 if(label)label.textContent=copy[lang][0];
 if(title)title.textContent=copy[lang][1];
 if(detail)detail.textContent=copy[lang][2];
 if(severity)severity.textContent=copy[lang][3];
 if(meter)meter.style.transform="scaleX("+(parseFloat(copy.width)/100)+")";
};
const processObserver=observerTargets=>{
 if(reducedMotion||!("IntersectionObserver"in window)){observerTargets.forEach((el,i)=>el.classList.add("is-active"));return null}
 return new IntersectionObserver(entries=>entries.forEach(entry=>{
  if(entry.isIntersecting){
   const group=entry.target.hasAttribute("data-process-step")?processSteps:auditSteps;
   const index=Number(entry.target.dataset.processStep??entry.target.dataset.auditScrollStep);
   group.forEach((el,i)=>el.classList.toggle("is-active",i===index));
   if(group===auditSteps)setAuditStage(index);
  }
 }),{threshold:.55,rootMargin:"-12% 0px -18% 0px"});
};
if(!reducedMotion&&"IntersectionObserver"in window){
 document.body.classList.add("has-scroll-reveals");
 const titleObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("is-title-visible");titleObserver.unobserve(entry.target)}}),{threshold:.2,rootMargin:"0px 0px -35px 0px"});
 titles.forEach(el=>titleObserver.observe(el));
}else{titles.forEach(el=>el.classList.add("is-title-visible"))}
const processIO=processObserver([...processSteps,...auditSteps]);
if(processIO)[...processSteps,...auditSteps].forEach(el=>processIO.observe(el));
setAuditStage(0);
document.addEventListener("hexguard:language",()=>{
 if(auditDemo){const active=auditSteps.findIndex(el=>el.classList.contains("is-active"));setAuditStage(Math.max(0,active))}
 document.querySelectorAll("[data-alt-en][data-alt-es]").forEach(img=>img.setAttribute("alt",document.documentElement.lang==="es"?img.dataset.altEs:img.dataset.altEn));
});
if(reducedMotion||!("IntersectionObserver"in window)){reveal.forEach(el=>el.classList.add("is-visible"))}
else{const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("is-visible");observer.unobserve(entry.target)}}),{threshold:.12,rootMargin:"0px 0px -45px 0px"});reveal.forEach(el=>observer.observe(el))}
})();