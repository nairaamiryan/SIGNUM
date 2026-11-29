"use strict";

// Uploaded profile pictures are stored as data: URLs, which do not fit in VARCHAR(2048).
module.exports = {
    async up(q, S) {
        await q.changeColumn("users", "avatarUrl", { type: S.TEXT, allowNull: true });
    },

    async down(q, S) {
        // Uploaded pictures are longer than the old limit; drop them instead of failing.
        await q.sequelize.query(
            `UPDATE "users" SET "avatarUrl" = NULL WHERE length("avatarUrl") > 2048`,
        );
        await q.changeColumn("users", "avatarUrl", { type: S.STRING(2048), allowNull: true });
    },
};
