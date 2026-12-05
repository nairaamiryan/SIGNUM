"use strict";

module.exports = {
    async up(q, S) {
        await q.createTable("landmark_recordings", {
            id: { type: S.UUID, defaultValue: S.UUIDV4, primaryKey: true },
            userId: {
                type: S.UUID,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "CASCADE",
            },
            gloss: { type: S.STRING(64), allowNull: false },
            language: { type: S.STRING(8), allowNull: false },
            frameCount: { type: S.INTEGER, allowNull: false },
            durationMs: { type: S.INTEGER, allowNull: false },
            frames: { type: S.JSONB, allowNull: false },
            consentAt: { type: S.DATE, allowNull: false },
            createdAt: { type: S.DATE, allowNull: false },
            updatedAt: { type: S.DATE, allowNull: false },
        });
        await q.addIndex("landmark_recordings", ["gloss"]);
        await q.addIndex("landmark_recordings", ["userId", "gloss"]);
    },

    async down(q) {
        await q.dropTable("landmark_recordings");
    },
};
