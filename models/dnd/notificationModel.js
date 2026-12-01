const mongoose = require("mongoose");

// =====================================================================
// D&D NOTIFICATIONS
// =====================================================================
// One row = one notification for one user (recipientID).
// - item-request: a player asks the DM of the campaign for a standard item, for free.
//   requiresAction = true: the DM approves (the item goes to the character's bag) or rejects it.
// - info: a simple message (e.g. "Your DM approved your request"). The recipient dismisses it.
// Mechanism: middleware/notifications/notificationMiddleware.js

const notificationSchema = new mongoose.Schema({

    recipientID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },

    senderID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    },

    campaignID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Campaign'
    },

    charID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Character'
    },

    // dm-note: the DM shared (a part of) a note with the player (Campaign.charNotes)
    // dm-note-response: the player approved / rejected / replied to a DM note
    // Both behave like info (requiresAction = false, dismissed by the recipient).
    type: {
        type: String,
        enum: ['item-request', 'info', 'dm-note', 'dm-note-response'],
        default: 'info'
    },

    title: { type: String, default: '', maxlength: 120 },
    message: { type: String, default: '', maxlength: 500 },

    // item-request: the requested item (reference + index, like Character.inventory)
    item: {
        reference: { type: String, enum: ['5e-SRD-Equipment', 'customItemsModel'] },
        index: String,
        name: String,
        quantity: { type: Number, min: 1, max: 10, default: 1 }
    },

    // item-request: why the player asks for it (optional)
    note: { type: String, default: '', maxlength: 300 },

    requiresAction: { type: Boolean, default: false },

    status: {
        type: String,
        enum: ['pending', 'approved', 'rejected', 'dismissed'],
        default: 'pending',
        index: true
    },

    resolvedAt: Date

}, {
    timestamps: true
});


const Notification = mongoose.model('Notification', notificationSchema);


module.exports = Notification;
