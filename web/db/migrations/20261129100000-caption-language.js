"use strict";

module.exports = {
    async up(q, S) {
        // The Armenian variant the caption was recognized in ("hy-WM" or "hy-AM"); it
        // selects the matching text-to-speech voice later.
        await q.addColumn("captions", "language", {
            type: S.STRING(8),
            allowNull: false,
            defaultValue: "hy-WM",
        });
    },

    async down(q) {
        await q.removeColumn("captions", "language");
    },
};
