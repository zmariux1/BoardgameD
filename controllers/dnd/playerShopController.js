const crypto = require("crypto");
const mongoose = require("mongoose");
const User = require("../../models/userModel");
const Campaign = require("../../models/dnd/campainOverview");
const DnD_CharBuilder = require("../../models/dnd/charBuilderModel");

const { buildCharacterAbilityStats } = require("../../middleware/dnd/stats/characterAbilityStats");

// Shared with dmShopController.js
const {
  loadShopCatalog,
  matchesSpecialization,
  SPECIALIZATION_LABELS,
  getTopSpecialization,
  getSpecializationValues
} = require("../../middleware/dnd/shop/shopDataMiddleware");
const {
  walletToCp,
  cpToWallet,
  formatCp,
  getCharacterAffiliations,
  buildPriceContext,
  getTradeRules,
  priceItem,
  resolveNegotiation
} = require("../../middleware/dnd/shop/shopPricingMiddleware");
// Item requests to the DM (notification bell)
const {
  createItemRequest,
  getItemRequests,
  MAX_QUANTITY
} = require("../../middleware/notifications/notificationMiddleware");


// =====================================================================
// WORLD ECONOMY MODEL (lazy, same as dmShopController.js)
// =====================================================================

const loadWorldEconomy = () => {
  try {
    return require("../../models/dnd/worldEconomyModel");
  } catch (error) {
    console.error("[PLAYER SHOP] worldEconomyModel.js could not be loaded:", error.message);
    return null;
  }
};


// =====================================================================
// MESSAGES (redirect codes)
// =====================================================================

const SHOP_MESSAGES = {
  bought: 'Item bought. It is in your bag.',
  sold: 'Item sold.',
  titles: 'The owner saw your titles and will remember them.',
  'no-gold': 'You do not have enough gold.',
  'shop-gold': 'The shop does not have enough gold to buy this item.',
  'no-stock': 'This item is not available in this shop.',
  'no-price': 'This item has no price yet. Ask your DM.',
  'not-here': 'You can only trade in the town where your character is now.',
  refused: 'The owner refuses to trade with you.',
  'no-buy': 'This shop does not sell items.',
  'no-sell': 'This shop does not buy items.',
  'not-spec': 'This shop does not buy this kind of item.',
  'not-owned': 'This item is not in your bag (equipped items cannot be sold).',
  negotiated: 'You already negotiated the price of this item.',
  'no-titles': 'Choose at least one title to show.',
  requested: 'Request sent. Your DM will answer it soon.',
  'already-requested': 'You already asked for this item. Wait for your DM to answer.',
  'too-many': 'You have 10 requests waiting. Wait for your DM to answer them first.',
  'no-dm': 'This campaign has no DM to answer your request.',
  'no-item': 'This item does not exist.',
  'no-campaign': 'Your character is not in a campaign yet.',
  missing: 'The shop was not found.',
  model: 'Shops are not available right now. Ask your DM.',
  server: 'Something went wrong. Try again.'
};

const ITEM_REFERENCES = ['5e-SRD-Equipment', 'customItemsModel'];
const itemKey = (reference, index) => `${reference}|${index}`;


// =====================================================================
// LOADERS
// =====================================================================

// Session + owner + character + the campaigns of the character.
// campaignId: route param (POST) or ?campaign= (GET). Without it: the campaign with a current session.
const loadPlayer = async (req, campaignId, strict = true) => {
  const { userId, characterId } = req.params;
  if (!req.session.user_id) return { redirect: "/login" };
  if (String(req.session.user_id) !== String(userId)) return { status: 403, text: "Unauthorized" };
  if (!mongoose.Types.ObjectId.isValid(characterId)) return { status: 400, text: "Invalid characterId." };

  const character = await DnD_CharBuilder.findOne({ _id: characterId, userLink: userId });
  if (!character) return { status: 404, text: "Character not found." };

  const campaigns = await Campaign.find({ "participants.charID": characterId }).lean();
  const fallback = () => campaigns.find((item) => (item.sessions || []).some((session) => session.status === 'current')) || campaigns[0];
  // strict (actions): only the campaign from the route. Page: falls back to the current campaign.
  const campaign = campaigns.find((item) => String(item._id) === String(campaignId || ''))
    || (strict ? null : fallback())
    || null;
  const participant = campaign
    ? (campaign.participants || []).find((item) => String(item.charID) === String(characterId))
    : null;

  return { userId, characterId, character, campaigns, campaign, participant };
};

const findTown = (campaign, townId) => {
  for (const continent of campaign.continents || []) {
    const town = (continent.towns || []).find((item) => String(item._id) === String(townId));
    if (town) return { continent, town };
  }
  return null;
};

// Character location: Campaign.sessions[status "current"].location.town (town _id, index or name).
const findCurrentTown = (campaign) => {
  const session = (campaign?.sessions || []).find((item) => item.status === 'current');
  const location = String(session?.location?.town || '').trim();
  if (!session || !location || location === 'unknown') return { hasSession: !!session, town: null, label: '' };

  for (const continent of campaign.continents || []) {
    const town = (continent.towns || []).find((item) =>
      String(item._id) === location ||
      (item.index && item.index === location) ||
      String(item.name || '').toLowerCase() === location.toLowerCase());
    if (town) return { hasSession: true, town, label: town.name };
  }
  return { hasSession: true, town: null, label: location };
};


// =====================================================================
// SHOP STATE (one shop, one character)
// =====================================================================
// Used by the page and by every action, so prices are always computed on the server.

const computeShopState = async ({ shop, campaign, character, participant, currentTown, catalog, economy }) => {
  const characterId = String(character._id);
  const found = findTown(campaign, shop.towns);
  const town = found?.town || null;
  const ownerNpc = (town?.NPC || []).find((npc) => String(npc._id) === String(shop.NPC)) || null;

  const abilityStats = await buildCharacterAbilityStats(character);
  const chaModifier = Number(abilityStats?.calculatedModifiers?.CHA) || 0;

  const negotiation = (shop.negotiations || []).find((row) => String(row.charID) === characterId);
  const shownTitles = new Set((negotiation?.shownTitles || []).map(String));
  const affiliations = getCharacterAffiliations(character, participant, campaign);
  const knownAffiliations = new Set([
    ...affiliations.visible,
    ...affiliations.titles.filter((title) => shownTitles.has(title.key)).map((title) => title.key)
  ]);

  const affiliationNames = new Map(affiliations.titles.map((title) => [title.key, title.name]));
  const context = buildPriceContext({ shop, campaign, town, ownerNpc, characterId, chaModifier, knownAffiliations, affiliationNames });
  const rules = getTradeRules(shop, knownAffiliations, context);
  const isHere = !!currentTown && String(currentTown._id) === String(shop.towns);
  const catalogByKey = new Map(catalog.map((item) => [itemKey(item.reference, item.index), item]));
  const specs = (shop.specialization || []).length ? shop.specialization : ['general'];

  // ----- Buy: only visible, unlocked items in stock -----
  const buyItems = (shop.stock || [])
    .filter((stock) => stock.isVisible !== false && !stock.isLocked && (Number(stock.quantity) || 0) > 0)
    .map((stock) => {
      const key = itemKey(stock.reference, stock.index);
      const item = catalogByKey.get(key);
      if (!item) return null;
      const valueGp = stock.priceOverride != null ? stock.priceOverride : item.priceGp;
      return {
        key,
        reference: stock.reference,
        index: stock.index,
        name: item.name,
        itemType: item.itemType,
        shopCategory: item.shopCategory,
        imagePath: item.imagePath,
        quantity: Number(stock.quantity) || 0,
        price: priceItem(valueGp, context, { itemKey: key, mode: 'buy', hassle: rules.buyHassle })
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));

  // ----- Sell: unequipped bag items the shop accepts -----
  const sellMap = new Map();
  (character.inventory || []).forEach((entry) => {
    if (!ITEM_REFERENCES.includes(entry.reference) || entry.equiped) return;
    const quantity = entry.quantity == null ? 1 : Number(entry.quantity) || 0;
    if (quantity < 1) return;
    const key = itemKey(entry.reference, String(entry.index || '').trim());
    const item = catalogByKey.get(key);
    if (!item) return;
    if (sellMap.has(key)) {
      sellMap.get(key).quantity += quantity;
      return;
    }
    const inSpecialization = specs.includes('general') || matchesSpecialization(item, specs);
    const allowed = rules.canSell && (inSpecialization || context.hassleEnabled);
    sellMap.set(key, {
      key,
      reference: item.reference,
      index: item.index,
      name: item.name,
      itemType: item.itemType,
      shopCategory: item.shopCategory,
      imagePath: item.imagePath,
      quantity,
      inSpecialization,
      allowed,
      price: allowed
        ? priceItem(item.priceGp, context, { mode: 'sell', hassle: rules.sellHassle || !inSpecialization })
        : null
    });
  });
  const sellItems = [...sellMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  const hero = (economy?.heroes || []).find((row) => String(row.charID) === characterId);

  return {
    town,
    ownerNpc,
    isHere,
    context,
    rules,
    chaModifier,
    buyItems,
    sellItems,
    walletCp: walletToCp(hero?.wallet),
    titles: affiliations.titles.map((title) => ({ ...title, shown: shownTitles.has(title.key) })),
    specs
  };
};

// Known shops (isVisible), grouped by town. The town of the character comes first.
const buildKnownShops = (campaign, shops, currentTown, specValues) => {
  const towns = [];
  (campaign.continents || []).forEach((continent) => {
    (continent.towns || []).forEach((town) => {
      const townShops = shops.filter((shop) => shop.isVisible !== false && String(shop.towns) === String(town._id));
      if (!townShops.length) return;
      towns.push({
        id: String(town._id),
        name: town.name,
        region: town.region || '',
        continent: continent.name || '',
        isHere: !!currentTown && String(currentTown._id) === String(town._id),
        shops: townShops.map((shop) => {
          const owner = (town.NPC || []).find((npc) => String(npc._id) === String(shop.NPC));
          const top = getTopSpecialization(shop.specialization?.length ? shop.specialization : ['general'], specValues);
          return {
            id: String(shop._id),
            name: shop.name,
            owner: owner?.name || 'Unknown owner',
            topSpecialization: SPECIALIZATION_LABELS[top] || top
          };
        })
      });
    });
  });
  return towns.sort((a, b) => Number(b.isHere) - Number(a.isHere));
};

// JSON / data-* friendly prices: { key: { finalCp, final, base, points, percent, outcome } }
const priceView = (items) => Object.fromEntries(items.filter((item) => item.price).map((item) => [item.key, {
  finalCp: item.price.finalCp,
  final: formatCp(item.price.finalCp),
  base: formatCp(item.price.baseCp),
  changed: item.price.finalCp !== item.price.baseCp
}]));


// =====================================================================
// GET /:userId/dnd/char/:characterId/playerShop?campaign=&shop=
// =====================================================================

const playerShopLoad = async (req, res) => {
  try {
    const player = await loadPlayer(req, req.query.campaign, false);
    if (player.redirect) return res.redirect(player.redirect);
    if (player.status) return res.status(player.status).send(player.text);

    const { userId, characterId, character, campaigns, campaign, participant } = player;
    const userDataSession = await User.findById(req.session.user_id);
    const WorldEconomy = loadWorldEconomy();
    const economy = WorldEconomy && campaign
      ? await WorldEconomy.findOne({ campaignID: campaign._id }).lean()
      : null;
    const shops = economy?.shops || [];
    const location = campaign ? findCurrentTown(campaign) : { hasSession: false, town: null, label: '' };

    const catalog = await loadShopCatalog();
    const knownShops = campaign ? buildKnownShops(campaign, shops, location.town, getSpecializationValues(catalog)) : [];

    // Opened shop (?shop=): only a shop the character knows (isVisible).
    const shopId = String(req.query.shop || '');
    const activeShop = mongoose.Types.ObjectId.isValid(shopId)
      ? shops.find((shop) => String(shop._id) === shopId && shop.isVisible !== false)
      : null;
    const shopState = activeShop
      ? await computeShopState({ shop: activeShop, campaign, character, participant, currentTown: location.town, catalog, economy })
      : null;

    // Item request: every standard (SRD) item, and the requests already sent in this campaign.
    const requestItems = catalog
      .filter((item) => item.reference === '5e-SRD-Equipment')
      .map((item) => ({
        reference: item.reference,
        index: item.index,
        name: item.name,
        itemType: item.itemType,
        shopCategory: item.shopCategory,
        imagePath: item.imagePath
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const itemRequests = campaign ? await getItemRequests(characterId, campaign._id) : [];

    const status = String(req.query.status || '');
    const errorCode = String(req.query.error || '');
    const flashText = SHOP_MESSAGES[errorCode] || SHOP_MESSAGES[status];

    return res.render("userAccess/dnd/char/playerShop", {
      userId,
      characterId,
      character,
      userDataSession,
      campaigns: campaigns.map((item) => ({ id: String(item._id), name: item.name || 'Campaign' })),
      campaignId: campaign ? String(campaign._id) : '',
      campaignName: campaign?.name || '',
      location,
      knownShops,
      activeShop: activeShop ? {
        id: String(activeShop._id),
        name: activeShop.name,
        owner: shopState.ownerNpc?.name || 'Unknown owner',
        townName: shopState.town?.name || 'Unknown town',
        topSpecialization: SPECIALIZATION_LABELS[getTopSpecialization(shopState.specs, getSpecializationValues(catalog))] || '',
        purchasePowerCp: Math.floor((Number(activeShop.purchasePower) || 0) * 100)
      } : null,
      shopState,
      walletCp: shopState ? shopState.walletCp : walletToCp((economy?.heroes || []).find((row) => String(row.charID) === String(characterId))?.wallet),
      formatCp,
      requestItems,
      itemRequests,
      maxRequestQuantity: MAX_QUANTITY,
      flash: flashText ? { type: errorCode ? 'error' : 'success', text: flashText } : null,
      economyMissing: !loadWorldEconomy()
    });
  } catch (error) {
    console.error("[PLAYER SHOP] load error:", error);
    return res.status(500).send("The shop could not be loaded.");
  }
};


// =====================================================================
// ACTIONS: shared loader
// =====================================================================
// POST /:userId/dnd/char/:characterId/playerShop/:campaignId/shops/:shopId/<action>

const loadAction = async (req) => {
  const { campaignId, shopId } = req.params;
  const player = await loadPlayer(req, campaignId);
  if (player.redirect || player.status) return player;
  if (!player.campaign) return { status: 404, text: "Campaign not found." };

  const back = (query, screen = 'shop') =>
    `/${player.userId}/dnd/char/${player.characterId}/playerShop?campaign=${player.campaign._id}&shop=${encodeURIComponent(shopId)}&${query}#${screen}`;

  const WorldEconomy = loadWorldEconomy();
  if (!WorldEconomy) return { ...player, back, fail: 'model' };
  if (!mongoose.Types.ObjectId.isValid(shopId)) return { ...player, back, fail: 'missing' };

  const economy = await WorldEconomy.findOne({ campaignID: player.campaign._id });
  const shop = economy?.shops?.id(shopId);
  if (!shop || shop.isVisible === false) return { ...player, back, fail: 'missing' };

  const location = findCurrentTown(player.campaign);
  const catalog = await loadShopCatalog();
  const state = await computeShopState({
    shop, campaign: player.campaign, character: player.character, participant: player.participant,
    currentTown: location.town, catalog, economy
  });

  return { ...player, back, economy, shop, state, catalog, location };
};

const readItem = (body) => ({
  reference: ITEM_REFERENCES.includes(body?.reference) ? body.reference : '',
  index: String(body?.index || '').trim()
});

const getHero = (economy, characterId) => {
  let hero = economy.heroes.find((row) => String(row.charID) === String(characterId));
  if (!hero) {
    economy.heroes.push({ charID: characterId });
    hero = economy.heroes[economy.heroes.length - 1];
  }
  return hero;
};

const getNegotiation = (shop, characterId) => {
  let row = shop.negotiations.find((item) => String(item.charID) === String(characterId));
  if (!row) {
    shop.negotiations.push({ charID: characterId });
    row = shop.negotiations[shop.negotiations.length - 1];
  }
  return row;
};


// =====================================================================
// POST /:userId/dnd/char/:characterId/playerShop/:campaignId/request
// =====================================================================
// The player asks the DM for a standard item, for free (a missed chance, or an item the DM forgot).
// No town or gold needed: the DM approves or rejects it from the notification bell.

const playerShopRequestUp = async (req, res) => {
  try {
    const player = await loadPlayer(req, req.params.campaignId);
    if (player.redirect) return res.redirect(player.redirect);
    if (player.status) return res.status(player.status).send(player.text);

    const { userId, characterId, character, campaign } = player;
    const shopId = String(req.body?.shop || '');
    const back = (query) => `/${userId}/dnd/char/${characterId}/playerShop?campaign=${campaign?._id || ''}`
      + `${mongoose.Types.ObjectId.isValid(shopId) ? `&shop=${shopId}` : ''}&${query}#request-items`;
    if (!campaign) return res.redirect(back('error=no-campaign'));

    const { reference, index } = readItem(req.body);
    const catalog = await loadShopCatalog();
    const item = reference === '5e-SRD-Equipment'
      ? catalog.find((row) => row.reference === reference && row.index === index)
      : null;
    if (!item) return res.redirect(back('error=no-item'));

    const result = await createItemRequest({
      campaign,
      character,
      senderId: req.session.user_id,
      item: { reference, index, name: item.name },
      quantity: req.body?.quantity,
      note: req.body?.note
    });
    if (!result.ok) return res.redirect(back(`error=${result.code === 'requested' ? 'already-requested' : result.code}`));
    return res.redirect(back('status=requested'));
  } catch (error) {
    console.error("[PLAYER SHOP] request error:", error);
    return res.status(500).send(SHOP_MESSAGES.server);
  }
};


// =====================================================================
// POST .../buy
// =====================================================================
// Order: the shop is paid first (WorldEconomy), then the item goes to the bag (Character).

const playerShopBuyUp = async (req, res) => {
  try {
    const action = await loadAction(req);
    if (action.redirect) return res.redirect(action.redirect);
    if (action.status) return res.status(action.status).send(action.text);
    const fail = (code) => res.redirect(action.back(`error=${code}`, 'buy-items'));
    if (action.fail) return fail(action.fail);

    const { economy, shop, state, character, characterId } = action;
    const { reference, index } = readItem(req.body);
    if (!state.isHere) return fail('not-here');
    if (state.rules.refused) return fail('refused');
    if (!state.rules.canBuy) return fail('no-buy');

    const item = state.buyItems.find((row) => row.key === itemKey(reference, index));
    if (!item) return fail('no-stock');
    if (!item.price) return fail('no-price');
    if (state.walletCp < item.price.finalCp) return fail('no-gold');

    // Stock: one less; a sold out item leaves the stock (the DM sees it locked again).
    const stockRow = shop.stock.find((row) => row.reference === reference && row.index === index);
    stockRow.quantity = (Number(stockRow.quantity) || 0) - 1;
    if (stockRow.quantity <= 0) stockRow.deleteOne();

    // The negotiated points last until the first buy of the item.
    const negotiation = shop.negotiations.find((row) => String(row.charID) === String(characterId));
    negotiation?.items.find((row) => row.reference === reference && row.index === index)?.deleteOne();

    const hero = getHero(economy, characterId);
    hero.wallet = cpToWallet(state.walletCp - item.price.finalCp);
    shop.purchasePower = Math.round(((Number(shop.purchasePower) || 0) + item.price.finalCp / 100) * 100) / 100;
    await economy.save();

    const bagItem = (character.inventory || []).find((row) =>
      row.reference === reference && String(row.index || '').trim() === index && !row.equiped);
    if (bagItem) {
      bagItem.quantity = (Number(bagItem.quantity) || 0) + 1;
    } else {
      character.inventory.push({ index, reference, equiped: false, attuned: false, whereEquiped: 'bag', quantity: 1 });
    }
    await character.save();

    return res.redirect(action.back('status=bought', 'buy-items'));
  } catch (error) {
    console.error("[PLAYER SHOP] buy error:", error);
    return res.status(500).send(SHOP_MESSAGES.server);
  }
};


// =====================================================================
// POST .../sell
// =====================================================================
// Order: the item leaves the bag first (Character), then the gold is paid (WorldEconomy).

const playerShopSellUp = async (req, res) => {
  try {
    const action = await loadAction(req);
    if (action.redirect) return res.redirect(action.redirect);
    if (action.status) return res.status(action.status).send(action.text);
    const fail = (code) => res.redirect(action.back(`error=${code}`, 'sell-items'));
    if (action.fail) return fail(action.fail);

    const { economy, shop, state, character, characterId } = action;
    const { reference, index } = readItem(req.body);
    if (!state.isHere) return fail('not-here');
    if (state.rules.refused) return fail('refused');
    if (!state.rules.canSell) return fail('no-sell');

    const item = state.sellItems.find((row) => row.key === itemKey(reference, index));
    if (!item) return fail('not-owned');
    if (!item.allowed) return fail('not-spec');
    if (!item.price || item.price.finalCp < 1) return fail('no-price');
    const purchasePowerCp = Math.floor((Number(shop.purchasePower) || 0) * 100);
    if (purchasePowerCp < item.price.finalCp) return fail('shop-gold');

    const bagItem = character.inventory.find((row) =>
      row.reference === reference && String(row.index || '').trim() === index && !row.equiped &&
      (row.quantity == null || Number(row.quantity) > 0));
    if (!bagItem) return fail('not-owned');
    const left = (bagItem.quantity == null ? 1 : Number(bagItem.quantity)) - 1;
    if (left <= 0) bagItem.deleteOne();
    else bagItem.quantity = left;
    await character.save();

    const hero = getHero(economy, characterId);
    hero.wallet = cpToWallet(state.walletCp + item.price.finalCp);
    shop.purchasePower = Math.max(0, (purchasePowerCp - item.price.finalCp) / 100);
    // The shop can sell the item again.
    const stockRow = shop.stock.find((row) => row.reference === reference && row.index === index);
    if (stockRow) stockRow.quantity = (Number(stockRow.quantity) || 0) + 1;
    else shop.stock.push({ reference, index, quantity: 1, source: 'dm' });
    await economy.save();

    return res.redirect(action.back('status=sold', 'sell-items'));
  } catch (error) {
    console.error("[PLAYER SHOP] sell error:", error);
    return res.status(500).send(SHOP_MESSAGES.server);
  }
};


// =====================================================================
// POST .../negotiate  (JSON)
// =====================================================================
// The d20 is rolled here (not in the browser); the page only animates this result with DNDice.
// One negotiation per item, until the item is bought (the buy clears it: a new negotiation is possible).
// While "negotiation-tolerance" is enabled in the Price Factors, every attempt (success or not)
// adds negotiationTolerance.points to currentTolerance. Disabled: currentTolerance is not touched.

const playerShopNegotiateUp = async (req, res) => {
  const reply = (status, body) => res.status(status).json(body);
  try {
    const action = await loadAction(req);
    if (action.redirect) return reply(401, { success: false, message: 'Log in again.' });
    if (action.status) return reply(action.status, { success: false, message: action.text });
    if (action.fail) return reply(400, { success: false, message: SHOP_MESSAGES[action.fail] });

    const { economy, shop, state, characterId } = action;
    const { reference, index } = readItem(req.body);
    const key = itemKey(reference, index);
    if (!state.context.negotiationEnabled) return reply(400, { success: false, message: 'This owner does not negotiate.' });
    if (!state.isHere) return reply(400, { success: false, message: SHOP_MESSAGES['not-here'] });
    if (!state.rules.canBuy) return reply(400, { success: false, message: SHOP_MESSAGES[state.rules.refused ? 'refused' : 'no-buy'] });

    const item = state.buyItems.find((row) => row.key === key);
    if (!item || !item.price) return reply(400, { success: false, message: SHOP_MESSAGES['no-stock'] });
    if (state.context.negotiatedItems.has(key)) return reply(400, { success: false, message: SHOP_MESSAGES.negotiated });

    const roll = crypto.randomInt(1, 21);
    const result = resolveNegotiation(roll, shop.priceFactors?.negotiationDice);

    const negotiation = getNegotiation(shop, characterId);
    negotiation.items.push({ reference, index, roll, points: result.points, outcome: result.outcome });
    negotiation.attempts = (Number(negotiation.attempts) || 0) + 1;
    if (result.points > 0) negotiation.penaltyPoints = (Number(negotiation.penaltyPoints) || 0) + result.points;

    // Tolerance is tracked only while "negotiation-tolerance" is enabled in the Price Factors.
    const toleranceEnabled = (shop.priceFactors?.enabled || []).includes('negotiation-tolerance');
    const toleranceAdded = toleranceEnabled ? Number(shop.priceFactors.negotiationTolerance?.points) || 0 : 0;
    if (toleranceEnabled) {
      const who = shop.priceFactors.negotiationTolerance.who;
      const toleranceRow = who.find((item) => String(item.charID) === String(characterId));
      if (toleranceRow) toleranceRow.currentTolerance = (Number(toleranceRow.currentTolerance) || 0) + toleranceAdded;
      else who.push({ charID: characterId, currentTolerance: toleranceAdded });
    }
    await economy.save();

    // Fresh prices (the tolerance changes every item, the roll changes this one).
    const fresh = await computeShopState({
      shop, campaign: action.campaign, character: action.character, participant: action.participant,
      currentTown: action.location.town, catalog: action.catalog, economy
    });
    const messages = {
      discount: `The owner gives in: ${Math.abs(result.points)} points off this item.`,
      neutral: 'The owner does not move. The price stays the same.',
      markup: `The owner is offended: ${result.points} points added to this item.`
    };

    return reply(200, {
      success: true,
      roll,
      outcome: result.outcome,
      points: result.points,
      toleranceAdded,
      message: messages[result.outcome] + (toleranceAdded ? ` Every price here is now ${toleranceAdded} pt higher.` : ''),
      buy: priceView(fresh.buyItems),
      sell: priceView(fresh.sellItems.filter((row) => row.allowed))
    });
  } catch (error) {
    console.error("[PLAYER SHOP] negotiate error:", error);
    return reply(500, { success: false, message: SHOP_MESSAGES.server });
  }
};


// =====================================================================
// POST .../titles   (show titles to the owner)
// =====================================================================
// The owner remembers every shown title: its Char affiliation / Trades with effect stays for good.

const playerShopTitlesUp = async (req, res) => {
  try {
    const action = await loadAction(req);
    if (action.redirect) return res.redirect(action.redirect);
    if (action.status) return res.status(action.status).send(action.text);
    const fail = (code) => res.redirect(action.back(`error=${code}`));
    if (action.fail) return fail(action.fail);

    const { economy, shop, state, characterId } = action;
    if (!state.isHere) return fail('not-here');

    const picked = new Set((Array.isArray(req.body.titles) ? req.body.titles : [req.body.titles]).map(String));
    const newTitles = state.titles.filter((title) => !title.shown && picked.has(title.key)).map((title) => title.key);
    if (!newTitles.length) return fail('no-titles');

    const negotiation = getNegotiation(shop, characterId);
    negotiation.shownTitles.push(...newTitles);
    await economy.save();

    return res.redirect(action.back('status=titles'));
  } catch (error) {
    console.error("[PLAYER SHOP] titles error:", error);
    return res.status(500).send(SHOP_MESSAGES.server);
  }
};


module.exports = {
  playerShopLoad,
  playerShopBuyUp,
  playerShopSellUp,
  playerShopNegotiateUp,
  playerShopTitlesUp,
  playerShopRequestUp
};
