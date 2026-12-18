const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const EMPTY_STATE = {
  settings: {},
  orders: [],
  vouches: [],
  stickyMessages: {},
  giveaways: [],
  giveawayBans: {},
  messageCounts: {},
};
const ORDER_ACTIVE_DURATION_MS = 48 * 60 * 60 * 1000;
const VOUCH_WINDOW_MS = 12 * 60 * 60 * 1000;
const DEFAULT_STORE_FILE = path.join(path.resolve(__dirname, '..'), 'data', 'orders.json');

function expireActiveOrders(state, now = Date.now()) {
  let changed = false;
  for (const order of state.orders) {
    if (!['pending', 'claimed'].includes(order.status)) continue;
    const createdAt = new Date(order.createdAt).getTime();
    if (!Number.isFinite(createdAt) || now < createdAt + ORDER_ACTIVE_DURATION_MS) continue;
    order.status = 'expired';
    order.expiredAt = new Date(createdAt + ORDER_ACTIVE_DURATION_MS).toISOString();
    changed = true;
  }
  return changed;
}

class OrderStore {
  constructor(filePath = DEFAULT_STORE_FILE) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (!fs.existsSync(filePath)) this.write(EMPTY_STATE);
  }

  read() {
    return JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
  }

  write(state) {
    const temporaryPath = `${this.filePath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(state, null, 2));
    fs.renameSync(temporaryPath, this.filePath);
  }

  getSettings(guildId) {
    return this.read().settings[guildId] ?? null;
  }

  setSettings(guildId, settings) {
    const state = this.read();
    state.settings[guildId] = { ...state.settings[guildId], ...settings };
    this.write(state);
  }

  addVouch({
    guildId,
    userId,
    items,
    sourceChannelId,
    createdAt = new Date().toISOString(),
  }) {
    const state = this.read();
    state.vouches ??= [];
    if (sourceChannelId && state.vouches.some((vouch) => (
      vouch.guildId === guildId && vouch.sourceChannelId === sourceChannelId
    ))) return null;
    const vouch = {
      id: randomUUID().toUpperCase(),
      guildId,
      userId,
      items,
      ...(sourceChannelId ? { sourceChannelId } : {}),
      createdAt,
    };
    state.vouches.push(vouch);
    this.write(state);
    return vouch;
  }

  listVouches(guildId, userId) {
    const state = this.read();
    return (state.vouches ?? [])
      .filter((vouch) => vouch.guildId === guildId && vouch.userId === userId)
      .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  }

  createGiveaway(giveaway) {
    const state = this.read();
    state.giveaways ??= [];
    const entry = {
      ...giveaway,
      id: giveaway.id ?? randomUUID(),
      messageId: null,
      status: 'active',
      entrants: [],
      winners: [],
      rerolls: [],
      createdAt: new Date().toISOString(),
    };
    state.giveaways.push(entry);
    this.write(state);
    return entry;
  }

  deleteGiveaway(giveawayId) {
    const state = this.read();
    const before = state.giveaways?.length ?? 0;
    state.giveaways = (state.giveaways ?? []).filter((giveaway) => giveaway.id !== giveawayId);
    if (state.giveaways.length !== before) this.write(state);
  }

  setGiveawayMessage(giveawayId, messageId) {
    const state = this.read();
    const giveaway = (state.giveaways ?? []).find((entry) => entry.id === giveawayId);
    if (!giveaway) return null;
    giveaway.messageId = messageId;
    this.write(state);
    return giveaway;
  }

  getGiveaway(guildId, giveawayId) {
    return (this.read().giveaways ?? [])
      .find((giveaway) => giveaway.guildId === guildId && giveaway.id === giveawayId) ?? null;
  }

  findGiveawayByMessage(guildId, messageId) {
    return (this.read().giveaways ?? [])
      .find((giveaway) => giveaway.guildId === guildId && giveaway.messageId === messageId) ?? null;
  }

  listActiveGiveaways(guildId) {
    return (this.read().giveaways ?? [])
      .filter((giveaway) => (!guildId || giveaway.guildId === guildId) && giveaway.status === 'active');
  }

  addGiveawayEntrant(guildId, giveawayId, userId) {
    const state = this.read();
    const giveaway = (state.giveaways ?? [])
      .find((entry) => entry.guildId === guildId && entry.id === giveawayId && entry.status === 'active');
    if (!giveaway || giveaway.entrants.includes(userId)) return false;
    giveaway.entrants.push(userId);
    this.write(state);
    return true;
  }

  endGiveaway(guildId, giveawayId, winners, endedAt = new Date().toISOString()) {
    const state = this.read();
    const giveaway = (state.giveaways ?? [])
      .find((entry) => entry.guildId === guildId && entry.id === giveawayId && entry.status === 'active');
    if (!giveaway) return null;
    giveaway.status = 'ended';
    giveaway.winners = winners;
    giveaway.endedAt = endedAt;
    this.write(state);
    return giveaway;
  }

  addGiveawayReroll(guildId, giveawayId, winners) {
    const state = this.read();
    const giveaway = (state.giveaways ?? [])
      .find((entry) => entry.guildId === guildId && entry.id === giveawayId && entry.status === 'ended');
    if (!giveaway) return null;
    giveaway.rerolls ??= [];
    giveaway.rerolls.push({ winners, createdAt: new Date().toISOString() });
    this.write(state);
    return giveaway;
  }

  banFromGiveaways(guildId, userId, bannedById) {
    const state = this.read();
    state.giveawayBans ??= {};
    state.giveawayBans[guildId] ??= {};
    const existed = Boolean(state.giveawayBans[guildId][userId]);
    state.giveawayBans[guildId][userId] = {
      userId,
      bannedById,
      bannedAt: state.giveawayBans[guildId][userId]?.bannedAt ?? new Date().toISOString(),
    };
    this.write(state);
    return !existed;
  }

  listGiveawayBans(guildId) {
    return Object.values(this.read().giveawayBans?.[guildId] ?? {});
  }

  isBannedFromGiveaways(guildId, userId) {
    return Boolean(this.read().giveawayBans?.[guildId]?.[userId]);
  }

  incrementMessageCount(guildId, channelId, userId) {
    this.addMessageCounts([{ guildId, channelId, userId, count: 1 }]);
    return this.getMessageCount(guildId, channelId, userId);
  }

  addMessageCounts(counts) {
    const state = this.read();
    state.messageCounts ??= {};
    for (const { guildId, channelId, userId, count } of counts) {
      const key = `${guildId}:${channelId}:${userId}`;
      state.messageCounts[key] = (state.messageCounts[key] ?? 0) + count;
    }
    this.write(state);
  }

  getMessageCount(guildId, channelId, userId) {
    return this.read().messageCounts?.[`${guildId}:${channelId}:${userId}`] ?? 0;
  }

  getStickyMessage(guildId, channelId) {
    return this.read().stickyMessages?.[`${guildId}:${channelId}`] ?? null;
  }

  setStickyMessage(guildId, channelId, content, messageId) {
    const state = this.read();
    state.stickyMessages ??= {};
    const key = `${guildId}:${channelId}`;
    const previous = state.stickyMessages[key] ?? null;
    state.stickyMessages[key] = { guildId, channelId, content, messageId };
    this.write(state);
    return previous;
  }

  removeStickyMessage(guildId, channelId) {
    const state = this.read();
    const key = `${guildId}:${channelId}`;
    const stickyMessage = state.stickyMessages?.[key] ?? null;
    if (!stickyMessage) return null;
    delete state.stickyMessages[key];
    this.write(state);
    return stickyMessage;
  }

  addOrder({ guildId, customerId, customerUsername, sourceChannelId, items, paymentMethod, supporterId, preparedById, quantity }) {
    const state = this.read();
    const order = {
      id: randomUUID().toUpperCase(),
      guildId,
      customerId,
      ...(customerUsername ? { customerUsername } : {}),
      sourceChannelId,
      items,
      paymentMethod,
      supporterId,
      preparedById,
      quantity,
      status: 'pending',
      processingStatus: 'not_yet',
      createdAt: new Date().toISOString(),
      claimedBy: null,
      channelId: null,
      messageId: null,
    };
    state.orders.push(order);
    this.write(state);
    return order;
  }

  setOrderMessage(orderId, channelId, messageId) {
    const state = this.read();
    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order) return null;
    order.channelId = channelId;
    order.messageId = messageId;
    this.write(state);
    return order;
  }

  getOrder(orderId) {
    return this.read().orders.find((order) => order.id === orderId) ?? null;
  }

  getLatestOrderForSource(guildId, sourceChannelId, customerId) {
    return this.read().orders.reduce((latest, order) => {
      if (order.guildId !== guildId
        || order.sourceChannelId !== sourceChannelId
        || (customerId && order.customerId !== customerId)) return latest;
      return !latest || order.createdAt >= latest.createdAt ? order : latest;
    }, null);
  }

  listActive(guildId) {
    const state = this.read();
    if (expireActiveOrders(state)) this.write(state);
    return state.orders
      .filter((order) => order.guildId === guildId && ['pending', 'claimed'].includes(order.status))
      .sort((first, second) => first.createdAt.localeCompare(second.createdAt));
  }

  claimNext(guildId, staffId) {
    const state = this.read();
    const expiredOrders = expireActiveOrders(state);
    const order = state.orders
      .filter((entry) => entry.guildId === guildId && entry.status === 'pending')
      .sort((first, second) => first.createdAt.localeCompare(second.createdAt))[0];
    if (!order) {
      if (expiredOrders) this.write(state);
      return null;
    }
    order.status = 'claimed';
    order.claimedBy = staffId;
    this.write(state);
    return order;
  }

  markProcessing(orderId, staffId) {
    const state = this.read();
    const expiredOrders = expireActiveOrders(state);
    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order || !['pending', 'claimed'].includes(order.status)) {
      if (expiredOrders) this.write(state);
      return null;
    }
    if (order.status === 'pending') {
      order.status = 'claimed';
      order.claimedBy = staffId;
    }
    order.processingStatus = 'processing';
    order.processingBy = staffId;
    this.write(state);
    return order;
  }

  finishOrder(orderId, status) {
    if (!['completed', 'cancelled'].includes(status)) {
      throw new Error(`Unsupported final status: ${status}`);
    }
    const state = this.read();
    const expiredOrders = expireActiveOrders(state);
    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order || !['pending', 'claimed'].includes(order.status)) {
      if (expiredOrders) this.write(state);
      return null;
    }
    order.status = status;
    order.finishedAt = new Date().toISOString();
    this.write(state);
    return order;
  }

  setOrderRoleSnapshot(orderId, roleIds) {
    if (!Array.isArray(roleIds) || roleIds.some((roleId) => typeof roleId !== 'string')) {
      throw new TypeError('Order role snapshot must be an array of role IDs.');
    }
    const state = this.read();
    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order) return null;
    order.rolesBeforeCompletion = [...new Set(roleIds)];
    this.write(state);
    return order;
  }

  getLatestCustomerRoleSnapshot(guildId, customerId) {
    const state = this.read();
    const vouchedSourceIds = new Set((state.vouches ?? [])
      .filter((vouch) => vouch.guildId === guildId)
      .map((vouch) => vouch.sourceChannelId));
    return (state.orders ?? [])
      .filter((order) => (
        order.guildId === guildId
        && order.customerId === customerId
        && order.status === 'completed'
        && Array.isArray(order.rolesBeforeCompletion)
        && (!order.sourceChannelId || !vouchedSourceIds.has(order.sourceChannelId))
      ))
      .sort((first, second) => (second.finishedAt ?? '').localeCompare(first.finishedAt ?? ''))
      .map((order) => order.rolesBeforeCompletion)[0] ?? null;
  }

  listCompleted(guildId) {
    return this.read().orders
      .filter((order) => order.status === 'completed' && (!guildId || order.guildId === guildId));
  }

  listVoidedOrdersForVouch(guildId, userId) {
    const state = this.read();
    const vouchedSourceIds = new Set((state.vouches ?? [])
      .filter((vouch) => vouch.guildId === guildId)
      .map((vouch) => vouch.sourceChannelId));
    return (state.orders ?? [])
      .filter((order) => (
        order.guildId === guildId
        && order.customerId === userId
        && order.status === 'completed'
        && order.voidedAt
        && order.sourceChannelId
        && !vouchedSourceIds.has(order.sourceChannelId)
      ))
      .sort((first, second) => second.voidedAt.localeCompare(first.voidedAt));
  }

  markWarrantyVoidNotified(orderId, notifiedAt = new Date().toISOString()) {
    const state = this.read();
    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order || order.status !== 'completed' || order.warrantyVoidNotifiedAt) return null;
    order.warrantyVoidNotifiedAt = notifiedAt;
    this.write(state);
    return order;
  }

  markOrderVoided(orderId, reason, voidedAt = new Date().toISOString()) {
    const state = this.read();
    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order || order.status !== 'completed' || order.voidedAt) return null;
    order.voidedAt = voidedAt;
    order.voidReason = reason;
    this.write(state);
    return order;
  }

  hasVouchWithinWindow(guildId, userId, fromDate, toDate) {
    const from = new Date(fromDate).getTime();
    const to = new Date(toDate).getTime();
    return (this.read().vouches ?? []).some((vouch) => {
      if (vouch.guildId !== guildId || vouch.userId !== userId) return false;
      const createdAt = new Date(vouch.createdAt).getTime();
      return Number.isFinite(createdAt) && createdAt >= from && createdAt <= to;
    });
  }

  listCompletedWithinVouchWindow(guildId, userId, vouchedAt = new Date()) {
    const vouchTime = new Date(vouchedAt).getTime();
    return this.read().orders.filter((order) => {
      if (order.guildId !== guildId || order.customerId !== userId || order.status !== 'completed') {
        return false;
      }
      const finishedAt = new Date(order.finishedAt).getTime();
      return Number.isFinite(finishedAt)
        && finishedAt <= vouchTime
        && vouchTime - finishedAt <= VOUCH_WINDOW_MS;
    });
  }
}

module.exports = { OrderStore, ORDER_ACTIVE_DURATION_MS, VOUCH_WINDOW_MS };