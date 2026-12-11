"use strict";

module.exports = {
    async up(q, S) {
        await q.createTable("custom_signs", {
            id: { type: S.UUID, defaultValue: S.UUIDV4, primaryKey: true },
            gloss: { type: S.STRING(64), allowNull: false, unique: true },
            createdBy: {
                type: S.UUID,
                references: { model: "users", key: "id" },
                onDelete: "SET NULL",
            },
            createdAt: { type: S.DATE, allowNull: false },
            updatedAt: { type: S.DATE, allowNull: false },
        });
    },

    async down(q) {
        await q.dropTable("custom_signs");
    },
};
