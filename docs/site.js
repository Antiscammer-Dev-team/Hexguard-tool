(()=>{"use strict";
const key="hexguard-language",button=document.getElementById("lang"),menuButton=document.querySelector(".menu-toggle"),nav=document.getElementById("primary-nav");
let lang="en";try{lang=localStorage.getItem(key)==="es"?"es":"en"}catch{}
const syncTableLabels=()=>{const headers=[...document.querySelectorAll(".comparison thead th")].map(el=>el.textContent.trim());document.querySelectorAll(".comparison tbody tr").forEach(row=>[...row.cells].forEach((cell,i)=>{if(headers[i])cell.dataset.label=headers[i]}))};
const apply=()=>{
 document.documentElement.lang=lang;
 document.querySelectorAll("[data-en][data-es]").forEach(el=>{el.textContent=el.dataset[lang]});
 document.querySelectorAll("[data-lang]").forEach(el=>{el.hidden=el.dataset.lang!==lang});
 if(button){button.textContent=lang==="en"?"ES":"EN";button.setAttribute("aria-label",lang==="en"?"Cambiar idioma a español":"Switch language to English")}\n const brand=document.querySelector(".brand");if(brand)brand.setAttribute("aria-label",lang==="en"?"Hexguard home":"Inicio de Hexguard");if(nav)nav.setAttribute("aria-label",lang==="en"?"Main navigation":"Navegación principal");
 const title=document.body.dataset[lang==="en"?"titleEn":"titleEs"];if(title)document.title=title;syncTableLabels();
 if(menuButton){const open=menuButton.getAttribute("aria-expanded")==="true";menuButton.setAttribute("aria-label",open?(lang==="en"?"Close navigation":"Cerrar navegación"):(lang==="en"?"Open navigation":"Abrir navegación"))}
};
apply();
button?.addEventListener("click",()=>{lang=lang==="en"?"es":"en";try{localStorage.setItem(key,lang)}catch{}apply()});
const closeMenu=()=>{document.querySelector(".top")?.classList.remove("menu-open");menuButton?.setAttribute("aria-expanded","false");apply()};
menuButton?.addEventListener("click",()=>{const open=menuButton.getAttribute("aria-expanded")!=="true";document.querySelector(".top")?.classList.toggle("menu-open",open);menuButton.setAttribute("aria-expanded",String(open));apply()});
nav?.querySelectorAll("a").forEach(link=>{if(link.getAttribute("href")===location.pathname.split("/").pop()){link.classList.add("active");link.setAttribute("aria-current","page")}link.addEventListener("click",closeMenu)});
document.addEventListener("keydown",event=>{if(event.key==="Escape")closeMenu()});
window.matchMedia("(min-width: 640px)").addEventListener?.("change",closeMenu);

const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches,items=document.querySelectorAll("[data-reveal]");
if(reduced||!("IntersectionObserver"in window)){items.forEach(el=>el.classList.add("is-visible"));return}
const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("is-visible");observer.unobserve(entry.target)}}),{threshold:.12,rootMargin:"0px 0px -35px 0px"});
items.forEach(el=>observer.observe(el));
})();