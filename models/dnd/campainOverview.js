const mongoose = require("mongoose");

const imageSchema = new mongoose.Schema({
    image_name: { type: String, default: '' }, // name only, without extension
    image_ext: { type: String, enum: ['png', 'jpg', 'jpeg'] }
}, { _id: false });

const CampaignSchema = new mongoose.Schema({

    name: String,
    shortDescription: String,

    userID: { 
        type: mongoose.Schema.Types.ObjectId, 
        ref: 'User' 
    },

    creationDate: Date,
    last_activity: Date,
    status: {
        type: String,
        enum: ["ongoing", "completed", "iddle", "pendingRemoval"]
    },

    passwordHash: String, // password for the campaign

    worldGeneralKnowledge: {
        type_of_challenge: String,
        multi_continental: String
    },



    min_nr_users: Number,
    max_nr_users: Number,
    starting_lvl: Number,

    participants: [
        {
            userID: { 
                type: mongoose.Schema.Types.ObjectId, 
                ref: 'User' 
            },
            charID: { 
                type: mongoose.Schema.Types.ObjectId, 
                ref: 'Character' 
            },
            charTitles: [
                { 
                    type: mongoose.Schema.Types.ObjectId, 
                    ref: 'charTitles' 
                },
            ],
            reference: String // referinta care datele item-urilor care sunt disponibile in sesiune
        }
    ],

    campaignTitles: [
        {
            title: String,
        }
    ],

    conditions_banning_list: [
        {
            reference: String, // aici vor fi referintele la clase, rase, feats si backgrounds care nu sunt permise in sesiune
            index: String   // asta sunt identificate.
        }
    ],
    quests: [
    {   
        name: String,
        description: String,
        image_name: String, // doar denumirea fara terminatia png

        owener_userID: { 
            type: mongoose.Schema.Types.ObjectId, 
            ref: 'User' 
        },
        // Acest câmp păstrează un singur personaj și nu reține cine a făcut acceptarea sau când/în ce sesiune; nu poate servi singur ca istoric al deciziilor.
        accepted_by_charID: { 
            type: mongoose.Schema.Types.ObjectId, 
            ref: 'Character' 
        },
        known_by_CharsID: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Character'
            }
        ],
        quest_type: {
            extindere: String, // Global sau Local
            personal_party: String, // party sau personal
        },
        reward: [
            {
                reference: String, // experience, money sau items
                index: String,
                how_many: Number,
                visibility: String
            }
        ],
        status: {
            type: String,
            enum: ["not_accepted", "accepted", "completed", "failed"]
        },
        questLevel: {
            type: Number,
            default: 1,
            enum: [1, 2, 3, 4, 5]
        }
    }
],
    // Sesiunile încorporate descriu date/stări curente, nu evenimente precum cumpărare, acceptare quest sau deplasare. Pentru dashboard, păstrează separat un jurnal cu campaignId, sessionId, userId/characterId, tipul acțiunii, ținta și timestamp-ul.
    // Listele de sesiuni și istoricul lor pot crește nelimitat; un document MongoDB este limitat la 16 MB, deci mută istoricul într-o colecție separată.
    continents: [
        {
            index: { type: String, default: '' },
            name: { type: String, default: 'Unknown' },

            towns: [
                {
                    index: { type: String, default: '' },
                    name: { type: String, default: 'Unknown' },
                    region: { type: String, default: 'Unknown' },
                    bandits_and_war_score: { type: Number, default: 0 },
                    // 'unknown' = not set yet (the default must be part of the enum, or every campaign.save() fails)
                    bandits: { type: String, enum: ['unknown', 'none', 'low', 'medium', 'high'], default: 'unknown' },
                    war: { type: String, enum: ['none', 'far', 'close'], default: 'none' },

                    NPC: [
                        {
                            index: { type: String, default: '' },
                            name: { type: String, default: '' },
                            isVisible: { type: Boolean, default: false },
                            race: { type: String, default: '' },
                            class: { type: String, default: '' },
                            profession: { 
                                type: String, 
                                enum: ['merchant', 'blacksmith', 'alchemist', 'innkeeper', 
                                    'healer', 'trainer', 'quest_giver', 'mayor', 'soldier', 
                                    'capitan', 'sergeant', 'beggar', 'thief', 'assassin', 'spy', 'noble',
                                    'mercenary', 'farmer', 'fisherman', 'hunter', 'lumberjack', 'miner', 'priest',
                                    'ghost', 'witch', 'god',
                                    'other', ''], // '' = no profession (the default) 
                                default: '' 
                            },
                            afiliation: {
                                category: { 
                                    type: String, 
                                    enum: ['military', 'underground', 'faction', 'guild', 
                                        'religion', 'outlaw', 
                                        'other', ''], // '' = no affiliation (the default) 
                                    default: '' 
                                },
                                name: { 
                                    type: String, 
                                    default: '' 
                                }
                            },
                            appearance: { type: String, default: '' },
                            portrait: { type: imageSchema, default: () => ({}) },
                            level: { type: Number, default: 1 },
                            likes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Character' }],
                            dislikes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Character' }],
                            quest_reference: [
                                {
                                    questID: { // astra trebuie sa prinda ID-ul questului cand este creat un quest si sa-l puna aici, pentru a putea fi folosit in sesiune
                                        type: mongoose.Schema.Types.ObjectId
                                    }
                                }
                            ]
                        }
                    ]
                }
            ]
        }
    ],
    sessions: [
        {
            name: String,

            chapter: Number,

            status: {
                type: String,
                enum: ["delete", "old", "current", "inDevelopment", "waiting_to_start"]
            },

            location: {
                town: { type: String, default: 'unknown' },
            },
            
            last_activity: Date,
            sessionSettings: {
                forceVisibility: Boolean, // daca este true, toti jucatorii vor vedea harta si "combat overview", 
                environment: {
                    time_of_day: {
                        type: String,
                        enum: ["morning", "noon", "evening", "night"]
                    },
                    Atmospheric_conditions: {
                        type: String,
                        enum: ["clear", "cloudy", "fog", "rainy", "stormy", "snowy"]
                    },
                    temperature: {
                        type: String,
                        enum: ["freezing", "cold", "normal", "warm", "hot", "extreme"]
                    },
                    wind: {
                        type: String,
                        enum: ["light", "average", "strong", "challenging", "chellenging", "tornado"]
                    },
                    terrain: {
                        type: String,
                        enum: ["normal land", "snow", "swamp", "water", "lava"]
                    }
                    
                },

                map: {
                    image_name: String, // doar denumirea fara terminatia (ObjectId)
                    image_ext: { type: String, enum: ["png", "jpg"] }, // lipsa = png (hărți vechi)
                    opacity: Number,
                    rows: Number,
                    columns: Number
                }
            },

            start_date: { type: Date },
            end_date: { type: Date },

            encounter_builder: [
                {
                    reference: String,

                    index: String,
                    
                    currentHP_left: Number,

                    custom_build: {
                        name: String,
                        HP: Number,
                        AC: Number
                    },
                    status: {
                        type: String,
                        enum: ["pending", "inBattle", "dead", "remove"]
                    }

                }
            ],

            activeEncounter: [{
                reference: {
                    type: String,
                    enum: ['participants', 'encounter_builder', 'custom_builds'],
                },
                index: { 
                    type: mongoose.Schema.Types.ObjectId, 
                    ref: ('campaigns.sessions.encounter_builder', 'campaigns.sessions.participants.charID') 
                },
                initiative_order: Number
            }],

            pending_items: [
                {
                    reference: {
                        type: String,
                        enum: ['5e-SRD-Equipment', 'customItemsModel'],
                    },
                    index: String,
                    how_many: Number,
                    visibility: String,
                    monster__ID: {  
                        type: mongoose.Schema.Types.ObjectId, 
                        ref: 'encounter_builder' 
                    }
                }
            ],
            map: {
                coordinates_players: [
                    {
                        charID: {  
                            type: mongoose.Schema.Types.ObjectId, 
                            ref: 'Character' 
                        },
                        x: Number,
                        y: Number,
                        is_visible: Boolean
                    }
                ],

                coordinates_enemies: [
                    {
                        index: String,
                        x: Number,
                        y: Number,
                        is_visible: Boolean
                    }
                ]


            }
        }
    ],
    // DM notes (dmOverview.ejs -> #privateNotesPopup, controllers/dnd/campains/dmNotesController.js)
    // Private to the DM until shared with a character. A sequential note is released
    // part by part (shares[].releasedParts); it stays one note for the player.
    charNotes: [
        {
            title: { type: String, default: '', maxlength: 120 },
            town: {
                townId: { type: mongoose.Schema.Types.ObjectId }, // continents[].towns[]._id
                name: { type: String, default: '' }               // kept if the town is renamed / removed
            },
            sequential: { type: Boolean, default: false },
            parts: [
                {
                    text: { type: String, default: '', maxlength: 4000 },
                    image: {
                        image_name: { type: String, default: '' }, // file name without extension
                        image_ext: { type: String, enum: ['png', 'jpg', 'webp', ''], default: '' }
                    }
                }
            ],
            // who knows the note (characters it was shared with)
            shares: [
                {
                    charID: { type: mongoose.Schema.Types.ObjectId, ref: 'Character' },
                    userID: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
                    releasedParts: { type: Number, default: 0 }, // sequential: parts visible to him
                    firstSharedAt: Date,
                    lastReleasedAt: Date
                }
            ],
            // the players' answers (approve / reject / reply), shown to the DM in the note
            responses: [
                {
                    charID: { type: mongoose.Schema.Types.ObjectId, ref: 'Character' },
                    userID: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
                    decision: { type: String, enum: ['approved', 'rejected', 'reply'] },
                    message: { type: String, default: '', maxlength: 1000 },
                    createdAt: { type: Date, default: Date.now }
                }
            ],
            createdAt: { type: Date, default: Date.now },
            updatedAt: { type: Date, default: Date.now }
        }
    ]
});

const Campaign = mongoose.model("Campaign", CampaignSchema);

module.exports = Campaign;