const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  EmbedBuilder,
  FileUploadBuilder,
  LabelBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  SectionBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { orderStatusLabel } = require('./order-status');
const { orderReference } = require('./order-reference');

const LABELS = { pending: 'Waiting', claimed: 'In progress', completed: 'Completed', cancelled: 'Cancelled', expired: 'Expired' };
const SHOP_ANNOUNCEMENT_ROLE_ID = '1555603985694588940';

function orderQueueText(order) {
  const status = orderStatusLabel(order);
  const source = order.sourceChannelId ? `<#${order.sourceChannelId}>` : 'Unknown channel';
  const buyer = order.customerId ? `<@${order.customerId}>` : 'Unknown buyer';
  const handler = order.supporterId ? `<@${order.supporterId}>` : 'Not assigned';
  return [
      '_ _',
      '_ _       ──────────  <:0cpink_bow:1562803659190829126>  ──────────',
      '_ _              ꒰  <:00_treat:1562793410157613156>  ꒱   **order**  __queue__   !!',
      `_ _                 ⚬  ${source}  :  ${buyer}`,
      `_ _                 ⚬  ${order.items ?? order.item ?? 'Unknown item'}．${order.quantity ?? 1}`,
      `_ _                 ⚬  paid via __${order.paymentMethod ?? 'Not specified'}__`,
      `_ _                 ⚬  status   :   __${status}__`,
      `_ _                  served by ${handler} <a:sweet_nom:1561070811773935797>`,
      '_ _       ──────────  <a:pinkletter:1562804355856597092>  ──────────',
      '_ _',
    ].join('\n');
}

function orderMessagePayload(order) {
  return {
    content: orderQueueText(order),
    components: [orderButtons(order)],
    allowedMentions: { parse: [] },
  };
}

function orderContainer(order) {
  return new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(orderQueueText(order)))
    .addActionRowComponents(orderButtons(order));
}

function orderStatusText(order) {
  const status = orderStatusLabel(order).toLowerCase();
  const source = order.sourceChannelId ? `<#${order.sourceChannelId}>` : 'Unknown channel';
  return [
    '_ _',
    '### _ _    ＠<:e_cupcake:1562794346477256788>  σrder status update  ʚଓ𓏼',
    `_ _ your   order   is   now   __${status}__.   (⁠ ⁠ꈍ⁠ᴗ⁠ꈍ⁠)`,
    '_ _',
    `_ _ <:purpleflower:1557500052107304981>  :  item  —  ${order.items ?? order.item ?? 'Unknown item'}`,
    `_ _ <:purpleflower:1557500052107304981>  :  quantity  —  ${order.quantity ?? 1}`,
    `_ _ <:purpleflower:1557500052107304981>  :  mop  —  ${order.paymentMethod ?? 'Not specified'}`,
    `_ _ <:purpleflower:1557500052107304981>  :  submitted in  —  ${source}`,
    '_ _',
  ].join('\n');
}

function voidedOrderMessage(user, product) {
  const username = user?.username ?? 'unknown';
  const userId = user?.id ?? 'unknown';
  const dolcevita = '<:dolcevita:1567562931326025738>';
  const dolcevita2 = '<:dolcevita:1567562829001658428>';
  const dolcevita3 = '<:dolcevita:1567562982634950746>';
  return [
    '_ _',
    `_ _  ${dolcevita2}${dolcevita3}${dolcevita}${dolcevita3}${dolcevita2}${dolcevita3}${dolcevita}${dolcevita3}${dolcevita2}${dolcevita3}${dolcevita}${dolcevita3}${dolcevita2}`,
    `_ _      **warranty**   has   been   __voided__.   ${'<:dolcevita:1567562829001658428>'.repeat(7)}`,
    '_ _',
    `_ _  <:cherry_blossom4:1562814208318378145>  user  ．．**${username}**`,
    `_ _  <:cherry_blossom4:1562814208318378145>  id  ．．${userId}`,
    `_ _  <:cherry_blossom4:1562814208318378145>  item purchased ．．__${String(product ?? 'Unknown product')}__`,
    '_ _  <:cherry_blossom4:1562814208318378145>  reason  ．．**no vouch within 12 hours**',
    '_ _',
    `_ _  please **__vouch__** next time.  thank you ! ${'<:dolcevita:1567562829001658428>'.repeat(19)}`,
    `_ _  ${'<:Bandage:1566436975416844298>'.repeat(13)}`,
  ].join('\n');
}

  function tipMessage(buyer, amount) {
    return [
      `_ _ ${'<:dolcevita:1567562931326025738><:dolcevita:1567562829001658428>'.repeat(6)}`,
      '_ _',
      '_ _            ꮺ  <:00_treat:1562793410157613156>  **tip  tip  tip  !**    ࣪    ⊹',
      '_ _',
      `_ _        ${amount}   tip   from   ${buyer}`,
      '_ _    thank   you   for   your   sugar  tip!',
      '_ _',
      `_ _ ${'<:Bandage:1566436975416844298>'.repeat(12)}`,
    ].join('\n');
  }

function multiplicationContainer(calculation) {
  const resultText = calculation.expression !== undefined
    ? `${calculation.expression} = ${calculation.result}`
    : `${calculation.amountOne} x ${calculation.amountTwo} = ${calculation.product}`;
  return new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**${resultText}**`),
    );
}

function openShopContainer() {
  return new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      `<@&${SHOP_ANNOUNCEMENT_ROLE_ID}>`,
      '_ _',
      ':candy:  **Dolce Vita is now __open__**',
      '',
      'we never serve rush orders.',
      'check our pricelist before ordering.',
      '',
      '→  [Daily Stocks](https://discord.com/channels/1555578509743755306/1555578511165493401)',
      '→  [Robux Via Plus / Gamepass Gift](https://discord.com/channels/1555578509743755306/1555633960523141220)',
      '→  [Discord Items - Dekor & Sv Boost](https://discord.com/channels/1555578509743755306/1555581838544609430)',
      '→  [Premmies](https://discord.com/channels/1555578509743755306/1555826478522835014) - Soon',
      '→  [Gamecredits](https://discord.com/channels/1555578509743755306/1555826478522835014) - Soon',
    ].join('\n')))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Order Here')
        .setStyle(ButtonStyle.Link)
        .setURL('https://discord.com/channels/1555578509743755306/1555625940111855697'),
    ));
}

function giveawayContainer(giveaway, ended = false) {
  const endTime = Math.floor(new Date(giveaway.endsAt).getTime() / 1000);
  const lines = [
    '🎉 **GIVEAWAY**',
    '',
    `**Prize:** ${giveaway.prize}`,
    `**Host:** <@${giveaway.hostId}>`,
    ended
      ? `**Winners:** ${giveaway.winners?.length ? giveaway.winners.map((id) => `<@${id}>`).join(', ') : 'No eligible entrants.'}`
      : `**Ends:** <t:${endTime}:R>`,
    `**Entries:** ${giveaway.entrants?.length ?? 0}`,
  ];
  if (giveaway.messageCount) {
    lines.push(`**Message requirement:** ${giveaway.messageCount} messages in <#${giveaway.messageChannelId}>`);
  }
  if (giveaway.requirements) lines.push(`**Additional requirements:** ${giveaway.requirements}`);
  if (giveaway.roleIds?.length) {
    lines.push(`**Eligible roles:** ${giveaway.roleIds.map((id) => `<@&${id}>`).join(', ')}`);
  }
  return new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`giveaway:enter:${giveaway.id}`)
        .setLabel(ended ? 'Giveaway ended' : '🎉 Enter giveaway')
        .setStyle(ended ? ButtonStyle.Secondary : ButtonStyle.Success)
        .setDisabled(ended),
    ));
}

function paymentReminderContainer(serverIconUrl) {
  const container = new ContainerBuilder()
    .setAccentColor(0x3478c7);
  const reminderText = [
    '_ _ ─────────────  <:purpledonut:1557485667091746896>  ─────────────',
    '_ _',
    '_ _       **𝓓olce   𝓥ita**   payment   __reminders__    !!',
    '_ _ ⚬  send   the  payment  details  via  screenshot.',
    '_ _ ⚬  please complete your payment within 12 hrs.',
    '_ _ ⚬  order    will    be    processed   once   verified.',
    '_ _ ⚬  strictly   no   rushing  of  orders.   thank  you!',
    '_ _ ⚬  use  the  payment  details  below  to  complete  your  payment.',
    '_ _',
    '_ _ ─────────────  <:purplecupcake:1557485583960379402>  ─────────────',
  ].join('\n');
  if (serverIconUrl) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(reminderText))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(serverIconUrl)),
    );
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(reminderText));
  }
  return container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL('attachment://gcash-payment.png'),
  ));
}

function paymentMethodContainer() {
  return new ContainerBuilder()
    .setAccentColor(0x3478c7)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('who should handle your payment?'))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('payment:method')
        .setPlaceholder('Choose a payment handler')
        .addOptions(
          { label: 'trudis', value: 'trudis' },
          { label: 'giyu', value: 'giyu' },
        ),
    ));
}

function trudisPaymentContainer() {
  return new ContainerBuilder()
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL('attachment://trudis-payment.png'),
    ));
}

function vouchEmbed(user, items, feedback, vouchedAt = new Date()) {
  const date = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    day: '2-digit',
    timeZone: 'Asia/Manila',
  }).format(vouchedAt);
  const time = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Manila',
    timeZoneName: 'short',
  }).format(vouchedAt);
  return new EmbedBuilder()
    .setColor(0x35a16b)
    .setDescription([
      '_ _ ・・・・  ๑   <a:hearts7:1562814717481844808>   ๑  ・・・・',
      '_ _',
      '_ _       <:00_candybar:1562793451223916695>  —  𝓞rder  𝓓etails',
      `_ _ ➠  buyer  :  <@${user.id}>`,
      '_ _',
      `_ _ ⚬  item  :  ${items}`,
      `_ _ ⚬  date vouched  :  ${date}`,
      `_ _ ⚬  time vouched  :  ${time}`,
      `_ _ ⚬  feedback  :  ${feedback}`,
      '_ _ ⚬  proof  :  see the attached image.',
      '_ _',
      '_ _ ・・・・  ๑   <a:hearts7:1562814717481844808>   ๑  ・・・・',
    ].join('\n'));
}

function warrantyActivatedContainer(user, items, vouchedAt = new Date()) {
  const date = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    day: '2-digit',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Manila',
    timeZoneName: 'short',
  }).format(vouchedAt).replace('GMT+8', 'PHT (UTC+8)');
  const userId = user?.id ?? 'unknown';
  return new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      '### _ _             warranty  activated   <:0cpink_bow:1562803659190829126>',
      '_ _',
      '_ _ ⚬  applied  only  to  ntro, prems, and svb.',
      '_ _ ⚬  you  may  ignore  this if you purchased',
      '_ _ dc   items.',
      '_ _ ⚬  present this if your item gets revoked.',
      '_ _',
      '-# _ _ deleting   this   message   will   automatically',
      '-# _ _ void    the    warranty.',
      '_ _',
      '_ _ ─ ─ ─ ─ ─ ─ ─ ─ ─    ⪩𓋰⪨    ─ ─ ─ ─ ─ ─ ─ ─ ─',
      '_ _',
      '_ _  __order details__  <:00_treat:1562793410157613156>',
      '_ _',
      `_ _ ꒰ buyer ꒱  :  <@${userId}>`,
      `_ _ ꒰ item ꒱  :  ${items}`,
      `_ _ ꒰ date vouched ꒱  :  ${date}`,
      '_ _ ꒰ proof ꒱  :',
    ].join('\n')))
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL('attachment://vouch-proofs.png'),
    ));
}

function orderCompletionReminderEmbed() {
  return new EmbedBuilder()
    .setDescription([
      '_ _',
      '_ _   __reminders__  :  **wαrrαnty  policy !!**  <:e_bread:1562794379796684890>',
      '_ _',
      '_ _ ⚬ all  completed  orders  come  with a 12',
      '_ _ hours   warranty.',
      '_ _ ⚬ replacements   will  only   be   provided',
      '_ _ for  verified  issues  covered by warranty.',
      '_ _ ⚬ once  warranty  is  expired,  the shop is',
      '_ _ no  longer responsible for issues covered',
      '_ _ by   the   expired   warranty.',
      '_ _ ⚬ **NO  VOUCH**  =  no  refund  and item will',
      '_ _ not   be   provided   with   a   replacement.',
      '_ _ warranty   will   also   be   voided.',
      '_ _ ⚬ type  __/vouch__  to vouch  **𝓓olce 𝓥ita** !',
      '_ _',
    ].join('\n'));
}

function paymentDetailsEmbed() {
  return new EmbedBuilder()
    .setColor(0x3478c7)
    .setDescription('**🧁 payment method: gcash**\ngcash initials: H. C. S.\ngcash number: `09639298459`\npls send screenshot of the receipt, ty!')
    .setThumbnail('attachment://gcash-payment.png');
}

function vouchPreviewButtons(previewId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`vouch-preview:confirm:${previewId}`)
      .setLabel('Confirm vouch')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`vouch-preview:change:${previewId}`)
      .setLabel("No, I'll change it")
      .setStyle(ButtonStyle.Secondary),
  );
}

function orderButtons(order) {
  const active = ['pending', 'claimed'].includes(order.status);
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`order:processing:${order.id}`)
      .setLabel('processing')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!active || order.processingStatus === 'processing'),
    new ButtonBuilder()
      .setCustomId(`order:complete:${order.id}`)
      .setLabel('complete')
      .setStyle(ButtonStyle.Success)
      .setDisabled(!active),
    new ButtonBuilder()
      .setCustomId(`order:cancel:${order.id}`)
      .setLabel('cancelled')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!active),
  );
}

function queueConfirmationMessage(order) {
  return orderQueueText(order);
}

function dmsOrderMessage(orders, product) {
  if (product === 'PREMS' && orders[0]?.premName) {
    const [{ premName, email, password }] = orders;
    return [
      '_ _',
      `_ _ ${'<:dolcevita:1567562982634950746><:dolcevita:1567562829001658428>'.repeat(7)}`,
      '_ _',
      '_ _           **__a   gift   from   𝓓olce   𝓥ita__**   <:lavendercupcake:1562825401309335573>',
      '_ _',
      `_ _   item   :   ${premName}`,
      `_ _   email  :   ||${email}||`,
      `_ _   pass   :   ||${password}||`,
      '_ _',
      `_ _ ${'<:dolcevita:1567562931326025738><:dolcevita:1567562829001658428>'.repeat(7)}`,
      '_ _',
      '_ _              **PREM  ACC  POLICY**  <:0cpink_bow:1562803659190829126>',
      '_ _',
      '_ _ <:cherry_blossom4:1562814208318378145>  please  read the prem acc rules.',
      '_ _ <:cherry_blossom4:1562814208318378145>  must   vouch   within   **12**  hours.',
      '_ _ <:cherry_blossom4:1562814208318378145>  vouch    with    proof   of   log-in.',
      '_ _ <:cherry_blossom4:1562814208318378145>  no     vouch     =     no    warranty.',
      '_ _',
      `_ _ ${'<:emoji_76:1568474279362957312>'.repeat(14)}`,
      '_ _',
    ].join('\n');
  }
  if (product === 'NAYTRO') {
    return [
      '_ _',
      `_ _ ${'<:dolcevita:1567562982634950746><:dolcevita:1567562829001658428>'.repeat(7)}`,
      '_ _',
      '_ _           **__a   gift   from   𝓓olce   𝓥ita__**   <:lavendercupcake:1562825401309335573>',
      '_ _',
      ...orders.map(({ item, link }) => `_ _   ${item}   :   ||${link}||`),
      '_ _',
      `_ _ ${'<:dolcevita:1567562931326025738><:dolcevita:1567562829001658428>'.repeat(7)}`,
      '_ _',
      '_ _                  **NAYTRU  POLICY**  <:0cpink_bow:1562803659190829126>',
      '_ _',
      '_ _ <:cherry_blossom4:1562814208318378145>   please  read  the  naytru  policy.',
      '_ _ <:cherry_blossom4:1562814208318378145>   must   vouch   within  **12**  hours.',
      '_ _ <:cherry_blossom4:1562814208318378145>   no  vouch = no regen / warranty.',
      '_ _',
      `_ _ ${'<:emoji_76:1568474279362957312>'.repeat(14)}`,
      '_ _',
    ].join('\n');
  }
  if (product === 'DEKOR') {
    return [
      '_ _',
      '_ _ <:dolcevita:1567562982634950746><:dolcevita:1567562829001658428><:dolcevita:1567562982634950746><:dolcevita:1567562829001658428><:dolcevita:1567562982634950746><:dolcevita:1567562829001658428><:dolcevita:1567562982634950746><:dolcevita:1567562829001658428><:dolcevita:1567562982634950746><:dolcevita:1567562829001658428><:dolcevita:1567562982634950746><:dolcevita:1567562829001658428><:dolcevita:1567562982634950746><:dolcevita:1567562829001658428>',
      '_ _',
      '_ _           **__a   gift   from   𝓓olce   𝓥ita__**   <:lavendercupcake:1562825401309335573>',
      '_ _',
      ...orders.map(({ item, link }) => `_ _   ${item}   :   ||${link}||`),
      '_ _',
      '_ _ <:dolcevita:1567562931326025738><:dolcevita:1567562829001658428><:dolcevita:1567562931326025738><:dolcevita:1567562829001658428><:dolcevita:1567562931326025738><:dolcevita:1567562829001658428><:dolcevita:1567562931326025738><:dolcevita:1567562829001658428><:dolcevita:1567562931326025738><:dolcevita:1567562829001658428><:dolcevita:1567562931326025738><:dolcevita:1567562829001658428><:dolcevita:1567562931326025738><:dolcevita:1567562829001658428>',
      '_ _',
      '_ _                  **DEKOR   POLICY**   <:0cpink_bow:1562803659190829126>',
      '_ _',
      '_ _ <:cherry_blossom4:1562814208318378145>  pls   read  the  dekor  policy.',
      '_ _ <:cherry_blossom4:1562814208318378145>  must vouch within **12** hours.',
      '_ _ <:cherry_blossom4:1562814208318378145>  regen    =    the   10+    hours.',
      '_ _ <:cherry_blossom4:1562814208318378145>  no    vouch   =   no  warranty.',
      '_ _',
      '_ _ <:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312><:emoji_76:1568474279362957312>',
    ].join('\n');
  }
  return [
    '_ _',
    '## _ _  (  <:purplecandy:1557485716223828088>  )   Dolce Vita !',
    '_ _ ════════════════════════',
    '',
    ...(product ? [`_ _     Product: ${product}`, ''] : []),
    ...orders.map(({ item, link }) => `_ _     (${item}) - (||${link}||)`),
    '',
    '_ _ ════════════════════════',
    '_ _  ',
    '_ _  ⧽  no   vouch   =   no   warranty / regen',
    '_ _  ⧽  link        invalid        =        no      regen',
    '_ _  ⧽  failure   to   vouch  correctly  within',
    '_ _        12        hours         voids        warranty',
    '',
    '_ _       tysm for buying!',
    '_ _',
  ].join('\n');
}

function dmsOrderProductButtons(formId) {
  return new ActionRowBuilder().addComponents(
    ...['NAYTRO', 'PREMS', 'DEKOR'].map((product) => new ButtonBuilder()
      .setCustomId(`dmsorder:product:${formId}:${product}`)
      .setLabel(product)
      .setStyle(ButtonStyle.Secondary)),
  );
}

function helpEmbed(commands) {
  const lines = ['## Slash commands'];
  for (const command of commands) {
    const subcommands = command.options?.filter((option) => option.type === 1) ?? [];
    if (subcommands.length) {
      for (const subcommand of subcommands) {
        lines.push(`**/${command.name} ${subcommand.name}** — ${subcommand.description}`);
      }
      continue;
    }

    const options = command.options?.map((option) => (
      option.required ? `<${option.name}>` : `[${option.name}]`
    )) ?? [];
    lines.push(`**/${command.name}${options.length ? ` ${options.join(' ')}` : ''}** — ${command.description}`);
  }
  lines.push('', '## Message shortcuts');
  lines.push('**,calc <number>*<number>** — Multiply two numbers, then automatically delete the command message.');
  return new EmbedBuilder()
    .setColor(0x3478c7)
    .setTitle('Bot Commands')
    .setDescription(lines.join('\n'));
}

function dmsOrderFormModal(formId, startItemNumber = 1, product) {
  if (product === 'PREMS') {
    return new ModalBuilder()
      .setCustomId(`dmsorder:form:${formId}:${startItemNumber}`)
      .setTitle('DOLCE VITA ORDER DM')
      .addLabelComponents(
        new LabelBuilder({
          label: 'PREM NAME',
          component: new TextInputBuilder()
            .setCustomId('prem-name')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Enter the PREM account name')
            .setMaxLength(200)
            .setRequired(true),
        }),
        new LabelBuilder({
          label: 'EMAIL',
          component: new TextInputBuilder()
            .setCustomId('prem-email')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Enter the account email')
            .setMaxLength(320)
            .setRequired(true),
        }),
        new LabelBuilder({
          label: 'PASSWORD',
          component: new TextInputBuilder()
            .setCustomId('prem-password')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Enter the account password')
            .setMaxLength(1024)
            .setRequired(true),
        }),
      );
  }
  const pairCount = Math.min(2, 6 - startItemNumber);
  const itemNumbers = Array.from({ length: pairCount }, (_, index) => startItemNumber + index);
  return new ModalBuilder()
    .setCustomId(`dmsorder:form:${formId}:${startItemNumber}`)
    .setTitle('DOLCE VITA ORDER DM')
    .addLabelComponents(...itemNumbers.flatMap((itemNumber, index) => [
      new LabelBuilder({
        label: `ITEM ${itemNumber}`,
        component: new TextInputBuilder()
          .setCustomId(`item${itemNumber}`)
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('Enter item name')
          .setMaxLength(200)
          .setRequired(index === 0),
      }),
      new LabelBuilder({
        label: `LINK ${itemNumber}`,
        component: new TextInputBuilder()
          .setCustomId(`link${itemNumber}`)
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('https://example.com/order')
          .setMaxLength(1024)
          .setRequired(index === 0),
      }),
    ]));
}

function dmsOrderFormButtons(formId, nextItemNumber, product) {
  const buttons = [];
  if (product !== 'PREMS' && nextItemNumber <= 5) {
    buttons.push(new ButtonBuilder()
      .setCustomId(`dmsorder:next:${formId}:${nextItemNumber}`)
      .setLabel(`Add item${nextItemNumber === 3 ? 's 3–4' : ' 5'}`)
      .setStyle(ButtonStyle.Primary));
  }
  buttons.push(new ButtonBuilder()
    .setCustomId(`dmsorder:send:${formId}`)
    .setLabel(['NAYTRO', 'PREMS', 'DEKOR'].includes(product) ? 'Submit' : 'Send order DM')
    .setStyle(ButtonStyle.Success));
  return new ActionRowBuilder().addComponents(...buttons);
}

module.exports = {
  orderButtons,
  orderContainer,
  orderMessagePayload,
  orderStatusText,
  voidedOrderMessage,
  tipMessage,
  orderCompletionReminderEmbed,
  multiplicationContainer,
  openShopContainer,
  giveawayContainer,
  paymentReminderContainer,
  paymentMethodContainer,
  trudisPaymentContainer,
  vouchEmbed,
  warrantyActivatedContainer,
  paymentDetailsEmbed,
  vouchPreviewButtons,
  helpEmbed,
  queueConfirmationMessage,
  SHOP_ANNOUNCEMENT_ROLE_ID,
  dmsOrderMessage,
  dmsOrderProductButtons,
  dmsOrderFormModal,
  dmsOrderFormButtons,
};