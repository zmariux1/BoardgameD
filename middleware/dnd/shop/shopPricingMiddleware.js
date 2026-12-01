// =====================================================================
// SHOP PRICING: player perspective (playerShopController.js)
// - getCharacterAffiliations: race / subrace / background / titles of a character ("reference:index" keys)
// - buildPriceContext: every enabled Price Factor of a shop, for one character
// - getTradeRules: can the character buy / sell here (trades with, only buy / sell, hassle)
// - priceItem: buy price and sell payout of one item, in cp
// - resolveNegotiation: d20 roll -> discount / neutral / markup points
// =====================================================================
//
// Price formula (buy):
//   1. points  = sum of the enabled point factors (+ = more expensive, - = cheaper)
//   2. step 1  = item value x (1 + points x 1.5%)
//   3. percent = sum of the enabled percent factors (god intervention, char affiliations, buy modifier)
//   4. price   = step 1 x (1 + percent%)
// Sell payout uses the same factors in the other direction, on half of the item value.

const { SHOP_POINTS } = require("./shopDataMiddleware");

const GP_TO_CP = 100;
const WALLET_CP = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };

const round2 = (value) => Math.round(value * 100) / 100;
const sumPoints = (choices) => (choices || []).reduce((sum, choice) => sum + (Number(choice?.points) || 0), 0);


// =========================
// COINS
// =========================

const walletToCp = (wallet) =>
  Object.entries(WALLET_CP).reduce((sum, [coin, value]) => sum + (Number(wallet?.[coin]) || 0) * value, 0);

// Change is given in gp / sp / cp (pp and ep are folded into gp).
const cpToWallet = (cp) => {
  const total = Math.max(0, Math.floor(cp));
  return { pp: 0, gp: Math.floor(total / 100), ep: 0, sp: Math.floor((total % 100) / 10), cp: total % 10 };
};

// 1250 -> "12 gp 5 sp", 3 -> "3 cp", 0 -> "0 gp"
const formatCp = (cp) => {
  const { gp, sp, cp: copper } = cpToWallet(cp);
  const parts = [];
  if (gp) parts.push(`${gp.toLocaleString('en-US')} gp`);
  if (sp) parts.push(`${sp} sp`);
  if (copper) parts.push(`${copper} cp`);
  return parts.length ? parts.join(' ') : '0 gp';
};


// =========================
// CHARACTER AFFILIATIONS
// =========================
// Same keys as the DM "Trades with" / "Char affiliation" options (dmShopController.js).
// Race, subrace and background are visible: the vendor always knows them.
// Titles count only after the character showed them to this vendor (shownTitles).

const getCharacterAffiliations = (character, participant, campaign) => {
  const visible = new Set();
  if (character?.race?.index) visible.add(`races:${character.race.index}`);
  if (character?.race?.subRace) visible.add(`subraces:${character.race.subRace}`);
  if (character?.background?.index) visible.add(`backgrounds:${character.background.index}`);

  // Titles the character holds: participants[].charTitles -> Campaign.campaignTitles[]._id
  const titleNames = new Map((campaign?.campaignTitles || []).map((item) => [String(item._id), String(item.title || '').trim()]));
  const titles = [];
  (participant?.charTitles || []).forEach((item) => {
    if (item && typeof item === 'object' && item.title && !item._bsontype) {
      // Legacy { title } objects
      titles.push({ key: `charTitles:${String(item.title).trim()}`, name: String(item.title).trim() });
      return;
    }
    const id = String(item || '');
    if (titleNames.get(id)) titles.push({ key: `campaignTitles:${id}`, name: titleNames.get(id) });
  });

  return { visible, titles };
};


// =========================
// QUESTS (reputation)
// =========================
// A quest counts when it is "completed" and accepted by this character.
// completedQuests: Map questId -> Campaign.quests[].questLevel (1-5)

const countNpcQuests = (npc, completedQuests) =>
  (npc?.quest_reference || []).filter((ref) => completedQuests.has(String(ref.questID))).length;

// Sum of the questLevel of the completed quests given by these NPCs.
const questLevels = (npcs, completedQuests) =>
  (npcs || []).reduce((sum, npc) => sum + (npc?.quest_reference || [])
    .reduce((npcSum, ref) => npcSum + (completedQuests.get(String(ref.questID)) || 0), 0), 0);


// =========================
// PRICE CONTEXT
// =========================
// input: { shop, campaign, town, ownerNpc, characterId, chaModifier, knownAffiliations (Set), affiliationNames (Map key -> name) }
// output: { points, percent, pointLines, percentLines, tolerance, negotiatedItems }

const buildPriceContext = ({ shop, campaign, town, ownerNpc, characterId, chaModifier, knownAffiliations, affiliationNames = new Map() }) => {
  const price = shop.priceFactors || {};
  const enabled = new Set(price.enabled || []);
  const charId = String(characterId);
  const pointLines = [];
  const percentLines = [];
  const addPoints = (label, value) => {
    const points = round2(value);
    if (points) pointLines.push({ label, points });
  };
  const addPercent = (label, value) => {
    const percent = round2(value);
    if (percent) percentLines.push({ label, percent });
  };

  // ----- Points -----
  if (enabled.has('charisma') && price.charCharisma !== false) {
    addPoints('Charisma modifier', -(Number(chaModifier) || 0)); // CHA +2 -> 2 points cheaper
  }
  if (enabled.has('owner-vibe')) {
    addPoints(`Owner vibe (${price.ownerVibe?.vibe || 'neutral'})`, Number(price.ownerVibe?.points) || 0);
  }

  const completedQuestIds = new Map((campaign.quests || [])
    .filter((quest) => quest.status === 'completed' && String(quest.accepted_by_charID || '') === charId)
    .map((quest) => [String(quest._id), Number(quest.questLevel) || 1]));

  if (enabled.has('npc-quests') && ownerNpc) {
    const perQuest = price.vendor_quests?.pointsPerQuest ?? SHOP_POINTS.vendorQuests;
    addPoints('Quests done for the owner', countNpcQuests(ownerNpc, completedQuestIds) * perQuest);
  }
  if (enabled.has('char-reputation') && town) {
    const perLevel = price.charReputation?.pointsPerQuestLevel ?? SHOP_POINTS.charReputation;
    addPoints('Local reputation', questLevels(town.NPC, completedQuestIds) * perLevel);
  }
  if (enabled.has('nearby-reputation') && town) {
    const perLevel = price.nearbyTownReputation?.pointsPerQuestLevel ?? SHOP_POINTS.nearbyTownReputation;
    const regionNpcs = (campaign.continents || [])
      .flatMap((continent) => continent.towns || [])
      .filter((item) => String(item._id) !== String(town._id) && String(item.region || '') === String(town.region || ''))
      .flatMap((item) => item.NPC || []);
    addPoints('Nearby town reputation', questLevels(regionNpcs, completedQuestIds) * perLevel);
  }
  if (enabled.has('item-shortage')) {
    const shortage = price.itemShortage || {};
    const percentPerPoint = shortage.percentPerPoint ?? SHOP_POINTS.itemShortage.percentPerPoint;
    const per10 = shortage.pointsPer10Percent ?? SHOP_POINTS.itemShortage.pointsPer10Percent;
    const tension = sumPoints(shop.availability?.war) + sumPoints(shop.availability?.crimeRate);
    const missingPercent = Math.min(100, Math.max(0, tension * percentPerPoint));
    addPoints(`Item shortage (${missingPercent}% missing)`, Math.floor(missingPercent / 10) * per10);
  }
  // Item availability chosen at creation: + = fewer items + pricier, - = cheaper
  addPoints('Item availability', Number(shop.availability?.totalPoints) || 0);

  const toleranceRow = (price.negotiationTolerance?.who || []).find((row) => String(row.charID) === charId);
  const tolerance = Number(toleranceRow?.currentTolerance) || 0;
  if (enabled.has('negotiation-tolerance')) addPoints('Owner patience (past haggling)', tolerance);

  // ----- Percent -----
  if (enabled.has('god-intervention')) addPercent('God intervention', Number(price.godIntervention) || 0);
  if (enabled.has('char-affiliation')) {
    (price.charAffiliations || []).forEach((row) => {
      const key = row.affiliation?.reference && row.affiliation?.index ? `${row.affiliation.reference}:${row.affiliation.index}` : '';
      if (!key || !knownAffiliations.has(key)) return;
      const value = Number(row.percent) || 0;
      addPercent(`Affiliation (${affiliationNames.get(key) || row.affiliation.index})`, row.effect === 'decrease' ? -value : value);
    });
  }

  // Negotiated items of this character: "reference|index" -> { roll, points, outcome }
  const negotiation = (shop.negotiations || []).find((row) => String(row.charID) === charId);
  const negotiatedItems = new Map((negotiation?.items || []).map((item) => [
    `${item.reference}|${item.index}`,
    { roll: item.roll, points: Number(item.points) || 0, outcome: item.outcome }
  ]));

  return {
    points: round2(pointLines.reduce((sum, line) => sum + line.points, 0)),
    percent: round2(percentLines.reduce((sum, line) => sum + line.percent, 0)),
    buyModifier: Number(price.buyModifier) || 0,
    sellModifier: Number(price.sellModifier) || 0,
    pointLines,
    percentLines,
    tolerance,
    negotiatedItems,
    negotiationEnabled: enabled.has('negotiation-dice'),
    hassleEnabled: enabled.has('hassle-only-trade') || !!price.hassleAgainst?.enabled,
    hassleMultiplier: Number(price.hassleAgainst?.costMultiplier) || SHOP_POINTS.hassleCostMultiplier
  };
};


// =========================
// TRADE RULES
// =========================
// Trades with: "refuse" rows block characters with that affiliation,
// "accept-only" rows block everyone without one of those affiliations.
// Only buy / only sell shop: blocked, or allowed at x2 cost when "Hassle" is enabled.

const getTradeRules = (shop, knownAffiliations, context) => {
  const rows = (shop.trading?.tradesWith || [])
    .map((row) => ({ key: row.affiliation?.reference && row.affiliation?.index ? `${row.affiliation.reference}:${row.affiliation.index}` : '', rule: row.rule }))
    .filter((row) => row.key);

  const refusedBy = rows.find((row) => row.rule === 'refuse' && knownAffiliations.has(row.key));
  const acceptOnly = rows.filter((row) => row.rule === 'accept-only');
  const refused = !!refusedBy || (acceptOnly.length > 0 && !acceptOnly.some((row) => knownAffiliations.has(row.key)));

  const sells = shop.trading?.sellingEnabled !== false; // shop sells to players
  const buys = shop.trading?.buyingEnabled !== false;   // shop buys from players

  return {
    refused,
    refusedReason: refused ? (refusedBy ? 'The owner refuses to trade with your kind.' : 'The owner only trades with a few chosen people.') : '',
    canBuy: !refused && (sells || context.hassleEnabled),
    buyHassle: !sells && context.hassleEnabled,
    canSell: !refused && (buys || context.hassleEnabled),
    sellHassle: !buys && context.hassleEnabled
  };
};


// =========================
// ITEM PRICE
// =========================
// valueGp: SRD price in gp (or stock.priceOverride). Returns cp integers; null when the item has no price.

const priceItem = (valueGp, context, { itemKey = '', mode = 'buy', hassle = false } = {}) => {
  const value = Number(valueGp) || 0;
  if (value <= 0) return null;

  const valueCp = value * GP_TO_CP;
  const negotiated = mode === 'buy' ? context.negotiatedItems.get(itemKey) : null;
  const points = context.points + (negotiated?.points || 0);
  const pointPercent = points * SHOP_POINTS.pointPercent;
  const minMultiplier = SHOP_POINTS.minPriceMultiplier;

  if (mode === 'buy') {
    const percent = context.percent + context.buyModifier;
    let multiplier = Math.max(minMultiplier, 1 + pointPercent / 100) * Math.max(minMultiplier, 1 + percent / 100);
    if (hassle) multiplier *= context.hassleMultiplier;
    return {
      baseCp: Math.max(1, Math.round(valueCp)),
      finalCp: Math.max(1, Math.round(valueCp * multiplier)),
      points: round2(points),
      percent: round2(percent),
      negotiated
    };
  }

  // Sell: the shop pays half of the value, factors work the other way (+ points = the shop pays less).
  const percent = -context.percent + context.sellModifier;
  const baseCp = valueCp * SHOP_POINTS.sellRatio;
  let multiplier = Math.max(minMultiplier, 1 - pointPercent / 100) * Math.max(minMultiplier, 1 + percent / 100);
  if (hassle) multiplier /= context.hassleMultiplier;
  return {
    baseCp: Math.floor(baseCp),
    finalCp: Math.floor(baseCp * multiplier),
    points: round2(points),
    percent: round2(percent),
    negotiated: null
  };
};


// =========================
// NEGOTIATION (d20)
// =========================
// dice = priceFactors.negotiationDice { min, mid, max }
//   roll >= max / mid / min           -> discount (points off: 6 / 4 / 2)
//   roll <= max(1, 20 - max / mid / min) -> markup (points added: 6 / 4 / 2)
//   anything between                  -> neutral, no points
// ex: min 14, roll 8 -> 8 is between 6 (20 - 14) and 14 -> neutral.

const resolveNegotiation = (roll, dice) => {
  const tiers = [['max', Number(dice?.max) || 19], ['mid', Number(dice?.mid) || 17], ['min', Number(dice?.min) || 15]];

  for (const [tier, score] of tiers) {
    if (roll >= score) return { outcome: 'discount', tier, points: -SHOP_POINTS.negotiationDiceTiers[tier] };
  }
  for (const [tier, score] of tiers) {
    if (roll <= Math.max(1, 20 - score)) return { outcome: 'markup', tier, points: SHOP_POINTS.negotiationDiceTiers[tier] };
  }
  return { outcome: 'neutral', tier: '', points: 0 };
};


module.exports = {
  walletToCp,
  cpToWallet,
  formatCp,
  getCharacterAffiliations,
  buildPriceContext,
  getTradeRules,
  priceItem,
  resolveNegotiation
};
