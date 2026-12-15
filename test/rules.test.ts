import{describe,it,expect}from"vitest";import{messyGuild,cleanGuild}from"./fixtures.js";import{runAudit,calculateScore}from"../src/audit.js";import{RULES}from"../src/rules/index.js";import{botAdministrator}from"../src/rules/botAdministrator.js";import{botRoleAboveAdmin}from"../src/rules/botRoleAboveAdmin.js";import{everyoneDangerous}from"../src/rules/everyoneDangerous.js";import{exposedStaffChannels}from"../src/rules/exposedStaffChannels.js";import{botBloat}from"../src/rules/botBloat.js";import{offlineBots}from"../src/rules/offlineBots.js";import{configurationCoverage}from"../src/rules/configurationCoverage.js";
describe("Auditoría de configuración",()=>{const g=messyGuild();it("incluye las reglas base y la cobertura ampliada",()=>{expect(RULES).toHaveLength(6);expect(RULES.some(r=>r.id==="configuration-coverage")).toBe(true)});it("detecta bot administrador",()=>expect(botAdministrator.run(g)[0].severity).toBe("critical"));it("compara rol gestionado del bot con admin humano",()=>{expect(botRoleAboveAdmin.run(g)[0].title).toContain("Security Core");const x={...g,roles:g.roles.map(r=>r.id==="sec"?{...r,botId:undefined}:r)};expect(botRoleAboveAdmin.run(x).some(f=>f.severity==="critical")).toBe(false)});it("detecta permisos peligrosos en everyone",()=>expect(everyoneDangerous.run(g)[0].severity).toBe("critical"));it("detecta staff visible",()=>expect(exposedStaffChannels.run(g)[0].detail).toContain("#staff-logs"));it("detecta bots duplicados y exceso",()=>{const t=botBloat.run(g).map(f=>f.title);expect(t).toContain("5 bots para 2 humanos");expect(t.some(x=>x.includes("moderación"))).toBe(true)});it("excluye Hexguard",()=>{const x={...g,members:[...g.members,{id:"hex",name:"Hexguard",bot:true,roleIds:[]}]};expect(botBloat.run(x).some(f=>f.title==="5 bots para 2 humanos")).toBe(true)});it("omite offline sin presencias",()=>expect(offlineBots.run(cleanGuild())).toEqual([]));it("servidor de referencia sin riesgos puntúa 100",()=>expect(runAudit(cleanGuild()).score).toBe(100));it("aísla fallos de reglas",()=>expect(runAudit(cleanGuild(),[{id:"x",name:"rota",run(){throw Error("boom")}}]).findings[0].title).toContain("No se pudo comprobar"));it("agrupa los permisos sensibles de un rol vacío en un hallazgo informativo",()=>{
 const base=cleanGuild();const admin={id:"empty-admin",name:"Admin",position:10,permissions:["ManageGuild","ManageRoles","ManageChannels","MentionEveryone","BanMembers"],managed:false,memberCount:0};
 const findings=configurationCoverage.run({...base,roles:[...base.roles,admin]});
 const roleFindings=findings.filter(f=>f.rule==="role-permissions"&&f.title.includes("Admin"));
 expect(roleFindings).toHaveLength(1);expect(roleFindings[0].severity).toBe("info");
 expect(roleFindings[0].detail).toContain("Manage Server");expect(roleFindings[0].detail).toContain("Ban Members");
});
it("no clasifica changelog ni release-notes como staff y permite anuncios de solo lectura",()=>{
 const base=cleanGuild();const g={...base,roles:base.roles.map(r=>r.id===base.id?{...r,permissions:["ViewChannel"]}:r),channels:[{id:"ch",name:"changelog",overwrites:[]},{id:"rn",name:"release-notes",overwrites:[]},{id:"st",name:"staff",overwrites:[]}]};
 const findings=configurationCoverage.run(g).filter(f=>f.rule==="staff-overwrites");
 expect(findings).toHaveLength(1);expect(findings[0].severity).toBe("ok");
});
it("marca mod-logs solo si @everyone puede verlo y escribir",()=>{
 const base=cleanGuild();const g={...base,roles:base.roles.map(r=>r.id===base.id?{...r,permissions:["ViewChannel","SendMessages"]}:r),channels:[{id:"st",name:"mod-logs",overwrites:[]}]};
 const finding=configurationCoverage.run(g).find(f=>f.rule==="staff-overwrites");expect(finding?.severity).toBe("critical");
});
it("clasifica la ausencia de 2FA como aviso",()=>{
 const finding=configurationCoverage.run({...cleanGuild(),mfaLevel:0}).find(f=>f.rule==="moderator-2fa");expect(finding?.severity).toBe("warning");
});
it("fixture realista con Admin vacío, changelog de solo lectura y sin 2FA supera 70 puntos",()=>{
 const base=cleanGuild();const admin={id:"empty-admin",name:"Admin",position:10,permissions:["ManageGuild","ManageRoles","ManageChannels","MentionEveryone","BanMembers"],managed:false,memberCount:0};
 const g={...base,mfaLevel:0,roles:[...base.roles,admin],channels:[{id:"ch",name:"changelog",overwrites:[]}]};const result=runAudit(g);
 expect(result.score).toBeGreaterThan(70);expect(result.findings.filter(f=>f.rule==="staff-overwrites"&&f.severity!=="ok")).toHaveLength(0);
 expect(result.findings.filter(f=>f.rule==="role-permissions"&&f.title.includes("Admin"))).toHaveLength(1);
});
it("limita la penalización de avisos por categoría",()=>{
 const many=Array.from({length:30},(_,i)=>({rule:"minor-"+i,severity:"warning" as const,title:"minor "+i,detail:"",category:"settings" as const}));
 expect(calculateScore(many)).toBeGreaterThanOrEqual(90);
});
})