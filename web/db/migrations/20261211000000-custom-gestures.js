"use strict";

module.exports = {
    async up(q, S) {
        await q.createTable("custom_gestures", {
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
            label: {
                type: S.STRING(80),
                allowNull: false,
            },
            language: {
                type: S.STRING(8),
                allowNull: false,
                defaultValue: "hy-WM",
            },
            samples: {
                type: S.JSONB,
                allowNull: false,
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

        await q.addIndex("custom_gestures", ["userId", "label"], {
            unique: true,
            name: "custom_gestures_user_label_unique",
        });
    },

    async down(q) {
        await q.removeIndex("custom_gestures", "custom_gestures_user_label_unique");
        await q.dropTable("custom_gestures");
    },
};
