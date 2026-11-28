# T1-Bot — Panel de auto-roles

Bot de Discord que publica un panel de botones para que los miembros se asignen
y se quiten roles por si mismos. Los botones se generan dinamicamente a partir
de los roles del servidor y se resuelven en `interactionCreate`, asi que el
panel sigue funcionando aunque el bot se reinicie.

## Requisitos

- Node.js 20.6 o superior (solo para correrlo en local)
- Un bot creado en https://discord.com/developers/applications
- **Server Members Intent** activado en el portal (Bot -> Privileged Gateway Intents)
- El rol del bot **por encima** de los roles que va a repartir
- Permisos del bot: Gestionar roles, Ver canales, Enviar mensajes, Leer historial

## Invitar el bot

En OAuth2 -> URL Generator marca los scopes `bot` y `applications.commands`,
y los permisos de arriba. Abre la URL generada y autoriza en tu servidor.

## Uso local

```bash
npm install
cp .env.example .env      # en Windows: copy .env.example .env
# edita .env con tu token y el ID del servidor
node --env-file=.env index.js
```

Luego escribe `/panel-roles` en un canal del servidor.

## Despliegue con Docker / Portainer

El token se inyecta como variable de entorno, nunca dentro de la imagen.

```bash
docker compose up -d --build
docker compose logs -f
```

En Portainer: **Stacks -> Add stack -> Repository**, apunta a este repo, deja
`docker-compose.yml` como compose path y define `DISCORD_TOKEN` y `GUILD_ID`
en la seccion **Environment variables**. Pulsa **Deploy the stack**.

`restart: unless-stopped` hace que el contenedor se levante solo si el host
reinicia o si el proceso muere. El bot es stateless: no necesita volumenes.

## Comportamiento

- Un clic asigna el rol; volver a pulsar el mismo boton lo quita (toggle).
- Las respuestas son efimeras: solo las ve quien hizo clic.
- Con mas de 20 roles aparece paginacion (Anterior / Siguiente).
- Se excluyen `@everyone`, roles de bots/integraciones y roles con permisos
  peligrosos (Administrador, Gestionar servidor, Gestionar roles, Expulsar,
  Banear, Gestionar webhooks).
- Un candado en memoria evita que el mismo usuario dispare dos toggles a la vez.

## Notas

- Corre **una sola instancia** con el mismo token. Dos procesos reciben el mismo
  clic y solo uno puede responder: el otro lanza `10062 Unknown interaction`.
- Si el panel dice "No hay roles asignables", casi siempre es la jerarquia:
  sube el rol del bot por encima de los roles que quieres ofrecer.
