// =====================================================================
// SHOP DATA: shared by playerShopController.js and dmShopController.js
// - getShopItemDetails: 5e-SRD equipment -> display data (category, image, price)
// - loadShopCatalog: SRD equipment + custom items, ready for the item lists
// - matchesSpecialization: which catalog items belong to a shop specialization
// - buildShopLocations: Campaign.continents -> regions -> towns -> NPC (ids for the forms)
// =====================================================================

const CustomItem = require("../../../models/dnd/customItemsModel");
const { loadEquipmentFromJson } = require("../jsonLoaders/JsonPathMiddleware");


// =========================
// ITEM DISPLAY
// =========================

const IMAGE_BY_CATEGORY = {
  weapon: '/img/dnd/shop/sword.png',
  armor: '/img/dnd/shop/leather-armor.png',
  shields: '/img/dnd/shop/leather-armor.png',
  'adventuring-gear': '/img/dnd/shop/boots.png',
  tools: '/img/dnd/shop/ring.png',
  'mounts-and-vehicles': '/img/dnd/shop/dragon.png'
};

// SRD cost -> gp (number). Unknown price -> 0.
const GP_PER_UNIT = { cp: 0.01, sp: 0.1, ep: 0.5, gp: 1, pp: 10 };
const toGp = (cost) => (Number(cost?.quantity) || 0) * (GP_PER_UNIT[cost?.unit] || 0);

const getShopItemDetails = (equipment) => {
  const categoryIndex = String(equipment.equipment_category?.index || '').trim();
  const categoryName = String(equipment.equipment_category?.name || '').trim();
  const itemType = String(
    equipment.gear_category?.name ||
    equipment.armor_category ||
    equipment.weapon_category ||
    categoryName ||
    'Item type'
  ).trim();
  const cost = equipment.cost;

  return {
    ...equipment,
    shopCategory: ['weapon', 'armor', 'shields'].includes(categoryIndex) ? categoryIndex : 'gear',
    itemType,
    imagePath: IMAGE_BY_CATEGORY[categoryIndex] || '/img/dnd/shop/boots.png',
    displayPrice: cost?.quantity != null && cost?.unit
      ? `${cost.quantity} ${cost.unit}`
      : 'Price TBD'
  };
};


// =========================
// CATALOG (SRD equipment + custom items)
// =========================
// Every row: { reference, index, name, itemType, shopCategory, imagePath, displayPrice, source }
// `source` keeps the raw SRD item (or custom item) for matchesSpecialization.

const loadShopCatalog = async () => {
  const equipment = loadEquipmentFromJson()
    .filter((item) => typeof item.index === 'string' && typeof item.name === 'string')
    .map((item) => {
      const details = getShopItemDetails(item);
      return {
        reference: '5e-SRD-Equipment',
        index: item.index,
        name: item.name,
        itemType: details.itemType,
        shopCategory: details.shopCategory,
        imagePath: details.imagePath,
        displayPrice: details.displayPrice,
        priceGp: toGp(item.cost),
        source: item
      };
    });

  const customItems = (await CustomItem.find({})
    .select('index category_name magic_item.name magic_item.is_magic')
    .sort({ 'magic_item.name': 1, index: 1 })
    .lean())
    .filter((item) => typeof item.index === 'string' && typeof item.magic_item?.name === 'string')
    .map((item) => ({
      reference: 'customItemsModel',
      index: item.index,
      name: item.magic_item.name,
      itemType: item.category_name || 'Custom item',
      shopCategory: 'magic',
      imagePath: '/img/dnd/shop/crown.png',
      displayPrice: 'Price TBD',
      priceGp: 0,
      source: item
    }));

  return [...equipment, ...customItems];
};


// =========================
// SPECIALIZATION -> ITEMS
// =========================
// Values match shopSchema.specialization (worldEconomyModel.js).

const SHOP_SPECIALIZATIONS = [
  'general', 'weapons', 'armor', 'ranged', 'potions', 'magic', 'scrolls', 'holy',
  'tools', 'adventuring-gear', 'provisions', 'mounts', 'jewelry', 'black-market'
];

const SPECIALIZATION_RULES = {
  general: () => true,
  weapons: ({ category, item }) => category === 'weapon' && item.weapon_range !== 'Ranged',
  armor: ({ category }) => category === 'armor' || category === 'shields',
  ranged: ({ category, gear, item }) => (category === 'weapon' && item.weapon_range === 'Ranged') || gear === 'ammunition',
  potions: ({ name }) => /potion|antitoxin|poison|acid|alchemist|herbalism|oil/.test(name),
  magic: ({ gear, isCustom }) => isCustom || gear === 'arcane-foci' || gear === 'druidic-foci',
  scrolls: ({ name }) => /book|paper|parchment|ink|scroll|map|calligrapher/.test(name),
  holy: ({ gear, name }) => gear === 'holy-symbols' || /holy water|priest/.test(name),
  tools: ({ category, gear }) => category === 'tools' || gear === 'kits',
  'adventuring-gear': ({ gear }) => gear === 'standard-gear' || gear === 'equipment-packs',
  provisions: ({ name }) => /ration|food|feed|waterskin|flask|jug|mess kit|cook/.test(name),
  mounts: ({ category }) => category === 'mounts-and-vehicles',
  jewelry: ({ name }) => /ring|gem|jewel|necklace|amulet/.test(name),
  'black-market': ({ name }) => /poison|thieves|disguise|forgery|caltrops|ball bearings/.test(name)
};

const matchesSpecialization = (catalogItem, specializations) => {
  const item = catalogItem.source || {};
  const context = {
    item,
    isCustom: catalogItem.reference === 'customItemsModel',
    category: String(item.equipment_category?.index || ''),
    gear: String(item.gear_category?.index || ''),
    name: String(catalogItem.name || '').toLowerCase()
  };
  return (specializations || []).some((key) => SPECIALIZATION_RULES[key]?.(context));
};

// Same names as the Specialization chips of the Create Shop form.
const SPECIALIZATION_LABELS = {
  general: 'General store', weapons: 'Blacksmith', armor: 'Armorer', ranged: 'Bowyer & fletcher',
  potions: 'Alchemist', magic: 'Arcane shop', scrolls: 'Scribe', holy: 'Temple shop', tools: 'Tinker',
  'adventuring-gear': 'Outfitter', provisions: 'Provisioner', mounts: 'Stable', jewelry: 'Jeweler',
  'black-market': 'Black market'
};

// Specializations an item belongs to ('general' left out: it matches everything).
const getItemSpecializations = (catalogItem) =>
  SHOP_SPECIALIZATIONS.filter((key) => key !== 'general' && matchesSpecialization(catalogItem, [key]));

// Total gp value of the catalog items of every specialization: { weapons: 431, armor: 4385, ... }
const getSpecializationValues = (catalog) => Object.fromEntries(SHOP_SPECIALIZATIONS.map((key) => [
  key,
  catalog.filter((item) => matchesSpecialization(item, [key])).reduce((sum, item) => sum + (item.priceGp || 0), 0)
]));

// The most profitable of the shop specializations (highest total item value).
const getTopSpecialization = (specializations, values) => {
  const list = (specializations || []).filter((key) => SPECIALIZATION_LABELS[key]);
  if (!list.length) return 'general';
  return list.reduce((best, key) => ((values[key] || 0) > (values[best] || 0) ? key : best), list[0]);
};


// =========================
// CAMPAIGN LOCATIONS
// =========================
// Campaign.continents -> regions (town.region) -> towns -> NPC, using the subdocument _id values.
// Output: {
//   continents: [{ id, name, regions: [name] }],
//   regions: [{ continentId, continentName, name, towns: [{ id, name, npcs: [{ id, name, profession }] }] }]
// }

const buildShopLocations = (campaign) => {
  const continents = [];
  const regions = [];

  (campaign?.continents || []).forEach((continent) => {
    const continentId = String(continent._id || '');
    const continentRegions = [];

    (continent.towns || []).forEach((town) => {
      const regionName = String(town.region || 'Unknown');
      let region = regions.find((item) => item.continentId === continentId && item.name === regionName);

      if (!region) {
        region = { continentId, continentName: continent.name, name: regionName, towns: [] };
        regions.push(region);
        continentRegions.push(regionName);
      }

      region.towns.push({
        id: String(town._id || ''),
        name: town.name,
        npcs: (town.NPC || []).map((npc) => ({
          id: String(npc._id || ''),
          name: npc.name || 'Unnamed NPC',
          profession: npc.profession || ''
        }))
      });
    });

    continents.push({ id: continentId, name: continent.name, regions: continentRegions });
  });

  return { continents, regions };
};


// =====================================================================
// SHOP POINTS (single source: dmShop.ejs labels + dmShopController.js saved values)
// =====================================================================
// Influence points: positive = more expensive, negative = cheaper.
// Points are converted to % later (price logic); percentages below stay percentages.

const SHOP_POINTS = {
  // ----- Price factors -----
  ownerVibe: { angry: 4, greedy: 2, neutral: 0, 'good-mood': -1, generous: -2 },
  negotiationTolerance: [1, 2, 3], // points added after every negotiation attempt
  // Dynamic at buy time: the shop only stores the reference value.
  vendorQuests: -1,            // per quest the character completed for this NPC / shop
  charReputation: -0.5,        // per quest level completed for the NPCs of this town
  nearbyTownReputation: -0.2,  // per quest level completed for the NPCs of this region
  itemShortage: {
    pointsPer10Percent: -2,    // per 10% of missing items
    percentPerPoint: 7         // missing items % = (war points + crime rate points) * 7
  },
  hassleCostMultiplier: 2,     // only buy / only sell shop still trades, at x2 cost

  // ----- Availability -----
  crimeRate: { rarely: -1, normal: 0, 'slight-tension': 2, often: 4, severe: 6 },
  war: { none: -3, far: 2, close: 6 },
  townSize: {
    'small-village': -3, 'medium-village': -2, 'large-village': -1,
    'small-town': 0, 'medium-town': 2, 'large-town': 3, capital: 5
  },
  shopSize: { shabby: -2, 'very-small': -1, small: 0, decent: 1, significant: 2, opulent: 3, prestigious: 4 },
  // Sum of the availability points x 6 = % of the specialization items removed from the prepared stock.
  // Positive sum = fewer items + higher prices, negative sum = full stock + lower prices. Capped at ±85%.
  availabilityPercentPerPoint: 6,
  availabilityMaxPercent: 85,

  // ----- Player prices (shopPricingMiddleware.js) -----
  pointPercent: 1.5,           // every influence point = 1.5% of the item price
  // Negotiation d20 against the DM tiers (priceFactors.negotiationDice min / mid / max).
  // Roll >= tier -> that many points off the item. Roll <= max(1, 20 - tier) -> that many points added.
  negotiationDiceTiers: { min: 2, mid: 4, max: 6 },
  sellRatio: 0.5,              // the shop pays half of the item value (5e rule), before the factors
  minPriceMultiplier: 0.1      // factors never push a price under 10% of the item value
};

// Char affiliation keeps percentages (not points).
const AFFILIATION_INTENSITY_PERCENT = { low: 5, medium: 10, high: 15 };

// 4 -> "+4", -0.5 -> "−0.5", 0 -> "0"
const formatPoints = (value) => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : '0');

module.exports = {
  SHOP_POINTS,
  AFFILIATION_INTENSITY_PERCENT,
  formatPoints,
  getShopItemDetails,
  loadShopCatalog,
  SHOP_SPECIALIZATIONS,
  SPECIALIZATION_LABELS,
  matchesSpecialization,
  getItemSpecializations,
  getSpecializationValues,
  getTopSpecialization,
  buildShopLocations
};
