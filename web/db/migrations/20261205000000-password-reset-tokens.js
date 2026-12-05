"use strict";

module.exports = {
    async up(q, S) {
        // Single-use tokens of the forgotten-password flow. Only the SHA-256 hash of a token
        // is stored; the token itself is sent by email and never kept.
        await q.createTable("password_reset_tokens", {
            id: {
                type: S.UUID,
                defaultValue: S.UUIDV4,
                primaryKey: true,
            },
            userId: {
                type: S.UUID,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "CASCADE",
            },
            tokenHash: {
                type: S.STRING(64),
                allowNull: false,
                unique: true,
            },
            expiresAt: {
                type: S.DATE,
                allowNull: false,
            },
            usedAt: {
                type: S.DATE,
                allowNull: true,
            },
            createdAt: {
                type: S.DATE,
                allowNull: false,
            },
            updatedAt: {
                type: S.DATE,
                allowNull: false,
            },
        });
        await q.addIndex("password_reset_tokens", ["userId"], {
            name: "password_reset_tokens_user_id",
        });
    },

    async down(q) {
        await q.dropTable("password_reset_tokens");
    },
};
