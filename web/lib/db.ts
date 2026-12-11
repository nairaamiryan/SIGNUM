import { Sequelize, DataTypes } from "sequelize";
import pg from "pg";
import { logger } from "@/lib/logger";

const globalForDb = globalThis as unknown as {
    sequelize?: Sequelize;
    dbAuthChecked?: boolean;
};

const dbUrl = process.env.DATABASE_URL as string;
const isProd = process.env.NODE_ENV === "production" || (dbUrl && dbUrl.includes("sslmode="));
const dialectOptions =
    isProd && dbUrl && !dbUrl.includes("localhost") && !dbUrl.includes("127.0.0.1")
        ? {
              ssl: {
                  require: true,
                  rejectUnauthorized: false,
              },
          }
        : undefined;

export const sequelize =
    globalForDb.sequelize ??
    new Sequelize(dbUrl, {
        dialect: "postgres",
        dialectModule: pg,
        dialectOptions,
        benchmark: true,
        logging: (sql: string, ms?: number) => {
            const slow = Number(process.env.DB_SLOW_QUERY_MS ?? 200);
            if (typeof ms === "number" && ms >= slow) {
                logger.warn("DB", `Slow query (${ms}ms): ${sql.slice(0, 300)}`);
            } else {
                logger.debug("DB", sql.slice(0, 300));
            }
        },
    });

if (process.env.NODE_ENV !== "production") globalForDb.sequelize = sequelize;

export async function checkDbConnection(): Promise<boolean> {
    try {
        await sequelize.authenticate();
        logger.info("DB", "Database connection verified successfully.");
        return true;
    } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        logger.error("DB", `Database connection failed: ${errorMsg}`);
        return false;
    }
}

if (!globalForDb.dbAuthChecked) {
    globalForDb.dbAuthChecked = true;
    checkDbConnection().catch(() => {});
}

function init() {
    if (sequelize.models.User) return;

    const User = sequelize.define(
        "User",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            email: { type: DataTypes.STRING, allowNull: false, unique: true },
            name: { type: DataTypes.STRING },
            // Null for accounts that only sign in with Google.
            passwordHash: { type: DataTypes.STRING },
            authProvider: {
                type: DataTypes.STRING,
                allowNull: false,
                defaultValue: "local",
                validate: { isIn: [["local", "google"]] },
            },
            googleId: { type: DataTypes.STRING, unique: true },
            // An https URL (Google) or a data: URL of an uploaded picture.
            avatarUrl: { type: DataTypes.TEXT },
            // Save every recognized sentence to the history without a click.
            autoSave: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
            // Opt-in: landmarks may be stored with the corrections the user sends (KAN-47).
            feedbackOptIn: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        },
        { tableName: "users" },
    );

    const RecognitionSession = sequelize.define(
        "RecognitionSession",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            userId: { type: DataTypes.UUID, allowNull: false },
            status: {
                type: DataTypes.STRING,
                allowNull: false,
                defaultValue: "ACTIVE",
                validate: { isIn: [["ACTIVE", "ENDED"]] },
            },
            startedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
            endedAt: { type: DataTypes.DATE },
        },
        { tableName: "recognition_sessions" },
    );

    const RecognizedGesture = sequelize.define(
        "RecognizedGesture",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            sessionId: { type: DataTypes.UUID, allowNull: false },
            gloss: { type: DataTypes.STRING, allowNull: false },
            classId: { type: DataTypes.INTEGER },
            confidence: { type: DataTypes.FLOAT, allowNull: false },
            landmarkData: { type: DataTypes.JSONB },
            recognizedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        },
        { tableName: "recognized_gestures" },
    );

    const Caption = sequelize.define(
        "Caption",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            sessionId: { type: DataTypes.UUID, allowNull: false },
            text: { type: DataTypes.TEXT, allowNull: false },
            glosses: {
                type: DataTypes.ARRAY(DataTypes.STRING),
                allowNull: false,
                defaultValue: [],
            },
            confidence: { type: DataTypes.FLOAT },
            // True when the language model formed the sentence, false for raw glosses.
            isNlpGenerated: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
            // Armenian variant the sentence was recognized in: "hy-WM" or "hy-AM".
            language: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "hy-WM" },
            isSaved: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
            savedAt: { type: DataTypes.DATE },
            isFavorite: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
            // The recognized text before the user edited it; null when never edited.
            originalText: { type: DataTypes.TEXT },
        },
        { tableName: "captions" },
    );

    const PracticeStats = sequelize.define(
        "PracticeStats",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            userId: { type: DataTypes.UUID, allowNull: false, unique: true },
            totalPracticed: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
            totalCorrect: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
            currentStreak: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
            bestStreak: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
            lastPracticedAt: { type: DataTypes.DATE },
        },
        { tableName: "practice_stats" },
    );

    // Single-use tokens of the forgotten-password flow; only the hash of a token is stored.
    const PasswordResetToken = sequelize.define(
        "PasswordResetToken",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            userId: { type: DataTypes.UUID, allowNull: false },
            tokenHash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
            expiresAt: { type: DataTypes.DATE, allowNull: false },
            usedAt: { type: DataTypes.DATE },
        },
        { tableName: "password_reset_tokens" },
    );

    // Landmark sequences recorded on purpose to train the model (KAN-50); never video.
    const LandmarkRecording = sequelize.define(
        "LandmarkRecording",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            userId: { type: DataTypes.UUID, allowNull: false },
            // Eastern Armenian (canonical) text of the recorded sign.
            gloss: { type: DataTypes.STRING(64), allowNull: false },
            // The variant the user chose while recording.
            language: { type: DataTypes.STRING(8), allowNull: false },
            frameCount: { type: DataTypes.INTEGER, allowNull: false },
            durationMs: { type: DataTypes.INTEGER, allowNull: false },
            frames: { type: DataTypes.JSONB, allowNull: false },
            // When the user agreed that the landmarks are stored.
            consentAt: { type: DataTypes.DATE, allowNull: false },
        },
        { tableName: "landmark_recordings" },
    );

    // Signs added by users on the collect page, on top of the dictionary (KAN-52). Their
    // recordings are stored in `landmark_recordings` under the same gloss.
    const CustomSign = sequelize.define(
        "CustomSign",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            // The text of the sign, upper case, as it is used for the recordings.
            gloss: { type: DataTypes.STRING(64), allowNull: false, unique: true },
            // Who created it; stays null when that account is deleted.
            createdBy: { type: DataTypes.UUID },
        },
        { tableName: "custom_signs" },
    );

    // Corrections of misrecognized signs or sentences, with the landmarks of the utterance
    // only when the user agreed (KAN-47).
    const RecognitionFeedback = sequelize.define(
        "RecognitionFeedback",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            userId: { type: DataTypes.UUID, allowNull: false },
            sessionId: { type: DataTypes.UUID },
            captionId: { type: DataTypes.UUID },
            // The Armenian variant the utterance was recognized in.
            language: { type: DataTypes.STRING(8), allowNull: false },
            predictedText: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
            predictedGlosses: {
                type: DataTypes.ARRAY(DataTypes.STRING),
                allowNull: false,
                defaultValue: [],
            },
            correctedText: { type: DataTypes.TEXT },
            // One intended sign (hy-AM text) per predicted gloss.
            correctedGlosses: { type: DataTypes.ARRAY(DataTypes.STRING) },
            // Compact frames with their time; null unless the user opted in.
            landmarkSequence: { type: DataTypes.JSONB },
            // Where every predicted sign is made in the sequence (milliseconds).
            glossSpans: { type: DataTypes.JSONB },
            // When the user agreed that the landmarks are stored; set with landmarkSequence.
            landmarksConsentAt: { type: DataTypes.DATE },
        },
        { tableName: "recognition_feedback" },
    );

    const CustomGesture = sequelize.define(
        "CustomGesture",
        {
            id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
            userId: { type: DataTypes.UUID, allowNull: false },
            label: { type: DataTypes.STRING(80), allowNull: false },
            language: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "hy-WM" },
            samples: { type: DataTypes.JSONB, allowNull: false },
        },
        { tableName: "custom_gestures" },
    );

    User.hasMany(RecognitionSession, { foreignKey: "userId", onDelete: "CASCADE" });
    RecognitionSession.belongsTo(User, { foreignKey: "userId" });
    RecognitionSession.hasMany(RecognizedGesture, { foreignKey: "sessionId", onDelete: "CASCADE" });
    RecognizedGesture.belongsTo(RecognitionSession, { foreignKey: "sessionId" });
    RecognitionSession.hasMany(Caption, { foreignKey: "sessionId", onDelete: "CASCADE" });
    Caption.belongsTo(RecognitionSession, { foreignKey: "sessionId" });
    User.hasOne(PracticeStats, { foreignKey: "userId", onDelete: "CASCADE" });
    PracticeStats.belongsTo(User, { foreignKey: "userId" });
    User.hasMany(PasswordResetToken, { foreignKey: "userId", onDelete: "CASCADE" });
    PasswordResetToken.belongsTo(User, { foreignKey: "userId" });
    User.hasMany(LandmarkRecording, { foreignKey: "userId", onDelete: "CASCADE" });
    LandmarkRecording.belongsTo(User, { foreignKey: "userId" });
    User.hasMany(CustomSign, { foreignKey: "createdBy", onDelete: "SET NULL" });
    CustomSign.belongsTo(User, { foreignKey: "createdBy" });
    User.hasMany(RecognitionFeedback, { foreignKey: "userId", onDelete: "CASCADE" });
    RecognitionFeedback.belongsTo(User, { foreignKey: "userId" });
    User.hasMany(CustomGesture, { foreignKey: "userId", onDelete: "CASCADE" });
    CustomGesture.belongsTo(User, { foreignKey: "userId" });
}

init();

export const User = sequelize.models.User;
export const RecognitionSession = sequelize.models.RecognitionSession;
export const RecognizedGesture = sequelize.models.RecognizedGesture;
export const Caption = sequelize.models.Caption;
export const PracticeStats = sequelize.models.PracticeStats;
export const PasswordResetToken = sequelize.models.PasswordResetToken;
export const LandmarkRecording = sequelize.models.LandmarkRecording;
export const CustomSign = sequelize.models.CustomSign;
export const RecognitionFeedback = sequelize.models.RecognitionFeedback;
export const CustomGesture = sequelize.models.CustomGesture;
