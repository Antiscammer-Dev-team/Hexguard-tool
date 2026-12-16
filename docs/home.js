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
const reveal=document.querySelectorAll("[data-reveal]");
if(window.matchMedia("(prefers-reduced-motion: reduce)").matches||!("IntersectionObserver"in window)){reveal.forEach(el=>el.classList.add("is-visible"))}
else{const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("is-visible");observer.unobserve(entry.target)}}),{threshold:.12,rootMargin:"0px 0px -45px 0px"});reveal.forEach(el=>observer.observe(el))}
})();