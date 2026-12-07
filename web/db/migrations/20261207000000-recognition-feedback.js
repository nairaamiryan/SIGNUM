"use strict";

module.exports = {
    async up(q, S) {
        // Opt-in of the account: landmarks may be stored with the corrections it sends.
        await q.addColumn("users", "feedbackOptIn", {
            type: S.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        });

        await q.createTable("recognition_feedback", {
            id: { type: S.UUID, defaultValue: S.UUIDV4, primaryKey: true },
            userId: {
                type: S.UUID,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "CASCADE",
            },
            sessionId: {
                type: S.UUID,
                references: { model: "recognition_sessions", key: "id" },
                onDelete: "SET NULL",
            },
            captionId: {
                type: S.UUID,
                references: { model: "captions", key: "id" },
                onDelete: "SET NULL",
            },
            language: { type: S.STRING(8), allowNull: false },
            predictedText: { type: S.TEXT, allowNull: false, defaultValue: "" },
            predictedGlosses: { type: S.ARRAY(S.STRING), allowNull: false, defaultValue: [] },
            correctedText: { type: S.TEXT },
            correctedGlosses: { type: S.ARRAY(S.STRING) },
            landmarkSequence: { type: S.JSONB },
            glossSpans: { type: S.JSONB },
            landmarksConsentAt: { type: S.DATE },
            createdAt: { type: S.DATE, allowNull: false },
            updatedAt: { type: S.DATE, allowNull: false },
        });
        await q.addIndex("recognition_feedback", ["userId", "captionId"]);
        await q.addIndex("recognition_feedback", ["language"]);
        await q.addIndex("recognition_feedback", ["createdAt"]);
    },

    async down(q) {
        await q.dropTable("recognition_feedback");
        await q.removeColumn("users", "feedbackOptIn");
    },
};
