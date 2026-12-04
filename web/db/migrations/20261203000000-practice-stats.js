"use strict";

module.exports = {
    async up(q, S) {
        await q.createTable("practice_stats", {
            id: {
                type: S.UUID,
                defaultValue: S.UUIDV4,
                primaryKey: true,
            },
            userId: {
                type: S.UUID,
                allowNull: false,
                unique: true,
                references: { model: "users", key: "id" },
                onDelete: "CASCADE",
            },
            totalPracticed: {
                type: S.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
            totalCorrect: {
                type: S.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
            currentStreak: {
                type: S.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
            bestStreak: {
                type: S.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
            lastPracticedAt: {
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
    },

    async down(q) {
        await q.dropTable("practice_stats");
    },
};
