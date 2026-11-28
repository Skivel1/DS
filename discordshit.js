import {
  Client,
  GatewayIntentBits,
  Events,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  MessageFlags,
  SlashCommandBuilder,
  REST,
  Routes,
} from 'discord.js';

// --- Red de seguridad: que ninguna promesa rechazada tumbe el proceso ---
process.on('unhandledRejection', (err) => {
  console.error('Error no manejado:', err?.message ?? err);
});
process.on('uncaughtException', (err) => {
  console.error('Excepcion no capturada:', err?.message ?? err);
});

const ROLE_PREFIX = 'role_toggle:';
const PAGE_PREFIX = 'role_page:';
const ROLES_PER_PAGE = 20; // 4 filas de 5; la 5a fila es para la navegacion

// Roles con estos permisos nunca se ofrecen como auto-rol
const DANGEROUS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ManageWebhooks,
];

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

// Candado en memoria: evita que el mismo usuario dispare dos toggles a la vez
const pending = new Set();

/** Roles que el bot puede y deberia entregar, de mayor a menor jerarquia. */
async function assignableRoles(guild) {
  const me = guild.members.me ?? (await guild.members.fetchMe());
  await guild.roles.fetch(); // refresca la cache por si se crearon roles nuevos
  return [...guild.roles.cache.values()]
    .filter((r) => r.id !== guild.id)                       // fuera @everyone
    .filter((r) => !r.managed)                              // fuera roles de bots/integraciones
    .filter((r) => r.position < me.roles.highest.position)  // no podemos subir por encima nuestro
    .filter((r) => !DANGEROUS.some((p) => r.permissions.has(p)))
    .sort((a, b) => b.position - a.position);
}

function buildView(roles, page) {
  const totalPages = Math.max(1, Math.ceil(roles.length / ROLES_PER_PAGE));
  page = Math.min(Math.max(page, 0), totalPages - 1);
  const chunk = roles.slice(page * ROLES_PER_PAGE, (page + 1) * ROLES_PER_PAGE);

  const rows = [];
  for (let i = 0; i < chunk.length; i += 5) {
    const row = new ActionRowBuilder();
    for (const role of chunk.slice(i, i + 5)) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`${ROLE_PREFIX}${role.id}`)
          .setLabel(role.name.slice(0, 80))
          .setStyle(ButtonStyle.Secondary),
      );
    }
    rows.push(row);
  }

  if (totalPages > 1) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`${PAGE_PREFIX}${page - 1}`)
          .setLabel('◀ Anterior')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(page === 0),
        new ButtonBuilder()
          .setCustomId(`${PAGE_PREFIX}${page + 1}`)
          .setLabel('Siguiente ▶')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(page >= totalPages - 1),
      ),
    );
  }

  return { rows, page, totalPages };
}

const panelText = (page, totalPages) =>
  '**Elige tus roles**\n' +
  'Pulsa un boton para recibir el rol y vuelve a pulsarlo para quitartelo.\n' +
  `Pagina ${page + 1} de ${totalPages}`;

const panelCommand = new SlashCommandBuilder()
  .setName('panel-roles')
  .setDescription('Publica el panel de auto-roles')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setDMPermission(false);

client.once(Events.ClientReady, async (c) => {
  try {
    const rest = new REST().setToken(process.env.DISCORD_TOKEN);
    const body = [panelCommand.toJSON()];
    if (process.env.GUILD_ID) {
      await rest.put(
        Routes.applicationGuildCommands(c.user.id, process.env.GUILD_ID),
        { body },
      );
      console.log(`Comandos registrados en el servidor ${process.env.GUILD_ID}`);
    } else {
      await rest.put(Routes.applicationCommands(c.user.id), { body });
      console.log('Comandos registrados globalmente (puede tardar hasta 1 hora)');
    }
  } catch (err) {
    console.error('No pude registrar los comandos:', err.message);
    console.error('Revisa que GUILD_ID sea el ID real y que el bot este en ese servidor.');
  }
  console.log(`Conectado como ${c.user.tag}`);
});

client.on(Events.Error, (err) => console.error('Error del cliente:', err.message));
client.on(Events.Warn, (msg) => console.warn('Aviso:', msg));

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    // --- Comando /panel-roles ---
    if (interaction.isChatInputCommand() && interaction.commandName === 'panel-roles') {
      if (!interaction.guild) {
        return interaction.reply({
          content: 'Este comando solo funciona dentro de un servidor.',
          flags: MessageFlags.Ephemeral,
        });
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const roles = await assignableRoles(interaction.guild);
      if (roles.length === 0) {
        return interaction.editReply({
          content: 'No hay roles asignables: revisa la jerarquia y los permisos.',
        });
      }

      const { rows, page, totalPages } = buildView(roles, 0);

      try {
        await interaction.channel.send({
          content: panelText(page, totalPages),
          components: rows,
        });
      } catch (err) {
        console.error('No pude publicar el panel:', err.message);
        return interaction.editReply({
          content:
            'No tengo permiso para escribir en este canal. Dame **Ver canal** y ' +
            '**Enviar mensajes** aqui, o usa `/panel-roles` en otro canal.',
        });
      }

      return interaction.editReply({ content: 'Panel publicado.' });
    }

    if (!interaction.isButton()) return;
    const cid = interaction.customId;
    if (!cid.startsWith(ROLE_PREFIX) && !cid.startsWith(PAGE_PREFIX)) return;
    if (!interaction.guild) return;

    // --- Navegacion de paginas ---
    if (cid.startsWith(PAGE_PREFIX)) {
      const page = Number.parseInt(cid.split(':')[1], 10);
      if (Number.isNaN(page)) return;

      await interaction.deferUpdate(); // congela el reloj de 3 segundos

      const roles = await assignableRoles(interaction.guild);
      const view = buildView(roles, page);
      return interaction.editReply({
        content: panelText(view.page, view.totalPages),
        components: view.rows,
      });
    }

    // --- Toggle de rol ---
    const roleId = cid.split(':')[1];
    const role = interaction.guild.roles.cache.get(roleId);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!role) {
      return interaction.editReply({
        content: 'Ese rol ya no existe, avisa a un admin.',
      });
    }

    const me = interaction.guild.members.me ?? (await interaction.guild.members.fetchMe());
    if (role.position >= me.roles.highest.position) {
      return interaction.editReply({
        content: 'Ese rol esta por encima del mio, no puedo gestionarlo.',
      });
    }

    const member = interaction.member;

    // Candado por usuario: si ya hay una operacion en curso, no la duplicamos
    if (pending.has(member.id)) {
      return interaction.editReply({
        content: 'Espera un segundo, estoy procesando tu clic anterior.',
      });
    }
    pending.add(member.id);

    try {
      if (member.roles.cache.has(role.id)) {
        await member.roles.remove(role, 'Auto-rol (toggle)');
        return interaction.editReply({ content: `Te quite **${role.name}**.` });
      }
      await member.roles.add(role, 'Auto-rol (boton)');
      return interaction.editReply({ content: `Listo, ya tienes **${role.name}**.` });
    } catch (err) {
      console.error('Error gestionando el rol:', err.message);
      return interaction.editReply({
        content:
          'No tengo permisos para gestionar ese rol. Revisa que mi rol este por ' +
          'encima de el y que tenga el permiso **Gestionar roles**.',
      });
    } finally {
      pending.delete(member.id); // se libera siempre, incluso si falla
    }
  } catch (err) {
    // Ultimo recurso: si algo revienta antes del defer, avisa sin tumbar el bot
    console.error('Error en la interaccion:', err.message);
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content: 'Algo salio mal, intentalo de nuevo.' });
      } else {
        await interaction.reply({
          content: 'Algo salio mal, intentalo de nuevo.',
          flags: MessageFlags.Ephemeral,
        });
      }
    } catch {
      /* si ni esto se puede, se ignora */
    }
  }
});

// --- Apagado limpio: Portainer/Docker manda SIGTERM al detener el contenedor ---
const shutdown = async (signal) => {
  console.log(`${signal} recibido, cerrando el bot...`);
  try {
    await client.destroy();
  } catch (err) {
    console.error('Error al cerrar:', err.message);
  }
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

client.login(process.env.DISCORD_TOKEN);
