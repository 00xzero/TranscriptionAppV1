/**
 * Kinds of media file, by the names ffprobe gives them. To it M4A, MP4 and MOV
 * are one kind ("mov,mp4,m4a,3gp,3g2,mj2"), called mp4 here, and so are WebM
 * and Matroska ("matroska,webm").
 */

const FORMATS_BY_ENDING = new Map(Object.entries({
    mp3: "mp3", mpeg: "mp3", wav: "wav", aac: "aac", flac: "flac", ogg: "ogg",
    m4a: "mp4", mp4: "mp4", mov: "mp4", quicktime: "mp4",
    webm: "webm", avi: "avi", msvideo: "avi",
}));

const FORMAT_LABELS: Record<string, string> = { webm: "WebM", avi: "AVI" };

/** Whether ffprobe's name for a file, which can list several, is one of these kinds. */
export function isFormat(formatName: string, formats: readonly string[]): boolean {
    return formatName.split(",").some((name) => formats.includes(name));
}

/** What to call the kind in a sentence: "WebM files". */
export function formatLabel(formatName: string): string {
    const label = Object.entries(FORMAT_LABELS).find(([name]) => isFormat(formatName, [name]))?.[1];
    return label ? `${label} files` : "this kind of file";
}

/**
 * The kind a file says it is, by its ending or else its type; null when neither
 * tells. Only a first guess: what is inside is known once ffprobe has read it.
 */
export function statedFormat({ name, type }: { name: string; type: string }): string | null {
    const ending = name.split(".").pop()?.toLowerCase() ?? "";
    const subtype = type.toLowerCase().split("/").pop()?.replace(/^x-/, "") ?? "";
    return FORMATS_BY_ENDING.get(ending) ?? FORMATS_BY_ENDING.get(subtype) ?? null;
}
