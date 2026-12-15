import type{Finding,GuildSnapshot,Rule,AuditCategory}from"./types.js";import{RULES,CATEGORY_BY_RULE}from"./rules/index.js";
export interface AuditResult{score:number;findings:Finding[]}
const CATEGORY_CAPS:Record<AuditCategory,{critical:number;warning:number}>={roles:{critical:18,warning:12},channels:{critical:18,warning:10},bots:{critical:18,warning:10},webhooks:{critical:15,warning:8},settings:{critical:15,warning:10}};
export function calculateScore(findings:Finding[]):number{
 const totals:Record<AuditCategory,number>={roles:0,channels:0,bots:0,webhooks:0,settings:0};
 const critical:Record<AuditCategory,number>={roles:0,channels:0,bots:0,webhooks:0,settings:0};
 const warning:Record<AuditCategory,number>={roles:0,channels:0,bots:0,webhooks:0,settings:0};
 for(const f of findings){const category=f.category??CATEGORY_BY_RULE[f.rule]??"settings";if(f.severity==="critical")critical[category]+=Math.max(1,f.weight??1);else if(f.severity==="warning")warning[category]+=Math.max(1,f.weight??1);}
 for(const category of Object.keys(totals) as AuditCategory[])totals[category]=Math.min(CATEGORY_CAPS[category].critical,critical[category]*6)+Math.min(CATEGORY_CAPS[category].warning,warning[category]*2);
 return Math.max(0,Math.min(100,Math.round(100-Object.values(totals).reduce((sum,value)=>sum+value,0))));
}
export function runAudit(g:GuildSnapshot,rules:Rule[]=RULES):AuditResult{
 const findings:Finding[]=[];
 for(const r of rules){try{findings.push(...r.run(g).map(f=>({...f,category:f.category??CATEGORY_BY_RULE[f.rule]??"settings"})))}catch(e){findings.push({rule:r.id,severity:"warning",title:"No se pudo comprobar: "+r.name,detail:String(e)})}}
 const unique=new Map<string,Finding>();
 for(const f of findings){const key=[f.rule,f.title,f.category??""].join("|");if(!unique.has(key))unique.set(key,f)}
 const result=[...unique.values()];
 return{score:calculateScore(result),findings:result};
}
export function filterFindings(findings:Finding[],category:AuditCategory){return findings.filter(f=>f.category===category)}
