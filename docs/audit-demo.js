(()=>{"use strict";
const root=document.querySelector("[data-audit-demo]");
if(!root)return;
const $=selector=>root.querySelector(selector);
const nodes={audit:$("[data-demo-audit]"),fixCommand:$("[data-demo-fix-command]"),preview:$("[data-demo-preview]"),applied:$("[data-demo-applied]"),start:$("[data-demo-start]"),next:$("[data-demo-next]"),reset:$("[data-demo-reset]"),confirm:$("[data-demo-confirm]"),cancel:$("[data-demo-cancel]"),undo:$("[data-demo-undo]"),status:$("[data-demo-status]")};
let stage="ready",language=document.documentElement.lang==="es"?"es":"en";
const copy={
en:{ready:"Ready when you are.",audited:"Sample audit complete. Review the finding.",preview:"Preview ready. No change has been made.",cancelled:"Preview cancelled. Nothing changed.",applied:"Demo change applied. You can undo it.",undone:"Demo change undone.",restart:"Demo reset."},
es:{ready:"Cuando quieras, empieza.",audited:"Auditoría de ejemplo completada. Revisa el hallazgo.",preview:"Vista previa lista. No se ha realizado ningún cambio.",cancelled:"Vista previa cancelada. No se ha cambiado nada.",applied:"Cambio de demostración aplicado. Puedes deshacerlo.",undone:"Cambio de demostración deshecho.",restart:"Demostración reiniciada."}
};
const setStatus=key=>{nodes.status.textContent=copy[language][key]};
const show=(node,value)=>{node.hidden=!value};
const render=()=>{
 show(nodes.audit,stage!=="ready");
 show(nodes.fixCommand,["preview","cancelled","applied","undone"].includes(stage));
 show(nodes.preview,stage==="preview");
 show(nodes.applied,["applied","undone"].includes(stage));
 show(nodes.start,stage==="ready");
 show(nodes.next,stage==="audited");
 show(nodes.reset,stage!=="ready");
 if(stage==="ready")setStatus("ready");
};
nodes.start.addEventListener("click",()=>{stage="audited";render();setStatus("audited")});
nodes.next.addEventListener("click",()=>{stage="preview";render();setStatus("preview")});
nodes.confirm.addEventListener("click",()=>{stage="applied";render();setStatus("applied")});
nodes.cancel.addEventListener("click",()=>{stage="cancelled";render();setStatus("cancelled")});
nodes.undo.addEventListener("click",()=>{stage="undone";render();setStatus("undone")});
nodes.reset.addEventListener("click",()=>{stage="ready";render();setStatus("restart")});
document.addEventListener("hexguard:language",event=>{language=event.detail.language;const current=stage==="ready"?"ready":stage==="audited"?"audited":stage==="preview"?"preview":stage==="cancelled"?"cancelled":stage==="applied"?"applied":"undone";setStatus(current)});
render();
})();