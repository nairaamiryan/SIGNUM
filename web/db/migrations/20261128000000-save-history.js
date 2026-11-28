"use strict";

module.exports = {
    async up(q, S) {
        await q.addColumn("users", "autoSave", {
            type: S.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        });

        await q.addColumn("captions", "isNlpGenerated", {
            type: S.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        });
        await q.addColumn("captions", "isSaved", {
            type: S.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        });
        await q.addColumn("captions", "savedAt", { type: S.DATE });
        await q.addColumn("captions", "isFavorite", {
            type: S.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        });
        // The recognized text before the user edited it; null when never edited.
        await q.addColumn("captions", "originalText", { type: S.TEXT });

        // The history page lists the saved captions of a session owner, newest first.
        await q.addIndex("captions", ["isSaved", "savedAt"], { name: "captions_saved_idx" });
    },

    async down(q) {
        await q.removeIndex("captions", "captions_saved_idx");
        await q.removeColumn("captions", "originalText");
        await q.removeColumn("captions", "isFavorite");
        await q.removeColumn("captions", "savedAt");
        await q.removeColumn("captions", "isSaved");
        await q.removeColumn("captions", "isNlpGenerated");
        await q.removeColumn("users", "autoSave");
    },
};
