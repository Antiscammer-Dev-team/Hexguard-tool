# Hexguard
Bot de auditoría de seguridad de Discord, solo lectura.

Requiere Node.js 20+, bot de Discord y Server Members Intent activado. Presence Intent es opcional para la detección offline.

Copia .env.example a .env y define DISCORD_TOKEN, CLIENT_ID y GUILD_ID. Nunca subas el token.

```sh
npm install
npm run typecheck && npm test && npm run build
npm run deploy:dev # registro inmediato en GUILD_ID
npm run deploy:global # registro global, propagación gradual
npm run dev
```

/audit requiere Gestionar servidor. Reglas v0.1.0: bots con Administrator; roles gestionados de bots por encima del admin humano superior; @everyone peligroso; canales staff expuestos (heurística de nombre); exceso/solapamiento de bots; bots offline (Presence Intent); nivel de verificación. Discord no permite consultar comandos de otras aplicaciones; openStaffCommands se aplaza a v0.2. La auditoría no modifica ni almacena datos.