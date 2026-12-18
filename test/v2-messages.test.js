const assert = require('node:assert/strict');
const test = require('node:test');
const { EmbedBuilder, MessageFlags } = require('discord.js');
const {
  openShopContainer,
} = require('../src/embeds');
const commands = require('../src/commands');
const {
  orderMessagePayload,
  tipMessage,
} = require('../src/embeds');
const {
  sendV2,
  v2Payload,
  standardPayload,
  wrapInteractionResponses,
  wrapMessageResponses,
} = require('../src/v2-messages');

test('slash command names are unique', () => {
  const names = commands.map((command) => command.name);
  assert.equal(new Set(names).size, names.length);
});

test('plain text and embeds are converted into colorless V2 containers', () => {
  const payload = v2Payload({
    content: 'A plain response',
    embeds: [new EmbedBuilder()
      .setTitle('Order update')
      .setDescription('The order is complete.')
      .addFields({ name: 'Item', value: 'Coffee' })],
    allowedMentions: { parse: [] },
  });

  assert.equal(payload.content, undefined);
  assert.equal(payload.embeds, undefined);
  assert.equal(payload.flags & MessageFlags.IsComponentsV2, MessageFlags.IsComponentsV2);
  assert.deepEqual(payload.allowedMentions, { parse: [] });
  const components = payload.components.map((component) => component.toJSON());
  assert.equal(components.length, 2);
  assert.ok(components.every((component) => component.type === 17));
  assert.ok(components.every((component) => component.accent_color === undefined));
  assert.match(components[0].components[0].content, /A plain response/);
  assert.match(components[1].components[0].content, /Order update/);
  assert.match(components[1].components[0].content, /Coffee/);
});

test('private text replies retain ephemeral behavior when converted', () => {
  const payload = v2Payload({ content: 'Only you can see this.', ephemeral: true });
  assert.equal(payload.flags & MessageFlags.Ephemeral, MessageFlags.Ephemeral);
  assert.equal(payload.flags & MessageFlags.IsComponentsV2, MessageFlags.IsComponentsV2);
  assert.equal(payload.ephemeral, undefined);
  assert.equal(payload.content, undefined);
});

test('interaction replies and message replies are wrapped as V2 payloads', async () => {
  const interaction = {
    message: { edit: async (payload) => payload },
    reply: async (payload) => payload,
    update: async (payload) => payload,
    editReply: async (payload) => payload,
    followUp: async (payload) => payload,
  };
  wrapInteractionResponses(interaction);
  const reply = await interaction.reply({ content: 'Interaction response', ephemeral: true });
  assert.equal(reply.flags & MessageFlags.IsComponentsV2, MessageFlags.IsComponentsV2);
  assert.equal(reply.flags & MessageFlags.Ephemeral, MessageFlags.Ephemeral);
  assert.equal(reply.components[0].toJSON().type, 17);
  assert.equal((await interaction.message.edit('Edited response')).components[0].toJSON().type, 17);

  const message = { reply: async (payload) => payload };
  wrapMessageResponses(message);
  const messageReply = await message.reply('Message response');
  assert.equal(messageReply.flags & MessageFlags.IsComponentsV2, MessageFlags.IsComponentsV2);
});

test('/order payload bypasses V2 conversion and retains standard message components', async () => {
  const orderPayload = standardPayload(orderMessagePayload({
    id: 'order-1',
    status: 'pending',
    processingStatus: 'not_yet',
    items: 'Coffee',
    quantity: 2,
    paymentMethod: 'Cash',
    customerId: 'buyer-1',
    supporterId: 'staff-1',
    sourceChannelId: 'source-1',
  }));
  const wrappedInteraction = {
    update: async (payload) => payload,
  };
  wrapInteractionResponses(wrappedInteraction);

  const payload = await wrappedInteraction.update(orderPayload);
  assert.match(payload.content, /<#source-1>  :  <@buyer-1>/);
  assert.match(payload.content, /Coffee．2/);
  assert.match(payload.content, /paid via __Cash__/);
  assert.match(payload.content, /status   :   __Noted__/);
  assert.equal(payload.flags, undefined);
  assert.equal(payload.components.length, 1);
  assert.equal(payload.components[0].toJSON().type, 1);
  assert.deepEqual(v2Payload(orderPayload), payload);
});

test('/queue confirmation bypasses V2 conversion so it stays as a plain queued order message', async () => {
  const queuePayload = standardPayload({
    content: '_ _\\n_ _       ──────────  <:0cpink_bow:1562803659190829126>  ──────────\\n_ _              ꒰  <:00_treat:1562793410157613156>  ꒱   **order**  __queue__   !!',
    allowedMentions: { parse: [] },
  });
  const wrappedInteraction = {
    editReply: async (payload) => payload,
  };
  wrapInteractionResponses(wrappedInteraction);

  const payload = await wrappedInteraction.editReply(queuePayload);
  assert.match(payload.content, /__queue__/);
  assert.equal(payload.flags, undefined);
  assert.equal(payload.components, undefined);
  assert.deepEqual(v2Payload(queuePayload), payload);
});

test('completion reminder sent to the order source bypasses V2 container conversion', async () => {
  const reminder = new EmbedBuilder().setDescription('Warranty reminder');
  let sentPayload;
  await sendV2({
    send: async (payload) => {
      sentPayload = payload;
      return payload;
    },
  }, standardPayload({
    embeds: [reminder],
    allowedMentions: { parse: [] },
  }));

  assert.deepEqual(sentPayload.embeds, [reminder]);
  assert.equal(sentPayload.components, undefined);
  assert.equal(sentPayload.flags, undefined);
  assert.deepEqual(sentPayload.allowedMentions, { parse: [] });
});

test('voided order notice bypasses V2 conversion and remains a plain text message', async () => {
  let sentPayload;
  await sendV2({
    send: async (payload) => {
      sentPayload = payload;
      return payload;
    },
  }, standardPayload({
    content: 'Buyer warranty has been voided.',
    allowedMentions: { users: ['buyer-1'] },
  }));

  assert.equal(sentPayload.content, 'Buyer warranty has been voided.');
  assert.equal(sentPayload.components, undefined);
  assert.equal(sentPayload.embeds, undefined);
  assert.equal(sentPayload.flags, undefined);
  assert.deepEqual(sentPayload.allowedMentions, { users: ['buyer-1'] });
});

test('standard order DMs stay plain text and suppress link previews', async () => {
  let sentPayload;
  await sendV2({
    send: async (payload) => {
      sentPayload = payload;
      return payload;
    },
  }, standardPayload({
    content: 'Order details with a ||https://example.com/order|| link',
    allowedMentions: { parse: [] },
    flags: MessageFlags.SuppressEmbeds,
  }));

  assert.match(sentPayload.content, /\|\|https:\/\/example\.com\/order\|\|/);
  assert.equal(sentPayload.components, undefined);
  assert.equal(sentPayload.embeds, undefined);
  assert.equal(sentPayload.flags, MessageFlags.SuppressEmbeds);
  assert.equal(sentPayload.flags & MessageFlags.IsComponentsV2, 0);
  assert.deepEqual(sentPayload.allowedMentions, { parse: [] });
});

test('NAYTRO and DEKOR order DMs can be sent in V2 containers', async () => {
  for (const product of ['NAYTRO', 'DEKOR']) {
    let sentPayload;
    await sendV2({
      send: async (payload) => {
        sentPayload = payload;
        return payload;
      },
    }, {
      content: `${product} order details`,
      allowedMentions: { parse: [] },
      flags: MessageFlags.SuppressEmbeds,
    });

    assert.equal(sentPayload.content, undefined);
    assert.equal(sentPayload.flags & MessageFlags.IsComponentsV2, MessageFlags.IsComponentsV2);
    assert.equal(sentPayload.flags & MessageFlags.SuppressEmbeds, MessageFlags.SuppressEmbeds);
    assert.match(sentPayload.components[0].toJSON().components[0].content, new RegExp(`${product} order details`));
  }
});

test('/tip send bypasses V2 container conversion and keeps its buyer mention', async () => {
  let sentPayload;
  await sendV2({
    send: async (payload) => {
      sentPayload = payload;
      return payload;
    },
  }, standardPayload({
    content: tipMessage('<@buyer-1>', '250'),
    allowedMentions: { parse: [], users: ['buyer-1'] },
  }));

  assert.match(sentPayload.content, /250   tip   from   <@buyer-1>/);
  assert.equal(sentPayload.embeds, undefined);
  assert.equal(sentPayload.components, undefined);
  assert.equal(sentPayload.flags, undefined);
  assert.deepEqual(sentPayload.allowedMentions, { parse: [], users: ['buyer-1'] });
});

test('open-shop container has an Order Here link button inside the container', () => {
  const container = openShopContainer().toJSON();
  assert.equal(container.type, 17);
  assert.match(container.components[0].content, /<@&1555603985694588940>/);
  assert.doesNotMatch(container.components[0].content, /𓏲﹕\s*dolcezza/);
  assert.match(container.components[0].content, /Dolce Vita is now __open__/);
  const buttonRow = container.components[1];
  assert.equal(buttonRow.type, 1);
  assert.deepEqual(buttonRow.components.map(({ label, style, url }) => [label, style, url]), [
    ['Order Here', 5, 'https://discord.com/channels/1555578509743755306/1555625940111855697'],
  ]);
});
