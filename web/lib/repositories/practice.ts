import { PracticeStats } from "@/lib/db";
import type { PracticeStats as PracticeStatsDto } from "@/lib/types";

function serialize(row: unknown): PracticeStatsDto {
    const data = (row as { get?: () => Record<string, unknown> }).get
        ? (row as { get: () => Record<string, unknown> }).get()
        : (row as Record<string, unknown>);
    const last = data.lastPracticedAt;
    return {
        totalPracticed: Number(data.totalPracticed ?? 0),
        totalCorrect: Number(data.totalCorrect ?? 0),
        currentStreak: Number(data.currentStreak ?? 0),
        bestStreak: Number(data.bestStreak ?? 0),
        lastPracticedAt: last instanceof Date ? last.toISOString() : last ? String(last) : null,
    };
}

const EMPTY_STATS: PracticeStatsDto = {
    totalPracticed: 0,
    totalCorrect: 0,
    currentStreak: 0,
    bestStreak: 0,
    lastPracticedAt: null,
};

export async function getPracticeStats(userId: string): Promise<PracticeStatsDto> {
    const row = await PracticeStats.findOne({ where: { userId } });
    return row ? serialize(row) : EMPTY_STATS;
}

export async function recordPracticeAttempt(
    userId: string,
    passed: boolean,
): Promise<PracticeStatsDto> {
    const [row] = await PracticeStats.findOrCreate({
        where: { userId },
        defaults: {
            userId,
            totalPracticed: 0,
            totalCorrect: 0,
            currentStreak: 0,
            bestStreak: 0,
        },
    });

    const current = serialize(row);
    const nextStreak = passed ? current.currentStreak + 1 : 0;
    const nextBest = Math.max(current.bestStreak, nextStreak);

    await row.update({
        totalPracticed: current.totalPracticed + 1,
        totalCorrect: current.totalCorrect + (passed ? 1 : 0),
        currentStreak: nextStreak,
        bestStreak: nextBest,
        lastPracticedAt: new Date(),
    });

    return serialize(row);
}
