const mongoose = require('mongoose');

// One WorldEconomy document per campaign.
// Holds the economy of: the world (global vibe), towns, shops, heroes and monsters (loot before fights).
// Transaction history (buy / sell / negotiation events) must NOT live here: it grows without limit and a
// MongoDB document is capped at 16 MB. Keep it in a separate log collection (campaignID, charID, shopId, action, timestamp).


// =========================
// SHARED SUB-SCHEMAS
// =========================

// Generic pointer used across the project: where the data lives + its index.
const referenceSchema = new mongoose.Schema({
    reference: {
        type: String,
        default: '' // ex: 'races', 'backgrounds', 'army', 'underworld', '5e-SRD-Equipment'
    },
    index: {
        type: String,
        default: ''
    }
}, { _id: false });

const walletSchema = new mongoose.Schema({
    cp: { type: Number, default: 0, min: 0 },
    sp: { type: Number, default: 0, min: 0 },
    ep: { type: Number, default: 0, min: 0 },
    gp: { type: Number, default: 0, min: 0 },
    pp: { type: Number, default: 0, min: 0 }
}, { _id: false });

const itemStackSchema = new mongoose.Schema({
    reference: {
        type: String,
        enum: ['5e-SRD-Equipment', 'customItemsModel'],
        required: true
    },
    index: {
        type: String,
        required: true
    },
    quantity: {
        type: Number,
        default: 1,
        min: 0
    }
}, { _id: false });

const imageSchema = new mongoose.Schema({
    image_name: { type: String, default: '' }, // name only, without extension
    image_ext: { type: String, enum: ['png', 'jpg', 'jpeg'] }
}, { _id: false });

const TOWN_SIZES = ['small-village', 'medium-village', 'large-village', 'small-town', 'medium-town', 'large-town', 'capital'];
const CRIME_RATES = ['rarely', 'normal', 'slight-tension', 'often', 'severe'];
const WAR_DISTANCES = ['none', 'far', 'close'];
const ECONOMY_TIERS = ['disaster', 'challenging', 'slight-increase', 'normal', 'slight-decrease', 'grateful', 'best'];
const SHOP_SIZES = ['shabby', 'very-small', 'small', 'decent', 'significant', 'opulent', 'prestigious'];

// One availability choice + its influence points, e.g. { level: 'often', points: 4 }
const availabilityLevel = (levels) => new mongoose.Schema({
    level: { type: String, enum: levels, required: true },
    points: { type: Number, default: 0 }
}, { _id: false });


// =========================
// GLOBAL ECONOMY VIBE
// =========================
// Read-only for the DM in the shop form: cumulated from world state.

const globalVibeSchema = new mongoose.Schema({
    tier: {
        type: String,
        enum: ECONOMY_TIERS,
        default: 'normal'
    },
    modifier: {
        type: Number, // % applied to prices, + = more expensive
        default: 0
    },
    sources: [{
        reference: String, // 'calamity', 'war', 'bandits', 'poverty', 'char-title', etc
        index: String,
        tier: { type: String, enum: ECONOMY_TIERS },
        note: { type: String, default: '' },
        active: { type: Boolean, default: true }
    }]
}, { _id: false });


// =========================
// TOWNS
// =========================
// continentIndex / townIndex point to Campaign.continents[].towns[].index

const townEconomySchema = new mongoose.Schema({
    continentIndex: { type: String, required: true },
    townIndex: { type: String, required: true },

    townSize: { type: String, enum: TOWN_SIZES, default: 'medium-town' },
    crimeRate: { type: String, enum: CRIME_RATES, default: 'normal' },
    war: { type: String, enum: WAR_DISTANCES, default: 'none' },

    modifier: {
        type: Number, // local price modifier in %
        default: 0
    },

    reputation: [{
        charID: { type: mongoose.Schema.Types.ObjectId, ref: 'Character' },
        value: { type: Number, default: 0 }
    }]
});


// =========================
// SHOPS
// =========================

const shopSchema = new mongoose.Schema({
    campaignSchema: { 
        type: mongoose.Schema.Types.ObjectId, 
        ref: 'CampaignSchema' 
    },

    name: { type: String, required: true, trim: true },

    // Types of items the shop sells / buys (multiple choices allowed)
    specialization: {
        type: [{
            type: String,
            enum: [
                'general', 'weapons', 'armor', 'ranged', 'potions', 'magic', 'scrolls', 'holy',
                'tools', 'adventuring-gear', 'provisions', 'mounts', 'jewelry', 'black-market'
            ]
        }],
        default: () => ['general']
    },
    isVisible: { type: Boolean, default: true },

    // ----- Trading (DM / shop perspective) -----
    trading: {
        buyingEnabled: { type: Boolean, default: true },  // shop buys from players
        sellingEnabled: { type: Boolean, default: true }, // shop sells to players

        tradesWith: [{
            affiliation: { 
                type: referenceSchema, 
                default: () => ({}) 
            },
            rule: { 
                type: String, 
                enum: ['refuse', 'accept-only'], 
                default: 'refuse' 
            }
        }]
    },

    continents: { 
        type: mongoose.Schema.Types.ObjectId, 
        ref: 'continents' 
    },
    towns: { 
        type: mongoose.Schema.Types.ObjectId, 
        ref: 'towns' 
    },
    region: { 
        type: mongoose.Schema.Types.ObjectId, 
        ref: 'region' 
    },
    NPC: { 
        type: mongoose.Schema.Types.ObjectId, 
        ref: 'NPC' 
    },
    purchasePower: { // gp left to buy from players
        type: Number, 
        default: 20, 
        min: 0    
    },

    services: [{
        type: String,
        enum: ['crafting', 'repairs', 'enchanting', 'identification']
    }],

    // ----- Price factors -----
    priceFactors: {
        enabled: [{
            type: String,
            enum: [
                'god-intervention', 'charisma', 'char-reputation', 'char-affiliation', 
                'negotiation-dice', 'npc-quests', 'negotiation-tolerance', 'nearby-reputation',
                'item-shortage', 'hassle-only-trade', 'owner-vibe', 'globalEconomyVibe'
            ]
        }],
        // Influence points: positive = more expensive, negative = cheaper (converted to % later).
        // Percent fields (godIntervention, charAffiliations[].percent) are applied after that conversion.
        godIntervention: { type: Number, default: 0, min: -50, max: 50 }, // %

        // Dynamic: the CHA modifier of the character entering the shop (same value as charSheet).
        charCharisma: { type: Boolean, default: true },

        // Dynamic factors: the shop stores the reference value, the real value is computed at buy time.
        vendor_quests: {
            enabled: { type: Boolean, default: false },
            pointsPerQuest: { type: Number, default: -1 }        // per quest done for this NPC / shop
        },
        charReputation: {
            enabled: { type: Boolean, default: false },
            pointsPerQuestLevel: { type: Number, default: -0.5 } // per quest level, NPCs of this town
        },
        nearbyTownReputation: {
            enabled: { type: Boolean, default: false },
            pointsPerQuestLevel: { type: Number, default: -0.2 } // per quest level, NPCs of this region
        },
        itemShortage: {
            enabled: { type: Boolean, default: false },
            pointsPer10Percent: { type: Number, default: -2 },   // per 10% missing items
            percentPerPoint: { type: Number, default: 7 }        // missing % = (war + crime rate points) * 7
        },
        hassleAgainst: {
            enabled: { type: Boolean, default: false },
            costMultiplier: { type: Number, default: 2, min: 1 }
        },

        charAffiliations: [{
            affiliation: { type: referenceSchema, default: () => ({}) },
            intensity: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
            percent: { type: Number, enum: [5, 10, 15], default: 10 }, // low 5, medium 10, high 15 (%)
            effect: { type: String, enum: ['increase', 'decrease'], default: 'increase' }
        }],
        negotiationDice: {
            min: { type: Number, default: 15, min: 12 },
            mid: { type: Number, default: 17 },
            max: { type: Number, default: 19 }
        },
        negotiationTolerance: {
            points: { type: Number, enum: [1, 2, 3], default: 2 }, // added after every attempt
            who: [{
                charID: { type: mongoose.Schema.Types.ObjectId, ref: 'Character' },
                currentTolerance: { type: Number, default: 0 }
            }]
        },
        ownerVibe: {
            vibe: {
                type: String,
                enum: ['angry', 'greedy', 'neutral', 'good-mood', 'generous'],
                default: 'neutral'
            },
            points: { type: Number, default: 0 } // angry 4, greedy 2, neutral 0, good-mood -1, generous -2
        },
        globalEconomyVibe: { type: String, enum: ECONOMY_TIERS, default: 'normal' },
        // global sliders from "Price Manipulation"
        buyModifier: { type: Number, default: 0, min: -50, max: 50 },
        sellModifier: { type: Number, default: 0, min: -50, max: 50 },
        estimatedTotal: { type: Number, default: 0 },  // % part of the last estimate shown to the DM
        estimatedPoints: { type: Number, default: 0 }  // fixed points part (owner vibe)
    },

    // ----- Random item availability -----
    availability: {
        enabled: [{
            type: String,
            enum: ['crime-rate', 'war', 'town-size', 'shop-size', 'player-request', 'player-reputation']
        }],
        // shop-level values (multiple choices allowed); when empty the town values are used.
        // Each choice keeps its influence points (+ = fewer / pricier items).
        crimeRate: [availabilityLevel(CRIME_RATES)],   // rarely -1, normal 0, slight-tension 2, often 4, severe 6
        war: [availabilityLevel(WAR_DISTANCES)],       // none -3, far 2, close 6
        townSize: [availabilityLevel(TOWN_SIZES)],     // small-village -3 ... capital 5
        shopSize: {
            type: [availabilityLevel(SHOP_SIZES)],     // shabby -2 ... prestigious 4
            default: () => [{ level: 'decent', points: 1 }]
        },
        // Sum of all checked choices above. percent = totalPoints x 6, capped at -85 / +85.
        // Positive: that % of the specialization items is removed at creation + prices go up.
        // Negative: full stock + prices go down.
        totalPoints: { type: Number, default: 0 },
        percent: { type: Number, default: 0, min: -85, max: 85 }
    },

    // ----- Stock -----
    stock: [{
        reference: { type: String, enum: ['5e-SRD-Equipment', 'customItemsModel'], required: true },
        index: { type: String, required: true },
        quantity: { type: Number, default: 1, min: 0 },
        priceOverride: { type: Number, min: 0 }, // gp, overrides computed price
        isVisible: { type: Boolean, default: true },
        isLocked: { type: Boolean, default: false },
        source: { type: String, enum: ['dm', 'random', 'player-request'], default: 'dm' }
    }],

    // Current negotiation state per character (for negotiation tolerance).
    // What the owner remembers about a character stays here too: negotiated items and shown titles.
    negotiations: [{
        charID: { type: mongoose.Schema.Types.ObjectId, ref: 'Character' },
        attempts: { type: Number, default: 0 },
        penaltyPoints: { type: Number, default: 0 },
        // One d20 negotiation per item: its points stay on that item for this character.
        items: [{
            reference: { type: String, enum: ['5e-SRD-Equipment', 'customItemsModel'], required: true },
            index: { type: String, required: true },
            roll: { type: Number, min: 1, max: 20 },
            points: { type: Number, default: 0 }, // - = discount, + = markup (1 point = 1.5%)
            outcome: { type: String, enum: ['discount', 'neutral', 'markup'], default: 'neutral' }
        }],
        // Titles the character showed to the owner ("campaignTitles:<_id>"): their
        // Char affiliation / Trades with effects apply from now on, permanently.
        shownTitles: [{ type: String }]
    }]

}, {
    timestamps: true
});

// Negotiation dice tiers: min >= 12, mid >= min, max >= mid.
shopSchema.pre('validate', function (next) {
    const dice = this.priceFactors && this.priceFactors.negotiationDice;
    if (dice && (dice.mid < dice.min || dice.max < dice.mid)) {
        this.invalidate('priceFactors.negotiationDice', 'Negotiation dice must be ordered: min <= mid <= max.');
    }
    next();
});


// =========================
// HEROES
// =========================

const heroEconomySchema = new mongoose.Schema({
    charID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Character',
        required: true
    },
    wallet: { type: walletSchema, default: () => ({}) },
    reputation: { type: Number, default: 0 }, // global reputation; per town lives in towns[].reputation
    titles: [{ type: String }],
    affiliations: [referenceSchema],
    completedNpcQuests: [{
        npcIndex: String,
        questID: { type: mongoose.Schema.Types.ObjectId }
    }]
});


// =========================
// MONSTERS (before fights)
// =========================
// Gold and loot carried by monsters, prepared before the encounter.
// encounterID points to Campaign.sessions[].encounter_builder[]._id

const monsterEconomySchema = new mongoose.Schema({
    sessionID: { type: mongoose.Schema.Types.ObjectId },
    encounterID: { type: mongoose.Schema.Types.ObjectId },
    reference: { type: String, default: '' }, // where the monster comes from
    index: { type: String, default: '' },
    wallet: { type: walletSchema, default: () => ({}) },
    loot: [itemStackSchema],
    status: {
        type: String,
        enum: ['pending', 'looted', 'lost'],
        default: 'pending'
    }
});


// =========================
// WORLD ECONOMY (root)
// =========================

const worldEconomySchema = new mongoose.Schema({

    campaignID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Campaign',
        required: true,
        unique: true
    },

    globalVibe: { type: globalVibeSchema, default: () => ({}) },

    towns: [townEconomySchema],

    shops: [shopSchema],

    heroes: [heroEconomySchema],

    monsters: [monsterEconomySchema]

}, {
    timestamps: true
});


const WorldEconomy = mongoose.model('WorldEconomy', worldEconomySchema);


module.exports = WorldEconomy;
