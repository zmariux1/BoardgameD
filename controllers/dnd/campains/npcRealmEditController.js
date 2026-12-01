// =====================================================================
// NPC REALM EDIT (dmOverview.ejs -> partials/npcRealm.ejs, edit popup)
// =====================================================================
// POST /dnd/dmOverview/:campaignId/realm/:kind   (JSON answer, the page reloads on success)
// kind:
// - continent: rename                          (continentId)
// - region:    rename / move all its towns to another continent   (continentId, regionName)
// - town:      edit + move to another region / continent (new region allowed)   (townId)
// - npc:       edit + move to another town     (npcId)
//
// Only the DM (Campaign.userID) can edit. Ids (_id) never change, so sessions
// (location.town), quests (NPC.quest_reference) and shops keep their links.
// Moved NPC: the shops he owns (WorldEconomy.shops.NPC) move to his new town.
// Moved town: WorldEconomy.towns[].continentIndex follows it.
//
// The continents are edited on a plain copy and written back with $set (no full
// document validation: old towns may hold values outside today's enums).
// =====================================================================

const mongoose = require("mongoose");
const Campaign = require("../../../models/dnd/campainOverview");

const loadWorldEconomy = () => {
  try {
    return require("../../../models/dnd/worldEconomyModel");
  } catch (error) {
    return null;
  }
};

const MAX_NAME = 100;
const BANDITS = ['none', 'low', 'medium', 'high'];
const WAR = ['none', 'far', 'close'];
const PROFESSIONS = Campaign.schema.path('continents').schema.path('towns').schema.path('NPC').schema.path('profession').enumValues;
const AFFILIATIONS = Campaign.schema.path('continents').schema.path('towns').schema.path('NPC').schema.path('afiliation.category').enumValues;

const text = (value, max = MAX_NAME) => String(value ?? '').trim().slice(0, max);
const sameId = (a, b) => String(a) === String(b);
const regionOf = (town) => String(town?.region || '').trim() || 'Unknown';
const slug = (value) => String(value || '').trim().toLowerCase().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');

const findTown = (continents, townId) => {
  for (const continent of continents) {
    const position = (continent.towns || []).findIndex((town) => sameId(town._id, townId));
    if (position !== -1) return { continent, town: continent.towns[position], position };
  }
  return null;
};

const findNpc = (continents, npcId) => {
  for (const continent of continents) {
    for (const town of continent.towns || []) {
      const position = (town.NPC || []).findIndex((npc) => sameId(npc._id, npcId));
      if (position !== -1) return { continent, town, npc: town.NPC[position], position };
    }
  }
  return null;
};

// Target region: an existing region of the target continent, or a new name.
const readRegion = (body, fallback) => {
  if (body.region === '__new__') return text(body.newRegion);
  return text(body.region) || fallback;
};

// ---------------------------------------------------------------------
// One handler per kind: mutate `continents` (plain objects), return an error text or null.
// `after` collects WorldEconomy updates done once the campaign is saved.
// ---------------------------------------------------------------------

const editContinent = ({ continents, body }) => {
  const continent = continents.find((item) => sameId(item._id, body.continentId));
  if (!continent) return 'The continent was not found.';
  const name = text(body.name);
  if (!name) return 'The continent needs a name.';
  continent.name = name;
  if (!continent.index) continent.index = slug(name);
  return null;
};

const editRegion = ({ continents, body, after }) => {
  const source = continents.find((item) => sameId(item._id, body.continentId));
  if (!source) return 'The continent was not found.';
  const oldName = text(body.regionName) || 'Unknown';
  const towns = (source.towns || []).filter((town) => regionOf(town) === oldName);
  if (!towns.length) return 'The region was not found.';

  const name = text(body.name);
  if (!name) return 'The region needs a name.';
  const target = continents.find((item) => sameId(item._id, body.targetContinentId)) || source;

  towns.forEach((town) => { town.region = name; });
  if (target !== source) {
    source.towns = source.towns.filter((town) => !towns.includes(town));
    target.towns = [...(target.towns || []), ...towns];
    towns.forEach((town) => after.movedTowns.push({ townIndex: town.index, continentIndex: target.index }));
  }
  return null;
};

const editTown = ({ continents, body, after }) => {
  const found = findTown(continents, body.townId);
  if (!found) return 'The town was not found.';
  const { continent: source, town } = found;

  const name = text(body.name);
  if (!name) return 'The town needs a name.';
  const target = continents.find((item) => sameId(item._id, body.targetContinentId)) || source;
  const region = readRegion(body, regionOf(town));
  if (!region) return 'Write the name of the new region.';

  town.name = name;
  town.region = region;
  if (BANDITS.includes(body.bandits)) town.bandits = body.bandits;
  if (WAR.includes(body.war)) town.war = body.war;

  if (target !== source) {
    source.towns = source.towns.filter((item) => item !== town);
    target.towns = [...(target.towns || []), town];
    after.movedTowns.push({ townIndex: town.index, continentIndex: target.index });
  }
  return null;
};

// Popup fields of an NPC (edit and create).
const applyNpcFields = (npc, body) => {
  const level = parseInt(body.level, 10);
  npc.race = text(body.race, 60);
  npc.class = text(body.class, 60);
  npc.profession = PROFESSIONS.includes(body.profession) ? body.profession : '';
  npc.afiliation = {
    category: AFFILIATIONS.includes(body.affiliationCategory) ? body.affiliationCategory : '',
    name: text(body.affiliationName, 80)
  };
  npc.appearance = text(body.appearance, 1000);
  npc.level = Number.isInteger(level) ? Math.min(30, Math.max(1, level)) : (npc.level || 1);
  npc.isVisible = body.isVisible === 'on' || body.isVisible === 'true' || body.isVisible === true;
};

const editNpc = ({ continents, body, after }) => {
  const found = findNpc(continents, body.npcId);
  if (!found) return 'The NPC was not found.';
  const { town: source, npc } = found;

  const name = text(body.name);
  if (!name) return 'The NPC needs a name.';
  const targetFound = body.targetTownId ? findTown(continents, body.targetTownId) : null;
  if (body.targetTownId && !targetFound) return 'The new town was not found.';
  const target = targetFound?.town || source;

  npc.name = name;
  applyNpcFields(npc, body);

  if (target !== source) {
    source.NPC = source.NPC.filter((item) => item !== npc);
    target.NPC = [...(target.NPC || []), npc];
    after.movedNpcs.push({ npcId: npc._id, townId: target._id });
  }
  return null;
};

const HANDLERS = { continent: editContinent, region: editRegion, town: editTown, npc: editNpc };


// ---------------------------------------------------------------------
// CREATE (POST /dnd/dmOverview/:campaignId/realm/create/:kind)
// Nothing has to exist first. What is not chosen goes under "Unknown":
// - town / region without a continent -> continent "Unknown"
// - town without a region             -> region "Unknown"
// - NPC without a town                -> town "Unknown" (region "Unknown", continent "Unknown")
// A region exists only through its towns (town.region), so a new region is
// created with its first town ("Unknown" when no name is given).
// ---------------------------------------------------------------------
const UNKNOWN = 'Unknown';
const isUnknown = (value) => slug(value) === 'unknown';
const newId = () => new mongoose.Types.ObjectId();

// index (slug) unique inside the list, e.g. "rivergate", "rivergate-2"
const uniqueIndex = (name, items) => {
  const base = slug(name) || 'unknown';
  const used = new Set(items.map((item) => item.index));
  let index = base;
  for (let count = 2; used.has(index); count += 1) index = `${base}-${count}`;
  return index;
};
const allTowns = (continents) => continents.flatMap((continent) => continent.towns || []);
const allNpcs = (continents) => allTowns(continents).flatMap((town) => town.NPC || []);

const getUnknownContinent = (continents) => {
  let continent = continents.find((item) => item.index === 'unknown' || isUnknown(item.name));
  if (!continent) {
    continent = { _id: newId(), index: uniqueIndex(UNKNOWN, continents), name: UNKNOWN, towns: [] };
    continents.push(continent);
  }
  continent.towns = continent.towns || [];
  return continent;
};

const getUnknownTown = (continents) => {
  const continent = getUnknownContinent(continents);
  let town = continent.towns.find((item) => isUnknown(item.name) && isUnknown(regionOf(item)));
  if (!town) {
    town = { _id: newId(), index: uniqueIndex(UNKNOWN, allTowns(continents)), name: UNKNOWN, region: UNKNOWN, NPC: [] };
    continent.towns.push(town);
  }
  town.NPC = town.NPC || [];
  return town;
};

// targetContinentId empty -> "Unknown" continent; unknown id -> error
const readTargetContinent = (continents, body) => {
  if (!body.targetContinentId) return getUnknownContinent(continents);
  return continents.find((item) => sameId(item._id, body.targetContinentId)) || null;
};

const newTown = (continents, name, region, body = {}) => ({
  _id: newId(),
  index: uniqueIndex(name, allTowns(continents)),
  name,
  region: region || UNKNOWN,
  ...(BANDITS.includes(body.bandits) ? { bandits: body.bandits } : {}),
  ...(WAR.includes(body.war) ? { war: body.war } : {}),
  NPC: []
});

const createContinent = ({ continents, body }) => {
  const name = text(body.name);
  if (!name) return 'The continent needs a name.';
  if (continents.some((item) => slug(item.name) === slug(name))) return 'A continent with this name already exists.';
  continents.push({ _id: newId(), index: uniqueIndex(name, continents), name, towns: [] });
  return null;
};

const createRegion = ({ continents, body }) => {
  const name = text(body.name);
  if (!name) return 'The region needs a name.';
  const continent = readTargetContinent(continents, body);
  if (!continent) return 'The continent was not found.';
  if ((continent.towns || []).some((town) => slug(regionOf(town)) === slug(name))) {
    return 'This continent already has a region with this name.';
  }
  const townName = text(body.firstTown) || UNKNOWN;
  continent.towns = [...(continent.towns || []), newTown(continents, townName, name)];
  return null;
};

const createTown = ({ continents, body }) => {
  const name = text(body.name);
  if (!name) return 'The town needs a name.';
  const continent = readTargetContinent(continents, body);
  if (!continent) return 'The continent was not found.';
  const region = readRegion(body, UNKNOWN);
  if (!region) return 'Write the name of the new region.';
  continent.towns = [...(continent.towns || []), newTown(continents, name, region, body)];
  return null;
};

const createNpc = ({ continents, body }) => {
  const name = text(body.name);
  if (!name) return 'The NPC needs a name.';
  let town;
  if (body.targetTownId) {
    town = findTown(continents, body.targetTownId)?.town;
    if (!town) return 'The town was not found.';
  } else {
    town = getUnknownTown(continents);
  }
  const npc = { _id: newId(), index: uniqueIndex(name, allNpcs(continents)), name, quest_reference: [] };
  applyNpcFields(npc, body);
  town.NPC = [...(town.NPC || []), npc];
  return null;
};

const CREATE_HANDLERS = { continent: createContinent, region: createRegion, town: createTown, npc: createNpc };

const createRealmUp = async (req, res) => {
  const { campaignId, kind } = req.params;
  const userId = req.session?.user_id;
  const fail = (status, error) => res.status(status).json({ success: false, error });

  try {
    if (!userId) return fail(401, 'Log in again.');
    if (!mongoose.Types.ObjectId.isValid(campaignId)) return fail(400, 'Invalid campaign.');
    const handler = CREATE_HANDLERS[kind];
    if (!handler) return fail(400, 'Unknown entry.');

    const campaign = await Campaign.findOne({ _id: campaignId, userID: userId }).select('continents').lean();
    if (!campaign) return fail(403, 'Only the DM of this campaign can add to the realm.');

    const continents = campaign.continents || [];
    const error = handler({ continents, body: req.body || {} });
    if (error) return fail(400, error);

    await Campaign.updateOne({ _id: campaignId, userID: userId }, { $set: { continents } });
    return res.json({ success: true });
  } catch (error) {
    console.error("[NPC REALM CREATE] error:", error);
    return fail(500, 'Something went wrong. Try again.');
  }
};

// WorldEconomy follows the moves (best effort: the campaign is already saved).
const syncWorldEconomy = async (campaignId, after) => {
  const WorldEconomy = loadWorldEconomy();
  if (!WorldEconomy || (!after.movedTowns.length && !after.movedNpcs.length)) return;
  try {
    for (const move of after.movedNpcs) {
      await WorldEconomy.updateOne(
        { campaignID: campaignId },
        { $set: { 'shops.$[shop].towns': move.townId } },
        { arrayFilters: [{ 'shop.NPC': move.npcId }] }
      );
    }
    for (const move of after.movedTowns) {
      if (!move.townIndex) continue;
      await WorldEconomy.updateOne(
        { campaignID: campaignId },
        { $set: { 'towns.$[town].continentIndex': move.continentIndex || '' } },
        { arrayFilters: [{ 'town.townIndex': move.townIndex }] }
      );
    }
  } catch (error) {
    console.error("[NPC REALM EDIT] world economy sync error:", error.message);
  }
};

const updateRealmUp = async (req, res) => {
  const { campaignId, kind } = req.params;
  const userId = req.session?.user_id;
  const fail = (status, error) => res.status(status).json({ success: false, error });

  try {
    if (!userId) return fail(401, 'Log in again.');
    if (!mongoose.Types.ObjectId.isValid(campaignId)) return fail(400, 'Invalid campaign.');
    const handler = HANDLERS[kind];
    if (!handler) return fail(400, 'Unknown edit.');

    const campaign = await Campaign.findOne({ _id: campaignId, userID: userId }).select('continents').lean();
    if (!campaign) return fail(403, 'Only the DM of this campaign can edit the realm.');

    const continents = campaign.continents || [];
    const after = { movedTowns: [], movedNpcs: [] };
    const error = handler({ continents, body: req.body || {}, after });
    if (error) return fail(400, error);

    await Campaign.updateOne({ _id: campaignId, userID: userId }, { $set: { continents } });
    await syncWorldEconomy(campaign._id, after);
    return res.json({ success: true });
  } catch (error) {
    console.error("[NPC REALM EDIT] error:", error);
    return fail(500, 'Something went wrong. Try again.');
  }
};

module.exports = {
  updateRealmUp,
  createRealmUp,
  // '' (= none) is in the schema enums; the popup adds its own empty option
  REALM_PROFESSIONS: PROFESSIONS.filter(Boolean),
  REALM_AFFILIATIONS: AFFILIATIONS.filter(Boolean)
};
