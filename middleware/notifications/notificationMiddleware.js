// =====================================================================
// D&D NOTIFICATIONS (mechanism)
// =====================================================================
// - loadNotifications: express middleware. On every D&D page (GET), puts the unresolved
//   notifications of the logged user in res.locals.dndNotifications, used by the bell
//   (views/userAccess/dnd/piese/notifications.ejs).
// - createNotification / createItemRequest: create notifications from controllers.
// - getItemRequests: the item requests of one character in one campaign (player history).
// - resolveNotificationUp: POST /dnd/notifications/:notificationId/:decision
//   decision: approve | reject (notifications that need an answer) | dismiss (info).
//   Answers JSON to fetch() calls, otherwise redirects back to the page.
// =====================================================================

const mongoose = require("mongoose");
const Notification = require("../../models/dnd/notificationModel");
const Campaign = require("../../models/dnd/campainOverview");
const DnD_CharBuilder = require("../../models/dnd/charBuilderModel");

const LIST_LIMIT = 50;
const MAX_PENDING_REQUESTS = 10; // per character, per campaign
const MAX_QUANTITY = 10;

const NOTIFICATION_MESSAGES = {
  approved: 'Request approved. The item is in the character\'s bag.',
  rejected: 'Request rejected.',
  dismissed: 'Notification dismissed.',
  missing: 'This notification was already resolved or does not exist.',
  'no-character': 'The character is no longer in this campaign. The request was rejected.',
  'bad-decision': 'This action is not possible for this notification.',
  server: 'Something went wrong. Try again.'
};

const isDndPage = (req) => req.method === 'GET' && /(^|\/)dnd(\/|$)/.test(req.path);
const wantsJson = (req) => req.xhr || String(req.get('Accept') || '').includes('application/json');


// =====================================================================
// LOAD (res.locals.dndNotifications)
// =====================================================================

const getPendingNotifications = async (userId) => {
  if (!mongoose.Types.ObjectId.isValid(userId)) return [];
  const rows = await Notification.find({ recipientID: userId, status: 'pending' })
    .sort({ createdAt: -1 })
    .limit(LIST_LIMIT)
    .lean();

  // Campaign + character names, for the text of the item requests.
  const campaignIds = [...new Set(rows.map((row) => String(row.campaignID || '')).filter(Boolean))];
  const charIds = [...new Set(rows.map((row) => String(row.charID || '')).filter(Boolean))];
  const [campaigns, characters] = await Promise.all([
    campaignIds.length ? Campaign.find({ _id: { $in: campaignIds } }).select('name').lean() : [],
    charIds.length ? DnD_CharBuilder.find({ _id: { $in: charIds } }).select('charName').lean() : []
  ]);
  const campaignNames = new Map(campaigns.map((item) => [String(item._id), item.name || 'Campaign']));
  const charNames = new Map(characters.map((item) => [String(item._id), item.charName || 'A character']));

  return rows.map((row) => ({
    id: String(row._id),
    type: row.type,
    title: row.title,
    message: row.message,
    note: row.note || '',
    item: row.item?.index ? { name: row.item.name || row.item.index, quantity: Number(row.item.quantity) || 1 } : null,
    campaignName: campaignNames.get(String(row.campaignID || '')) || '',
    charName: charNames.get(String(row.charID || '')) || '',
    requiresAction: !!row.requiresAction,
    createdAt: row.createdAt
  }));
};

const loadNotifications = async (req, res, next) => {
  res.locals.dndNotifications = { items: [], count: 0 };
  if (!isDndPage(req) || !req.session?.user_id) return next();
  try {
    const items = await getPendingNotifications(req.session.user_id);
    const count = await Notification.countDocuments({ recipientID: req.session.user_id, status: 'pending' });
    res.locals.dndNotifications = { items, count };
  } catch (error) {
    // The page still loads, only without notifications.
    console.error("[NOTIFICATIONS] load error:", error.message);
  }
  return next();
};


// =====================================================================
// CREATE
// =====================================================================

const createNotification = (data) => Notification.create(data);

// A player asks the DM of the campaign for a standard item, for free.
// Returns { ok: true } or { ok: false, code } (code: requested | too-many | no-dm).
const createItemRequest = async ({ campaign, character, senderId, item, quantity, note }) => {
  if (!campaign?.userID) return { ok: false, code: 'no-dm' };

  const base = {
    campaignID: campaign._id,
    charID: character._id,
    type: 'item-request',
    status: 'pending'
  };
  const duplicate = await Notification.exists({ ...base, 'item.reference': item.reference, 'item.index': item.index });
  if (duplicate) return { ok: false, code: 'requested' };
  if (await Notification.countDocuments(base) >= MAX_PENDING_REQUESTS) return { ok: false, code: 'too-many' };

  const amount = Math.min(MAX_QUANTITY, Math.max(1, parseInt(quantity, 10) || 1));
  await createNotification({
    ...base,
    recipientID: campaign.userID,
    senderID: senderId,
    title: 'Item request',
    message: `${character.charName || 'A character'} asks for ${item.name}${amount > 1 ? ` ×${amount}` : ''}.`,
    item: { reference: item.reference, index: item.index, name: item.name, quantity: amount },
    note: String(note || '').trim().slice(0, 300),
    requiresAction: true
  });
  return { ok: true };
};

// Item requests of one character in one campaign (newest first), for the player.
const getItemRequests = async (characterId, campaignId, limit = 20) => {
  if (!mongoose.Types.ObjectId.isValid(characterId) || !mongoose.Types.ObjectId.isValid(campaignId)) return [];
  const rows = await Notification.find({ type: 'item-request', charID: characterId, campaignID: campaignId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  return rows.map((row) => ({
    id: String(row._id),
    key: `${row.item?.reference}|${row.item?.index}`,
    name: row.item?.name || row.item?.index || 'Item',
    quantity: Number(row.item?.quantity) || 1,
    note: row.note || '',
    status: row.status,
    createdAt: row.createdAt
  }));
};


// =====================================================================
// RESOLVE
// =====================================================================

// Approved item request: the item goes to the bag of the character (same shape as a shop buy).
const giveRequestedItem = async (notification, dmUserId) => {
  const campaign = await Campaign.findOne({ _id: notification.campaignID, userID: dmUserId })
    .select('participants userID')
    .lean();
  const inCampaign = (campaign?.participants || []).some((row) => String(row.charID) === String(notification.charID));
  const character = inCampaign ? await DnD_CharBuilder.findById(notification.charID) : null;
  if (!character) return false;

  const { reference, index } = notification.item;
  const quantity = Number(notification.item.quantity) || 1;
  const bagItem = (character.inventory || []).find((row) =>
    row.reference === reference && String(row.index || '').trim() === index && !row.equiped);
  if (bagItem) {
    bagItem.quantity = (Number(bagItem.quantity) || 0) + quantity;
  } else {
    character.inventory.push({ index, reference, equiped: false, attuned: false, whereEquiped: 'bag', quantity });
  }
  await character.save();
  return true;
};

// Tells the player how the DM answered.
const notifySender = (notification, approved) => {
  if (!notification.senderID) return null;
  const itemName = notification.item?.name || 'the item';
  return createNotification({
    recipientID: notification.senderID,
    campaignID: notification.campaignID,
    charID: notification.charID,
    type: 'info',
    title: approved ? 'Request approved' : 'Request rejected',
    message: approved
      ? `Your DM gave you ${itemName}${notification.item?.quantity > 1 ? ` ×${notification.item.quantity}` : ''}. It is in your bag.`
      : `Your DM rejected your request for ${itemName}.`
  });
};

// Same-site path only (no open redirect through the Referer header).
const backUrl = (req) => {
  try {
    const referer = new URL(req.get('Referer') || '', `${req.protocol}://${req.get('host')}`);
    if (referer.host === req.get('host')) return `${referer.pathname}${referer.search}`;
  } catch (error) { /* invalid Referer */ }
  return '/';
};

const resolveNotificationUp = async (req, res) => {
  const userId = req.session?.user_id;
  const { notificationId, decision } = req.params;

  const reply = async (status, code) => {
    if (wantsJson(req)) {
      const count = userId ? await Notification.countDocuments({ recipientID: userId, status: 'pending' }).catch(() => null) : null;
      return res.status(status).json({ success: status === 200, code, message: NOTIFICATION_MESSAGES[code] || '', count });
    }
    return res.redirect(backUrl(req));
  };

  try {
    if (!userId) return wantsJson(req) ? res.status(401).json({ success: false }) : res.redirect('/login');
    if (!['approve', 'reject', 'dismiss'].includes(decision)) return reply(400, 'bad-decision');
    if (!mongoose.Types.ObjectId.isValid(notificationId)) return reply(404, 'missing');

    const notification = await Notification.findOne({ _id: notificationId, recipientID: userId, status: 'pending' });
    if (!notification) return reply(404, 'missing');
    // approve / reject: only notifications that need an answer. dismiss: only info notifications.
    if ((decision === 'dismiss') === notification.requiresAction) return reply(400, 'bad-decision');

    const status = { approve: 'approved', reject: 'rejected', dismiss: 'dismissed' }[decision];
    // Claim it first (a double click cannot give the item twice).
    const claimed = await Notification.findOneAndUpdate(
      { _id: notification._id, status: 'pending' },
      { status, resolvedAt: new Date() },
      { new: true }
    );
    if (!claimed) return reply(404, 'missing');

    if (decision === 'approve' && notification.type === 'item-request') {
      let given = false;
      try {
        given = await giveRequestedItem(notification, userId);
      } catch (error) {
        await Notification.updateOne({ _id: notification._id }, { status: 'pending', $unset: { resolvedAt: 1 } });
        throw error;
      }
      if (!given) {
        await Notification.updateOne({ _id: notification._id }, { status: 'rejected' });
        await notifySender(notification, false);
        return reply(200, 'no-character');
      }
    }
    if (notification.type === 'item-request') await notifySender(notification, decision === 'approve');

    return reply(200, status);
  } catch (error) {
    console.error("[NOTIFICATIONS] resolve error:", error);
    return reply(500, 'server');
  }
};


module.exports = {
  loadNotifications,
  getPendingNotifications,
  createNotification,
  createItemRequest,
  getItemRequests,
  resolveNotificationUp,
  NOTIFICATION_MESSAGES,
  MAX_QUANTITY
};
