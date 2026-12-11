import { CustomSign } from "@/lib/db";

// Signs created by users on the collect page (KAN-52).

/** The texts of all created signs, oldest first. */
export async function listCustomSigns(): Promise<string[]> {
    const rows = await CustomSign.findAll({ order: [["createdAt", "ASC"]], attributes: ["gloss"] });
    return rows.map((row) => String((row as unknown as { gloss: string }).gloss));
}

export async function customSignExists(gloss: string): Promise<boolean> {
    return (await CustomSign.count({ where: { gloss } })) > 0;
}

/** Creates the sign unless it exists already (two people may add the same word at once). */
export async function createCustomSign(
    userId: string,
    gloss: string,
): Promise<{ created: boolean }> {
    const [, created] = await CustomSign.findOrCreate({
        where: { gloss },
        defaults: { gloss, createdBy: userId },
    });
    return { created };
}
