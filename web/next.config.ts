import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    typescript: {
        tsconfigPath: "tsconfig.build.json",
    },
    serverExternalPackages: [
        "sequelize",
        "pg",
        "pg-hstore",
        "winston",
        "winston-daily-rotate-file",
        "archiver",
    ],
};

export default nextConfig;
