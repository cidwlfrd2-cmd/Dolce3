require('dotenv').config();

const {
  ChannelType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');
const {
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  VoiceConnectionStatus,
} = require('@discordjs/voice');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { OrderStore, ORDER_ACTIVE_DURATION_MS, VOUCH_WINDOW_MS } = require('./store');
const {
  orderButtons,
  orderContainer,
  orderMessagePayload,
  orderStatusText,
  orderCompletionReminderEmbed,
  multiplicationContainer,
  paymentReminderContainer,
  paymentMethodContainer,
  trudisPaymentContainer,
  vouchEmbed,
  warrantyActivatedContainer,
  vouchPreviewButtons,
  voidedOrderMessage,
  openShopContainer,
  giveawayContainer,
  helpEmbed,
  queueConfirmationMessage,
  tipMessage,
  SHOP_ANNOUNCEMENT_ROLE_ID,
  dmsOrderMessage,
  dmsOrderProductButtons,
  dmsOrderFormModal,
  dmsOrderFormButtons,
} = require('./embeds');
const { createProofCollage } = require('./vouch-proofs');
const { orderReference } = require('./order-reference');
const { parseDmsOrderForm, parseDmsPremsForm } = require('./dms-order-form');
const { calculateExpression } = require('./multiplication');
const { replyThenDeleteCommand } = require('./message-command-actions');
const {
  sendV2,
  standardPayload,
  v2Payload,
  wrapInteractionResponses,
  wrapMessageResponses,
} = require('./v2-messages');
const commands = require('./commands');
const { parseGiveawayDuration, selectGiveawayWinners } = require('./giveaway-utils');
const {
  memberHasRole,
  interactionHasCurrentRole,
  isOrderStaff,
  isStaff,
  hasConfiguredOwnerRole,
} = require('./permissions');
const {
  getMemberRoleSnapshot,
  restoreMemberRoles,
  setVoidedRole,
} = require('./voided-role');
const { sendVoidedOrderNotification } = require('./voided-order-notification');

const store = new OrderStore();
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});
const stickyRefreshes = new Map();
const scheduledVoidChecks = new Map();
const VOID_NOTIFICATION_RETRY_MS = 5 * 60 * 1000;
const scheduledOrderExpirations = new Map();
const scheduledGiveawayEnds = new Map();
const pendingDmsOrderForms = new Map();
const DMS_ORDER_FORM_DURATION_MS = 15 * 60 * 1000;

async function connectToVoiceChannel(guild, channel) {
  const existing = getVoiceConnection(guild.id);
  if (existing?.joinConfig.channelId === channel.id && existing.state.status !== VoiceConnectionStatus.Destroyed) {
    await entersState(existing, VoiceConnectionStatus.Ready, 20_000);
    return existing;
  }
  existing?.destroy();

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: true,
  });
  connection.on('error', (error) => console.error(`Voice connection error in guild ${guild.id}:`, error));
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    return connection;
  } catch (error) {
    connection.destroy();
    throw error;
  }
}

async function restoreConfiguredVoiceChannels() {
  const guildSettings = store.read().settings ?? {};
  for (const [guildId, settings] of Object.entries(guildSettings)) {
    if (!settings.voiceChannelId) continue;
    const guild = client.guilds.cache.get(guildId);
    if (!guild) continue;
    try {
      const channel = await guild.channels.fetch(settings.voiceChannelId);
      if (channel?.type !== ChannelType.GuildVoice) {
        throw new Error('Configured channel is not a voice channel.');
      }
      await connectToVoiceChannel(guild, channel);
      console.log(`Rejoined voice channel ${channel.name} in guild ${guildId}`);
    } catch (error) {
      console.error(`Could not restore voice connection in guild ${guildId}:`, error);
    }
  }
}

async function handleDmsOrderFormSubmit(interaction) {
  if (!hasConfiguredOwnerRole(interaction, store.getSettings(interaction.guildId))) {
    return interaction.reply({ content: 'Only the configured `/setowner` role can send order messages.', ephemeral: true });
  }
  const [, , formId, startItemText] = interaction.customId.split(':');
  const form = pendingDmsOrderForms.get(formId);
  const startItemNumber = Number(startItemText);
  if (!form || form.expiresAt <= Date.now()) {
    pendingDmsOrderForms.delete(formId);
    return interaction.reply({ content: 'This order form expired. Run `/dmsorder` again to start a new one.', ephemeral: true });
  }
  if (form.staffId !== interaction.user.id) {
    return interaction.reply({ content: 'Only the staff member who started this order form can submit it.', ephemeral: true });
  }
  if (form.nextItemNumber !== startItemNumber) {
    return interaction.reply({ content: 'This order form step is no longer active. Use the latest form to continue.', ephemeral: true });
  }
  if (![1, 3, 5].includes(startItemNumber)) {
    return interaction.reply({ content: 'This order form step is not valid. Run `/dmsorder` again to start a new one.', ephemeral: true });
  }
  if (form.product === 'PREMS') {
    const parsed = parseDmsPremsForm({
      premName: interaction.fields.fields.get('prem-name')?.value ?? '',
      email: interaction.fields.fields.get('prem-email')?.value ?? '',
      password: interaction.fields.fields.get('prem-password')?.value ?? '',
    });
    if (parsed.error) {
      return interaction.reply({ content: parsed.error, ephemeral: true });
    }
    form.orders = [parsed.value];
    form.nextItemNumber = 6;
    form.expiresAt = Date.now() + DMS_ORDER_FORM_DURATION_MS;
    return interaction.reply({
      content: 'PREMS details saved. Submit the order DM when ready.',
      components: [dmsOrderFormButtons(formId, form.nextItemNumber, form.product)],
      ephemeral: true,
    });
  }
  const pairCount = Math.min(2, 6 - startItemNumber);
  const parsed = parseDmsOrderForm(Array.from({ length: pairCount }, (_, index) => {
    const itemNumber = startItemNumber + index;
    return {
      item: interaction.fields.fields.get(`item${itemNumber}`)?.value ?? '',
      link: interaction.fields.fields.get(`link${itemNumber}`)?.value ?? '',
    };
  }), startItemNumber);
  if (parsed.error) {
    return interaction.reply({ content: parsed.error, ephemeral: true });
  }
  form.orders.push(...parsed.value);
  form.nextItemNumber = startItemNumber + pairCount;
  form.expiresAt = Date.now() + DMS_ORDER_FORM_DURATION_MS;
  return interaction.reply({
    content: `Added ${parsed.value.length === 1 ? '1 item' : `${parsed.value.length} items`}. Add more items or ${['NAYTRO', 'DEKOR'].includes(form.product) ? 'submit' : 'send the order DM'}.`,
    components: [dmsOrderFormButtons(formId, form.nextItemNumber, form.product)],
    ephemeral: true,
  });
}

async function handleDmsOrderFormButton(interaction) {
  const [, action, formId, nextItemText] = interaction.customId.split(':');
  const form = pendingDmsOrderForms.get(formId);
  if (!form || form.expiresAt <= Date.now()) {
    pendingDmsOrderForms.delete(formId);
    return interaction.reply({ content: 'This order form expired. Run `/dmsorder` again to start a new one.', ephemeral: true });
  }
  if (!hasConfiguredOwnerRole(interaction, store.getSettings(interaction.guildId))
    || form.staffId !== interaction.user.id) {
    return interaction.reply({ content: 'Only the configured `/setowner` role and the staff member who started this form can continue it.', ephemeral: true });
  }
  form.expiresAt = Date.now() + DMS_ORDER_FORM_DURATION_MS;
  if (action === 'product') {
    if (!['NAYTRO', 'PREMS', 'DEKOR'].includes(nextItemText)) {
      return interaction.reply({ content: 'This product selection is not valid.', ephemeral: true });
    }
    form.product = nextItemText;
    return interaction.showModal(dmsOrderFormModal(formId, 1, form.product));
  }
  if (action === 'next') {
    const nextItemNumber = Number(nextItemText);
    if (form.nextItemNumber !== nextItemNumber || nextItemNumber > 5) {
      return interaction.reply({ content: 'This order form step is no longer active. Use the latest form to continue.', ephemeral: true });
    }
    return interaction.showModal(dmsOrderFormModal(formId, nextItemNumber, form.product));
  }
  if (action !== 'send') {
    return interaction.reply({ content: 'This order form action is not valid.', ephemeral: true });
  }
  if (form.sending) {
    return interaction.reply({ content: 'This order DM is already being sent.', ephemeral: true });
  }
  form.sending = true;
  await interaction.deferReply({ ephemeral: true });
  try {
    const user = await client.users.fetch(form.buyerId);
    const orderMessagePayload = {
      content: dmsOrderMessage(form.orders, form.product),
      allowedMentions: { parse: [] },
      flags: MessageFlags.SuppressEmbeds,
    };
    const payload = ['NAYTRO', 'DEKOR'].includes(form.product)
      ? orderMessagePayload
      : standardPayload(orderMessagePayload);
    await sendV2(user, payload);
    pendingDmsOrderForms.delete(formId);
    return interaction.editReply({ content: `Order message sent to ${user}.` });
  } catch (error) {
    form.sending = false;
    throw error;
  }
}

function scheduleVoidCheckForOrder(order, delayOverride = null) {
  if (!order
    || order.status !== 'completed'
    || (order.voidedAt && order.warrantyVoidNotifiedAt)) return;
  const notificationPending = Boolean(order.voidedAt);
  const settings = store.getSettings(order.guildId);
  if (notificationPending && !settings?.voidedChannelId) return;
  const finishedAt = order.finishedAt ? new Date(order.finishedAt).getTime() : Date.now();
  const delay = delayOverride
    ?? (notificationPending ? 0 : Math.max(0, finishedAt + 12 * 60 * 60 * 1000 - Date.now()));
  if (scheduledVoidChecks.has(order.id)) return;
  const timeoutId = setTimeout(async () => {
    scheduledVoidChecks.delete(order.id);
    const currentOrder = store.getOrder(order.id);
    if (!currentOrder || currentOrder.status !== 'completed') return;
    const voidReason = 'No Vouch = Voided';
    if (!currentOrder.voidedAt) {
      const vouchDeadline = finishedAt + VOUCH_WINDOW_MS;
      if (store.hasVouchWithinWindow(currentOrder.guildId, currentOrder.customerId, finishedAt, vouchDeadline)) return;
      if (!store.markOrderVoided(currentOrder.id, voidReason)) return;
      try {
        await updateVoidedRole(currentOrder.guildId, currentOrder.customerId, true);
      } catch (error) {
        console.error(`Could not assign the voided role for order ${currentOrder.id}:`, error);
      }
    }

    const updatedOrder = store.getOrder(currentOrder.id);
    const currentSettings = store.getSettings(currentOrder.guildId);
    if (!updatedOrder.warrantyVoidNotifiedAt) {
      if (currentSettings?.voidedChannelId) {
        try {
          await sendVoidedOrderNotification(updatedOrder, { client, settings: currentSettings });
          store.markWarrantyVoidNotified(updatedOrder.id);
        } catch (error) {
          console.error(`Could not post void notification for order ${updatedOrder.id}:`, error);
          scheduleVoidCheckForOrder(updatedOrder, VOID_NOTIFICATION_RETRY_MS);
        }
      } else {
        console.error(`Could not post void notification for order ${updatedOrder.id}: no voided channel is configured.`);
      }
    }
  }, delay);
  scheduledVoidChecks.set(order.id, timeoutId);
}

function schedulePendingVoidNotifications(guildId) {
  for (const order of store.listCompleted(guildId)) {
    if (order.voidedAt && !order.warrantyVoidNotifiedAt) {
      scheduleVoidCheckForOrder(order);
    }
  }
}

async function updateVoidedRole(guildId, userId, enabled) {
  const roleId = store.getSettings(guildId)?.voidedRoleId;
  if (!roleId) return;
  await updateMemberRole(guildId, userId, roleId, enabled, 'voided');
}

async function snapshotOrderCustomerRoles(order) {
  try {
    const guild = await client.guilds.fetch(order.guildId);
    const currentRoleIds = await getMemberRoleSnapshot(guild, order.customerId);
    const voidedRoleId = store.getSettings(order.guildId)?.voidedRoleId;
    const hadVoidedRole = voidedRoleId && currentRoleIds.includes(voidedRoleId);
    const previousSnapshot = hadVoidedRole
      ? store.getLatestCustomerRoleSnapshot(order.guildId, order.customerId)
      : null;
    const roleIds = previousSnapshot
      ?? currentRoleIds.filter((roleId) => roleId !== voidedRoleId);
    store.setOrderRoleSnapshot(order.id, roleIds);
  } catch (error) {
    console.error(`Could not save roles for customer ${order.customerId} on order ${order.id}:`, error);
  }
}

async function restoreOrderCustomerRoles(order) {
  if (Array.isArray(order.rolesBeforeCompletion)) {
    try {
      const guild = await client.guilds.fetch(order.guildId);
      await restoreMemberRoles(guild, order.customerId, order.rolesBeforeCompletion);
    } catch (error) {
      console.error(`Could not restore roles for customer ${order.customerId} from order ${order.id}:`, error);
    }
    return;
  }

  await updateMemberRole(
    order.guildId,
    order.customerId,
    SHOP_ANNOUNCEMENT_ROLE_ID,
    true,
    'shop announcement',
  );
}

async function restoreVoidedOrderCustomerRoles(order) {
  const roleId = store.getSettings(order.guildId)?.voidedRoleId;
  if (!roleId) return;
  try {
    const guild = await client.guilds.fetch(order.guildId);
    if (!await setVoidedRole(guild, roleId, order.customerId, false)) return;
  } catch (error) {
    console.error(`Could not remove voided role ${roleId} for customer ${order.customerId}:`, error);
    return;
  }
  await restoreOrderCustomerRoles(order);
}

async function updateMemberRole(guildId, userId, roleId, enabled, roleLabel) {
  if (!roleId) return;
  try {
    const guild = await client.guilds.fetch(guildId);
    await setVoidedRole(guild, roleId, userId, enabled);
  } catch (error) {
    const action = enabled ? 'assign' : 'remove';
    console.error(`Could not ${action} ${roleLabel} role ${roleId} for user ${userId}:`, error);
  }
}

function scheduleOrderExpiration(order) {
  if (!order || !['pending', 'claimed'].includes(order.status) || scheduledOrderExpirations.has(order.id)) return;
  const createdAt = new Date(order.createdAt).getTime();
  if (!Number.isFinite(createdAt)) return;
  const delay = Math.max(0, createdAt + ORDER_ACTIVE_DURATION_MS - Date.now());
  const timeoutId = setTimeout(async () => {
    scheduledOrderExpirations.delete(order.id);
    try {
      store.listActive(order.guildId);
      const currentOrder = store.getOrder(order.id);
      if (currentOrder?.status === 'expired') await refreshOrderMessage(currentOrder);
    } catch (error) {
      console.error(`Could not expire order ${order.id}:`, error);
    }
  }, delay);
  scheduledOrderExpirations.set(order.id, timeoutId);
}

async function finishGiveaway(guildId, giveawayId) {
  const giveaway = store.getGiveaway(guildId, giveawayId);
  if (!giveaway || giveaway.status !== 'active') return null;
  const winners = selectGiveawayWinners(giveaway.entrants, giveaway.winnerCount);
  const endedGiveaway = store.endGiveaway(guildId, giveawayId, winners);
  if (!endedGiveaway) return null;
  scheduledGiveawayEnds.delete(giveawayId);
  try {
    const channel = await client.channels.fetch(endedGiveaway.channelId);
    if (!channel || channel.guildId !== guildId || !channel.isTextBased()) {
      throw new Error(`Giveaway channel ${endedGiveaway.channelId} is unavailable.`);
    }
    const message = await channel.messages.fetch(endedGiveaway.messageId);
    await message.edit({
      components: [giveawayContainer(endedGiveaway, true)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
    await sendV2(channel, {
      content: winners.length
        ? `🎉 Congratulations ${winners.map((id) => `<@${id}>`).join(', ')}! You won **${endedGiveaway.prize}**.`
        : `The giveaway for **${endedGiveaway.prize}** ended with no eligible entrants.`,
      allowedMentions: { users: winners },
    });
    return endedGiveaway;
  } catch (error) {
    console.error(`Could not publish results for giveaway ${giveawayId}:`, error);
    throw error;
  }
}

function scheduleGiveawayEnd(giveaway) {
  if (!giveaway || giveaway.status !== 'active' || scheduledGiveawayEnds.has(giveaway.id)) return;
  const delay = Math.max(0, new Date(giveaway.endsAt).getTime() - Date.now());
  const timeoutId = setTimeout(() => {
    scheduledGiveawayEnds.delete(giveaway.id);
    if (Date.now() < new Date(giveaway.endsAt).getTime()) {
      scheduleGiveawayEnd(giveaway);
      return;
    }
    finishGiveaway(giveaway.guildId, giveaway.id).catch((error) => {
      console.error(`Could not automatically end giveaway ${giveaway.id}:`, error);
    });
  }, Math.min(delay, 2_147_000_000));
  scheduledGiveawayEnds.set(giveaway.id, timeoutId);
}

function canManageGiveaways(interaction) {
  const settings = store.getSettings(interaction.guildId);
  const managerRoleIds = [settings?.adminRoleId, settings?.ownerRoleId].filter(Boolean);
  return managerRoleIds.length
    ? managerRoleIds.some((roleId) => memberHasRole(interaction, roleId))
      || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    : isStaff(interaction, settings);
}

async function handleGiveawayButton(interaction) {
  const [, action, giveawayId] = interaction.customId.split(':');
  if (action !== 'enter') {
    return interaction.reply({ content: 'This giveaway action is not valid.', ephemeral: true });
  }
  const giveaway = store.getGiveaway(interaction.guildId, giveawayId);
  if (!giveaway || giveaway.status !== 'active') {
    return interaction.reply({ content: 'This giveaway has ended or is unavailable.', ephemeral: true });
  }
  if (store.isBannedFromGiveaways(interaction.guildId, interaction.user.id)) {
    return interaction.reply({ content: 'You are not allowed to enter giveaways in this server.', ephemeral: true });
  }
  if (giveaway.roleIds?.length
    && !giveaway.roleIds.some((roleId) => memberHasRole(interaction, roleId))) {
    return interaction.reply({ content: 'You do not have an eligible role to enter this giveaway.', ephemeral: true });
  }
  if (giveaway.messageCount
    && store.getMessageCount(interaction.guildId, giveaway.messageChannelId, interaction.user.id) < giveaway.messageCount) {
    return interaction.reply({
      content: `You need at least ${giveaway.messageCount} tracked messages in <#${giveaway.messageChannelId}> to enter.`,
      ephemeral: true,
    });
  }
  if (!store.addGiveawayEntrant(interaction.guildId, giveawayId, interaction.user.id)) {
    return interaction.reply({ content: 'You have already entered this giveaway.', ephemeral: true });
  }
  const updatedGiveaway = store.getGiveaway(interaction.guildId, giveawayId);
  await interaction.message.edit({
    components: [giveawayContainer(updatedGiveaway)],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  });
  return interaction.reply({ content: 'You entered the giveaway!', ephemeral: true });
}

async function restoreScheduledVoidChecks() {
  const state = store.read();
  for (const order of state.orders ?? []) {
    if (order.status === 'completed' && (!order.voidedAt || !order.warrantyVoidNotifiedAt)) {
      scheduleVoidCheckForOrder(order);
    }
  }
}

async function restoreScheduledOrderExpirations() {
  const initialState = store.read();
  for (const guildId of new Set((initialState.orders ?? []).map((order) => order.guildId))) {
    store.listActive(guildId);
  }
  const state = store.read();
  for (const order of state.orders ?? []) {
    if (['pending', 'claimed'].includes(order.status)) {
      scheduleOrderExpiration(order);
    } else if (order.status === 'expired') {
      try {
        await refreshOrderMessage(order);
      } catch (error) {
        console.error(`Could not refresh expired order ${order.id}:`, error);
      }
    }
  }
}

async function restoreScheduledGiveaways() {
  for (const giveaway of store.listActiveGiveaways()) {
    scheduleGiveawayEnd(giveaway);
  }
}

async function fetchGuildChannelById(guild, channelId) {
  if (!/^\d{17,20}$/.test(channelId ?? '')) {
    throw new Error('Enter a valid Discord channel ID.');
  }
  const channel = await guild.channels.fetch(channelId);
  if (!channel || channel.guildId !== guild.id) {
    throw new Error('The channel ID must belong to this server.');
  }
  return channel;
}

function canUseOrderButtons(interaction) {
  const settings = store.getSettings(interaction.guildId);
  if (!settings?.ownerRoleId) return isStaff(interaction, settings);
  return interaction.guild?.ownerId === interaction.user.id
    || memberHasRole(interaction, settings.ownerRoleId);
}

async function refreshOrderMessage(order) {
  if (!order.channelId || !order.messageId) return;
  const channel = await client.channels.fetch(order.channelId);
  const message = await channel.messages.fetch(order.messageId);
  if (message.flags.has(MessageFlags.IsComponentsV2)) {
    await message.edit({
      components: [orderContainer(order)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
  } else {
    await message.edit(v2Payload(standardPayload(orderMessagePayload(order))));
  }
}

async function deleteStickyPost(channel, messageId) {
  if (!messageId) return;
  try {
    const stickyPost = await channel.messages.fetch(messageId);
    await stickyPost.delete();
  } catch (error) {
    if (error.code !== 10008) throw error;
  }
}

async function refreshStickyMessage(message) {
  if (!message.guildId || message.author.bot || message.webhookId || !message.channel?.send) return;
  const { guildId, channelId } = message;
  const key = `${guildId}:${channelId}`;
  const previousRefresh = stickyRefreshes.get(key) ?? Promise.resolve();
  const refresh = previousRefresh.catch(() => {}).then(async () => {
    const stickyMessage = store.getStickyMessage(guildId, channelId);
    if (!stickyMessage) return;
    await deleteStickyPost(message.channel, stickyMessage.messageId);
    const postedMessage = await sendV2(message.channel, {
      content: stickyMessage.content,
      allowedMentions: { parse: [] },
    });
    store.setStickyMessage(guildId, channelId, stickyMessage.content, postedMessage.id);
  });
  stickyRefreshes.set(key, refresh);
  try {
    await refresh;
  } catch (error) {
    console.error(`Could not refresh sticky message in channel ${channelId}:`, error);
  } finally {
    if (stickyRefreshes.get(key) === refresh) stickyRefreshes.delete(key);
  }
}

async function handleCommand(interaction) {
  if (interaction.commandName === 'help') {
    return interaction.reply({
      embeds: [helpEmbed(commands)],
      allowedMentions: { parse: [] },
    });
  }

  if (interaction.commandName === 'join') {
    if (!interaction.inGuild()) {
      return interaction.reply({ content: 'Use `/join` in a server while connected to a voice channel.', ephemeral: true });
    }
    await interaction.deferReply({ ephemeral: true });
    const member = await interaction.guild.members.fetch(interaction.user.id);
    const channel = member.voice.channel;
    if (!channel || channel.type !== ChannelType.GuildVoice) {
      return interaction.editReply('Join a regular voice channel first, then run `/join`.');
    }
    await interaction.editReply('Checking voice channel access...');
    const botMember = await interaction.guild.members.fetchMe();
    const permissions = channel.permissionsFor(botMember);
    if (!permissions?.has(PermissionFlagsBits.ViewChannel)
      || !permissions.has(PermissionFlagsBits.Connect)) {
      return interaction.editReply('I need **View Channel** and **Connect** permissions in that voice channel.');
    }
    await interaction.editReply(`Connecting to **${channel.name}**...`);
    try {
      await connectToVoiceChannel(interaction.guild, channel);
    } catch (error) {
      console.error(`Could not join voice channel ${channel.id} in guild ${interaction.guildId}:`, error);
      return interaction.editReply('I could not connect to that voice channel. Check that the channel is available and I have permission to access it, then try again.');
    }
    try {
      store.setSettings(interaction.guildId, { voiceChannelId: channel.id });
    } catch (error) {
      console.error(`Joined voice channel ${channel.id} in guild ${interaction.guildId}, but could not save the setting:`, error);
      return interaction.editReply(`I joined **${channel.name}**, but could not save it for reconnection after a restart.`);
    }
    return interaction.editReply(`Joined **${channel.name}**. I’ll reconnect here after a restart.`);
  }

  if (interaction.commandName === 'setup') {
    const channel = interaction.options.getChannel('channel');
    const staffRole = interaction.options.getRole('staff_role');
    if (!channel.isTextBased() || !channel.messages) {
      return interaction.reply({ content: 'Choose a server text channel.', ephemeral: true });
    }
    store.setSettings(interaction.guildId, {
      channelId: channel.id,
      staffRoleId: staffRole?.id ?? null,
    });
    const roleText = staffRole ? ` Staff actions are limited to ${staffRole}.` : ' Staff actions require Manage Messages permission.';
    return interaction.reply({ content: `Order posts will be sent to ${channel}.${roleText}`, ephemeral: true });
  }

  if (interaction.commandName === 'set' && interaction.options.getSubcommand() === 'vouch') {
    const channel = interaction.options.getChannel('channel', true);
    store.setSettings(interaction.guildId, { vouchChannelId: channel.id });
    return interaction.reply({ content: `Vouches will be posted in ${channel}.`, ephemeral: true });
  }

  if (interaction.commandName === 'set' && interaction.options.getSubcommand() === 'voidvouch') {
    const channel = interaction.options.getChannel('channel', true);
    if (!channel.isTextBased() || typeof channel.send !== 'function' || channel.guildId !== interaction.guildId) {
      return interaction.reply({ content: 'Choose a text channel in this server.', ephemeral: true });
    }
    store.setSettings(interaction.guildId, { voidVouchChannelId: channel.id });
    return interaction.reply({ content: `Customers with voided orders can vouch in ${channel}.`, ephemeral: true });
  }

  if (interaction.commandName === 'tip' && interaction.options.getSubcommand() === 'channel') {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: 'Only a server administrator can set the tip channel.', ephemeral: true });
    }
    const channel = interaction.options.getChannel('channel', true);
    if (!channel.isTextBased() || typeof channel.send !== 'function' || channel.guildId !== interaction.guildId) {
      return interaction.reply({ content: 'Choose a text channel in this server.', ephemeral: true });
    }
    store.setSettings(interaction.guildId, { tipChannelId: channel.id });
    return interaction.reply({ content: `All tips will be posted in ${channel}.`, ephemeral: true });
  }

  if (interaction.commandName === 'set' && interaction.options.getSubcommand() === 'voided') {
    const channel = interaction.options.getChannel('channel', true);
    if (!channel.isTextBased() || typeof channel.send !== 'function' || channel.guildId !== interaction.guildId) {
      return interaction.reply({ content: 'Choose a text channel in this server.', ephemeral: true });
    }
    store.setSettings(interaction.guildId, { voidedChannelId: channel.id });
    schedulePendingVoidNotifications(interaction.guildId);
    return interaction.reply({ content: `Voided-order alerts will be posted in ${channel}.`, ephemeral: true });
  }

  if (interaction.commandName === 'set' && interaction.options.getSubcommand() === 'voided_role') {
    const role = interaction.options.getRole('role', true);
    store.setSettings(interaction.guildId, { voidedRoleId: role.id });
    return interaction.reply({ content: `${role} will be granted to members marked as voided.`, ephemeral: true });
  }

  if (interaction.commandName === 'setowner') {
    if (interaction.guild?.ownerId !== interaction.user.id) {
      return interaction.reply({ content: 'Only the server owner can set the order owner role.', ephemeral: true });
    }
    const role = interaction.options.getRole('role', true);
    store.setSettings(interaction.guildId, { ownerRoleId: role.id });
    return interaction.reply({ content: `${role} and the server owner can now use order buttons.`, ephemeral: true });
  }

  if (interaction.commandName === 'setadmin') {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: 'Only a server administrator can set the order role.', ephemeral: true });
    }
    const role = interaction.options.getRole('role', true);
    store.setSettings(interaction.guildId, { adminRoleId: role.id });
    return interaction.reply({ content: `${role} can now use /order and /claim.`, ephemeral: true });
  }

  if (interaction.commandName === 'setorder') {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: 'Only a server administrator can set the order channel.', ephemeral: true });
    }
    const channel = interaction.options.getChannel('channel', true);
    store.setSettings(interaction.guildId, { orderChannelId: channel.id });
    return interaction.reply({ content: `New orders will be posted in ${channel}.`, ephemeral: true });
  }

  if (interaction.commandName === 'voidedchannel') {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: 'Only server administrators can configure the voided channel.', ephemeral: true });
    }
    const channel = interaction.options.getChannel('channel', true);
    if (!channel.isTextBased() || typeof channel.send !== 'function' || channel.guildId !== interaction.guildId) {
      return interaction.reply({ content: 'Choose a text channel in this server.', ephemeral: true });
    }
    store.setSettings(interaction.guildId, { voidedChannelId: channel.id });
    schedulePendingVoidNotifications(interaction.guildId);
    return interaction.reply({ content: `Voided-order alerts will be posted in ${channel}.`, ephemeral: true });
  }

  if (interaction.commandName === 'order') {
    if (!isOrderStaff(interaction)) {
      return interaction.reply({ content: 'Only staff can submit orders.', ephemeral: true });
    }
    const settings = store.getSettings(interaction.guildId);
    await interaction.deferReply({ ephemeral: true });
    const customerId = interaction.user.id;
    let customerUsername;
    try {
      customerUsername = (await client.users.fetch(customerId)).username;
    } catch (error) {
      console.error(`Could not fetch username for order customer ${customerId}:`, error);
    }
    const configuredChannelId = settings?.orderChannelId ?? settings?.channelId;
    let channel = interaction.channel;
    if (configuredChannelId) {
      try {
        const configuredChannel = await client.channels.fetch(configuredChannelId);
        if (configuredChannel?.isTextBased() && typeof configuredChannel.send === 'function') {
          channel = configuredChannel;
        }
      } catch (error) {
        console.error(`Could not fetch configured order channel ${configuredChannelId}:`, error);
      }
    }
    if (!channel?.isTextBased() || typeof channel.send !== 'function') {
      return interaction.editReply('Run `/order` in a server text channel.');
    }
    const order = store.addOrder({
      guildId: interaction.guildId,
      customerId,
      ...(customerUsername ? { customerUsername } : {}),
      sourceChannelId: interaction.channelId,
      items: interaction.options.getString('items', true),
      paymentMethod: interaction.options.getString('payment_method', true),
      supporterId: interaction.options.getUser('supporter', true).id,
      preparedById: interaction.user.id,
      quantity: interaction.options.getInteger('quantity') ?? 1,
    });
    const message = await sendV2(channel, standardPayload(orderMessagePayload(order)));
    store.setOrderMessage(order.id, channel.id, message.id);
    scheduleOrderExpiration(store.getOrder(order.id));
    return interaction.editReply(`Order #${orderReference(order)} was added to ${channel}.`);
  }

  if (interaction.commandName === 'queue') {
    const order = store.getLatestOrderForSource(interaction.guildId, interaction.channelId);
    if (!order) {
      return interaction.reply({
        content: 'No order was found for this channel.',
        ephemeral: true,
      });
    }
    await interaction.deferReply();
    return interaction.editReply(standardPayload({
      content: queueConfirmationMessage(order),
      allowedMentions: {
        users: [...new Set([order.customerId, order.supporterId].filter(Boolean))],
      },
    }));
  }

  if (interaction.commandName === 'claim') {
    if (!isOrderStaff(interaction)) {
      return interaction.reply({ content: 'You do not have permission to claim orders.', ephemeral: true });
    }
    const order = store.claimNext(interaction.guildId, interaction.user.id);
    if (!order) return interaction.reply({ content: 'There are no waiting orders to claim.', ephemeral: true });
    try {
      await refreshOrderMessage(order);
    } catch (error) {
      console.error('Could not refresh claimed order post:', error);
    }
    return interaction.reply({ content: `You claimed order #${orderReference(order)}: **${order.items ?? order.item}** × ${order.quantity}.`, ephemeral: true });
  }

  if (interaction.commandName === 'payment') {
    if (!isStaff(interaction)) {
      return interaction.reply({ content: 'Only authorized staff can send payment reminders.', ephemeral: true });
    }
    await sendV2(interaction.channel, {
      components: [paymentMethodContainer()],
      allowedMentions: { parse: [] },
    });
    return interaction.reply({ content: 'Payment options sent.', ephemeral: true });
  }

  if (interaction.commandName === 'giveaway') {
    if (!canManageGiveaways(interaction)) {
      return interaction.reply({ content: 'Only the configured `/setadmin` or `/setowner` roles can manage giveaways.', ephemeral: true });
    }
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'start') {
      const durationText = interaction.options.getString('duration', true);
      const durationMs = parseGiveawayDuration(durationText);
      if (!durationMs) {
        return interaction.reply({ content: 'Enter a valid giveaway duration from 1 second to 365 days, such as `30m`, `12h`, or `7d`.', ephemeral: true });
      }
      const channel = interaction.channel;
      if (!channel?.isTextBased() || typeof channel.send !== 'function') {
        return interaction.reply({ content: 'Run `/giveaway start` in a sendable server text channel.', ephemeral: true });
      }
      const messageCount = interaction.options.getInteger('message_count');
      const requestedMessageChannel = interaction.options.getChannel('message_channel');
      const messageChannel = requestedMessageChannel ?? channel;
      if (messageCount && (!messageChannel.isTextBased() || messageChannel.guildId !== interaction.guildId)) {
        return interaction.reply({ content: 'Choose a tracked message channel in this server.', ephemeral: true });
      }
      const requirements = interaction.options.getString('messagerequirements')?.trim() || null;
      const roleText = interaction.options.getString('override_req_roles');
      let roleIds = [];
      if (roleText) {
        roleIds = [...new Set(roleText.match(/\d{17,20}/g) ?? [])];
        if (!roleIds.length || roleIds.length > 10) {
          return interaction.reply({ content: 'Enter 1 to 10 valid role mentions or IDs for the role requirement.', ephemeral: true });
        }
        const missingRoleIds = [];
        for (const roleId of roleIds) {
          if (!await interaction.guild.roles.fetch(roleId).catch(() => null)) missingRoleIds.push(roleId);
        }
        if (missingRoleIds.length) {
          return interaction.reply({ content: `These roles are not in this server: ${missingRoleIds.map((id) => `<@&${id}>`).join(', ')}.`, ephemeral: true });
        }
      }
      await interaction.deferReply({ ephemeral: true });
      const giveaway = store.createGiveaway({
        guildId: interaction.guildId,
        channelId: channel.id,
        prize: interaction.options.getString('prize', true).trim(),
        hostId: interaction.options.getUser('host', true).id,
        winnerCount: interaction.options.getInteger('winners', true),
        endsAt: new Date(Date.now() + durationMs).toISOString(),
        messageCount: messageCount ?? null,
        messageChannelId: messageCount ? messageChannel.id : null,
        requirements,
        roleIds,
      });
      try {
        const message = await sendV2(channel, {
          components: [giveawayContainer(giveaway)],
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { parse: [] },
        });
        store.setGiveawayMessage(giveaway.id, message.id);
        scheduleGiveawayEnd(giveaway);
      } catch (error) {
        store.deleteGiveaway(giveaway.id);
        throw error;
      }
      return interaction.editReply({ content: `Giveaway started in ${channel}.` });
    }

    if (subcommand === 'end' || subcommand === 'reroll') {
      const messageId = interaction.options.getString('message_id', true);
      const giveaway = store.findGiveawayByMessage(interaction.guildId, messageId);
      if (!giveaway) {
        return interaction.reply({ content: 'I could not find a giveaway with that message ID in this server.', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      if (subcommand === 'end') {
        const ended = await finishGiveaway(interaction.guildId, giveaway.id);
        if (!ended) return interaction.editReply({ content: 'That giveaway has already ended.' });
        return interaction.editReply({ content: `Giveaway ended in <#${ended.channelId}>.` });
      }
      if (giveaway.status !== 'ended') {
        return interaction.editReply({ content: 'End the giveaway before rerolling its winners.' });
      }
      const previousWinners = [
        ...giveaway.winners,
        ...(giveaway.rerolls ?? []).flatMap((reroll) => reroll.winners),
      ];
      const winners = selectGiveawayWinners(giveaway.entrants, giveaway.winnerCount, previousWinners);
      const updated = store.addGiveawayReroll(interaction.guildId, giveaway.id, winners);
      const channel = await client.channels.fetch(updated.channelId);
      await sendV2(channel, {
        content: winners.length
          ? `🎉 New winner${winners.length === 1 ? '' : 's'} for **${updated.prize}**: ${winners.map((id) => `<@${id}>`).join(', ')}!`
          : `No eligible entrants remain to reroll **${updated.prize}**.`,
        allowedMentions: { users: winners },
      });
      return interaction.editReply({ content: 'Giveaway winners rerolled.' });
    }

    if (subcommand === 'ban') {
      const user = interaction.options.getUser('user', true);
      const added = store.banFromGiveaways(interaction.guildId, user.id, interaction.user.id);
      return interaction.reply({ content: added ? `${user} is now banned from giveaways.` : `${user} was already banned from giveaways.`, ephemeral: true });
    }
    if (subcommand === 'banned') {
      const bans = store.listGiveawayBans(interaction.guildId);
      const listing = bans.length
        ? bans.map(({ userId }) => `<@${userId}>`).join('\n')
        : 'No users are banned from giveaways.';
      return interaction.reply({ content: `**Giveaway bans (${bans.length})**\n${listing}`, ephemeral: true });
    }
    return interaction.reply({ content: 'This giveaway action is not supported.', ephemeral: true });
  }

  if (interaction.commandName === 'message') {
    if (!isStaff(interaction)) {
      return interaction.reply({ content: 'You do not have permission to post messages as the bot.', ephemeral: true });
    }
    const channel = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!channel?.isTextBased() || typeof channel.send !== 'function') {
      return interaction.reply({ content: 'Choose a text channel where the bot can send messages.', ephemeral: true });
    }
    const text = interaction.options.getString('text', true);
    const image = interaction.options.getAttachment('image');
    if (image?.contentType && !image.contentType.startsWith('image/')) {
      return interaction.reply({ content: 'The attachment must be an image.', ephemeral: true });
    }
    await channel.send({
      content: text,
      ...(image ? {
        files: [{
          attachment: image.url,
          name: image.name ?? 'image',
        }],
      } : {}),
      allowedMentions: { parse: [] },
    });
    return interaction.reply({ content: `Message posted in ${channel}.`, ephemeral: true });
  }

  if (interaction.commandName === 'dmsuser') {
    if (!isStaff(interaction)) {
      return interaction.reply({ content: 'You do not have permission to send messages as the bot.', ephemeral: true });
    }
    const user = interaction.options.getUser('user', true);
    const text = interaction.options.getString('reply', true);
    await interaction.deferReply({ ephemeral: true });
    await sendV2(user, { content: text, allowedMentions: { parse: [] } });
    return interaction.editReply({ content: `Message sent to ${user}.` });
  }

  if (interaction.commandName === 'dmsorder') {
    if (!hasConfiguredOwnerRole(interaction, store.getSettings(interaction.guildId))) {
      return interaction.reply({ content: 'Only the configured `/setowner` role can send order messages.', ephemeral: true });
    }
    const user = interaction.options.getUser('user', true);
    for (const [formId, form] of pendingDmsOrderForms) {
      if (form.expiresAt <= Date.now()) pendingDmsOrderForms.delete(formId);
    }
    const formId = randomUUID();
    pendingDmsOrderForms.set(formId, {
      staffId: interaction.user.id,
      buyerId: user.id,
      orders: [],
      nextItemNumber: 1,
      expiresAt: Date.now() + DMS_ORDER_FORM_DURATION_MS,
      sending: false,
    });
    return interaction.reply({
      components: [dmsOrderProductButtons(formId)],
      ephemeral: true,
    });
  }

  if (interaction.commandName === 'openshop') {
    if (!isStaff(interaction)) {
      return interaction.reply({ content: 'You do not have permission to post shop messages.', ephemeral: true });
    }
    const channel = interaction.channel;
    if (!channel?.isTextBased() || typeof channel.send !== 'function') {
      return interaction.reply({ content: 'Run this command in a server text channel.', ephemeral: true });
    }
    const container = openShopContainer();
    await interaction.deferReply({ ephemeral: true });
    await sendV2(channel, {
      components: [container],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { roles: [SHOP_ANNOUNCEMENT_ROLE_ID] },
    });
    return interaction.editReply({ content: 'Posted the shop open announcement.' });
  }

  if (interaction.commandName === 'vouch') {
    const settings = store.getSettings(interaction.guildId);
    const submittedItems = interaction.options.getString('items', true).trim();
    const feedback = interaction.options.getString('feedback', true).trim();
    const proofs = ['proof', 'proof2']
      .map((name) => interaction.options.getAttachment(name))
      .filter(Boolean);
    if (!proofs.length) {
      return interaction.reply({ content: 'Please attach at least one proof image.', ephemeral: true });
    }
    await interaction.deferReply({ ephemeral: true });
    try {
      const imageBuffers = [];
      for (const proof of proofs) {
        const response = await fetch(proof.url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error(`Proof download returned HTTP ${response.status}.`);
        imageBuffers.push(Buffer.from(await response.arrayBuffer()));
      }
      const proofCollage = await createProofCollage(imageBuffers);
      let channel = interaction.channel;
      if (settings?.vouchChannelId) {
        try {
          const configuredChannel = await client.channels.fetch(settings.vouchChannelId);
          if (configuredChannel?.isTextBased() && typeof configuredChannel.send === 'function') {
            channel = configuredChannel;
          }
        } catch (error) {
          console.error(`Could not fetch configured vouch channel ${settings.vouchChannelId}:`, error);
        }
      }
      if (!channel?.isTextBased() || typeof channel.send !== 'function') {
        throw new Error('The vouch command must be run in a server text channel.');
      }
      const vouchedAt = new Date();
      const embed = vouchEmbed(interaction.user, submittedItems, feedback, vouchedAt);
      embed.setImage('attachment://vouch-proofs.png');
      await sendV2(channel, {
        embeds: [embed],
        files: [{ attachment: proofCollage, name: 'vouch-proofs.png' }],
        allowedMentions: { parse: [] },
      });
      store.addVouch({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        items: submittedItems,
        createdAt: vouchedAt.toISOString(),
      });
      await updateVoidedRole(interaction.guildId, interaction.user.id, false);
      return interaction.editReply(`Your vouch was posted in ${channel}.`);
    } catch (error) {
      console.error('Could not post vouch:', error);
      return interaction.editReply('Could not process or post the vouch. Please try again.');
    }
  }

  if (interaction.commandName === 'stickymessage') {
    if (!isStaff(interaction)) {
      return interaction.reply({ content: 'You do not have permission to manage sticky messages.', ephemeral: true });
    }
    const subcommand = interaction.options.getSubcommand();
    const channel = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!channel?.isTextBased() || typeof channel.send !== 'function' || channel.guildId !== interaction.guildId) {
      return interaction.reply({ content: 'Choose a text channel in this server.', ephemeral: true });
    }

    if (subcommand === 'set') {
      const content = interaction.options.getString('text', true);
      const postedMessage = await sendV2(channel, { content, allowedMentions: { parse: [] } });
      const previousSticky = store.setStickyMessage(interaction.guildId, channel.id, content, postedMessage.id);
      if (previousSticky?.messageId) {
        try {
          await deleteStickyPost(channel, previousSticky.messageId);
        } catch (error) {
          console.error(`Could not delete previous sticky message in channel ${channel.id}:`, error);
        }
      }
      return interaction.reply({ content: `Sticky message set in ${channel}.`, ephemeral: true });
    }

    const stickyMessage = store.removeStickyMessage(interaction.guildId, channel.id);
    if (!stickyMessage) {
      return interaction.reply({ content: `There is no sticky message set in ${channel}.`, ephemeral: true });
    }
    await deleteStickyPost(channel, stickyMessage.messageId);
    return interaction.reply({ content: `Sticky message removed from ${channel}.`, ephemeral: true });
  }
  return interaction.reply({
    content: `The /${interaction.commandName} command is not implemented. Please contact an administrator.`,
    ephemeral: true,
  });
}

async function handleButton(interaction) {
  if (!canUseOrderButtons(interaction)) {
    return interaction.reply({ content: 'Only the configured owner role can update order buttons.', ephemeral: true });
  }
  const [, action, orderId] = interaction.customId.split(':');
  const order = action === 'processing'
    ? store.markProcessing(orderId, interaction.user.id)
    : store.finishOrder(orderId, action === 'complete' ? 'completed' : 'cancelled');
  if (!order || order.guildId !== interaction.guildId) {
    return interaction.reply({ content: 'This order is no longer active.', ephemeral: true });
  }
  if (interaction.message.flags.has(MessageFlags.IsComponentsV2)) {
    await interaction.update({
      components: [orderContainer(order)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
  } else {
    await interaction.update(standardPayload(orderMessagePayload(order)));
  }
  if (action === 'processing') return;

  const statusText = orderStatusText(order);
  const completionReminderEmbed = action === 'complete' ? orderCompletionReminderEmbed() : null;
  const notificationFailures = [];
  if (action === 'complete') {
    scheduleVoidCheckForOrder(order);
    await snapshotOrderCustomerRoles(order);
    await updateMemberRole(
      order.guildId,
      order.customerId,
      SHOP_ANNOUNCEMENT_ROLE_ID,
      false,
      'shop announcement',
    );
    await updateVoidedRole(order.guildId, order.customerId, true);
  }
  if (order.sourceChannelId) {
    try {
      const sourceChannel = await client.channels.fetch(order.sourceChannelId);
      if (!sourceChannel
        || sourceChannel.guildId !== interaction.guildId
        || !sourceChannel.isTextBased()
        || typeof sourceChannel.send !== 'function') {
        throw new Error(`Order source channel ${order.sourceChannelId} is unavailable or not a sendable server text channel.`);
      }
      await sendV2(sourceChannel, standardPayload({
        content: statusText,
        allowedMentions: { parse: [] },
      }));
      if (completionReminderEmbed) {
        await sendV2(sourceChannel, standardPayload({
          embeds: [completionReminderEmbed],
          allowedMentions: { parse: [] },
        }));
      }
    } catch (error) {
      console.error(`Could not send status update for order ${order.id} to source channel ${order.sourceChannelId}:`, error);
      notificationFailures.push(`the original order channel <#${order.sourceChannelId}>`);
    }
  }
  try {
    const customer = await client.users.fetch(order.customerId);
    await sendV2(customer, standardPayload({
      content: statusText,
      allowedMentions: { parse: [] },
    }));
    if (completionReminderEmbed) {
      await sendV2(customer, {
        embeds: [completionReminderEmbed],
        allowedMentions: { parse: [] },
      });
    }
  } catch (error) {
    console.error(`Could not DM order status update for order ${order.id} to customer ${order.customerId}:`, error);
    notificationFailures.push('the order submitter by DM');
  }
  if (notificationFailures.length) {
    await interaction.followUp({
      content: `Order status was updated, but I could not notify ${notificationFailures.join(' and ')}.`,
      ephemeral: true,
    });
  }
}

async function handlePaymentButton(interaction) {
  const channel = interaction.channel;
  const paymentMethod = interaction.values?.[0]
    ?? interaction.customId.match(/^payment:method:(trudis|giyu)$/)?.[1];
  if (paymentMethod === 'trudis') {
    return interaction.reply({
      components: [trudisPaymentContainer()],
      files: [{
        attachment: path.join(__dirname, '..', 'assets', 'trudis-payment.png'),
        name: 'trudis-payment.png',
      }],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
      ephemeral: true,
    });
  }
  if (paymentMethod === 'giyu') {
    await sendV2(channel, {
      components: [paymentReminderContainer(channel.guild?.iconURL())],
      files: [{
        attachment: path.join(__dirname, '..', 'assets', 'gcash-payment.png'),
        name: 'gcash-payment.png',
      }],
      allowedMentions: { parse: [] },
    });
    return interaction.reply({ content: 'Giyu payment details sent.', ephemeral: true });
  }
}

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);
  await restoreScheduledVoidChecks();
  await restoreScheduledOrderExpirations();
  await restoreScheduledGiveaways();
  await restoreConfiguredVoiceChannels();
});

client.on('interactionCreate', async (interaction) => {
  wrapInteractionResponses(interaction);
  try {
    if (interaction.isChatInputCommand()) await handleCommand(interaction);
    else if (interaction.isButton() && interaction.customId.startsWith('dmsorder:')) await handleDmsOrderFormButton(interaction);
    else if (interaction.isButton() && interaction.customId.startsWith('giveaway:')) await handleGiveawayButton(interaction);
    else if (interaction.isButton() && interaction.customId.startsWith('order:')) await handleButton(interaction);
    else if (interaction.isButton() && interaction.customId.startsWith('payment:')) await handlePaymentButton(interaction);
    else if (interaction.isStringSelectMenu() && interaction.customId === 'payment:method') await handlePaymentButton(interaction);
    else if (interaction.isModalSubmit() && interaction.customId.startsWith('dmsorder:form:')) {
      await handleDmsOrderFormSubmit(interaction);
    }
  } catch (error) {
    console.error('Interaction failed:', error);
    const response = { content: 'Something went wrong while handling that request. Please try again.', ephemeral: true };
    try {
      if (interaction.deferred || interaction.replied) await interaction.editReply(response);
      else if (interaction.isRepliable()) await interaction.reply(response);
    } catch (replyError) {
      console.error('Failed to send error response:', replyError);
    }
  }
});

process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));
client.on('error', (error) => console.error('Client error:', error));

client.on('messageCreate', async (message) => {
  wrapMessageResponses(message);
  const messageCommand = !message.author.bot && message.guild
    ? (() => {
        const match = message.content.match(/^,([^\s]+)(?:\s+(.*))?$/);
        return match ? { name: match[1].toLowerCase(), args: match[2]?.trim().split(/\s+/).filter(Boolean) ?? [] } : null;
      })()
    : null;
  try {
    if (message.guild && !message.author.bot) {
      store.incrementMessageCount(message.guild.id, message.channel.id, message.author.id);
    }
    if (messageCommand?.name === 'help') {
      await sendV2(message.channel, {
        embeds: [helpEmbed(commands)],
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (messageCommand?.name === 'payment') {
      await sendV2(message.channel, {
        components: [paymentReminderContainer(message.guild.iconURL())],
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (messageCommand?.name === 'calc') {
      const result = messageCommand.args.length
        ? calculateExpression(messageCommand.args.join(' '))
        : null;
      if (!result) {
        await message.reply('Usage: `,calc <expression>` — use numbers with `+`, `-`, `*`, and parentheses, for example `,calc 159+(83*3)`.');
        return;
      }
      const deleteError = await replyThenDeleteCommand(
        message,
        {
          components: [multiplicationContainer(result)],
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { parse: [] },
        },
      );
      if (deleteError) {
        console.error(`Could not delete calc command message ${message.id}:`, deleteError);
        await sendV2(message.channel, 'I solved the calculation, but could not delete your command. Please check that I have the Manage Messages permission.');
      }
      return;
    }
    if (messageCommand?.name === 'set_voided') {
      if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
        await message.reply('Only server administrators can configure the voided channel.');
        return;
      }
      if (messageCommand.args.length !== 1) {
        await message.reply('Usage: `,setvoided <channel id>`');
        return;
      }
      let channel;
      try {
        channel = await fetchGuildChannelById(message.guild, messageCommand.args[0]);
      } catch (error) {
        await message.reply(error.message);
        return;
      }
      if (!channel.isTextBased() || typeof channel.send !== 'function') {
        await message.reply('That ID is not a sendable text channel in this server.');
        return;
      }
      store.setSettings(message.guild.id, { voidedChannelId: channel.id });
      schedulePendingVoidNotifications(message.guild.id);
      await message.reply(`Voided-order alerts will be posted in ${channel}.`);
      return;
    }
    if (messageCommand?.name === 'setorder') {
      if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
        await message.reply('Only server administrators can set the order channel.');
        return;
      }
      if (messageCommand.args.length !== 1) {
        await message.reply('Usage: `,setorder <channel_id>`');
        return;
      }
      let channel;
      try {
        channel = await fetchGuildChannelById(message.guild, messageCommand.args[0]);
      } catch (error) {
        await message.reply(error.message);
        return;
      }
      if (!channel.isTextBased() || typeof channel.send !== 'function') {
        await message.reply('That ID is not a sendable text channel in this server.');
        return;
      }
      store.setSettings(message.guild.id, { orderChannelId: channel.id });
      await message.reply(`New orders will be posted in ${channel}.`);
      return;
    }
    if (messageCommand?.name === 'set_role_voided') {
      if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
        await message.reply('Only server administrators can configure the voided role.');
        return;
      }
      if (messageCommand.args.length !== 1) {
        await message.reply('Usage: `,setvoidedrole <role_id>`');
        return;
      }
      const role = message.guild.roles.cache.get(messageCommand.args[0]) ?? await message.guild.roles.fetch(messageCommand.args[0]).catch(() => null);
      if (!role) {
        await message.reply('That ID is not a role in this server.');
        return;
      }
      store.setSettings(message.guild.id, { voidedRoleId: role.id });
      await message.reply(`${role} will be granted to members marked as voided.`);
      return;
    }
    await refreshStickyMessage(message);
  } catch (error) {
    console.error(messageCommand ? `Could not handle ,${messageCommand.name}:` : 'Message handling failed:', error);
    if (messageCommand) {
      try {
        await message.reply('Could not run that command. Check that the bot can send messages and embeds in this channel.');
      } catch (replyError) {
        console.error('Could not report message command failure:', replyError);
      }
    }
  }
});

if (!process.env.DISCORD_TOKEN) throw new Error('Set DISCORD_TOKEN in your .env file.');
client.login(process.env.DISCORD_TOKEN);