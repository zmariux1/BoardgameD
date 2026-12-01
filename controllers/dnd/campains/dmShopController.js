const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const Campaign = require("../../../models/dnd/campainOverview");
const Character = require("../../../models/dnd/charBuilderModel");

// Shared with playerShopController.js
const {
  loadShopCatalog,
  SHOP_SPECIALIZATIONS,
  matchesSpecialization,
  SPECIALIZATION_LABELS,
  getItemSpecializations,
  getSpecializationValues,
  getTopSpecialization,
  buildShopLocations,
  SHOP_POINTS,
  AFFILIATION_INTENSITY_PERCENT,
  formatPoints
} = require("../../../middleware/dnd/shop/shopDataMiddleware");
const {
  loadRacesFromJson,
  loadSubracesFromJson,
  loadBackgroundsFromJson
} = require("../../../middleware/dnd/jsonLoaders/JsonPathMiddleware");


// =====================================================================
// WORLD ECONOMY MODEL (lazy)
// =====================================================================
// Loaded on demand so a broken model file does not stop the whole server from booting.
// The DM shop page still renders; saving returns a clear error until the model loads.

const loadWorldEconomy = () => {
  try {
    return { WorldEconomy: require("../../../models/dnd/worldEconomyModel"), economyError: null };
  } catch (error) {
    console.error("[DM SHOP] worldEconomyModel.js could not be loaded:", error.message);
    return { WorldEconomy: null, economyError: error.message };
  }
};


// =====================================================================
// CONSTANTS
// =====================================================================

const PRICE_FACTORS = [
  'god-intervention', 'charisma', 'char-reputation', 'char-affiliation', 'char-title',
  'negotiation-dice', 'npc-quests', 'negotiation-tolerance', 'nearby-reputation',
  'item-shortage', 'hassle-only-trade', 'owner-vibe', 'globalEconomyVibe'
];
// form value -> shopSchema.priceFactors.enabled value
const PRICE_FACTOR_ALIASES = { 'economy-vibe': 'globalEconomyVibe' };
const OWNER_VIBES = Object.keys(SHOP_POINTS.ownerVibe);
const SERVICES = ['crafting', 'repairs', 'enchanting', 'identification'];
const AVAILABILITY_FACTORS = ['crime-rate', 'war', 'town-size', 'shop-size', 'player-request', 'player-reputation'];
const CRIME_RATES = ['rarely', 'normal', 'slight-tension', 'often', 'severe'];
const WAR_DISTANCES = ['none', 'far', 'close'];
const TOWN_SIZES = ['small-village', 'medium-village', 'large-village', 'small-town', 'medium-town', 'large-town', 'capital'];
const SHOP_SIZES = ['shabby', 'very-small', 'small', 'decent', 'significant', 'opulent', 'prestigious'];
const NPC_RACES = ['Human', 'Dwarf', 'Elf', 'Halfling', 'Gnome', 'Half-Orc', 'Tiefling'];

// Redirect codes -> messages shown on the DM shop page
const SHOP_MESSAGES = {
  created: 'Shop created.',
  updated: 'Shop updated.',
  deleted: 'Shop deleted. Its NPC and town stay in the campaign.',
  missing: 'The shop was not found. It may have been deleted.',
  model: 'Shops cannot be saved: worldEconomyModel.js failed to load. Check the server log.',
  name: 'The shop needs a name.',
  location: 'The selected town was not found in this campaign.',
  'new-town': 'A new town needs a name, a continent and a region.',
  npc: 'The selected NPC was not found in this town.',
  'new-npc': 'A new NPC needs a name.',
  image: 'The NPC portrait must be a JPG, JPEG or PNG image (max 5 MB).',
  invalid: 'Some shop values are invalid. Check the dice order and the selected options.',
  server: 'The shop could not be saved. Try again.'
};


// =====================================================================
// HELPERS
// =====================================================================

const toArray = (value) => (Array.isArray(value) ? value : value == null ? [] : [value]);
const toList = (value, allowed) => [...new Set(toArray(value).map(String).filter((item) => allowed.includes(item)))];
const toNumber = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};
const cleanText = (value, max = 120) => String(value || '').trim().slice(0, max);
const isChecked = (value) => toArray(value).includes('1');
const toSlug = (value) =>
  `${String(value || '').trim().toLowerCase().replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '') || 'item'}-${new mongoose.Types.ObjectId().toString().slice(-6)}`;

const loadOwnedCampaign = (campaignId, userId, lean = true) => {
  if (!mongoose.Types.ObjectId.isValid(campaignId) || !mongoose.Types.ObjectId.isValid(userId)) return null;
  const query = Campaign.findOne({ _id: campaignId, userID: userId });
  return lean ? query.lean() : query;
};

// Campaign participants -> [{ id, name, className }] (likes / dislikes dropdowns)
const loadCampaignCharacters = async (campaign) => {
  const charIds = (campaign.participants || [])
    .map((participant) => participant.charID)
    .filter((id) => id && mongoose.Types.ObjectId.isValid(id));
  if (!charIds.length) return [];

  const characters = await Character.find({ _id: { $in: charIds } })
    .select("_id charName classes.index")
    .lean();

  return characters.map((character) => ({
    id: String(character._id),
    name: character.charName || 'Unnamed character',
    className: (character.classes || []).map((item) => item.index).filter(Boolean).join(' / ')
  }));
};

// "Trades with" options, built from what the campaign characters really picked:
//   races       -> Character.race.index, or the subrace when one was chosen (charBuilderModel.js)
//   backgrounds -> Character.background.index (charBuilderModel.js)
//   campaignTitles -> Campaign.campaignTitles[] (campainOverview.js), saved by _id
//   charTitles     -> legacy Campaign.participants[].charTitles[].title strings
// Returns [{ label, options: [{ value: "reference:index", name }] }], empty groups removed.
const TRADE_REFERENCES = ['races', 'subraces', 'backgrounds', 'campaignTitles', 'charTitles'];

const loadTradeAffiliations = async (campaign) => {
  const charIds = (campaign.participants || [])
    .map((participant) => participant.charID)
    .filter((id) => id && mongoose.Types.ObjectId.isValid(id));

  const characters = charIds.length
    ? await Character.find({ _id: { $in: charIds } }).select("race.index race.subRace background.index").lean()
    : [];

  const nameOf = (list, index) => (list.find((item) => item.index === index) || {}).name || index;
  const races = loadRacesFromJson();
  const subraces = loadSubracesFromJson();
  const backgrounds = loadBackgroundsFromJson();

  const raceOptions = new Map();
  const backgroundOptions = new Map();
  characters.forEach((character) => {
    const subRace = character.race?.subRace;
    const race = character.race?.index;
    if (subRace) raceOptions.set(`subraces:${subRace}`, nameOf(subraces, subRace));
    else if (race) raceOptions.set(`races:${race}`, nameOf(races, race));

    const background = character.background?.index;
    if (background) backgroundOptions.set(`backgrounds:${background}`, nameOf(backgrounds, background));
  });

  // Every title defined in the campaign (participants[].charTitles point to these _ids).
  const titleOptions = new Map();
  (campaign.campaignTitles || []).forEach((item) => {
    const title = cleanText(item?.title);
    if (title && item._id) titleOptions.set(`campaignTitles:${item._id}`, title);
  });
  // Older participants may still hold plain { title } objects instead of ids.
  (campaign.participants || []).forEach((participant) => {
    (participant.charTitles || []).forEach((item) => {
      const title = cleanText(item?.title);
      if (title && ![...titleOptions.values()].includes(title)) titleOptions.set(`charTitles:${title}`, title);
    });
  });

  const toOptions = (map) => [...map]
    .map(([value, name]) => ({ value, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return [
    { label: 'Races', options: toOptions(raceOptions) },
    { label: 'Backgrounds', options: toOptions(backgroundOptions) },
    { label: 'Titles', options: toOptions(titleOptions) }
  ].filter((group) => group.options.length);
};

// "subraces:high-elf" -> { reference: 'subraces', index: 'high-elf' }, only for an offered option.
// Split on the first ":" so a title may contain ":".
const parseTradeAffiliation = (value, allowedValues) => {
  const text = String(value || '');
  const cut = text.indexOf(':');
  if (cut < 1 || !allowedValues.has(text)) return null;
  const reference = text.slice(0, cut);
  const index = text.slice(cut + 1);
  return TRADE_REFERENCES.includes(reference) && index ? { reference, index } : null;
};

// Finds continent / town / NPC subdocuments by _id.
const findTown = (campaign, townId) => {
  for (const continent of campaign.continents || []) {
    const town = (continent.towns || []).find((item) => String(item._id) === String(townId));
    if (town) return { continent, town };
  }
  return null;
};

// Shops grouped like the NPC realm: continent -> region -> town -> shops (owner = NPC name).
// specValues: total gp per specialization (getSpecializationValues), used for the top specialization.
const buildShopRealm = (campaign, shops, specValues = {}) => {
  const shopsByTown = new Map();
  (shops || []).forEach((shop) => {
    const key = String(shop.towns || '');
    if (!shopsByTown.has(key)) shopsByTown.set(key, []);
    shopsByTown.get(key).push(shop);
  });

  const mapShop = (shop, town) => {
    const owner = (town?.NPC || []).find((npc) => String(npc._id) === String(shop.NPC));
    const specList = (shop.specialization || []).length ? shop.specialization : ['general'];
    const top = getTopSpecialization(specList, specValues);
    return {
      id: String(shop._id),
      name: shop.name,
      owner: owner ? owner.name : 'Unknown owner',
      specialization: specList.join(' '),                       // data-shop-specs (space separated keys)
      topSpecialization: SPECIALIZATION_LABELS[top] || top,     // most profitable, shown in the item list
      isVisible: shop.isVisible !== false,
      stockCount: (shop.stock || []).length
    };
  };

  const continents = (campaign.continents || []).map((continent) => {
    const regions = [];
    (continent.towns || []).forEach((town) => {
      const regionName = String(town.region || 'Unknown');
      let region = regions.find((item) => item.name === regionName);
      if (!region) {
        region = { name: regionName, towns: [] };
        regions.push(region);
      }
      region.towns.push({
        id: String(town._id),
        name: town.name,
        shops: (shopsByTown.get(String(town._id)) || []).map((shop) => mapShop(shop, town))
      });
      shopsByTown.delete(String(town._id));
    });
    return { id: String(continent._id), name: continent.name, regions };
  });

  // Shops whose town no longer exists in the campaign
  const orphanShops = [...shopsByTown.values()].flat().map((shop) => mapShop(shop, null));

  return { continents, orphanShops };
};

// Saved shops -> Create Shop form values (field names of the form), used to prefill the Edit form.
// { shopId: { name, isVisible, specialization, ..., crimeRate: ['often'], ... } }
const PRICE_FACTOR_FORM_VALUES = Object.fromEntries(Object.entries(PRICE_FACTOR_ALIASES).map(([form, saved]) => [saved, form]));
const affiliationValue = (affiliation) => (affiliation?.reference && affiliation?.index ? `${affiliation.reference}:${affiliation.index}` : '');
const levelsOf = (choices) => (choices || []).map((choice) => (typeof choice === 'string' ? choice : choice?.level)).filter(Boolean);

const buildShopConfigs = (campaign, shops) => Object.fromEntries((shops || []).map((shop) => {
  const price = shop.priceFactors || {};
  const found = findTown(campaign, shop.towns);
  const npc = (found?.town?.NPC || []).find((item) => String(item._id) === String(shop.NPC));
  return [String(shop._id), {
    name: shop.name || '',
    isVisible: shop.isVisible !== false,
    specialization: shop.specialization?.length ? shop.specialization : ['general'],
    buyingEnabled: shop.trading?.buyingEnabled !== false,
    sellingEnabled: shop.trading?.sellingEnabled !== false,
    tradesWith: (shop.trading?.tradesWith || [])
      .map((row) => ({ affiliation: affiliationValue(row.affiliation), rule: row.rule || 'refuse' }))
      .filter((row) => row.affiliation),
    town: found ? String(shop.towns) : '',
    npcId: npc ? String(npc._id) : '',
    npcLikes: (npc?.likes || []).map(String),
    npcDislikes: (npc?.dislikes || []).map(String),
    purchasePower: Number(shop.purchasePower) || 0,
    services: shop.services || [],
    priceFactors: (price.enabled || []).map((value) => PRICE_FACTOR_FORM_VALUES[value] || value),
    godIntervention: Number(price.godIntervention) || 0,
    charAffiliations: (price.charAffiliations || [])
      .map((row) => ({ affiliation: affiliationValue(row.affiliation), intensity: row.intensity || 'medium', effect: row.effect || 'increase' }))
      .filter((row) => row.affiliation),
    negotiationDice: { min: price.negotiationDice?.min ?? 15, mid: price.negotiationDice?.mid ?? 17, max: price.negotiationDice?.max ?? 19 },
    negotiationTolerance: price.negotiationTolerance?.points ?? 2,
    ownerVibe: price.ownerVibe?.vibe || 'neutral',
    availabilityFactors: shop.availability?.enabled || [],
    crimeRate: levelsOf(shop.availability?.crimeRate),
    warDistance: levelsOf(shop.availability?.war),
    townSize: levelsOf(shop.availability?.townSize),
    shopSize: levelsOf(shop.availability?.shopSize)
  }];
}));

const removeUploadedFile = (file) => {
  if (file?.path) fs.promises.unlink(file.path).catch(() => {});
};


// =====================================================================
// NPC PORTRAIT UPLOAD (multipart, only with the full Create Shop submit)
// =====================================================================

const npcImageDirectory = path.join(__dirname, "../../../public/img/user/npc");
const NPC_IMAGE_TYPES = {
  ".png": { mimetype: "image/png", ext: "png" },
  ".jpg": { mimetype: "image/jpeg", ext: "jpg" },
  ".jpeg": { mimetype: "image/jpeg", ext: "jpeg" }
};
const getNpcImageType = (file) => {
  const type = NPC_IMAGE_TYPES[path.extname(file.originalname || "").toLowerCase()];
  return type && type.mimetype === file.mimetype ? type : null;
};

const npcImageUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, callback) => {
      fs.mkdirSync(npcImageDirectory, { recursive: true });
      callback(null, npcImageDirectory);
    },
    filename: (req, file, callback) => {
      callback(null, `${new mongoose.Types.ObjectId()}.${getNpcImageType(file).ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (!getNpcImageType(file)) {
      return callback(new Error("image"));
    }
    return callback(null, true);
  }
}).single("newNpcImage");

const uploadNpcPortrait = (req, res, next) => {
  npcImageUpload(req, res, (error) => {
    if (error) {
      const edit = req.params.shopId ? `&edit=${encodeURIComponent(req.params.shopId)}` : '';
      return res.redirect(`/dnd/dmOverview/${req.params.campaignId}/dmShop?error=image${edit}#create-shop`);
    }
    return next();
  });
};


// =====================================================================
// GET /dnd/dmOverview/:campaignId/dmShop
// =====================================================================

const dmShopLoad = async (req, res) => {
  try {
    const { campaignId } = req.params;
    const userId = req.session && req.session.user_id;

    if (!userId) {
      return res.redirect("/login");
    }

    const campaign = await loadOwnedCampaign(campaignId, userId);
    if (!campaign) {
      return res.status(404).send("Campaign not found.");
    }

    const { WorldEconomy, economyError } = loadWorldEconomy();
    const economy = WorldEconomy
      ? await WorldEconomy.findOne({ campaignID: campaign._id }).lean()
      : null;
    const shops = economy?.shops || [];

    const catalog = await loadShopCatalog();
    // Stock per shop: shopId -> ["reference|index", ...] (unlocked items in the item list)
    const shopStock = Object.fromEntries(shops.map((shop) => [
      String(shop._id),
      (shop.stock || []).map((item) => `${item.reference}|${item.index}`)
    ]));

    const status = String(req.query.status || '');
    const errorCode = String(req.query.error || '');

    return res.render("userAccess/dnd/dm/dmShop", {
      userId: String(req.session.user_id), // dnd_nav.ejs links
      campaignId: String(campaign._id),
      campaignName: campaign.name || 'Campaign',
      shopLocations: buildShopLocations(campaign),
      campaignCharacters: await loadCampaignCharacters(campaign),
      tradeAffiliations: await loadTradeAffiliations(campaign),
      shopPoints: SHOP_POINTS,
      affiliationPercent: AFFILIATION_INTENSITY_PERCENT,
      formatPoints,
      shopRealm: buildShopRealm(campaign, shops, getSpecializationValues(catalog)),
      // specs: specializations of each item (data-specs), used to split the item list per shop
      shopCatalog: catalog.map(({ source, ...item }) => ({ ...item, specs: getItemSpecializations({ source, ...item }) })),
      shopStock,
      shopConfigs: buildShopConfigs(campaign, shops),
      // After a failed edit: reopen the Edit form of this shop
      editShopId: mongoose.Types.ObjectId.isValid(req.query.edit) ? String(req.query.edit) : '',
      globalVibe: {
        tier: economy?.globalVibe?.tier || 'normal',
        modifier: Number(economy?.globalVibe?.modifier) || 0
      },
      economyError,
      flash: SHOP_MESSAGES[status] || SHOP_MESSAGES[errorCode]
        ? { type: errorCode ? 'error' : 'success', text: SHOP_MESSAGES[errorCode] || SHOP_MESSAGES[status] }
        : null,
      createdShopId: mongoose.Types.ObjectId.isValid(req.query.shop) ? String(req.query.shop) : ''
    });
  } catch (error) {
    console.error("[DM SHOP] load error:", error);
    return res.status(500).send("The DM shop could not be loaded.");
  }
};


// =====================================================================
// POST /dnd/dmOverview/:campaignId/dmShop/shops           (create)
// POST /dnd/dmOverview/:campaignId/dmShop/shops/:shopId   (edit, same form)
// =====================================================================
// New location (town / continent / region) and new NPC are written in Campaign.continents
// (campainOverview.js); the shop is written in WorldEconomy.shops with the Campaign subdocument ids.
// Edit keeps the shop _id and its stock (unless "Re-roll stock" is checked) and its negotiation state.

const createShopUp = async (req, res) => {
  const { campaignId } = req.params;
  const editShopId = req.params.shopId || '';
  const isEdit = !!editShopId;
  const userId = req.session && req.session.user_id;
  const body = req.body || {};
  const file = req.file;
  const back = (query) => res.redirect(`/dnd/dmOverview/${campaignId}/dmShop?${query}`);
  const fail = (code) => {
    removeUploadedFile(file);
    return back(`error=${code}${isEdit ? `&edit=${encodeURIComponent(editShopId)}` : ''}#create-shop`);
  };

  try {
    if (!userId) {
      removeUploadedFile(file);
      return res.redirect("/login");
    }
    if (isEdit && !mongoose.Types.ObjectId.isValid(editShopId)) {
      removeUploadedFile(file);
      return res.status(404).send("Shop not found.");
    }

    const campaign = await loadOwnedCampaign(campaignId, userId);
    if (!campaign) {
      removeUploadedFile(file);
      return res.status(404).send("Campaign not found.");
    }

    const { WorldEconomy } = loadWorldEconomy();
    if (!WorldEconomy) return fail('model');

    const name = cleanText(body.shopName);
    if (!name) return fail('name');

    // ---------- Location ----------
    const updates = []; // Campaign updates, applied only after the shop validates
    let continentId;
    let townId;
    let townNpcs = [];
    const isNewTown = body.town === 'new';

    if (isNewTown) {
      const townName = cleanText(body.newTownName);
      const regionName = body.newTownRegion === 'new' ? cleanText(body.newRegionName) : cleanText(body.newTownRegion);
      if (!townName || !regionName) return fail('new-town');

      townId = new mongoose.Types.ObjectId();
      const newTown = { _id: townId, index: toSlug(townName), name: townName, region: regionName, NPC: [] };

      if (body.newTownContinent === 'new') {
        const continentName = cleanText(body.newContinentName);
        if (!continentName) return fail('new-town');
        continentId = new mongoose.Types.ObjectId();
        updates.push({
          filter: { _id: campaign._id },
          update: { $push: { continents: { _id: continentId, index: toSlug(continentName), name: continentName, towns: [newTown] } } }
        });
      } else {
        const continent = (campaign.continents || []).find((item) => String(item._id) === String(body.newTownContinent));
        if (!continent) return fail('new-town');
        continentId = continent._id;
        updates.push({
          filter: { _id: campaign._id, "continents._id": continentId },
          update: { $push: { "continents.$.towns": newTown } }
        });
      }
    } else {
      const found = findTown(campaign, body.town);
      if (!found) return fail('location');
      continentId = found.continent._id;
      townId = found.town._id;
      townNpcs = found.town.NPC || [];
    }

    // ---------- Merchant (NPC) ----------
    const characterIds = new Set((campaign.participants || []).map((item) => String(item.charID || '')));
    const pickCharacters = (value) => [...new Set(toArray(value).map(String))]
      .filter((id) => characterIds.has(id) && mongoose.Types.ObjectId.isValid(id));
    const likes = pickCharacters(body.npcLikes);
    const dislikes = pickCharacters(body.npcDislikes).filter((id) => !likes.includes(id));

    let npcId;
    const isNewNpc = isNewTown || body.npcId === 'new';
    const townFilters = { arrayFilters: [{ "c._id": continentId }, { "t._id": townId }] };

    if (isNewNpc) {
      const npcName = cleanText(body.newNpcName);
      if (!npcName) return fail('new-npc');
      npcId = new mongoose.Types.ObjectId();
      const imageType = file ? getNpcImageType(file) : null;
      const newNpc = {
        _id: npcId,
        index: toSlug(npcName),
        name: npcName,
        race: NPC_RACES.includes(body.newNpcRace) ? body.newNpcRace : '',
        profession: 'merchant',
        appearance: cleanText(body.newNpcAppearance, 1000),
        portrait: imageType ? { image_name: path.parse(file.filename).name, image_ext: imageType.ext } : {},
        likes,
        dislikes,
        quest_reference: []
      };

      if (isNewTown) {
        // the new town is still a plain object inside the pending update: add the NPC there
        const pending = updates[updates.length - 1].update.$push;
        const town = pending.continents ? pending.continents.towns[0] : pending["continents.$.towns"];
        town.NPC.push(newNpc);
      } else {
        updates.push({
          filter: { _id: campaign._id },
          update: { $push: { "continents.$[c].towns.$[t].NPC": newNpc } },
          options: townFilters
        });
      }
    } else {
      const npc = townNpcs.find((item) => String(item._id) === String(body.npcId));
      if (!npc) return fail('npc');
      npcId = npc._id;
      removeUploadedFile(file); // portrait is only used for a new NPC

      // Create: likes / dislikes picked in the form are added to the NPC (and removed from the opposite list).
      // Edit: the form was filled with the NPC lists, so they are saved exactly as sent (removals included).
      if (isEdit || likes.length || dislikes.length) {
        const nextLikes = isEdit ? likes
          : [...new Set([...(npc.likes || []).map(String), ...likes])].filter((id) => !dislikes.includes(id));
        const nextDislikes = isEdit ? dislikes
          : [...new Set([...(npc.dislikes || []).map(String), ...dislikes])].filter((id) => !likes.includes(id));
        updates.push({
          filter: { _id: campaign._id },
          update: { $set: {
            "continents.$[c].towns.$[t].NPC.$[n].likes": nextLikes,
            "continents.$[c].towns.$[t].NPC.$[n].dislikes": nextDislikes
          } },
          options: { arrayFilters: [...townFilters.arrayFilters, { "n._id": npcId }] }
        });
      }
    }

    // ---------- Shop ----------
    let economy = await WorldEconomy.findOne({ campaignID: campaign._id });
    if (!economy && isEdit) return fail('missing');
    if (!economy) economy = new WorldEconomy({ campaignID: campaign._id });
    const editedShop = isEdit ? economy.shops.id(editShopId) : null;
    if (isEdit && !editedShop) return fail('missing');

    const specialization = toList(body.specialization, SHOP_SPECIALIZATIONS);
    const enabledFactors = toList(
      toArray(body.priceFactors).map((value) => PRICE_FACTOR_ALIASES[value] || value),
      PRICE_FACTORS
    );
    const factorOn = (value) => enabledFactors.includes(value);
    const ownerVibe = OWNER_VIBES.includes(body.ownerVibe) ? body.ownerVibe : 'neutral';
    const godIntervention = Math.max(-50, Math.min(50, toNumber(body.godIntervention, 0)));
    const globalVibe = economy.globalVibe || {};

    // Char affiliation + Trades with share the same options (races / backgrounds / titles).
    // Rows left on "Select an option" are dropped.
    const tradeValues = new Set((await loadTradeAffiliations(campaign))
      .flatMap((group) => group.options.map((option) => option.value)));

    const charAffiliations = toArray(body.charAffiliations)
      .filter(Boolean)
      .map((row) => {
        const intensity = AFFILIATION_INTENSITY_PERCENT[row.intensity] ? row.intensity : 'medium';
        return {
          affiliation: parseTradeAffiliation(row.affiliation, tradeValues),
          intensity,
          percent: AFFILIATION_INTENSITY_PERCENT[intensity],
          effect: row.effect === 'decrease' ? 'decrease' : 'increase'
        };
      })
      .filter((row) => row.affiliation);

    const tradesWith = toArray(body.tradesWith)
      .filter(Boolean)
      .map((row) => ({
        affiliation: parseTradeAffiliation(row.affiliation, tradeValues),
        rule: row.rule === 'accept-only' ? 'accept-only' : 'refuse'
      }))
      .filter((row) => row.affiliation);

    // ---------- Item availability ----------
    const availabilityEnabled = toList(body.availabilityFactors, AVAILABILITY_FACTORS);
    // ["often", "severe"] -> [{ level: 'often', points: 4 }, { level: 'severe', points: 6 }]
    // A factor that is not enabled saves no choices (and adds no points).
    const withPoints = (factor, value, allowed, table) => (availabilityEnabled.includes(factor)
      ? toList(value, allowed).map((level) => ({ level, points: table[level] }))
      : []);
    const availability = {
      enabled: availabilityEnabled,
      crimeRate: withPoints('crime-rate', body.crimeRate, CRIME_RATES, SHOP_POINTS.crimeRate),
      war: withPoints('war', body.warDistance, WAR_DISTANCES, SHOP_POINTS.war),
      townSize: withPoints('town-size', body.townSize, TOWN_SIZES, SHOP_POINTS.townSize),
      shopSize: withPoints('shop-size', body.shopSize, SHOP_SIZES, SHOP_POINTS.shopSize)
    };
    // Every checked choice is added. points x 6 = %, capped at ±85%.
    availability.totalPoints = ['crimeRate', 'war', 'townSize', 'shopSize']
      .flatMap((key) => availability[key])
      .reduce((sum, choice) => sum + choice.points, 0);
    availability.percent = Math.max(
      -SHOP_POINTS.availabilityMaxPercent,
      Math.min(SHOP_POINTS.availabilityMaxPercent, availability.totalPoints * SHOP_POINTS.availabilityPercentPerPoint)
    );

    // Initial stock: the catalog items that match the specialization, minus a random
    // availability.percent of them (only when positive). The rest stays locked in the item list
    // until the DM unlocks it.
    const catalog = await loadShopCatalog();
    const specializationItems = catalog
      .filter((item) => matchesSpecialization(item, specialization.length ? specialization : ['general']));
    const removeCount = Math.round(specializationItems.length * Math.max(0, availability.percent) / 100);
    for (let i = specializationItems.length - 1; i > 0; i -= 1) { // Fisher-Yates shuffle
      const j = Math.floor(Math.random() * (i + 1));
      [specializationItems[i], specializationItems[j]] = [specializationItems[j], specializationItems[i]];
    }
    const preparedKeys = new Set(specializationItems
      .slice(removeCount)
      .map((item) => `${item.reference}|${item.index}`));
    const rolledStock = catalog // catalog order kept
      .filter((item) => preparedKeys.has(`${item.reference}|${item.index}`))
      .map((item) => ({ reference: item.reference, index: item.index, quantity: 1, source: 'random' }));
    // Edit keeps the stock the DM curated, unless "Re-roll stock" is checked.
    const keepStock = isEdit && !isChecked(body.rerollStock);
    const stock = keepStock ? editedShop.stock.map((item) => item.toObject()) : rolledStock;

    // Points come from SHOP_POINTS (same table that renders the form), not from the request.
    const ownerVibePoints = SHOP_POINTS.ownerVibe[ownerVibe];
    const priceFactors = {
      enabled: enabledFactors,
      godIntervention,
      charCharisma: factorOn('charisma'),
      vendor_quests: { enabled: factorOn('npc-quests'), pointsPerQuest: SHOP_POINTS.vendorQuests },
      charReputation: { enabled: factorOn('char-reputation'), pointsPerQuestLevel: SHOP_POINTS.charReputation },
      nearbyTownReputation: { enabled: factorOn('nearby-reputation'), pointsPerQuestLevel: SHOP_POINTS.nearbyTownReputation },
      itemShortage: { enabled: factorOn('item-shortage'), ...SHOP_POINTS.itemShortage },
      hassleAgainst: { enabled: factorOn('hassle-only-trade'), costMultiplier: SHOP_POINTS.hassleCostMultiplier },
      charAffiliations: factorOn('char-affiliation') ? charAffiliations : [],
      ownerVibe: { vibe: ownerVibe, points: ownerVibePoints },
      globalEconomyVibe: globalVibe.tier || 'normal',
      estimatedTotal:
        (factorOn('god-intervention') ? godIntervention : 0) +
        (factorOn('globalEconomyVibe') ? Number(globalVibe.modifier) || 0 : 0),
      estimatedPoints: factorOn('owner-vibe') ? ownerVibePoints : 0
    };
    if (factorOn('negotiation-dice')) {
      priceFactors.negotiationDice = {
        min: toNumber(body.negotiationDiceMin, 15),
        mid: toNumber(body.negotiationDiceMid, 17),
        max: toNumber(body.negotiationDiceMax, 19)
      };
    }
    if (factorOn('negotiation-tolerance')) {
      const points = toNumber(body.negotiationTolerance, 2);
      priceFactors.negotiationTolerance = {
        points: SHOP_POINTS.negotiationTolerance.includes(points) ? points : 2,
        // edit keeps the current tolerance of every character
        who: isEdit ? (editedShop.priceFactors?.negotiationTolerance?.who || []).map((item) => item.toObject()) : []
      };
    }

    const shopData = {
      campaignSchema: campaign._id,
      name,
      specialization: specialization.length ? specialization : ['general'],
      isVisible: isChecked(body.isVisible),
      trading: {
        buyingEnabled: isChecked(body.buyingEnabled),
        sellingEnabled: isChecked(body.sellingEnabled),
        tradesWith
      },
      continents: continentId,
      towns: townId,
      // region: town.region is a String in campainOverview.js (no _id), so there is no id to reference.
      NPC: npcId,
      purchasePower: Math.max(0, toNumber(body.purchasePower, 0)),
      services: toList(body.services, SERVICES),
      priceFactors,
      availability,
      stock
    };
    let shopId;
    if (isEdit) {
      editedShop.set(shopData); // same _id, negotiations and createdAt kept
      shopId = editedShop._id;
    } else {
      economy.shops.push(shopData);
      shopId = economy.shops[economy.shops.length - 1]._id;
    }

    // Validate the shop first: nothing is written if it is invalid.
    try {
      await economy.validate();
    } catch (validationError) {
      console.error("[DM SHOP] shop validation:", validationError.message);
      return fail('invalid');
    }

    // Campaign writes use targeted updates (no full-document validation of older campaign data).
    for (const { filter, update, options } of updates) {
      await Campaign.updateOne(filter, update, options || {});
    }
    await economy.save();

    return back(`status=${isEdit ? 'updated' : 'created'}&shop=${shopId}#shops`);
  } catch (error) {
    console.error(`[DM SHOP] ${isEdit ? 'edit' : 'create'} error:`, error);
    return fail('server');
  }
};


// =====================================================================
// POST /dnd/dmOverview/:campaignId/dmShop/shops/:shopId/delete
// =====================================================================
// Removes the shop (with its stock) from WorldEconomy.shops.
// The NPC owner and the town stay in the campaign (campainOverview.js).

const deleteShopUp = async (req, res) => {
  const { campaignId, shopId } = req.params;
  const userId = req.session && req.session.user_id;
  const back = (query) => res.redirect(`/dnd/dmOverview/${campaignId}/dmShop?${query}#shops`);

  try {
    if (!userId) return res.redirect("/login");
    if (!mongoose.Types.ObjectId.isValid(shopId)) return back('error=missing');

    const campaign = await loadOwnedCampaign(campaignId, userId);
    if (!campaign) return res.status(404).send("Campaign not found.");

    const { WorldEconomy } = loadWorldEconomy();
    if (!WorldEconomy) return back('error=model');

    // Only WorldEconomy (worldEconomyModel.js) is written. The campaign is read above only to check
    // ownership: its continents, towns, regions and NPCs (campainOverview.js) must never be removed here.
    const result = await WorldEconomy.updateOne(
      { campaignID: campaign._id, "shops._id": shopId },
      { $pull: { shops: { _id: shopId } } }
    );
    if (!result.modifiedCount) return back('error=missing');

    return back('status=deleted');
  } catch (error) {
    console.error("[DM SHOP] delete error:", error);
    return back('error=server');
  }
};


// =====================================================================
// POST /dnd/dmOverview/:campaignId/dmShop/shops/:shopId/stock  (JSON)
// =====================================================================
// body: { reference, index, action: 'add' | 'remove' }
// add = unlock a catalog item into the shop stock, remove = lock it again.

const updateShopStockUp = async (req, res) => {
  const { campaignId, shopId } = req.params;
  const userId = req.session && req.session.user_id;
  const { reference, index, action } = req.body || {};

  if (!userId) {
    return res.status(401).json({ success: false, error: "Login required." });
  }
  if (!mongoose.Types.ObjectId.isValid(shopId) || !['add', 'remove'].includes(action)) {
    return res.status(400).json({ success: false, error: "Invalid request." });
  }

  try {
    const campaign = await loadOwnedCampaign(campaignId, userId);
    if (!campaign) {
      return res.status(404).json({ success: false, error: "Campaign not found." });
    }

    const { WorldEconomy } = loadWorldEconomy();
    if (!WorldEconomy) {
      return res.status(500).json({ success: false, error: SHOP_MESSAGES.model });
    }

    const catalog = await loadShopCatalog();
    const item = catalog.find((entry) => entry.reference === reference && entry.index === String(index || ''));
    if (!item) {
      return res.status(400).json({ success: false, error: "Item not found." });
    }

    const economy = await WorldEconomy.findOne(
      { campaignID: campaign._id, "shops._id": shopId },
      { "shops.$": 1 }
    ).lean();
    const shop = economy?.shops?.[0];
    if (!shop) {
      return res.status(404).json({ success: false, error: "Shop not found." });
    }

    const inStock = (shop.stock || []).some((entry) => entry.reference === item.reference && entry.index === item.index);
    const filter = { campaignID: campaign._id, "shops._id": shopId };

    if (action === 'add' && !inStock) {
      await WorldEconomy.updateOne(filter, {
        $push: { "shops.$.stock": { reference: item.reference, index: item.index, quantity: 1, source: 'dm' } }
      });
    }
    if (action === 'remove' && inStock) {
      await WorldEconomy.updateOne(filter, {
        $pull: { "shops.$.stock": { reference: item.reference, index: item.index } }
      });
    }

    return res.json({ success: true, inStock: action === 'add' });
  } catch (error) {
    console.error("[DM SHOP] stock error:", error);
    return res.status(500).json({ success: false, error: "Stock could not be updated." });
  }
};


module.exports = {
  dmShopLoad,
  uploadNpcPortrait,
  createShopUp,
  deleteShopUp,
  updateShopStockUp
};
